pub mod batch;

use super::{Response, Studio};
use anyhow::{anyhow, ensure, Context};
use ez_subtitle::{
    domain::{Cue, Media, Project, ProjectInfo, Stage},
    subtitles::{self, ExportOptions},
};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, State, WebviewWindow};

const MEDIA: &[&str] = &[
    "mp4", "m4v", "mov", "mkv", "avi", "webm", "mp3", "wav", "m4a", "aac", "ogg", "flac",
];
const SUBS: &[&str] = &["srt", "vtt", "ass", "ssa"];

#[tauri::command]
pub async fn pick_files(window: WebviewWindow, batch: Option<bool>) -> Response<Vec<PathBuf>> {
    let dialog = rfd::AsyncFileDialog::new().set_parent(&window);
    let dialog = if batch.unwrap_or(false) {
        dialog
            .set_title("添加音视频到批量识别")
            .add_filter("音视频", MEDIA)
    } else {
        dialog
            .set_title("导入影片或已有字幕")
            .add_filter("影片与字幕", &[MEDIA, SUBS].concat())
            .add_filter("音视频", MEDIA)
            .add_filter("字幕", SUBS)
    };
    let files = dialog.pick_files().await.unwrap_or_default();
    Ok(files.into_iter().map(|f| f.path().to_owned()).collect())
}

fn text_media(duration_ms: u64) -> Media {
    Media {
        path: None,
        sample: None,
        duration_ms,
        video_codec: None,
        width: 0,
        height: 0,
        tracks: vec![],
    }
}

fn pair(paths: Vec<PathBuf>) -> anyhow::Result<(Option<PathBuf>, Option<PathBuf>)> {
    ensure!(
        !paths.is_empty() && paths.len() <= 2,
        "一次请导入一部影片，可同时选择同名字幕"
    );
    let (mut video, mut subtitle) = (None, None);
    for path in paths {
        ensure!(
            path.is_absolute() && path.is_file(),
            "找不到文件，请重新选择"
        );
        let ext = path
            .extension()
            .unwrap_or_default()
            .to_string_lossy()
            .to_ascii_lowercase();
        let slot = if MEDIA.contains(&ext.as_str()) {
            &mut video
        } else if SUBS.contains(&ext.as_str()) {
            &mut subtitle
        } else {
            return Err(anyhow!("不支持此格式，请选择音视频或 SRT、VTT、ASS 字幕"));
        };
        ensure!(slot.is_none(), "一次请导入一部影片，可同时选择同名字幕");
        *slot = Some(path);
    }
    if let (Some(a), Some(b)) = (&video, &subtitle) {
        ensure!(
            stem(a).eq_ignore_ascii_case(&stem(b)),
            "影片和字幕的文件名不同，请选择同名文件或分别导入"
        );
    }
    Ok((video, subtitle))
}

fn stem(path: &Path) -> String {
    path.file_stem()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned()
}

// The picker and drag/drop can deliver the same selection in either order.
// Include file metadata so a replacement at the same path can be imported.
fn import_key(video: Option<&Path>, subtitle: Option<&Path>) -> anyhow::Result<String> {
    let identify = |path: &Path| -> std::io::Result<_> {
        let metadata = path.metadata()?;
        Ok((
            path.canonicalize()?,
            metadata.len(),
            metadata
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()),
        ))
    };
    let identity = serde_json::to_vec(&(
        video.map(identify).transpose()?,
        subtitle.map(identify).transpose()?,
    ))?;
    Ok(hex::encode(Sha256::digest(identity)))
}

#[tauri::command]
pub async fn import_files(
    app: AppHandle,
    studio: State<'_, Studio>,
    paths: Vec<PathBuf>,
) -> Response<Project> {
    let (file, subtitle) = pair(paths)?;
    let key = import_key(file.as_deref(), subtitle.as_deref())?;
    studio.stop_previews();
    let name = stem(file.as_ref().or(subtitle.as_ref()).unwrap());
    let cues = if let Some(path) = subtitle {
        if path.metadata()?.len() > 16 * 1024 * 1024 {
            return Err(anyhow!("字幕文件超过 16 MiB，请检查文件内容").into());
        }
        let s = tokio::fs::read_to_string(&path)
            .await
            .context("无法读取字幕，请先保存为 UTF-8 编码")?;
        subtitles::parse(&s)?
    } else {
        vec![]
    };
    let media = if let Some(path) = file {
        let media = studio.engine.tools.probe(&path).await?;
        app.asset_protocol_scope().allow_file(path)?;
        media
    } else {
        text_media(cues.last().context("没有有效的字幕")?.end_ms)
    };
    let mut info = ProjectInfo::new(name, media);
    info.import_key = Some(key);
    if !cues.is_empty() {
        info.stage = Stage::Complete;
        info.processed_ms = info.media.duration_ms;
    } else if info.media.tracks.is_empty() {
        info.stage = Stage::Failed;
        info.error = Some("影片没有音轨，无法从声音生成字幕".into());
    }
    Ok(studio.store.create(info, cues)?)
}

#[tauri::command]
pub async fn sample_project(studio: State<'_, Studio>, name: String) -> Response<Project> {
    let (title, srt) = match name.as_str() {
        "color" => (
            "光影练习 · 风的形状",
            include_str!("../../../assets/color.srt"),
        ),
        "iceland" => ("冰岛南岸", include_str!("../../../assets/iceland.srt")),
        _ => return Err(anyhow!("找不到这部样片").into()),
    };
    let mut cues = subtitles::parse(srt)?;
    for cue in &mut cues {
        if let Some((translation, original)) = cue.text.split_once('\n') {
            cue.translation = translation.to_owned();
            cue.text = original.to_owned();
        }
    }
    let mut media = text_media(38000);
    media.sample = Some(name);
    media.width = 1440;
    media.height = 810;
    media.video_codec = Some("h264".into());
    let mut info = ProjectInfo::new(title.into(), media);
    info.stage = Stage::Complete;
    info.processed_ms = 38000;
    info.detected_language = Some("en".into());
    Ok(studio.store.create(info, cues)?)
}

#[tauri::command]
pub async fn text_project(
    studio: State<'_, Studio>,
    name: String,
    text: String,
) -> Response<Project> {
    let cues = if text.contains("-->") || text.contains("Dialogue:") {
        subtitles::parse(&text)?
    } else {
        text.lines()
            .map(str::trim)
            .filter(|l| !l.is_empty())
            .enumerate()
            .map(|(i, l)| {
                let start = 3000 * i as u64;
                Cue::new(start, start + 3000, l.into())
            })
            .collect::<Vec<_>>()
    };
    let mut info = ProjectInfo::new(name, text_media(cues.last().map_or(60_000, |c| c.end_ms)));
    info.stage = Stage::Complete;
    info.processed_ms = info.media.duration_ms;
    Ok(studio.store.create(info, cues)?)
}

fn snapshot(
    studio: &Studio,
    id: &str,
    revision: u64,
    options: &ExportOptions,
) -> anyhow::Result<(String, ProjectInfo)> {
    let draft = studio.store.load(id)?;
    ensure!(
        revision == draft.info.revision,
        "字幕已变更，请重新打开导出预览"
    );
    ensure!(
        !draft.info.stage.active(),
        "请等待出稿结束，或先取消任务再导出已完成的部分"
    );
    let content = subtitles::render(&draft.cues, draft.info.media.duration_ms, options)?;
    Ok((content, draft.info))
}

#[tauri::command]
pub async fn preview_export(
    studio: State<'_, Studio>,
    project_id: String,
    revision: u64,
    options: ExportOptions,
) -> Response<String> {
    Ok(snapshot(&studio, &project_id, revision, &options)?.0)
}

#[tauri::command]
pub async fn save_export(
    window: WebviewWindow,
    studio: State<'_, Studio>,
    project_id: String,
    revision: u64,
    options: ExportOptions,
    name: String,
) -> Response<Option<PathBuf>> {
    if name.trim().is_empty() || name.contains(['\\', '/', ':', '*', '?', '"', '<', '>', '|', '\0'])
    {
        return Err(anyhow!("文件名为空或含有无效字符").into());
    }
    let (content, info) = snapshot(&studio, &project_id, revision, &options)?;
    let ext = options.format.extension();
    let mut dialog = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .set_title("导出字幕")
        .set_file_name(format!("{}.{ext}", name.trim()))
        .add_filter(ext.to_ascii_uppercase(), &[ext]);
    if let Some(dir) = info.media.path.as_deref().and_then(Path::parent) {
        dialog = dialog.set_directory(dir);
    }
    // The native save panel confirms overwrite for the exact path
    // returned by the dialog. Never change the extension after confirmation.
    let Some(file) = dialog.save_file().await else {
        return Ok(None);
    };
    let path = file.path().to_owned();
    let replace = path.exists();
    subtitles::write_atomic(
        &path,
        info.media.path.as_deref(),
        &content,
        options.format,
        replace,
        &studio.temp,
    )?;
    *studio.last_export.lock().unwrap() = Some(path.clone());
    Ok(Some(path))
}

#[tauri::command]
pub async fn reveal_export(studio: State<'_, Studio>) -> Response<()> {
    let path = studio
        .last_export
        .lock()
        .unwrap()
        .clone()
        .context("请先保存字幕")?;
    #[cfg(windows)]
    std::process::Command::new("explorer.exe")
        .arg("/select,")
        .arg(&path)
        .spawn()
        .context("无法打开所在文件夹")?;
    #[cfg(target_os = "macos")]
    {
        let status = tokio::process::Command::new("/usr/bin/open")
            .arg("-R")
            .arg(&path)
            .status()
            .await
            .context("无法打开访达")?;
        if !status.success() {
            return Err(anyhow!("无法在访达中显示文件，请检查字幕是否仍在原位置").into());
        }
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    let _ = path;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn import_identity_matches_the_whole_selection_and_changes_with_the_source() {
        let dir = tempfile::tempdir().unwrap();
        let video = dir.path().join("试片.mp4");
        let sub = dir.path().join("试片.srt");
        let other = dir.path().join("other").join("试片.mp4");
        std::fs::create_dir(other.parent().unwrap()).unwrap();
        for path in [&video, &sub, &other] {
            std::fs::write(path, b"fixture").unwrap();
        }
        let key = |paths| {
            let (film, captions) = pair(paths).unwrap();
            import_key(film.as_deref(), captions.as_deref()).unwrap()
        };
        let both = key(vec![video.clone(), sub.clone()]);
        assert_eq!(both, key(vec![sub.clone(), video.clone()]));
        assert_ne!(both, key(vec![sub.clone()]));
        let alone = key(vec![video.clone()]);
        assert_ne!(both, alone);
        assert_ne!(alone, key(vec![other]));
        std::fs::write(&sub, b"replacement").unwrap();
        assert_ne!(both, key(vec![video.clone(), sub]));
        assert_eq!(alone, key(vec![video.clone()]));
        std::fs::write(&video, b"new source").unwrap();
        assert_ne!(alone, key(vec![video]));
    }

    #[test]
    fn import_only_pairs_explicitly_selected_matching_files() {
        let dir = tempfile::tempdir().unwrap();
        let create = |name: &str| {
            let path = dir.path().join(name);
            std::fs::write(&path, b"fixture").unwrap();
            path
        };
        let film = create("第一集 片名.MP4");
        let sub = create("第一集 片名.SrT");
        let other = create("第二集.mp4");
        // The presence of a sidecar on disk must not bypass real recognition.
        assert_eq!(
            pair(vec![film.clone()]).unwrap(),
            (Some(film.clone()), None)
        );
        assert_eq!(pair(vec![sub.clone()]).unwrap(), (None, Some(sub.clone())));
        assert_eq!(
            pair(vec![sub.clone(), film.clone()]).unwrap(),
            (Some(film.clone()), Some(sub.clone()))
        );
        assert!(pair(vec![other.clone(), sub.clone()]).is_err());
        assert!(pair(vec![film.clone(), other.clone()]).is_err());
        assert!(pair(vec![film, sub, other]).is_err());
        assert!(pair(vec![create("字幕.exe")]).is_err());
        assert!(pair(vec![]).is_err());
    }
}
