use crate::alignment::{settle_japanese, Aligner, Span, CONTEXT_MS};
use crate::domain::{id, Batch, Media, Segment, Stage, Token};
use crate::media::{run, Tools};
use crate::models::Models;
use anyhow::{ensure, Context, Result};
use serde::Deserialize;
use std::{path::Path, process::Stdio};
use tokio::io::AsyncReadExt;
use tokio_util::sync::CancellationToken;

// Signed 16 bit, mono, 16 kHz. Integer positions avoid accumulating rounding errors.
const BYTES_PER_MS: usize = 32;
// Stay inside one Whisper context so the model never has to cut a sentence
// at its own 30-second decoding boundary.
const WINDOW: u64 = 28_000;

#[derive(Clone)]
pub struct Engine {
    pub tools: Tools,
    pub models: Models,
}

#[derive(Deserialize)]
struct Transcript {
    result: Detection,
    transcription: Vec<RawSegment>,
}
#[derive(Deserialize)]
struct Detection {
    language: String,
}
#[derive(Deserialize)]
struct RawSegment {
    offsets: Offsets,
    text: String,
    #[serde(default)]
    tokens: Vec<RawToken>,
}
#[derive(Deserialize)]
struct RawToken {
    text: String,
    offsets: Option<Offsets>,
}
#[derive(Deserialize)]
struct Offsets {
    from: i64,
    to: i64,
}

impl Offsets {
    fn mapped(&self, start: u64, end: u64) -> (u64, u64) {
        let map = |n: i64| start.saturating_add_signed(n.max(0)).min(end);
        (map(self.from), map(self.to))
    }
}

fn parse_segments(bytes: &[u8], start: u64, end: u64) -> Result<(String, Vec<Segment>)> {
    let raw: Transcript =
        serde_json::from_slice(bytes).context("识别引擎返回的时间数据不完整，请重试")?;
    let segments = raw
        .transcription
        .into_iter()
        .filter_map(|s| {
            let (start_ms, end_ms) = s.offsets.mapped(start, end);
            if s.text.trim().is_empty() || end_ms <= start_ms {
                return None;
            }
            let tokens = s
                .tokens
                .into_iter()
                .filter(|t| !t.text.starts_with("[_"))
                .filter_map(|t| {
                    let offsets = t.offsets?;
                    if offsets.from < 0 || offsets.to < 0 {
                        return None;
                    }
                    let (start_ms, end_ms) = offsets.mapped(start, end);
                    Some(Token {
                        text: t.text,
                        start_ms,
                        end_ms,
                    })
                })
                .collect();
            Some(Segment {
                id: id(),
                start_ms,
                end_ms,
                text: s.text,
                tokens,
            })
        })
        .collect();
    Ok((raw.result.language, segments))
}

fn speech_spans(stdout: &str, origin: u64, end: u64) -> Result<Vec<Span>> {
    // whisper-vad-speech-segments b5907 reports centiseconds, not seconds.
    let expected = stdout
        .lines()
        .find_map(|line| {
            line.strip_prefix("Detected ")?
                .split_whitespace()
                .next()?
                .parse::<usize>()
                .ok()
        })
        .context("人声检测没有返回结果，请检查 Silero VAD 组件")?;
    let mut spans = Vec::new();
    for line in stdout.lines().filter(|l| l.starts_with("Speech segment ")) {
        let (_, times) = line.split_once("start = ").context("人声区间起点无效")?;
        let (a, b) = times.split_once(", end = ").context("人声区间终点无效")?;
        let at = |s: &str| -> Result<u64> {
            Ok(origin + (s.trim().parse::<f64>()? * 10.0).round() as u64)
        };
        let span = Span {
            start: at(a)?,
            end: at(b)?.min(end),
        };
        if span.end > span.start {
            spans.push(span)
        }
    }
    ensure!(expected == spans.len(), "人声检测结果不完整，请重试");
    Ok(spans)
}

/// Pick a real pause in the look-ahead region. Continuous speech uses a small
/// amount of context on *both* sides of a shared ownership boundary instead.
fn cut(voice: &[Span], end: u64, eof: bool) -> (u64, bool) {
    if eof {
        return (end, false);
    }
    let earliest = end.saturating_sub(7600);
    let mut prev = earliest;
    let mut best = Span {
        start: prev,
        end: prev,
    };
    for span in voice.iter().copied().chain([Span { start: end, end }]) {
        if span.start.saturating_sub(prev) > best.end - best.start {
            best = Span {
                start: prev,
                end: span.start,
            }
        }
        prev = prev.max(span.end);
    }
    if best.end - best.start >= 180 {
        ((best.start + best.end) / 2, false)
    } else {
        (end - CONTEXT_MS, true)
    }
}

/// Make very quiet speech audible to VAD and Whisper without compressing
/// ordinary speech or moving samples. Peak look-ahead keeps nearby loud
/// sounds at unity gain. Work on a copy: the decoder may reuse the tail
/// of the window at the next boundary.
fn lift_quiet(pcm: &[u8]) -> std::borrow::Cow<'_, [u8]> {
    const FRAME: usize = BYTES_PER_MS * 100;
    const TARGET: u16 = 2048; // -24 dBFS peak
    const MAX_GAIN: f32 = 64.0;
    let peaks: Vec<u16> = pcm
        .chunks(FRAME)
        .map(|chunk| {
            chunk
                .as_chunks::<2>()
                .0
                .iter()
                .map(|pair| i16::from_le_bytes(*pair).unsigned_abs())
                .max()
                .unwrap_or(0)
        })
        .collect();
    // Raising the noise floor in short pauses and soft consonants changes
    // both VAD and token timing. Require a sustained quiet passage, unless
    // the entire clip is quiet. Keep the original samples untouched.
    const QUIET_FRAMES: usize = 2000 * BYTES_PER_MS / FRAME;
    let min_quiet = peaks.len().min(QUIET_FRAMES);
    if min_quiet == 0
        || !peaks
            .windows(min_quiet)
            .any(|run| run.iter().all(|&peak| peak < TARGET))
    {
        return std::borrow::Cow::Borrowed(pcm);
    }
    let gain = |i: usize| {
        let peak = *peaks[i.saturating_sub(4)..(i + 4).min(peaks.len())]
            .iter()
            .max()
            .unwrap_or(&0);
        if !(8..TARGET).contains(&peak) {
            1.0
        } else {
            (TARGET as f32 / peak as f32).min(MAX_GAIN)
        }
    };
    let gains: Vec<f32> = (0..=peaks.len()).map(gain).collect();
    if gains.iter().all(|&g| g == 1.0) {
        return std::borrow::Cow::Borrowed(pcm);
    }
    let mut out = pcm.to_vec();
    for (chunk, ramp) in out.chunks_mut(FRAME).zip(gains.windows(2)) {
        if ramp == [1.0, 1.0] {
            continue;
        }
        for (i, pair) in chunk.as_chunks_mut::<2>().0.iter_mut().enumerate() {
            let g = ramp[0] + (ramp[1] - ramp[0]) * i as f32 / (FRAME / 2) as f32;
            let value = (i16::from_le_bytes(*pair) as f32 * g).round() as i16;
            *pair = value.to_le_bytes();
        }
    }
    std::borrow::Cow::Owned(out)
}

async fn write_wave(path: &Path, pcm: &[u8]) -> Result<()> {
    use tokio::io::AsyncWriteExt;
    let mut file = tokio::fs::File::create(path).await?;
    let size = pcm.len() as u32;
    let mut header = Vec::with_capacity(44);
    header.extend_from_slice(b"RIFF");
    header.extend_from_slice(&(size + 36).to_le_bytes());
    header.extend_from_slice(b"WAVEfmt \x10\0\0\0\x01\0\x01\0");
    header.extend_from_slice(&16_000u32.to_le_bytes());
    header.extend_from_slice(&32_000u32.to_le_bytes());
    header.extend_from_slice(b"\x02\0\x10\0data");
    header.extend_from_slice(&size.to_le_bytes());
    file.write_all(&header).await?;
    file.write_all(pcm).await?;
    file.flush().await?;
    Ok(())
}

impl Engine {
    async fn detect(&self, dir: &Path, pcm: &[u8], origin: u64, end: u64) -> Result<Vec<Span>> {
        if pcm.iter().all(|b| *b == 0) {
            return Ok(vec![]);
        }
        write_wave(&dir.join("window.wav"), pcm).await?;
        let mut cmd = self.tools.command("whisper-vad-speech-segments");
        cmd.current_dir(dir)
            .arg("-vm")
            .arg(self.models.silero())
            .args([
                "-f",
                "window.wav",
                "-np",
                "-vsd",
                "160",
                "-vp",
                "60",
                "-vo",
                "0",
                "-vspd",
                "160",
            ]);
        let output = run(&mut cmd, "人声检测失败，请检查模型").await?;
        speech_spans(&String::from_utf8_lossy(&output.stdout), origin, end)
    }

    async fn recognize(
        &self,
        dir: &Path,
        pcm: &[u8],
        range: Span,
        language: &str,
    ) -> Result<(String, Vec<Segment>)> {
        write_wave(&dir.join("region.wav"), pcm).await?;
        let mut cmd = self.tools.command("whisper-cli");
        let threads = std::thread::available_parallelism().map_or(4, |n| n.get().clamp(1, 8));
        cmd.current_dir(dir)
            .arg("-m")
            .arg(self.models.whisper())
            .args([
                "-f",
                "region.wav",
                "-l",
                language,
                "-ojf",
                "-of",
                "speech",
                "-ng",
                "-np",
                "-t",
                &threads.to_string(),
                "-bs",
                "3",
                "-sns",
            ]);
        // A process that exits successfully without output must not reuse the last batch.
        let path = dir.join("speech.json");
        if path.exists() {
            tokio::fs::remove_file(&path).await?
        }
        run(&mut cmd, "语音识别失败，请检查模型或指定语种重试").await?;
        let bytes = tokio::fs::read(&path)
            .await
            .context("未收到识别结果，请检查模型或可用空间")?;
        parse_segments(&bytes, range.start, range.end)
    }

    pub async fn transcribe(
        &self,
        media: &Media,
        track: u32,
        language: &str,
        cancel: CancellationToken,
        mut publish: impl FnMut(Batch) -> Result<()>,
    ) -> Result<Stage> {
        ensure!(
            matches!(
                language,
                "auto" | "zh" | "en" | "ja" | "ko" | "fr" | "de" | "es" | "it" | "pt" | "ru"
            ),
            "请选择支持的识别语种"
        );
        media.check_track(track)?;
        let (dir, models) = self.models.job()?;
        let worker = Self {
            tools: self.tools.clone(),
            models,
        };
        // Every child is kill_on_drop. Dropping the pipeline also closes FFmpeg's
        // stdout, including while waiting for inference or a blocked decoder.
        let outcome = tokio::select! {
            biased;
            _=cancel.cancelled()=>Ok(Stage::Cancelled),
            result=worker.process(dir.path(),media,track,language,&mut publish)=>result,
        };
        let path = dir.path().to_owned();
        if dir.close().is_err() {
            // Windows can retain a file handle briefly after TerminateProcess.
            for _ in 0..20 {
                if !path.exists() {
                    break;
                }
                tokio::time::sleep(std::time::Duration::from_millis(50)).await;
                if tokio::fs::remove_dir_all(&path).await.is_ok() {
                    break;
                }
            }
            ensure!(!path.exists(), "任务已停止，临时目录正在被占用，无法清理");
        }
        outcome
    }

    async fn process(
        &self,
        dir: &Path,
        media: &Media,
        track: u32,
        language: &str,
        publish: &mut impl FnMut(Batch) -> Result<()>,
    ) -> Result<Stage> {
        publish(Batch::progress(Stage::Reading, 0))?;
        let mut decoder = self
            .tools
            .decode(media, track)?
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .context("无法启动 FFmpeg，请检查运行组件")?;
        let mut stdout = decoder.stdout.take().unwrap();
        let stderr = decoder.stderr.take().unwrap();
        let diagnostics = tokio::spawn(async move {
            let mut description = Vec::new();
            let mut stderr = stderr;
            let _ = (&mut stderr).take(4096).read_to_end(&mut description).await;
            let _ = tokio::io::copy(&mut stderr, &mut tokio::io::sink()).await;
            String::from_utf8_lossy(&description)
                .trim()
                .chars()
                .take(180)
                .collect::<String>()
        });
        let mut origin = 0;
        let mut cursor = 0;
        let mut overlap = false;
        let mut pcm = Vec::with_capacity(WINDOW as usize * BYTES_PER_MS);
        let mut aligner = Aligner::default();
        let mut tail = None;
        let mut count = 0;
        let mut detected = None::<String>;
        loop {
            let need = WINDOW as usize * BYTES_PER_MS - pcm.len();
            let n = (&mut stdout)
                .take(need as u64)
                .read_to_end(&mut pcm)
                .await
                .context("无法读取解码音频")?;
            let end = (origin + (pcm.len() / BYTES_PER_MS) as u64).min(media.duration_ms);
            let eof = n < need || end >= media.duration_ms;
            if end <= cursor {
                break;
            }
            let window = lift_quiet(&pcm);
            let spans = self.detect(dir, &window, origin, end).await?;
            let (until, next_overlap) = cut(&spans, end, eof);
            let mut rest = &spans[..spans.partition_point(|v| v.start < until)];
            while !rest.is_empty() {
                // Splitting at long pauses prevents hallucinated dialogue in the
                // gap. Short pauses remain in the actual PCM given to Whisper.
                let k = rest
                    .windows(2)
                    .position(|w| w[1].start.saturating_sub(w[0].end) >= 1050)
                    .map_or(rest.len(), |i| i + 1);
                let (voice, remaining) = rest.split_at(k);
                rest = remaining;
                let first = voice[0].start;
                let last = voice[k - 1].end;
                if first >= until || last <= cursor {
                    continue;
                }
                let range = Span {
                    start: first.saturating_sub(280).max(origin),
                    end: (last + 400).min(if next_overlap { end } else { until }),
                };
                let offset = |at: u64| ((at - origin) as usize) * BYTES_PER_MS;
                let samples = &window[offset(range.start)..offset(range.end)];
                let progress = cursor.max(first);
                publish(Batch::progress(Stage::Recognizing, progress))?;
                let lang = detected.as_deref().unwrap_or(language);
                let (found, segments) = self.recognize(dir, samples, range, lang).await?;
                if language == "auto" && detected.is_none() && !segments.is_empty() {
                    detected = Some(found.clone())
                }
                let owned = Span {
                    start: cursor,
                    end: until,
                };
                let mut cues = aligner.compose(&segments, voice, owned, overlap);
                if found == "ja" || tail.is_some() {
                    settle_japanese(
                        &mut tail,
                        &mut cues,
                        until,
                        found == "ja" && !eof && rest.is_empty(),
                    );
                }
                count += cues.len();
                publish(Batch {
                    stage: Stage::Composing,
                    processed_ms: last.min(until),
                    language: Some(found),
                    segments,
                    cues,
                })?;
            }
            cursor = until;
            let mut reading = Batch::progress(Stage::Reading, cursor);
            if tail
                .as_ref()
                .is_some_and(|c| eof || cursor.saturating_sub(c.end_ms) > 350)
            {
                reading.cues.extend(tail.take());
                count += reading.cues.len();
            }
            publish(reading)?;
            if eof {
                break;
            }
            let next_origin = if next_overlap {
                until - CONTEXT_MS
            } else {
                until
            };
            pcm.drain(..((next_origin - origin) as usize * BYTES_PER_MS));
            origin = next_origin;
            overlap = next_overlap;
        }
        if let Some(last) = tail {
            let mut batch = Batch::progress(Stage::Composing, cursor);
            batch.cues.push(last);
            publish(batch)?;
            count += 1;
        }
        tokio::io::copy(&mut stdout, &mut tokio::io::sink()).await?;
        let status = decoder.wait().await?;
        let detail = diagnostics.await.unwrap_or_default();
        ensure!(status.success(), "音轨解码失败，请更换音轨或影片。{detail}");
        ensure!(cursor > 0, "音轨未解码出有效音频，请更换音轨");
        Ok(if count > 0 {
            Stage::Complete
        } else {
            Stage::Silent
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn quiet_speech_is_lifted_without_clipping_or_moving_the_loud_samples() {
        let peak = |value: i16| value.to_le_bytes().repeat(32_000);
        let data = [peak(20), peak(i16::MIN), peak(0), peak(-50)].concat();
        let original = data.clone();
        let lifted = lift_quiet(&data);
        assert_eq!(lifted.len(), data.len());
        assert_eq!(data, original);
        assert_eq!(&lifted[64_000..192_000], &original[64_000..192_000]);
        assert_eq!(&lifted[..2], &1280i16.to_le_bytes());
        assert_eq!(&lifted[lifted.len() - 2..], &(-2048i16).to_le_bytes());
        assert_eq!(lift_quiet(&data), lifted);
    }

    #[test]
    fn keeps_the_noise_floor_between_loud_phrases_unchanged() {
        let loud = 7000i16.to_le_bytes().repeat(16_000);
        let soft = 45i16.to_le_bytes().repeat(24_000);
        let passage = [loud.as_slice(), &soft, &loud].concat();
        assert!(matches!(
            lift_quiet(&passage),
            std::borrow::Cow::Borrowed(_)
        ));
        // A short clip that is quiet throughout still needs the gain.
        let alone = lift_quiet(&soft);
        assert_eq!(alone.len(), soft.len());
        assert_eq!(&alone[..2], &2048i16.to_le_bytes());
    }

    #[test]
    fn silence_roundoff_and_ordinary_voice_need_no_extra_buffer() {
        for level in [0i16, 1, -6, 2048, -3200, i16::MAX] {
            let data = level.to_le_bytes().repeat(16_513);
            assert!(matches!(lift_quiet(&data), std::borrow::Cow::Borrowed(_)));
        }
        assert!(lift_quiet(&[]).is_empty());
    }

    #[test]
    fn maps_centiseconds_to_the_original_clock() {
        let spans = speech_spans(
            "Detected 1 speech segments:\nSpeech segment 0: start = 320.00, end = 480.00",
            60000,
            66000,
        )
        .unwrap();
        assert_eq!(
            spans,
            [Span {
                start: 63200,
                end: 64800
            }]
        );
        assert!(speech_spans("model failed", 0, 100).is_err());
    }
    #[test]
    fn cuts_at_a_pause_or_uses_bounded_context() {
        let voice = [
            Span {
                start: 0,
                end: 26000,
            },
            Span {
                start: 28000,
                end: 32000,
            },
        ];
        assert_eq!(cut(&voice, 32000, false), (27000, false));
        assert_eq!(
            cut(
                &[Span {
                    start: 0,
                    end: 32000
                }],
                32000,
                false
            ),
            (30200, true)
        );
        assert_eq!(cut(&voice, 32000, true), (32000, false));
    }
}
