use crate::domain::RecognitionMode;
use anyhow::{ensure, Context, Result};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

#[derive(Serialize)]
pub struct Model {
    name: &'static str,
    url: &'static str,
    bytes: u64,
    sha256: &'static str,
}

const SMALL: Model = Model {
    name: "ggml-small.bin",
    url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-small.bin",
    bytes: 487_601_967,
    sha256: "1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b",
};
const LARGE: Model = Model {
    name: "ggml-large-v3.bin",
    url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-large-v3.bin",
    bytes: 3_095_033_483,
    sha256: "64d182b440b98d5203c4f9bd541544d84c605196c4f7b845dfa11fb23594d1e2",
};
const SILERO: Model = Model {
    name:"ggml-silero-v6.2.0.bin",
    url:"https://huggingface.co/ggml-org/whisper-vad/resolve/9ffd54a1e1ee413ddf265af9913beaf518d1639b/ggml-silero-v6.2.0.bin",
    bytes:885098,
    sha256:"2aa269b785eeb53a82983a20501ddf7c1d9c48e33ab63a41391ac6c9f7fb6987",
};
const HY_MT: Model = Model {
    name: "Hy-MT2-1.8B-Q4_K_M.gguf",
    url: "https://huggingface.co/tencent/Hy-MT2-1.8B-GGUF/resolve/6c541cd9ceb0f6ae60efb2c29fb597a498203db1/Hy-MT2-1.8B-Q4_K_M.gguf",
    bytes: 1_133_080_448,
    sha256: "dc5f44fcf1fa496ee7ad725982c0c8c553a4de00259b53af84c4b89fb0c06699",
};

/// A speech consent must never trigger a translation download or vice versa.
#[cfg_attr(feature = "agent-cli", derive(clap::ValueEnum))]
#[derive(Clone, Copy, Deserialize, Serialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum ModelGroup {
    #[default]
    Speech,
    Film,
    Translation,
}

impl ModelGroup {
    pub fn files(self) -> &'static [Model] {
        match self {
            Self::Speech => &[SILERO, SMALL],
            Self::Film => &[SILERO, LARGE],
            Self::Translation => &[HY_MT],
        }
    }
}

impl RecognitionMode {
    pub fn group(self) -> ModelGroup {
        match self {
            Self::Fast | Self::Dialogue => ModelGroup::Speech,
            Self::Film => ModelGroup::Film,
        }
    }

    fn model(self) -> &'static Model {
        match self {
            Self::Fast | Self::Dialogue => &SMALL,
            Self::Film => &LARGE,
        }
    }

    pub fn model_name(self) -> &'static str {
        self.model().name
    }
}

#[derive(Clone)]
pub struct Models {
    dir: PathBuf,
    temp: PathBuf,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelStatus {
    pub missing_bytes: u64,
    pub directory: PathBuf,
    pub model: &'static str,
}

async fn valid(path: &Path, model: &Model) -> bool {
    async fn check(path: &Path, model: &Model) -> Result<bool> {
        let mut file = tokio::fs::File::open(path).await?;
        if file.metadata().await?.len() != model.bytes {
            return Ok(false);
        }
        let mut hash = Sha256::new();
        let mut buf = vec![0; 1024 * 1024];
        loop {
            let n = file.read(&mut buf).await?;
            if n == 0 {
                break;
            }
            hash.update(&buf[..n]);
        }
        Ok(hex::encode(hash.finalize()) == model.sha256)
    }
    check(path, model).await.unwrap_or(false)
}

impl Models {
    pub fn new(dir: impl Into<PathBuf>, temp: impl Into<PathBuf>) -> Self {
        Self {
            dir: dir.into(),
            temp: temp.into(),
        }
    }

    /// b5907 receives narrow argv. Keep the job in the requested workspace
    /// even when the model directory needs Unicode support. NTFS links cost
    /// no extra model space. Cross-volume jobs use a private copy instead.
    pub(crate) fn job(&self, mode: RecognitionMode) -> Result<(tempfile::TempDir, Self)> {
        let job = tempfile::Builder::new()
            .prefix("ez-subtitle-job-")
            .tempdir_in(&self.temp)
            .with_context(|| format!("无法创建临时音频目录 {}", self.temp.display()))?;
        let mut worker = self.clone();
        if cfg!(windows) && !self.dir.as_os_str().is_ascii() {
            for model in mode.group().files() {
                // The resident worker uses wide argv. Only the VAD and legacy
                // CLI need an ASCII relative path, even across volumes.
                if mode.enhanced() && model.name != SILERO.name {
                    continue;
                }
                let source = self.dir.join(model.name);
                let local = job.path().join(model.name);
                if std::fs::hard_link(&source, &local).is_err() {
                    std::fs::copy(&source, &local)
                        .context("无法准备识别模型，请检查磁盘空间和写入权限")?;
                }
            }
            worker.dir = PathBuf::from(".");
        }
        Ok((job, worker))
    }

    pub fn whisper(&self, mode: RecognitionMode) -> PathBuf {
        self.dir.join(mode.model_name())
    }
    pub fn silero(&self) -> PathBuf {
        self.dir.join(SILERO.name)
    }
    pub fn translator(&self) -> PathBuf {
        self.dir.join(HY_MT.name)
    }
    pub async fn status(&self) -> ModelStatus {
        self.status_for(ModelGroup::Speech).await
    }
    /// On a fresh desktop profile, prefer the full model only if it has
    /// already been prepared. Never initiate a download to choose a default.
    pub async fn preferred_speech(&self) -> ModelStatus {
        let film = self.status_for(ModelGroup::Film).await;
        if film.missing_bytes == 0 {
            film
        } else {
            self.status().await
        }
    }

    pub async fn status_for(&self, group: ModelGroup) -> ModelStatus {
        let mut missing_bytes = 0;
        for model in group.files() {
            if !valid(&self.dir.join(model.name), model).await {
                missing_bytes += model.bytes
            }
        }
        ModelStatus {
            missing_bytes,
            directory: self.dir.clone(),
            model: match group {
                ModelGroup::Speech => SMALL.name,
                ModelGroup::Film => LARGE.name,
                ModelGroup::Translation => HY_MT.name,
            },
        }
    }

    /// Called only from an explicit user action. This client never receives media or transcript data.
    pub async fn download(&self, group: ModelGroup, report: impl Fn(u64, u64)) -> Result<()> {
        tokio::fs::create_dir_all(&self.dir)
            .await
            .context("无法创建模型目录")?;
        let client = reqwest::Client::builder()
            .https_only(true)
            .connect_timeout(Duration::from_secs(25))
            .read_timeout(Duration::from_secs(60))
            .build()?;
        let mut missing = Vec::new();
        for model in group.files() {
            if !valid(&self.dir.join(model.name), model).await {
                missing.push(model)
            }
        }
        let total = missing.iter().map(|model| model.bytes).sum();
        let mut received = 0;
        for model in missing {
            let path = self.dir.join(model.name);
            let mut response = client
                .get(model.url)
                .send()
                .await
                .context("无法连接模型下载站，请检查网络后重试")?
                .error_for_status()?;
            let temp = tempfile::Builder::new()
                .prefix("ez-subtitle-download-")
                .tempfile_in(&self.temp)
                .context("无法在工作区创建下载文件，请检查写入权限和可用空间")?;
            let mut output = tokio::fs::File::from_std(temp.reopen()?);
            let mut hashed = Sha256::new();
            let mut bytes = 0;
            let mut last_progress = 0;
            while let Some(chunk) = response.chunk().await? {
                bytes += chunk.len() as u64;
                ensure!(bytes <= model.bytes, "下载内容与预期模型不符");
                output
                    .write_all(&chunk)
                    .await
                    .context("模型写入失败，请检查磁盘空间")?;
                hashed.update(&chunk);
                if bytes - last_progress >= 512 * 1024 {
                    report(received + bytes, total);
                    last_progress = bytes;
                }
            }
            output.flush().await?;
            output.sync_all().await?;
            drop(output);
            ensure!(
                bytes == model.bytes && hex::encode(hashed.finalize()) == model.sha256,
                "模型校验失败，请重新下载"
            );
            crate::workspace::publish(temp, &path, true)?;
            received += bytes;
            report(received, total);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn workers_can_resolve_both_files_in_a_unicode_profile() {
        let profile = tempfile::tempdir().unwrap();
        let root = profile.path().join("模型 目录");
        std::fs::create_dir(&root).unwrap();
        let scratch = profile.path().join("临时 目录");
        std::fs::create_dir(&scratch).unwrap();
        let models = Models::new(&root, &scratch);
        let mode = RecognitionMode::Fast;
        std::fs::write(models.whisper(mode), b"whisper").unwrap();
        std::fs::write(models.silero(), b"silero").unwrap();
        let (job, worker) = models.job(mode).unwrap();
        assert_eq!(job.path().parent(), Some(scratch.as_path()));
        if cfg!(windows) {
            assert!(worker.whisper(mode).as_os_str().is_ascii());
            assert!(worker.silero().as_os_str().is_ascii());
        }
        assert_eq!(
            std::fs::read(job.path().join(worker.whisper(mode))).unwrap(),
            b"whisper"
        );
        assert_eq!(
            std::fs::read(job.path().join(worker.silero())).unwrap(),
            b"silero"
        );
        drop(job);
        assert_eq!(std::fs::read_dir(scratch).unwrap().count(), 0);
        assert_eq!(std::fs::read_dir(root).unwrap().count(), 2);
    }

    #[tokio::test]
    async fn does_not_fetch_or_accept_partial_files() {
        let dir = tempfile::tempdir().unwrap();
        let models = Models::new(dir.path(), dir.path());
        std::fs::write(models.silero(), [0; 64]).unwrap();
        assert_eq!(
            models.status().await.missing_bytes,
            SMALL.bytes + SILERO.bytes
        );
        assert!(!models.whisper(RecognitionMode::Fast).exists());
        assert_eq!(
            models
                .status_for(RecognitionMode::Film.group())
                .await
                .missing_bytes,
            LARGE.bytes + SILERO.bytes
        );
        assert!(!models.whisper(RecognitionMode::Film).exists());
        assert_eq!(
            models
                .status_for(ModelGroup::Translation)
                .await
                .missing_bytes,
            HY_MT.bytes
        );
        assert!(!models.translator().exists());
        std::fs::write(models.translator(), b"GGUF").unwrap();
        assert_eq!(
            models
                .status_for(ModelGroup::Translation)
                .await
                .missing_bytes,
            HY_MT.bytes
        );
        assert_eq!(
            models.status().await.missing_bytes,
            SMALL.bytes + SILERO.bytes
        );
    }
}
