use crate::alignment::{settle_japanese, Aligner, Span, CONTEXT_MS};
use crate::dialogue::{
    confirmed, include_soft, lift_dialogue, lift_quiet, lift_scene, missed, padded, plausible,
    split_at, unresolved, DialogueContext,
};
use crate::domain::{id, Batch, Media, RecognitionMode, Segment, Stage, Token};
use crate::media::{run, Tools};
use crate::models::Models;
use crate::speech::SpeechSession;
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
    #[serde(rename = "noSpeech")]
    no_speech: Option<f32>,
    #[serde(rename = "meanLogProb")]
    mean_log_prob: Option<f32>,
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

fn parse_segments(bytes: &[u8], range: Span, tentative: bool) -> Result<(String, Vec<Segment>)> {
    let Span { start, end } = range;
    let raw: Transcript =
        serde_json::from_slice(bytes).context("识别引擎返回的时间数据不完整，请重试")?;
    let segments = raw
        .transcription
        .into_iter()
        .filter_map(|s| {
            if tentative
                && (s.no_speech.is_none_or(|p| p > 0.60)
                    || s.mean_log_prob.is_none_or(|p| p < -0.75))
            {
                return None;
            }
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
    async fn detect(
        &self,
        dir: &Path,
        pcm: &[u8],
        window: Span,
        sensitive: bool,
    ) -> Result<Vec<Span>> {
        if pcm.iter().all(|b| *b == 0) {
            return Ok(vec![]);
        }
        let filename = if sensitive { "soft.wav" } else { "window.wav" };
        write_wave(&dir.join(filename), pcm).await?;
        let mut cmd = self.tools.command("whisper-vad-speech-segments");
        cmd.current_dir(dir)
            .arg("-vm")
            .arg(self.models.silero())
            .args([
                "-f",
                filename,
                "-np",
                "-vt",
                if sensitive { "0.26" } else { "0.50" },
                "-vsd",
                "160",
                "-vp",
                "60",
                "-vo",
                "0",
                "-vspd",
                if sensitive { "96" } else { "160" },
            ]);
        let output = run(&mut cmd, "人声检测失败，请检查模型").await?;
        speech_spans(
            &String::from_utf8_lossy(&output.stdout),
            window.start,
            window.end,
        )
    }

    async fn recognize_fast(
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
            .arg(self.models.whisper(RecognitionMode::Fast))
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
        parse_segments(&bytes, range, false)
    }

    pub async fn transcribe(
        &self,
        media: &Media,
        track: u32,
        language: &str,
        mode: RecognitionMode,
        cancel: CancellationToken,
        mut publish: impl FnMut(Batch) -> Result<()>,
    ) -> Result<Stage> {
        ensure!(
            matches!(
                language,
                "auto"
                    | "multi"
                    | "zh"
                    | "en"
                    | "ja"
                    | "ko"
                    | "fr"
                    | "de"
                    | "es"
                    | "it"
                    | "pt"
                    | "ru"
            ),
            "请选择支持的识别语种"
        );
        media.check_track(track)?;
        let (dir, models) = self.models.job(mode)?;
        let mut session = mode
            .enhanced()
            .then(|| SpeechSession::new(self.models.whisper(mode)));
        let worker = Self {
            tools: self.tools.clone(),
            models,
        };
        // Every child is kill_on_drop. Dropping the pipeline also closes FFmpeg's
        // stdout, including while waiting for inference or a blocked decoder.
        let outcome = tokio::select! {
            biased;
            _=cancel.cancelled()=>Ok(Stage::Cancelled),
            result=worker.process(dir.path(),media,track,language,&mut session,&mut publish)=>result,
        };
        drop(session);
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
        session: &mut Option<SpeechSession>,
        publish: &mut impl FnMut(Batch) -> Result<()>,
    ) -> Result<Stage> {
        publish(Batch::progress(Stage::Reading, 0))?;
        let enhanced = session.is_some();
        let multi = language == "multi";
        let mut decoder = self
            .tools
            .speech_input(media, track, enhanced)
            .await?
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
        let mut aligner = Aligner::new(enhanced);
        let mut context = DialogueContext::default();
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
            let bounds = Span { start: origin, end };
            let normal = if enhanced {
                lift_scene(&pcm)
            } else {
                lift_quiet(&pcm)
            };
            let soft = enhanced.then(|| lift_dialogue(&pcm));
            let (primary, spans) = if let Some(audio) = &soft {
                let (primary, mut sensitive) = tokio::try_join!(
                    self.detect(dir, &normal, bounds, false),
                    self.detect(dir, audio, bounds, true)
                )?;
                let mut spans = include_soft(&primary, &sensitive, &pcm, bounds);
                if let Some(remaining) = unresolved(&pcm, bounds, &spans) {
                    let extra = self
                        .detect(dir, &lift_scene(&remaining), bounds, true)
                        .await?;
                    if !extra.is_empty() {
                        sensitive.extend(extra);
                        spans = include_soft(&primary, &sensitive, &pcm, bounds);
                    }
                }
                (primary, spans)
            } else {
                let spans = self.detect(dir, &normal, bounds, false).await?;
                (spans.clone(), spans)
            };
            let (until, next_overlap) = cut(&spans, end, eof);
            let mut rest = &spans[..spans.partition_point(|v| v.start < until)];
            let mut previous_end = None;
            while !rest.is_empty() {
                // Splitting at long pauses prevents hallucinated dialogue in the
                // gap. Short pauses remain in the actual PCM given to Whisper.
                let k = split_at(rest, &primary, multi, enhanced);
                let (voice, remaining) = rest.split_at(k);
                rest = remaining;
                let first = voice[0].start;
                let last = voice[k - 1].end;
                let before = previous_end.replace(last);
                if first >= until || last <= cursor {
                    continue;
                }
                let limit = if next_overlap { end } else { until };
                let range = if enhanced || multi {
                    padded(
                        Span {
                            start: first,
                            end: last,
                        },
                        before,
                        rest.first().map(|v| v.start),
                        Span {
                            start: origin,
                            end: limit,
                        },
                    )
                } else {
                    Span {
                        start: first.saturating_sub(280).max(origin),
                        end: (last + 400).min(limit),
                    }
                };
                let offset = |at: u64| ((at - origin) as usize) * BYTES_PER_MS;
                let tentative = !confirmed(voice[0], &primary);
                // Gain for the second VAD pass also lifts the noise floor in
                // pauses. Avoid feeding that noise back into normal speech.
                let window = if tentative {
                    soft.as_ref().unwrap_or(&normal)
                } else {
                    &normal
                };
                let samples = &window[offset(range.start)..offset(range.end)];
                let progress = cursor.max(first);
                publish(Batch::progress(Stage::Recognizing, progress))?;
                let lang = if multi {
                    "auto"
                } else {
                    detected.as_deref().unwrap_or(language)
                };
                let (found, segments, device) = if let Some(session) = session {
                    // Short neighbouring phrases can depend on the preceding
                    // tense or name. Keep the current audio boundaries intact.
                    let prompt = context.prompt(first, !tentative && lang != "auto");
                    let data = session.decode(&self.tools, samples, lang, prompt).await?;
                    let (found, mut segments) = parse_segments(&data, range, tentative)?;
                    if !plausible(&segments, last - first) {
                        segments.clear();
                    }
                    if !tentative {
                        let retry_lang = if segments.is_empty() { lang } else { &found };
                        for clip in missed(voice, &segments, range) {
                            let audio = &window[offset(clip.start)..offset(clip.end)];
                            let data = session.decode(&self.tools, audio, retry_lang, "").await?;
                            let (_, retry) = parse_segments(&data, clip, true)?;
                            if plausible(&retry, clip.end - clip.start) {
                                segments.extend(retry);
                            }
                        }
                        segments.sort_by_key(|s| s.start_ms);
                    }
                    context.remember(last, &segments, !tentative && !multi);
                    (found, segments, session.device())
                } else {
                    let (found, segments) = self.recognize_fast(dir, samples, range, lang).await?;
                    (found, segments, Some("CPU".into()))
                };
                if language == "auto"
                    && detected.is_none()
                    && !segments.is_empty()
                    && (!enhanced || (!tentative && last - first >= 2000))
                {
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
                    language: (!segments.is_empty()).then_some(found),
                    device,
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
        if let Some(session) = session {
            session.finish().await;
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
