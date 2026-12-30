//! The enhanced recognizer retains the model for one movie. A broken driver
//! can only take down the child. Retry that same piece of audio on the CPU.
use crate::media::Tools;
use anyhow::{ensure, Context, Result};
use std::{path::Path, path::PathBuf, process::Stdio, time::Duration};
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWriteExt},
    process::{Child, ChildStdin, ChildStdout},
    time::timeout,
};

async fn read_frame(reader: &mut (impl AsyncRead + Unpin), limit: usize) -> Result<Vec<u8>> {
    let size = reader.read_u32_le().await? as usize;
    ensure!(size > 0 && size <= limit, "本机识别组件返回的数据长度无效");
    let mut data = vec![0; size];
    reader.read_exact(&mut data).await?;
    Ok(data)
}

struct Worker {
    child: Child,
    input: ChildStdin,
    output: ChildStdout,
    device: String,
}

impl Worker {
    async fn start(tools: &Tools, path: &Path, gpu: bool) -> Result<Self> {
        let threads = std::thread::available_parallelism().map_or(4, |n| n.get().min(8));
        let mut child = tools
            .speech_worker()
            .arg(path)
            .arg(threads.to_string())
            .arg(if gpu { "auto" } else { "cpu" })
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .context("无法启动识别组件，请检查应用的 runtime/speech 目录")?;
        let input = child.stdin.take().context("无法发送识别音频")?;
        let mut output = child.stdout.take().context("无法接收识别结果")?;
        let reply = timeout(Duration::from_secs(120), read_frame(&mut output, 512))
            .await
            .context("加载识别模型超时")?
            .context("加载识别模型失败，请检查可用内存和本机组件")?;
        let device = std::str::from_utf8(&reply)?
            .strip_prefix("EZAS2 ")
            .context("本机识别组件版本不符")?
            .to_owned();
        Ok(Self {
            child,
            input,
            output,
            device,
        })
    }

    async fn decode(&mut self, pcm: &[u8], language: &str, prompt: &str) -> Result<Vec<u8>> {
        for bytes in [language.as_bytes(), prompt.as_bytes(), pcm] {
            self.input.write_u32_le(u32::try_from(bytes.len())?).await?;
            self.input.write_all(bytes).await?;
        }
        read_frame(&mut self.output, 4 * 1024 * 1024).await
    }
}

pub(crate) struct SpeechSession {
    model: PathBuf,
    worker: Option<Worker>,
    gpu: bool,
    retried: bool,
}

impl SpeechSession {
    pub fn new(model: PathBuf) -> Self {
        Self {
            model,
            worker: None,
            gpu: std::env::var_os("EZ_SUBTITLE_CPU_ONLY").as_deref() != Some("1".as_ref()),
            retried: false,
        }
    }

    pub fn device(&self) -> Option<String> {
        let device = &self.worker.as_ref()?.device;
        Some(match device.as_str() {
            "CPU" if self.retried => "CPU · 显卡处理失败，已重试".into(),
            #[cfg(target_os = "macos")]
            "CPU" if self.gpu => "CPU · Metal 不可用或可用内存不足".into(),
            #[cfg(not(target_os = "macos"))]
            "CPU" if self.gpu => "CPU · 无可用独显或显存不足".into(),
            _ => device.clone(),
        })
    }

    async fn attempt(
        &mut self,
        tools: &Tools,
        pcm: &[u8],
        language: &str,
        prompt: &str,
    ) -> Result<Vec<u8>> {
        if self.worker.is_none() {
            self.worker = Some(Worker::start(tools, &self.model, self.gpu).await?);
        }
        let worker = self.worker.as_mut().unwrap();
        timeout(
            Duration::from_secs(300),
            worker.decode(pcm, language, prompt),
        )
        .await
        .context("本段识别超时")?
        .context("本机识别中断，请检查可用内存或改用基础识别")
    }

    pub async fn decode(
        &mut self,
        tools: &Tools,
        pcm: &[u8],
        language: &str,
        prompt: &str,
    ) -> Result<Vec<u8>> {
        let first = self.attempt(tools, pcm, language, prompt).await;
        if first.is_ok() || !self.gpu || self.worker.as_ref().is_some_and(|w| w.device == "CPU") {
            return first;
        }
        if let Some(mut worker) = self.worker.take() {
            let _ = worker.child.kill().await;
        }
        self.gpu = false;
        self.retried = true;
        self.attempt(tools, pcm, language, prompt).await
    }

    pub async fn finish(&mut self) {
        if let Some(mut worker) = self.worker.take() {
            drop(worker.input);
            if timeout(Duration::from_secs(3), worker.child.wait())
                .await
                .is_err()
            {
                let _ = worker.child.kill().await;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn accepts_exact_frames_and_rejects_partial_or_oversized_results() {
        let mut data = &b"\x03\0\0\0abc\x02\0\0\0xy"[..];
        assert_eq!(read_frame(&mut data, 3).await.unwrap(), b"abc");
        assert_eq!(read_frame(&mut data, 2).await.unwrap(), b"xy");
        for mut frame in [&b"\x01\0\0\0"[..], b"\x00\0\0\0", b"\xff\xff\xff\xff"] {
            assert!(read_frame(&mut frame, 20).await.is_err());
        }
    }
}
