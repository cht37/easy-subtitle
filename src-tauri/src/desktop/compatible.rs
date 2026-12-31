//! A user-requested WebKit playback copy. Only the current editor owns a
//! copy. Switching projects releases it without cancelling recognition.
use super::{Response, Studio, Task};
use anyhow::{ensure, Context};
use ez_subtitle::{
    domain::Media,
    media::{run, seconds, Tools},
};
use std::{
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::State;
use tokio_util::sync::CancellationToken;

#[derive(Default)]
pub(super) struct PreviewSlot(Mutex<Option<(Task, tempfile::TempPath)>>);

impl PreviewSlot {
    fn release(&self, id: &str) {
        let mut current = self.0.lock().unwrap();
        if current.as_ref().is_some_and(|(task, _)| task.id == id) {
            if let Some((task, _file)) = current.take() {
                task.cancel.cancel();
            }
        }
    }
}

async fn encode(tools: &Tools, media: &Media, path: &Path) -> anyhow::Result<()> {
    let input = media.path()?;
    ensure!(input.is_file(), "找不到原片，请检查文件位置");
    let mut cmd = tools.ffmpeg();
    cmd.args(["-copyts", "-start_at_zero", "-i"]).arg(input);
    if media.video_codec.is_some() {
        // No attached artwork. Keep the presentation timestamps, limit
        // scratch space, and let VideoToolbox use hardware when available.
        cmd.args([
            "-map", "0:V:0",
            "-vf", "scale=w='min(1280,iw)':h='min(720,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
            "-c:v", "h264_videotoolbox", "-pix_fmt", "yuv420p",
            "-allow_sw", "1", "-b:v", "2500k", "-fps_mode:v", "vfr",
        ]);
    }
    // The existing separate audio player handles subsequent track changes.
    if let Some(track) = media.default_track() {
        cmd.args([
            "-map",
            &format!("0:{track}"),
            "-af",
            "aresample=async=1:first_pts=0",
            "-ac",
            "2",
            "-c:a",
            "aac",
            "-b:a",
            "128k",
        ]);
    }
    cmd.args([
        "-t",
        &seconds(media.duration_ms),
        "-map_metadata",
        "-1",
        "-map_chapters",
        "-1",
        "-movflags",
        "+faststart",
        "-y",
    ])
    .arg(path);
    run(&mut cmd, "无法生成兼容预览，请检查原片和可用空间").await?;
    Ok(())
}

#[tauri::command]
pub(super) async fn compatible_preview(
    studio: State<'_, Studio>,
    slot: State<'_, PreviewSlot>,
    project_id: String,
    job_id: String,
) -> Response<PathBuf> {
    uuid::Uuid::parse_str(&job_id)?;
    let media = studio.store.info(&project_id)?.media;
    let file = tempfile::Builder::new()
        .prefix("preview-")
        .suffix(if media.video_codec.is_some() {
            ".mp4"
        } else {
            ".m4a"
        })
        .tempfile_in(&studio.preview)
        .context("无法写入临时预览")?
        .into_temp_path();
    let path = file.to_path_buf();
    let cancel = CancellationToken::new();
    let task = Task {
        id: job_id.clone(),
        cancel: cancel.clone(),
        ..Default::default()
    };
    if let Some((previous, _file)) = slot.0.lock().unwrap().replace((task, file)) {
        previous.cancel.cancel();
    }
    let result = studio
        .preview_task(async {
            tokio::select! {
                biased;
                _ = cancel.cancelled() => Err(anyhow::anyhow!("已取消兼容预览").into()),
                result = encode(&studio.engine.tools, &media, &path) => Ok(result?),
            }
        })
        .await;
    if result.is_err() {
        slot.release(&job_id);
    }
    result.map(|_| path)
}

#[tauri::command]
pub(super) fn release_preview(slot: State<'_, PreviewSlot>, job_id: String) {
    slot.release(&job_id);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_late_cancel_cannot_unlink_the_next_projects_preview() {
        let file = tempfile::NamedTempFile::new().unwrap().into_temp_path();
        let path = file.to_path_buf();
        let cancel = CancellationToken::new();
        let task = Task {
            id: "current".into(),
            cancel: cancel.clone(),
            ..Default::default()
        };
        let slot = PreviewSlot(Mutex::new(Some((task, file))));
        slot.release("previous");
        assert!(path.exists() && !cancel.is_cancelled());
        slot.release("current");
        assert!(!path.exists() && cancel.is_cancelled());
    }
}
