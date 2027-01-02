use crate::domain::{AudioTrack, Media};
use anyhow::{anyhow, bail, ensure, Context, Result};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::process::{Output, Stdio};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, BufReader};
use tokio::process::{Child, ChildStdout, Command};
use tokio::task::JoinHandle;

#[derive(Clone)]
pub struct Tools {
    dir: PathBuf,
}

impl Tools {
    pub fn new(dir: impl Into<PathBuf>) -> Self {
        Self { dir: dir.into() }
    }

    pub fn command(&self, name: &str) -> Command {
        let mut cmd = Command::new(
            self.dir
                .join(format!("{name}{}", std::env::consts::EXE_SUFFIX)),
        );
        cmd.stdin(Stdio::null()).kill_on_drop(true);
        #[cfg(target_os = "macos")]
        if matches!(name, "whisper-cli" | "whisper-vad-speech-segments") {
            // These short-lived tools are CPU-only. Avoid initializing Metal
            // for every VAD window or legacy recognition chunk.
            cmd.env("GGML_METAL_DEVICES", "0")
                .env_remove("GGML_BACKEND_PATH");
        }
        #[cfg(windows)]
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
        cmd
    }

    pub(crate) fn translator(&self) -> Command {
        let mut child = self.command("translation/ez-translate-worker");
        child
            .current_dir(self.dir.join("translation"))
            .env_remove("GGML_BACKEND_PATH");
        child
    }

    pub(crate) fn speech_worker(&self) -> Command {
        let mut child = self.command("speech/ez-speech-worker");
        child
            .current_dir(self.dir.join("speech"))
            .env_remove("GGML_BACKEND_PATH");
        child
    }

    fn ffmpeg_base(&self) -> Command {
        let mut cmd = self.command("ffmpeg");
        cmd.args([
            "-nostdin",
            "-hide_banner",
            "-v",
            "error",
            "-protocol_whitelist",
            "file,pipe",
        ]);
        cmd
    }

    pub fn ffmpeg(&self) -> Command {
        let mut cmd = self.ffmpeg_base();
        cmd.arg("-xerror");
        cmd
    }

    /// Read from the common media time origin. first_pts pads a delayed audio
    /// stream and async compensates for timestamp gaps. Never seek each chunk.
    pub fn decode(&self, media: &Media, track: u32) -> Result<AudioDecoder> {
        self.decode_track(media, track, &audio_filter(None, false))
    }

    pub(crate) async fn speech_input(
        &self,
        media: &Media,
        track: u32,
        dialogue: bool,
    ) -> Result<AudioDecoder> {
        if !dialogue {
            return self.decode(media, track);
        }
        let selected = media
            .tracks
            .iter()
            .find(|t| t.index == track)
            .context("找不到所选音轨")?;
        // Projects saved before channel metadata was added can still use
        // centre dialogue. Never infer a channel order from count alone.
        let mut layout = selected.channel_layout.clone();
        if layout.is_none() && selected.channels > 2 {
            layout = self
                .probe(media.path()?)
                .await?
                .tracks
                .into_iter()
                .find(|t| t.index == track && t.channels == selected.channels)
                .and_then(|t| t.channel_layout);
        }
        self.decode_track(media, track, &audio_filter(layout.as_deref(), true))
    }

    fn decode_track(&self, media: &Media, track: u32, filter: &str) -> Result<AudioDecoder> {
        media.check_track(track)?;
        // Only streaming PCM may skip isolated bad packets. FFmpeg's default
        // error budget is 2/3 of frames, far too high for a usable transcript.
        let mut cmd = self.ffmpeg_base();
        cmd.args(["-max_error_rate", "0.01", "-abort_on", "empty_output"]);
        cmd.args(["-copyts", "-start_at_zero", "-i"])
            .arg(media.path()?)
            .args([
                "-map",
                &format!("0:{track}"),
                "-vn",
                "-sn",
                "-dn",
                "-af",
                filter,
                "-t",
                &seconds(media.duration_ms),
                "-ac",
                "1",
                "-ar",
                "16000",
                "-f",
                "s16le",
                "pipe:1",
            ]);
        AudioDecoder::spawn(cmd)
    }

    pub async fn probe(&self, path: &Path) -> Result<Media> {
        Ok(self.probe_with_subtitles(path).await?.0)
    }

    /// Keep subtitle presence out of persisted media and reuse the same ffprobe result.
    pub async fn probe_with_subtitles(&self, path: &Path) -> Result<(Media, bool)> {
        ensure!(path.is_file(), "找不到影片，请重新选择素材");
        let mut cmd = self.command("ffprobe");
        cmd.args(["-v","error","-protocol_whitelist","file,pipe","-of","json","-show_entries",
            "format=duration:stream=index,codec_type,codec_name,width,height,duration,channels,channel_layout:stream_tags=language,title:stream_disposition=default,attached_pic","-i"])
            .arg(path);
        let output = tokio::time::timeout(
            Duration::from_secs(30),
            run(&mut cmd, "不能读取媒体，请确认格式或更换文件"),
        )
        .await
        .context("读取媒体超时，请检查文件是否可用")??;
        let data: Value = serde_json::from_slice(&output.stdout).context("无法解析媒体信息")?;
        let streams = data["streams"].as_array().context("没有可读取的媒体流")?;
        let video = streams
            .iter()
            .find(|s| s["codec_type"] == "video" && s["disposition"]["attached_pic"] != 1);
        let mut tracks = vec![];
        for item in streams.iter().filter(|s| s["codec_type"] == "audio") {
            let tag = |k: &str| {
                item["tags"][k]
                    .as_str()
                    .filter(|s| !s.is_empty() && *s != "und")
                    .map(String::from)
            };
            tracks.push(AudioTrack {
                index: item["index"].as_u64().context("音轨编号有误")? as u32,
                codec: item["codec_name"].as_str().unwrap_or("未知").into(),
                channels: item["channels"].as_u64().unwrap_or(0) as u32,
                channel_layout: item["channel_layout"].as_str().map(String::from),
                language: tag("language"),
                title: tag("title"),
                is_default: item["disposition"]["default"] == 1,
            });
        }
        ensure!(
            video.is_some() || !tracks.is_empty(),
            "文件没有可读取的视频或音频"
        );
        let duration = |v: &Value| {
            v["duration"]
                .as_str()?
                .parse::<f64>()
                .ok()
                .filter(|d| d.is_finite() && *d > 0.0)
        };
        let seconds = duration(&data["format"])
            .or_else(|| streams.iter().filter_map(duration).reduce(f64::max))
            .context("无法确定影片时长，请检查文件是否完整")?;
        let duration_ms = (seconds * 1000.0).round() as u64;
        ensure!(duration_ms > 0, "媒体时长无效");
        let media = Media {
            path: Some(path.to_owned()),
            sample: None,
            duration_ms,
            video_codec: video
                .and_then(|s| s["codec_name"].as_str())
                .map(String::from),
            width: video.and_then(|s| s["width"].as_u64()).unwrap_or(0) as u32,
            height: video.and_then(|s| s["height"].as_u64()).unwrap_or(0) as u32,
            tracks,
        };
        if let Some(v) = video {
            let mut check = self.ffmpeg();
            check.arg("-i").arg(path).args([
                "-map",
                &format!("0:{}", v["index"]),
                "-frames:v",
                "1",
                "-an",
                "-f",
                "null",
                "-",
            ]);
            tokio::time::timeout(
                Duration::from_secs(30),
                run(&mut check, "无法解码影片画面，请检查视频编码或更换文件"),
            )
            .await
            .context("解码首帧超时，请更换影片")??;
        }
        Ok((media, has_subtitle_stream(streams)))
    }

    pub async fn audition(&self, media: &Media, track: u32, at: u64, target: &Path) -> Result<()> {
        media.check_track(track)?;
        let mut cmd = self.ffmpeg();
        cmd.args([
            "-ss",
            &seconds(at.min(media.duration_ms.saturating_sub(500))),
            "-i",
        ])
        .arg(media.path()?)
        .args([
            "-map",
            &format!("0:{track}"),
            "-t",
            "12",
            "-ac",
            "1",
            "-ar",
            "24000",
            "-c:a",
            "pcm_s16le",
            "-y",
        ])
        .arg(target);
        run(&mut cmd, "试听失败，请选择其他音轨").await?;
        Ok(())
    }
}

fn has_subtitle_stream(streams: &[Value]) -> bool {
    streams
        .iter()
        .any(|stream| stream["codec_type"] == "subtitle")
}

/// Recognition and the waveform must agree on both the PCM clock and whether
/// the input finished. Drain stderr concurrently even when many packets fail.
pub struct AudioDecoder {
    pub pcm: ChildStdout,
    child: Child,
    diagnostics: JoinHandle<Result<String>>,
}

impl AudioDecoder {
    fn spawn(mut cmd: Command) -> Result<Self> {
        let mut child = cmd
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .context("无法启动 FFmpeg，请检查运行组件")?;
        let pcm = child.stdout.take().unwrap();
        let diagnostics = tokio::spawn(audio_diagnostics(child.stderr.take().unwrap()));
        Ok(Self {
            pcm,
            child,
            diagnostics,
        })
    }

    pub async fn finish(mut self) -> Result<()> {
        // FFmpeg reports a breached -max_error_rate only at the end of the stream.
        const EXCESSIVE_DECODE_ERRORS: i32 = 69;
        tokio::io::copy(&mut self.pcm, &mut tokio::io::sink()).await?;
        let status = self.child.wait().await?;
        let detail = self.diagnostics.await??;
        ensure!(
            status.code() != Some(EXCESSIVE_DECODE_ERRORS),
            "音轨解码失败，损坏的音频帧过多，请更换音轨或影片。"
        );
        ensure!(status.success(), "音轨解码失败，请更换音轨或影片。{detail}");
        Ok(())
    }
}

async fn audio_diagnostics(stderr: impl AsyncRead + Unpin) -> Result<String> {
    let mut stderr = BufReader::new(stderr);
    let mut line = Vec::new();
    let mut detail = String::new();
    let mut read_failed = false;
    loop {
        line.clear();
        let mut chunk = (&mut stderr).take(4096);
        if chunk.read_until(b'\n', &mut line).await? == 0 {
            break;
        }
        let text = String::from_utf8_lossy(&line);
        let text = text.trim();
        // Without -xerror FFmpeg can exit successfully after a demuxer
        // error, e.g. a truncated MP4 or a disconnected network share.
        if text.starts_with("[in#")
            || text.contains("partial file")
            || text.contains("Input/output error")
        {
            read_failed = true;
        }
        if detail.is_empty() {
            detail = text.chars().take(180).collect();
        }
    }
    ensure!(
        !read_failed,
        "音轨解码失败，未能完整读取影片。请检查文件和网络连接，或复制到本机后重试。"
    );
    Ok(detail)
}

fn audio_filter(layout: Option<&str>, dialogue: bool) -> String {
    // FFmpeg defaults to a 100 ms gap threshold. A single missing AAC frame
    // at 48 kHz is only 21 ms and still needs silence to keep later cues aligned.
    const CLOCK: &str = "aresample=16000:async=1:first_pts=0:min_hard_comp=0.01";
    if !dialogue {
        return CLOCK.into();
    }
    // Only use named channels when the container actually declares them.
    // Keep off-centre dialogue, de-emphasize effects and omit the LFE channel.
    let mix = match layout {
        Some("5.1" | "5.0") => "pan=mono|c0<FC+0.125*FL+0.125*FR+0.04*BL+0.04*BR,",
        Some("5.1(side)" | "5.0(side)") => "pan=mono|c0<FC+0.125*FL+0.125*FR+0.04*SL+0.04*SR,",
        Some("7.1" | "7.0") => {
            "pan=mono|c0<FC+0.125*FL+0.125*FR+0.025*BL+0.025*BR+0.025*SL+0.025*SR,"
        }
        Some("3.0" | "3.1") => "pan=mono|c0<FC+0.16*FL+0.16*FR,",
        _ => "",
    };
    format!("{mix}{CLOCK},highpass=f=75")
}

pub fn seconds(ms: u64) -> String {
    format!("{}.{:03}", ms / 1000, ms % 1000)
}

pub async fn run(cmd: &mut Command, description: &str) -> Result<Output> {
    let program = cmd.as_std().get_program().to_string_lossy().into_owned();
    let out = cmd
        .output()
        .await
        .with_context(|| format!("无法启动 {program}，请检查本机运行组件"))?;
    if !out.status.success() {
        let reason = String::from_utf8_lossy(&out.stderr);
        let last = reason.lines().rev().find(|s| !s.is_empty()).unwrap_or("");
        if last.is_empty() {
            bail!("{description} ({})", out.status)
        }
        return Err(anyhow!(
            "{description} · {}",
            last.chars().take(220).collect::<String>()
        ));
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn embedded_subtitles_are_detected_by_stream_type() {
        let mut streams = vec![
            serde_json::json!({"codec_type": "video"}),
            serde_json::json!({"codec_type": "audio", "tags": {"title": "subtitle"}}),
            serde_json::json!({"codec_type": "attachment"}),
        ];
        assert!(!has_subtitle_stream(&streams));
        streams
            .push(serde_json::json!({"codec_type": "subtitle", "codec_name": "hdmv_pgs_subtitle"}));
        assert!(has_subtitle_stream(&streams));
    }

    #[tokio::test]
    async fn packet_errors_do_not_hide_a_later_input_failure() {
        let packet = "[aac @ 0] Number of bands (62) exceeds limit (46).\r\n\
                      [aist#0:1/aac @ 0] [dec:aac @ 0] Error submitting packet to decoder: Invalid data\r\n";
        let log = packet.repeat(100);
        let detail = audio_diagnostics(log.as_bytes()).await.unwrap();
        assert_eq!(detail, packet.lines().next().unwrap());
        for error in [
            "[in#0/mov,mp4 @ 0] Error during demuxing: Connection reset",
            "[mov,mp4 @ 0] stream 1, offset 0x1000: partial file",
            "Input/output error",
        ] {
            let interrupted = format!("{log}{error}");
            let err = audio_diagnostics(interrupted.as_bytes()).await.unwrap_err();
            assert!(err.to_string().contains("未能完整读取影片"));
        }
    }

    #[test]
    fn only_emphasize_the_center_of_declared_surround_dialogue() {
        let simple = "aresample=16000:async=1:first_pts=0:min_hard_comp=0.01";
        assert_eq!(audio_filter(Some("5.1"), false), simple);
        for layout in [None, Some("stereo"), Some("quad"), Some("7.1(wide)")] {
            assert_eq!(
                audio_filter(layout, true),
                format!("{simple},highpass=f=75")
            );
        }
        let side = audio_filter(Some("5.1(side)"), true);
        assert!(side.starts_with("pan=mono|c0<FC+") && side.contains("*SL"));
        assert!(!side.contains("*BR") && !side.contains("LFE"));
        let seven = audio_filter(Some("7.1"), true);
        assert!(seven.contains("*BR") && seven.contains("*SR"));
    }
}
