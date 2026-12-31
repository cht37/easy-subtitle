use crate::{fail, Failure, Result};
use ez_subtitle::{
    domain::{Cue, Media, RecognitionMode, Stage},
    engine::Engine,
    media::Tools,
    models::{ModelGroup, ModelStatus, Models},
    translation::Target,
    workspace::Workspace,
};
use serde_json::{json, Value};
use std::{
    env,
    future::Future,
    io::Write,
    path::{self, Path, PathBuf},
};
use tokio_util::sync::CancellationToken;

const MEDIA: &[&str] = &["ffprobe", "ffmpeg"];
const VAD: &str = "whisper-vad-speech-segments";
const FAST: &str = "whisper-cli";
const SPEECH: &str = "speech/ez-speech-worker";
const TRANSLATION: &str = "translation/ez-translate-worker";

fn runtime_dir() -> std::io::Result<PathBuf> {
    if let Some(dir) = env::var_os("EZ_RUNTIME_DIR") {
        return path::absolute(dir);
    }
    let exe = env::current_exe()?;
    let bin = exe.parent().expect("executable directory");
    if cfg!(target_os = "macos") && bin.ends_with("Contents/MacOS") {
        return Ok(bin.parent().unwrap().join("Resources/runtime"));
    }
    let adjacent = bin.join("runtime");
    if adjacent.is_dir() || cfg!(feature = "desktop") {
        return Ok(adjacent);
    }
    // A standalone Cargo build does not copy Tauri resources to target/.
    Ok(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("runtime"))
}

pub struct Runtime {
    dir: PathBuf,
    engine: Engine,
    cancel: CancellationToken,
    progress: bool,
}

impl Runtime {
    pub fn new(workspace: &Workspace, progress: bool, cancel: CancellationToken) -> Result<Self> {
        let dir = runtime_dir().map_err(|e| fail("runtime_missing", e))?;
        let engine = Engine {
            tools: Tools::new(&dir),
            models: Models::new(&workspace.models, &workspace.temp),
        };
        Ok(Self {
            dir,
            engine,
            cancel,
            progress,
        })
    }

    fn report(&self, event: Value) {
        if self.progress {
            let _ = writeln!(std::io::stderr().lock(), "{event}");
        }
    }

    /// Short tasks can be dropped immediately. Inference gets the token
    /// directly so the engine can reap the worker and remove scratch audio.
    pub async fn interruptible<T>(&self, task: impl Future<Output = Result<T>>) -> Result<T> {
        tokio::select! {
            biased;
            _ = self.cancel.cancelled() => Err(crate::cancelled()),
            result = task => result,
        }
    }

    fn missing(&self, names: &[&str]) -> Vec<PathBuf> {
        names
            .iter()
            .map(|name| self.dir.join(format!("{name}{}", env::consts::EXE_SUFFIX)))
            .filter(|path| !path.is_file())
            .collect()
    }

    fn require(&self, names: &[&str]) -> Result<()> {
        let missing = self.missing(names);
        if !missing.is_empty() {
            return Err(fail(
                "runtime_missing",
                "缺少运行组件，请检查安装目录或运行 npm run runtime",
            )
            .details(json!({"missing":missing})));
        }
        Ok(())
    }

    pub async fn doctor(&self, workspace: &Workspace) -> Result<Value> {
        let mut groups = vec![];
        for group in [
            ModelGroup::Speech,
            ModelGroup::Film,
            ModelGroup::Translation,
        ] {
            let status = self.engine.models.status_for(group).await;
            groups.push(json!({"group":group, "ready":status.missing_bytes == 0,
                "missingBytes":status.missing_bytes, "files":group.files()}));
        }
        let mut missing = self.missing(MEDIA);
        missing.extend(self.missing(&[VAD, FAST, SPEECH, TRANSLATION]));
        Ok(json!({
            "version": env!("CARGO_PKG_VERSION"),
            "runtimeDir":self.dir, "missingTools":missing, "dataDir":workspace.data,
            "modelDir":workspace.models, "tempDir":workspace.temp, "models":groups
        }))
    }

    pub async fn download(&self, group: ModelGroup) -> Result<Value> {
        self.engine
            .models
            .download(group, |done, total| {
                self.report(json!({"stage":"downloading","receivedBytes":done,"totalBytes":total}));
            })
            .await
            .map_err(|e| fail("download_failed", e))?;
        let status = self.engine.models.status_for(group).await;
        if status.missing_bytes > 0 {
            return Err(missing_model(group, status));
        }
        Ok(json!({"group":group,"status":status}))
    }

    pub async fn probe(&self, path: &Path) -> Result<Media> {
        self.require(MEDIA)?;
        self.interruptible(async {
            self.engine
                .tools
                .probe(path)
                .await
                .map_err(|e| fail("probe_failed", e))
        })
        .await
    }

    async fn require_model(&self, group: ModelGroup) -> Result<()> {
        let status = self.engine.models.status_for(group).await;
        if status.missing_bytes > 0 {
            return Err(missing_model(group, status));
        }
        Ok(())
    }

    pub async fn transcribe(
        &self,
        source: &Path,
        track: Option<u32>,
        language: &str,
        mode: RecognitionMode,
        translate: bool,
    ) -> Result<(Vec<Cue>, u64, Value)> {
        let media = self.probe(source).await?;
        let track = match (track, media.tracks.as_slice()) {
            (_, []) => return Err(fail("no_audio", "影片没有音轨")),
            (Some(index), _) => index,
            (None, [one]) => one.index,
            (None, _) => {
                return Err(fail("track_required", "多音轨影片需要指定 --track")
                    .details(json!({"tracks":media.tracks})))
            }
        };
        media
            .check_track(track)
            .map_err(|e| fail("invalid_track", e).details(json!({"tracks":media.tracks})))?;
        self.require(&[VAD, if mode.enhanced() { SPEECH } else { FAST }])?;
        self.interruptible(self.require_model(mode.group())).await?;
        if translate {
            // Fail before an expensive ASR job if the second step isn't ready.
            self.require(&[TRANSLATION])?;
            self.interruptible(self.require_model(ModelGroup::Translation))
                .await?;
        }
        let mut cues = vec![];
        let mut device = None;
        let mut languages = vec![];
        let stage = self
            .engine
            .transcribe(
                &media,
                track,
                language,
                mode,
                self.cancel.clone(),
                |batch| {
                    if let Some(name) = batch.device {
                        device = Some(name);
                    }
                    if let Some(lang) = batch.language {
                        if !languages.contains(&lang) {
                            languages.push(lang);
                        }
                    }
                    cues.extend(batch.cues);
                    self.report(json!({
                        "stage":batch.stage, "processedMs":batch.processed_ms,
                        "durationMs":media.duration_ms, "cueCount":cues.len(), "device":device,
                    }));
                    Ok(())
                },
            )
            .await
            .map_err(|e| fail("transcription_failed", e))?;
        match stage {
            Stage::Complete => Ok((
                cues,
                media.duration_ms,
                json!({
                    "media":source, "durationMs":media.duration_ms, "track":track,
                    "language":language, "detectedLanguages":languages, "mode":mode,
                    "model":mode.model_name(), "device":device,
                }),
            )),
            Stage::Silent => Err(fail("silent", "未检测到可识别的人声")),
            Stage::Cancelled => Err(crate::cancelled()),
            _ => Err(fail("transcription_failed", "转写未完成")),
        }
    }

    pub async fn translate(
        &self,
        cues: &mut [Cue],
        target: Target,
        data: &mut Value,
    ) -> Result<()> {
        data["target"] = json!(target);
        data["translatedCount"] = json!(0);
        if !cues
            .iter()
            .any(|cue| !cue.locked && cue.translation.trim().is_empty())
        {
            return Ok(());
        }
        self.require(&[TRANSLATION])?;
        let result = self
            .engine
            .translate(cues, None, target, self.cancel.clone(), |progress| {
                self.report(
                    json!({"stage":"translating","done":progress.done,"total":progress.total}),
                );
            })
            .await;
        let mut report = match result {
            Ok(report) => report,
            Err(error) => {
                // The worker already verified the model on startup. Only
                // diagnose missing weights when startup failed.
                self.interruptible(self.require_model(ModelGroup::Translation))
                    .await?;
                return Err(fail("translation_failed", error));
            }
        };
        if report.stopped {
            return Err(crate::cancelled());
        }
        if let Some(error) = report.error {
            return Err(fail("translation_failed", error));
        }
        if report.skipped > 0 {
            return Err(fail(
                "translation_failed",
                format!("有 {} 句未返回译文", report.skipped),
            ));
        }
        data["translatedCount"] = json!(report.translations.len());
        for cue in cues {
            if let Some(text) = report.translations.remove(&cue.id) {
                cue.translation = text;
            }
        }
        Ok(())
    }
}

fn missing_model(group: ModelGroup, status: ModelStatus) -> Failure {
    fail(
        "model_missing",
        "模型缺失或校验失败，请用 doctor 检查后单独授权下载",
    )
    .details(json!({"group":group,"status":status}))
}
