//! Local-only Chinese/Japanese translation. Each worker lives for one job.
//! Subtitle text travels only through anonymous pipes, never argv or a URL.
use crate::{domain::Cue, engine::Engine, models::ModelGroup};
use anyhow::{ensure, Context, Result};
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, process::Stdio, time::Duration};
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWriteExt},
    process::{Child, ChildStdin, ChildStdout},
    time::timeout,
};
use tokio_util::sync::CancellationToken;

#[cfg_attr(feature = "agent-cli", derive(clap::ValueEnum))]
#[derive(Debug, Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Target {
    Ja,
    Zh,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub done: usize,
    pub total: usize,
    pub source: String,
    pub translation: String,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    /// Cue id to translation. Neither timestamps nor original text are replaced.
    pub translations: HashMap<String, String>,
    pub skipped: usize,
    pub stopped: bool,
    pub error: Option<String>,
}

fn candidates<'a>(cues: &'a [Cue], only_id: Option<&str>) -> Result<Vec<&'a Cue>> {
    if let Some(id) = only_id {
        let cue = cues
            .iter()
            .find(|cue| cue.id == id)
            .context("找不到选中的字幕")?;
        ensure!(!cue.locked, "请先解锁此句");
        return Ok(vec![cue]);
    }
    let missing: Vec<_> = cues
        .iter()
        .filter(|cue| !cue.locked && cue.translation.trim().is_empty())
        .collect();
    ensure!(!missing.is_empty(), "没有可补译的字幕");
    Ok(missing)
}

// Keep long imported paragraphs below the worker's 1024-byte bound. Prefer
// sentence and clause ends, but never split inside a UTF-8 code point.
fn parts(mut text: &str) -> Vec<&str> {
    const LIMIT: usize = 1024;
    let mut result = vec![];
    while text.len() > LIMIT {
        let end = text.floor_char_boundary(LIMIT);
        let cut = text[..end]
            .char_indices()
            .rev()
            .find_map(|(i, c)| {
                (i >= LIMIT / 2 && (c.is_whitespace() || "。！？、，；,.!?".contains(c)))
                    .then_some(i + c.len_utf8())
            })
            .unwrap_or(end);
        result.push(&text[..cut]);
        text = &text[cut..];
    }
    if !text.is_empty() {
        result.push(text)
    }
    result
}

async fn read_reply(reader: &mut (impl AsyncRead + Unpin)) -> Result<String> {
    let size = reader.read_u32_le().await? as usize;
    ensure!(size <= 65536, "翻译组件返回的数据过长");
    let mut buf = vec![0; size];
    reader.read_exact(&mut buf).await?;
    let text = String::from_utf8(buf)?;
    ensure!(!text.contains('\0'), "译文包含无效字符");
    Ok(text
        .replace('\r', "\n")
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join("\n"))
}

struct Worker {
    child: Child,
    input: ChildStdin,
    output: ChildStdout,
}

impl Worker {
    async fn start(engine: &Engine, target: Target) -> Result<Self> {
        let status = engine.models.status_for(ModelGroup::Translation).await;
        ensure!(
            status.missing_bytes == 0,
            "翻译模型缺失或校验失败，请重新准备模型"
        );
        let language = match target {
            Target::Ja => "ja",
            Target::Zh => "zh",
        };
        let threads = std::thread::available_parallelism().map_or(4, |n| n.get().clamp(1, 8));
        let mut child = engine
            .tools
            .translator()
            .arg(engine.models.translator())
            .arg(language)
            .arg(threads.to_string())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .context("无法启动本机翻译，请检查应用的 runtime/translation 目录")?;
        let input = child.stdin.take().context("无法打开翻译输入")?;
        let mut output = child.stdout.take().context("无法接收译文")?;
        let mut ready = [0; 4];
        timeout(Duration::from_secs(120), output.read_exact(&mut ready))
            .await
            .context("加载翻译模型超时，请关闭其他占用内存的程序后重试")?
            .context("翻译模型加载失败，请检查可用内存和应用组件")?;
        ensure!(&ready == b"EZMT", "翻译组件版本不符");
        Ok(Self {
            child,
            input,
            output,
        })
    }
    async fn translate(&mut self, text: &str) -> Result<String> {
        let mut translation = String::new();
        for part in parts(text) {
            // Numbers and punctuation alone should not generate hallucinations.
            if !part.chars().any(char::is_alphabetic) {
                translation.push_str(part);
                continue;
            }
            self.input.write_u32_le(part.len() as u32).await?;
            self.input.write_all(part.as_bytes()).await?;
            let reply = timeout(Duration::from_secs(240), read_reply(&mut self.output))
                .await
                .context("本句翻译超时，可缩短长句后重试")??;
            if reply.is_empty() {
                return Ok(String::new());
            }
            translation.push_str(&reply);
        }
        Ok(translation.trim().to_owned())
    }
}

impl Engine {
    pub async fn translate(
        &self,
        cues: &[Cue],
        only_id: Option<&str>,
        target: Target,
        cancel: CancellationToken,
        mut publish: impl FnMut(Progress),
    ) -> Result<Report> {
        let pending = candidates(cues, only_id)?;
        let mut report = Report::default();
        let mut worker = tokio::select! {
            biased;
            _ = cancel.cancelled() => return Ok(Report { stopped: true, ..Report::default() }),
            result = Worker::start(self, target) => result?,
        };
        // Exact repeats within this task share output. Nothing is cached across projects.
        let mut seen: HashMap<&str, &str> = HashMap::new();
        for (i, cue) in pending.iter().enumerate() {
            if cancel.is_cancelled() {
                report.stopped = true;
                break;
            }
            let source = cue.text.trim();
            let result = if let Some(id) = seen.get(source) {
                report.translations[*id].clone()
            } else {
                tokio::select! {
                    biased;
                    _ = cancel.cancelled() => {
                        report.stopped = true;
                        break;
                    },
                    value = worker.translate(source) => match value {
                        Ok(value) => value,
                        Err(error) => {
                            report.error = Some(format!("本机翻译中断，可重试未完成的字幕。{error}"));
                            break;
                        },
                    },
                }
            };
            if result.is_empty() {
                report.skipped += 1;
            } else {
                seen.insert(source, &cue.id);
                report.translations.insert(cue.id.clone(), result.clone());
            }
            publish(Progress {
                done: i + 1,
                total: pending.len(),
                source: source.chars().take(180).collect(),
                translation: result.chars().take(180).collect(),
            });
        }
        // EOF lets a completed worker release the model normally. Stop an
        // unfinished generation immediately. kill_on_drop also covers startup.
        drop(worker.input);
        if report.stopped
            || report.error.is_some()
            || timeout(Duration::from_secs(2), worker.child.wait())
                .await
                .is_err()
        {
            let _ = worker.child.kill().await;
        }
        Ok(report)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{media::Tools, models::Models};

    #[test]
    fn only_explicit_single_retranslation_can_replace_an_existing_translation() {
        let mut cues = vec![
            Cue::new(0, 500, "駅はどこ？".into()),
            Cue::new(500, 900, "あの角です。".into()),
            Cue::new(900, 1200, "ありがとう。".into()),
        ];
        cues[0].translation = "车站在哪儿？".into();
        cues[1].locked = true;
        assert_eq!(candidates(&cues, None).unwrap(), vec![&cues[2]]);
        assert_eq!(
            candidates(&cues, Some(&cues[0].id)).unwrap(),
            vec![&cues[0]]
        );
        assert!(candidates(&cues, Some(&cues[1].id)).is_err());
        assert!(candidates(&cues, Some("old")).is_err());
    }

    #[test]
    fn imported_long_lines_are_bounded_and_lossless() {
        for text in [
            "朝から雨だ。駅で待つ。".repeat(800),
            "あ🍁　".repeat(501),
            "駅".repeat(2000),
        ] {
            let split = parts(&text);
            assert!(split.iter().all(|p| !p.is_empty() && p.len() <= 1024));
            assert_eq!(split.concat(), text);
        }
    }

    #[tokio::test]
    async fn validates_pipe_lengths_and_preserves_multiline_utf8() {
        let text = "  明日、\r\n\n東京に行きます。\n ";
        let mut frame = (text.len() as u32).to_le_bytes().to_vec();
        frame.extend_from_slice(text.as_bytes());
        assert_eq!(
            read_reply(&mut &frame[..]).await.unwrap(),
            "明日、\n東京に行きます。"
        );
        assert!(read_reply(&mut &u32::MAX.to_le_bytes()[..]).await.is_err());
        assert!(read_reply(&mut &frame[..6]).await.is_err());
    }

    #[tokio::test]
    async fn pre_cancel_and_missing_model_never_launch_or_download() {
        let root = tempfile::tempdir().unwrap();
        let engine = Engine {
            tools: Tools::new(root.path()),
            models: Models::new(root.path(), root.path()),
        };
        let cues = [Cue::new(0, 1000, "おはよう。".into())];
        let token = CancellationToken::new();
        token.cancel();
        let report = engine
            .translate(&cues, None, Target::Zh, token, |_| panic!())
            .await
            .unwrap();
        assert!(report.stopped && report.translations.is_empty());
        let result = engine
            .translate(
                &cues,
                None,
                Target::Zh,
                CancellationToken::new(),
                |_| panic!(),
            )
            .await;
        assert!(result.unwrap_err().to_string().contains("模型缺失"));
        assert_eq!(std::fs::read_dir(root.path()).unwrap().count(), 0);
    }
}
