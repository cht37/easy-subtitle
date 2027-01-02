#[cfg(target_os = "macos")]
mod compatible;
mod files;
#[cfg(target_os = "macos")]
mod macos;
mod preview;

use anyhow::{anyhow, Context};
use ez_subtitle::{
    domain::{Edit, Project, ProjectInfo, RecognitionMode, Stage},
    engine::Engine,
    media::Tools,
    models::{ModelGroup, ModelStatus, Models},
    store::{RecentProject, Store},
    subtitles,
    translation::{Progress, Report, Target},
    workspace::Workspace,
};
use serde::Serialize;
use std::{
    collections::HashMap,
    fs,
    path::PathBuf,
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::{ipc::Channel, Manager, State};
use tokio_util::sync::CancellationToken;

#[derive(Debug, Serialize)]
#[serde(transparent)]
struct Message(String);
impl<E: Into<anyhow::Error>> From<E> for Message {
    fn from(error: E) -> Self {
        Self(format!("{:#}", error.into()))
    }
}
type Response<T> = Result<T, Message>;

#[derive(Default)]
struct Task {
    id: String,
    cancel: CancellationToken,
    saving_translation: bool,
    closing: bool,
}

struct Studio {
    store: Store,
    engine: Engine,
    temp: PathBuf,
    task: Mutex<Option<Task>>,
    preview: PathBuf,
    preview_dir: Mutex<Option<tempfile::TempDir>>,
    preview_cancel: Mutex<CancellationToken>,
    thumbnails: tokio::sync::Semaphore,
    // Files in the queue can be auditioned before creating a saved project.
    queued: Mutex<HashMap<String, ProjectInfo>>,
    sidecars: Arc<Mutex<files::batch::SidecarIndex>>,
    last_export: Mutex<Option<PathBuf>>,
    _lock: fs::File,
}

impl Studio {
    fn new(app: &tauri::App, workspace: Workspace) -> anyhow::Result<Self> {
        let Workspace { data, models, temp } = workspace;
        let lock = fs::File::options()
            .create(true)
            .write(true)
            .truncate(false)
            .open(data.join("studio.lock"))?;
        lock.try_lock().context("本机工作区已在其他窗口打开")?;
        let runtime = if cfg!(debug_assertions) {
            PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("runtime")
        } else {
            app.path().resource_dir()?.join("runtime")
        };
        let preview = tempfile::Builder::new()
            .prefix("ez-subtitle-preview-")
            .tempdir_in(&temp)
            .with_context(|| format!("无法写入预览目录 {}", temp.display()))?;
        app.asset_protocol_scope()
            .allow_directory(preview.path(), false)?;
        Ok(Self {
            store: Store::open(&data.join("studio.sqlite3"))?,
            engine: Engine {
                tools: Tools::new(runtime),
                models: Models::new(models, &temp),
            },
            temp,
            task: Mutex::new(None),
            preview: preview.path().to_path_buf(),
            preview_dir: Mutex::new(Some(preview)),
            preview_cancel: Mutex::new(CancellationToken::new()),
            thumbnails: tokio::sync::Semaphore::new(2),
            queued: Mutex::new(HashMap::new()),
            sidecars: Default::default(),
            last_export: Mutex::new(None),
            _lock: lock,
        })
    }

    fn begin(&self, id: &str) -> Response<CancellationToken> {
        let mut guard = self.task.lock().unwrap();
        if guard.is_some() {
            return Err(anyhow!("已有任务正在运行，请先取消或等待完成").into());
        }
        let cancel = CancellationToken::new();
        *guard = Some(Task {
            id: id.into(),
            cancel: cancel.clone(),
            ..Default::default()
        });
        Ok(cancel)
    }

    fn stop(&self, id: Option<&str>) -> bool {
        let mut guard = self.task.lock().unwrap();
        if let Some(task) = guard.as_mut() {
            if id.is_none_or(|wanted| task.id == wanted) {
                task.closing |= id.is_none();
                task.cancel.cancel();
                return true;
            }
        }
        false
    }
    fn stop_previews(&self) {
        std::mem::take(&mut *self.preview_cancel.lock().unwrap()).cancel();
    }
    async fn wait_for_stop(&self) {
        for _ in 0..60 {
            if self.task.lock().unwrap().is_none() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }
    fn preview_info(&self, id: &str) -> anyhow::Result<ProjectInfo> {
        if let Some(info) = self.queued.lock().unwrap().get(id).cloned() {
            return Ok(info);
        }
        self.store.info(id)
    }
    async fn preview_task<T>(
        &self,
        work: impl std::future::Future<Output = Response<T>>,
    ) -> Response<T> {
        let token = self.preview_cancel.lock().unwrap().clone();
        tokio::select! {
            _=token.cancelled()=>Err(anyhow!("预览任务已停止").into()),
            result=work=>result,
        }
    }
}

#[tauri::command]
async fn model_status(
    studio: State<'_, Studio>,
    group: Option<ModelGroup>,
    prefer_film: Option<bool>,
) -> Response<ModelStatus> {
    let models = &studio.engine.models;
    if prefer_film == Some(true) && matches!(group, None | Some(ModelGroup::Speech)) {
        return Ok(models.preferred_speech().await);
    }
    Ok(models.status_for(group.unwrap_or_default()).await)
}

#[tauri::command]
async fn prepare_models(
    studio: State<'_, Studio>,
    group: Option<ModelGroup>,
    on_progress: Channel<(u64, u64)>,
) -> Response<bool> {
    let cancel = studio.begin("models")?;
    let result = tokio::select! {
        _=cancel.cancelled()=>Ok(false),
        res=studio.engine.models.download(group.unwrap_or_default(),|bytes,total|{let _=on_progress.send((bytes,total));})=>res.map(|_|true),
    };
    studio.task.lock().unwrap().take();
    Ok(result?)
}

#[tauri::command]
async fn transcribe(
    studio: State<'_, Studio>,
    project_id: String,
    job_id: String,
    track: u32,
    language: String,
    mode: Option<RecognitionMode>,
    on_batch: Channel<Project>,
) -> Response<Project> {
    uuid::Uuid::parse_str(&job_id)?;
    let cancel = studio.begin(&job_id)?;
    let result = async {
        let mode = mode.unwrap_or_default();
        let info = studio
            .store
            .start(&project_id, &job_id, track, language, mode)?;
        let _ = on_batch.send(Project {
            info: info.clone(),
            cues: vec![],
        });
        let event = |batch| {
            if cancel.is_cancelled() {
                return Ok(());
            }
            let delta = studio.store.append(&project_id, &job_id, batch)?;
            let _ = on_batch.send(delta);
            Ok(())
        };
        let result = studio
            .engine
            .transcribe(
                &info.media,
                track,
                &info.language,
                mode,
                cancel.clone(),
                event,
            )
            .await;
        let (stage, error) = match result {
            Ok(_) if cancel.is_cancelled() => (Stage::Cancelled, None),
            Ok(Stage::Silent) => (Stage::Silent, Some("未检测到可识别的人声".to_owned())),
            Ok(stage) => (stage, None),
            Err(e) => (Stage::Failed, Some(format!("{e:#}"))),
        };
        studio.store.finish(&project_id, &job_id, stage, error)?;
        studio.store.load(&project_id)
    }
    .await;
    studio.task.lock().unwrap().take();
    Ok(result?)
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct TranslationRequest {
    target: Target,
    only_id: Option<String>,
    batch: bool,
}

#[tauri::command]
async fn translate(
    studio: State<'_, Studio>,
    project_id: String,
    revision: u64,
    job_id: String,
    request: TranslationRequest,
    on_progress: Channel<Progress>,
) -> Response<Report> {
    uuid::Uuid::parse_str(&job_id)?;
    let cancel = studio.begin(&job_id)?;
    let result = async {
        let project = studio.store.load(&project_id)?;
        anyhow::ensure!(!project.info.stage.active(), "请等待识别完成后再翻译");
        anyhow::ensure!(
            project.info.revision == revision,
            "稿件已更新，请重新打开再翻译"
        );
        studio
            .engine
            .translate(
                &project.cues,
                request.only_id.as_deref(),
                request.target,
                cancel,
                |event| {
                    let _ = on_progress.send(event);
                },
            )
            .await
    }
    .await;
    // A batch still has to localize Chinese variants and commit its partial
    // report. Keep the window alive through that save on Close / Cmd+Q.
    let mut task = studio.task.lock().unwrap();
    if request.batch && result.is_ok() {
        if let Some(current) = task.as_mut() {
            current.saving_translation = true;
        }
    } else {
        task.take();
    }
    Ok(result?)
}

#[tauri::command]
fn finish_batch_translation(studio: State<'_, Studio>, job_id: String) -> bool {
    let mut task = studio.task.lock().unwrap();
    if task
        .as_ref()
        .is_some_and(|t| t.saving_translation && t.id == job_id)
    {
        return task.take().is_some_and(|t| t.closing);
    }
    false
}

#[tauri::command]
fn cancel_task(studio: State<'_, Studio>, id: String) -> bool {
    studio.stop(Some(&id))
}

#[tauri::command]
async fn save_edit(studio: State<'_, Studio>, project_id: String, edit: Edit) -> Response<Project> {
    Ok(studio.store.edit(&project_id, edit)?)
}

#[tauri::command]
async fn list_projects(studio: State<'_, Studio>) -> Response<Vec<RecentProject>> {
    Ok(studio.store.list()?)
}

#[tauri::command]
async fn preview_draft(studio: State<'_, Studio>, job_id: String) -> Response<String> {
    let draft = studio.store.draft(&job_id)?;
    if draft.cues.is_empty() {
        return Ok(String::new());
    }
    Ok(subtitles::render(
        &draft.cues,
        draft.info.media.duration_ms,
        &Default::default(),
    )?)
}

#[tauri::command]
async fn load_project(
    app: tauri::AppHandle,
    studio: State<'_, Studio>,
    id: String,
) -> Response<Project> {
    studio.stop_previews();
    let project = studio.store.load(&id)?;
    if let Some(path) = &project.info.media.path {
        if path.is_file() {
            app.asset_protocol_scope().allow_file(path)?;
        }
    }
    Ok(project)
}

#[tauri::command]
async fn remove_project(studio: State<'_, Studio>, id: String) -> Response<()> {
    Ok(studio.store.remove(&id)?)
}

#[tauri::command]
async fn fork_project(studio: State<'_, Studio>, id: String) -> Response<Project> {
    let info = studio.store.load(&id)?.info;
    if info.stage.active() {
        return Err(anyhow!("请先取消当前识别").into());
    }
    let mut next = ProjectInfo::new(info.name, info.media);
    next.track = info.track;
    next.language = info.language;
    next.recognition_mode = info.recognition_mode;
    Ok(studio.store.create(next, vec![])?)
}

fn startup_error(error: anyhow::Error) {
    rfd::MessageDialog::new()
        .set_title("无法打开 EZ Subtitle")
        .set_description(format!("{error:#}"))
        .set_level(rfd::MessageLevel::Error)
        .show();
}

pub fn run() {
    let workspace = match Workspace::open() {
        Ok(ws) => ws,
        Err(error) => return startup_error(error),
    };
    #[cfg(windows)]
    workspace.configure_process();
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder
        .manage(compatible::PreviewSlot::default())
        .manage(macos::FinderRequests::default())
        .menu(macos::menu)
        .on_menu_event(|app, event| {
            use tauri::Emitter;
            if let Some(action) = event.id().as_ref().strip_prefix("studio-") {
                let _ = app.emit_to("main", "studio-menu", action);
            }
        });
    builder
        .setup(move |app| {
            match Studio::new(app, workspace) {
                Ok(studio) => {
                    app.manage(studio);
                }
                Err(error) => {
                    startup_error(error);
                    app.handle().exit(1);
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            model_status,
            prepare_models,
            transcribe,
            translate,
            finish_batch_translation,
            cancel_task,
            save_edit,
            list_projects,
            preview_draft,
            load_project,
            remove_project,
            fork_project,
            #[cfg(target_os = "macos")]
            macos::take_finder_requests,
            #[cfg(target_os = "macos")]
            compatible::compatible_preview,
            #[cfg(target_os = "macos")]
            compatible::release_preview,
            files::pick_files,
            files::import_files,
            files::batch::batch_paths,
            files::batch::inspect_batch_file,
            files::batch::release_batch_files,
            files::batch::batch_project,
            files::batch::export_batch,
            files::sample_project,
            files::text_project,
            files::preview_export,
            files::save_export,
            files::reveal_export,
            preview::audition,
            preview::playback_audio,
            preview::thumbnail,
            preview::waveform,
        ])
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if let Some(studio) = window.try_state::<Studio>() {
                    studio.stop_previews();
                    if studio.stop(None) {
                        api.prevent_close();
                        let window = window.clone();
                        tauri::async_runtime::spawn(async move {
                            window.state::<Studio>().wait_for_stop().await;
                            let _ = window.destroy();
                        });
                    }
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("无法启动 EZ Subtitle")
        .run(|app, event| {
            #[cfg(target_os = "macos")]
            match &event {
                tauri::RunEvent::Opened { urls } => macos::opened(app, urls),
                // Cmd+Q can bypass WindowEvent::CloseRequested.
                tauri::RunEvent::ExitRequested {
                    code: None, api, ..
                } => {
                    if let Some(studio) = app.try_state::<Studio>() {
                        studio.stop_previews();
                        if studio.stop(None) {
                            api.prevent_exit();
                            let app = app.clone();
                            tauri::async_runtime::spawn(async move {
                                app.state::<Studio>().wait_for_stop().await;
                                app.exit(0);
                            });
                        }
                    }
                }
                _ => {}
            }
            // The Windows event loop can exit without dropping State.
            if matches!(event, tauri::RunEvent::Exit) {
                if let Some(studio) = app.try_state::<Studio>() {
                    if let Some(dir) = studio.preview_dir.lock().unwrap().take() {
                        let _ = dir.close();
                    }
                }
            }
        });
}
