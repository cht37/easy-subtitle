use super::{Response, Studio};
use anyhow::{anyhow, Context};
use ez_subtitle::{
    domain::id,
    media::{run, seconds},
};
use std::{path::PathBuf, process::Stdio};
use tauri::State;
use tokio::io::AsyncReadExt;

#[tauri::command]
pub async fn audition(
    studio: State<'_, Studio>,
    project_id: String,
    track: u32,
    at_ms: u64,
) -> Response<PathBuf> {
    studio
        .preview_task(async {
            let media = studio.preview_info(&project_id)?.media;
            let path = studio.preview.join(format!("listen-{}.wav", id()));
            studio
                .engine
                .tools
                .audition(&media, track, at_ms, &path)
                .await?;
            Ok(path)
        })
        .await
}

#[tauri::command]
pub async fn playback_audio(
    studio: State<'_, Studio>,
    project_id: String,
    track: u32,
) -> Response<PathBuf> {
    studio
        .preview_task(async {
            let info = studio.store.info(&project_id)?;
            info.media.check_track(track)?;
            let path = studio.preview.join(format!("{}-{track}.m4a", info.id));
            if path.is_file() {
                return Ok(path);
            }
            let mut cmd = studio.engine.tools.ffmpeg();
            let temp = tempfile::Builder::new()
                .suffix(".m4a")
                .tempfile_in(&studio.preview)?;
            cmd.args(["-copyts", "-start_at_zero", "-i"])
                .arg(info.media.path()?)
                .args([
                    "-map",
                    &format!("0:{track}"),
                    "-vn",
                    "-af",
                    "aresample=async=1:first_pts=0",
                    "-ac",
                    "2",
                    "-c:a",
                    "aac",
                    "-b:a",
                    "128k",
                    "-y",
                ])
                .arg(temp.path());
            run(&mut cmd, "所选音轨无法用于预览").await?;
            temp.persist(&path)?;
            Ok(path)
        })
        .await
}

/// Thumbnails are created only for requested viewport positions. The frontend
/// receives a scoped filename, never full frames or video bytes over IPC.
#[tauri::command]
pub async fn thumbnail(
    studio: State<'_, Studio>,
    project_id: String,
    at_ms: u64,
) -> Response<PathBuf> {
    studio
        .preview_task(async {
            let _permit = studio.thumbnails.acquire().await?;
            let info = studio.preview_info(&project_id)?;
            let at = at_ms.min(info.media.duration_ms.saturating_sub(100));
            let path = studio.preview.join(format!("{}-{at}.jpg", info.id));
            if path.is_file() {
                return Ok(path);
            }
            let mut cmd = studio.engine.tools.ffmpeg();
            cmd.args(["-ss", &seconds(at), "-i"])
                .arg(info.media.path()?)
                .args([
                    "-an",
                    "-frames:v",
                    "1",
                    "-vf",
                    "scale=192:108:force_original_aspect_ratio=increase,crop=192:108",
                    "-q:v",
                    "4",
                    "-threads",
                    "1",
                    "-update",
                    "1",
                    "-y",
                ])
                .arg(&path);
            run(&mut cmd, "暂时无法显示缩略图").await?;
            if !path.is_file() {
                return Err(anyhow!("此处没有画面").into());
            }
            Ok(path)
        })
        .await
}

/// One amplitude per 25 ms, with bounded PCM memory even on long movies.
#[tauri::command]
pub async fn waveform(
    studio: State<'_, Studio>,
    project_id: String,
    track: u32,
) -> Response<tauri::ipc::Response> {
    studio
        .preview_task(async {
            let info = studio.store.info(&project_id)?;
            let mut child = studio
                .engine
                .tools
                .decode(&info.media, track)?
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .spawn()
                .context("无法生成波形")?;
            let mut stdout = child.stdout.take().unwrap();
            let mut bytes = vec![0u8; 64_000];
            let mut result = vec![];
            loop {
                let mut n = 0;
                while n < bytes.len() {
                    let read = stdout.read(&mut bytes[n..]).await?;
                    if read == 0 {
                        break;
                    }
                    n += read;
                }
                for bin in bytes[..n].chunks(800) {
                    let peak = bin
                        .as_chunks::<2>()
                        .0
                        .iter()
                        .map(|s| i16::from_le_bytes([s[0], s[1]]).unsigned_abs())
                        .max()
                        .unwrap_or(0);
                    result.push((peak / 128).min(255) as u8);
                }
                if n < bytes.len() {
                    break;
                }
            }
            if !child.wait().await?.success() {
                return Err(anyhow!("无法解码音轨波形").into());
            }
            Ok(tauri::ipc::Response::new(result))
        })
        .await
}
