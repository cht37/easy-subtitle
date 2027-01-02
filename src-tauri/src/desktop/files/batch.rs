//! Read-only staging for the batch view. A file becomes a project only at
//! the head of the queue. Recognition itself uses the same single-task IPC.
use super::{import_key, stem, Response, Studio, MEDIA, SUBS};
use anyhow::{ensure, Context};
use ez_subtitle::{
    domain::{Project, ProjectInfo, Stage},
    store::Store,
    subtitles::{self, Content, ExportOptions, Format},
};
use serde::Serialize;
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    time::SystemTime,
};
use tauri::{State, WebviewWindow};

#[derive(Serialize, Default)]
pub struct Selection {
    paths: Vec<PathBuf>,
    skipped: usize,
    folders: usize,
}

fn supported(path: &Path) -> bool {
    path.extension()
        .is_some_and(|ext| MEDIA.iter().any(|format| ext.eq_ignore_ascii_case(format)))
}

fn collect(paths: Vec<PathBuf>) -> anyhow::Result<Selection> {
    let mut selection = Selection::default();
    for path in paths {
        ensure!(path.is_absolute(), "请选择本机文件");
        if path.is_dir() {
            selection.folders += 1;
            // Do not follow directory links or include unrelated subfolders.
            let Ok(folder) = fs::read_dir(&path) else {
                selection.skipped += 1;
                continue;
            };
            for entry in folder {
                match entry {
                    Ok(file)
                        if supported(&file.path())
                            && file.file_type().is_ok_and(|t| t.is_file()) =>
                    {
                        selection.paths.push(file.path());
                    }
                    _ => selection.skipped += 1,
                }
            }
        } else if supported(&path) {
            selection.paths.push(path);
        } else {
            selection.skipped += 1;
        }
    }
    Ok(selection)
}

#[tauri::command]
pub async fn batch_paths(
    window: WebviewWindow,
    paths: Option<Vec<PathBuf>>,
) -> Response<Option<Selection>> {
    let paths = if let Some(paths) = paths {
        paths
    } else {
        let Some(folder) = rfd::AsyncFileDialog::new()
            .set_parent(&window)
            .set_title("添加此文件夹中的音视频（不含子文件夹）")
            .pick_folder()
            .await
        else {
            return Ok(None);
        };
        vec![folder.path().to_owned()]
    };
    Ok(Some(
        tokio::task::spawn_blocking(move || collect(paths)).await??,
    ))
}

// Only strip known subtitle tags. A shared prefix such as "Film.01" and
// "Film.02" must never cause another episode to be skipped.
fn subtitle_tag(tag: &str) -> bool {
    const TAGS: &[&str] = &[
        "zh", "cn", "tw", "hk", "chs", "cht", "hans", "hant", "chi", "zho", "cmn", "yue", "中文",
        "简体", "繁体", "双语", "简中", "繁中", "中英", "中日", "ja", "jp", "jpn", "en", "eng",
        "us", "gb", "ko", "kor", "de", "deu", "ger", "es", "spa", "fr", "fra", "fre", "it", "ita",
        "pt", "por", "br", "ru", "rus", "forced", "default", "sdh", "cc", "hi",
    ];
    TAGS.contains(&tag)
}

// Index the last folder once for a batch of episodes. Cache names only:
// truncating or replacing a file may not change the directory timestamp.
#[derive(Default)]
pub struct SidecarIndex {
    folder: PathBuf,
    modified: Option<SystemTime>,
    names: HashMap<String, Vec<PathBuf>>,
}

impl SidecarIndex {
    fn contains(&mut self, media: &Path) -> bool {
        let Some(folder) = media.parent() else {
            return false;
        };
        let modified = folder.metadata().and_then(|m| m.modified()).ok();
        if self.folder != folder || modified.is_none() || self.modified != modified {
            let Ok(files) = fs::read_dir(folder) else {
                return false;
            };
            self.folder = folder.to_owned();
            self.modified = modified;
            self.names.clear();
            for file in files.flatten() {
                let path = file.path();
                if !path.extension().is_some_and(|ext| {
                    SUBS.iter()
                        .copied()
                        .chain(["sub", "sup"])
                        .any(|s| ext.eq_ignore_ascii_case(s))
                }) {
                    continue;
                }
                let name = stem(&path).to_lowercase();
                let mut base = name.as_str();
                loop {
                    self.names
                        .entry(base.to_owned())
                        .or_default()
                        .push(path.clone());
                    match base.rsplit_once(['.', '-', '_']) {
                        Some((prefix, tag)) if subtitle_tag(tag) => base = prefix,
                        _ => break,
                    }
                }
            }
        }
        self.names
            .get(&stem(media).to_lowercase())
            .is_some_and(|paths| {
                paths
                    .iter()
                    .any(|path| path.metadata().is_ok_and(|m| m.is_file() && m.len() > 0))
            })
    }
}

#[derive(Serialize)]
#[serde(rename_all = "lowercase")]
enum SubtitleSource {
    Embedded,
    Sidecar,
}

#[derive(Serialize)]
pub struct Inspection {
    info: ProjectInfo,
    subtitles: Option<SubtitleSource>,
    existing: Option<ProjectInfo>,
    count: Option<i64>,
    translated: i64,
    missing: i64,
}

// A retry may refer to a fork of an edited film. Use its metadata only:
// opening an editor project here would load every cue and cancel previews.
fn previous_project(
    store: &Store,
    info: &ProjectInfo,
    previous: Option<&str>,
) -> Option<ProjectInfo> {
    let old = store.info(previous?).ok()?;
    (old.media.path == info.media.path
        && old.media.duration_ms == info.media.duration_ms
        && (old.import_key.is_none() || old.import_key == info.import_key))
        .then_some(old)
}

#[tauri::command]
pub async fn inspect_batch_file(
    studio: State<'_, Studio>,
    path: PathBuf,
    previous: Option<String>,
    previous_key: Option<String>,
) -> Response<Inspection> {
    if !path.is_absolute() || !supported(&path) {
        return Err(anyhow::anyhow!("请选择本机音视频文件").into());
    }
    if !path.is_file() {
        return Err(anyhow::anyhow!("找不到文件，请检查路径或重新添加").into());
    }
    let key = import_key(Some(&path), None)?;
    let (media, embedded) = studio.engine.tools.probe_with_subtitles(&path).await?;
    let mut info = ProjectInfo::new(stem(&path), media);
    info.import_key = Some(key);
    let subtitles = if embedded {
        Some(SubtitleSource::Embedded)
    } else {
        let index = studio.sidecars.clone();
        tokio::task::spawn_blocking(move || index.lock().unwrap().contains(&path))
            .await
            .unwrap_or(false)
            .then_some(SubtitleSource::Sidecar)
    };
    let preferred = previous
        .as_deref()
        .filter(|_| previous_key == info.import_key);
    let existing = match previous_project(&studio.store, &info, preferred) {
        Some(project) => Some(project),
        None => studio.store.imported_media(&info)?,
    };
    let (count, translated, missing) = existing
        .as_ref()
        .map(|p| studio.store.cue_counts(&p.id))
        .transpose()?
        .unwrap_or_default();
    studio
        .queued
        .lock()
        .unwrap()
        .insert(info.id.clone(), info.clone());
    Ok(Inspection {
        info,
        subtitles,
        count: existing.as_ref().map(|_| count),
        existing,
        translated,
        missing,
    })
}

#[tauri::command]
pub fn release_batch_files(studio: State<'_, Studio>, ids: Vec<String>) {
    if let Ok(mut index) = studio.sidecars.try_lock() {
        *index = SidecarIndex::default();
    }
    let mut files = studio.queued.lock().unwrap();
    for id in ids {
        files.remove(&id);
    }
}

fn attach(
    store: &Store,
    mut info: ProjectInfo,
    previous: Option<&str>,
    existing_only: bool,
) -> anyhow::Result<Project> {
    let path = info.media.path()?;
    let key = import_key(Some(path), None).context("无法读取原片，请重新添加")?;
    ensure!(
        info.import_key.as_ref() == Some(&key),
        "文件已变化，请重新检查"
    );
    if let Some(old) = previous_project(store, &info, previous) {
        return store.load(&old.id);
    }
    ensure!(!existing_only, "原稿已变化或不存在，请重新添加此文件");
    info.id = ez_subtitle::domain::id();
    info.updated_at = ez_subtitle::domain::now_ms();
    store.create(info, vec![])
}

#[tauri::command]
pub async fn batch_project(
    studio: State<'_, Studio>,
    id: String,
    previous: Option<String>,
    existing_only: Option<bool>,
) -> Response<Project> {
    let info = studio
        .queued
        .lock()
        .unwrap()
        .get(&id)
        .cloned()
        .context("请重新添加此文件")?;
    Ok(attach(
        &studio.store,
        info,
        previous.as_deref(),
        existing_only.unwrap_or_default(),
    )?)
}

#[derive(Serialize)]
pub struct ExportResult {
    id: String,
    path: Option<PathBuf>,
    error: Option<String>,
}

// Never replace existing subtitles, even if two clips in different folders
// have the same name. write_atomic also protects against concurrent creation.
fn export_one(
    store: &Store,
    id: &str,
    folder: Option<&Path>,
    temp: &Path,
    content: Content,
) -> anyhow::Result<PathBuf> {
    let project = store.load(id)?;
    ensure!(
        project.info.stage == Stage::Complete,
        "只能批量导出已完成的项目"
    );
    let source = project.info.media.path()?;
    let dir = folder
        .or_else(|| source.parent())
        .context("找不到影片目录")?;
    let text = subtitles::render(
        &project.cues,
        project.info.media.duration_ms,
        &ExportOptions {
            content,
            ..Default::default()
        },
    )?;
    let name = stem(source);
    for n in 1..=10_000 {
        let path = dir.join(if n == 1 {
            format!("{name}.srt")
        } else {
            format!("{name} ({n}).srt")
        });
        if !path.try_exists()? {
            subtitles::write_atomic(&path, Some(source), &text, Format::Srt, false, temp)?;
            return Ok(path);
        }
    }
    anyhow::bail!("同名文件过多，请更换导出目录")
}

#[tauri::command]
pub async fn export_batch(
    window: WebviewWindow,
    studio: State<'_, Studio>,
    ids: Vec<String>,
    choose_folder: bool,
    content: Option<Content>,
) -> Response<Option<Vec<ExportResult>>> {
    let content = content.unwrap_or_default();
    let folder = if choose_folder {
        let kind = match content {
            Content::Source => "原文",
            Content::Translation => "译文",
            Content::Both | Content::SourceFirst => "双语",
        };
        let Some(dir) = rfd::AsyncFileDialog::new()
            .set_parent(&window)
            .set_title(format!("批量导出{kind} SRT（同名文件自动编号）"))
            .pick_folder()
            .await
        else {
            return Ok(None);
        };
        Some(dir.path().to_owned())
    } else {
        None
    };
    let mut results = Vec::new();
    for id in ids {
        let result = export_one(&studio.store, &id, folder.as_deref(), &studio.temp, content);
        let (path, error) = match result {
            Ok(path) => {
                // A background sidecar must not change the editor's
                // "Show in folder" destination for a manual export.
                if choose_folder {
                    *studio.last_export.lock().unwrap() = Some(path.clone());
                }
                (Some(path), None)
            }
            Err(e) => (None, Some(format!("{e:#}"))),
        };
        results.push(ExportResult { id, path, error });
    }
    Ok(Some(results))
}

#[cfg(test)]
mod tests {
    use super::*;
    use ez_subtitle::domain::Cue;

    fn pending(path: PathBuf) -> ProjectInfo {
        let mut media = super::super::text_media(5000);
        media.path = Some(path.clone());
        let mut info = ProjectInfo::new(stem(&path), media);
        info.import_key = Some(import_key(Some(&path), None).unwrap());
        info
    }

    #[test]
    fn folder_skips_subfolders_and_unrelated_files() {
        let dir = tempfile::tempdir().unwrap();
        let dir = dir.path();
        fs::create_dir(dir.join("sub")).unwrap();
        for name in ["b.MKV", "a.mp3", "a.srt", "sub/other.mp4"] {
            fs::write(dir.join(name), "").unwrap();
        }
        let mut selected = collect(vec![dir.to_owned()]).unwrap();
        selected.paths.sort();
        assert_eq!(selected.paths, [dir.join("a.mp3"), dir.join("b.MKV")]);
        assert_eq!((selected.folders, selected.skipped), (1, 2));
    }

    #[test]
    fn sidecars_match_the_same_episode_with_optional_subtitle_tags() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        for name in [
            "剧集.01.SrT",
            "剧集.02.zh-CN.ass",
            "剧集.03.EN.forced.vtt",
            "剧集.04_chs.ssa",
            "剧集.05.sub",
            "剧集.06.sup",
            "剧集.07.txt",
            "剧集.08.notes.srt",
            "剧集.100.srt",
        ] {
            fs::write(root.join(name), "fixture").unwrap();
        }
        fs::create_dir(root.join("剧集.09.srt")).unwrap();
        let mut index = SidecarIndex::default();
        for episode in 1..=10 {
            let media = root.join(format!("剧集.{episode:02}.mkv"));
            assert_eq!(index.contains(&media), episode <= 6, "{media:?}");
        }
        assert!(!index.contains(&root.join("剧集.mkv")));
    }

    #[test]
    fn sidecars_must_still_exist_and_be_nonempty_in_the_media_folder() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let media = root.join("Film.mp4");
        let caption = root.join("film.srt");
        fs::create_dir(root.join("other")).unwrap();
        fs::write(&caption, "").unwrap();
        let mut index = SidecarIndex::default();
        assert!(!index.contains(&media));
        fs::write(&caption, "fixture").unwrap();
        assert!(index.contains(&media));
        assert!(!index.contains(&root.join("other/Film.mp4")));
        assert!(index.contains(&media));
        fs::write(&caption, "").unwrap();
        assert!(!index.contains(&media));
        fs::remove_file(&caption).unwrap();
        assert!(!index.contains(&media));
    }

    #[test]
    fn staging_is_read_only_and_a_changed_file_cannot_start() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("studio.db")).unwrap();
        let path = dir.path().join("片名.mp4");
        fs::write(&path, b"video").unwrap();
        let staged = pending(path.clone());
        assert!(store.imported_media(&staged).unwrap().is_none());
        assert!(store.list().unwrap().is_empty());
        assert!(attach(&store, staged.clone(), Some("missing"), true).is_err());
        assert!(store.list().unwrap().is_empty());
        let first = attach(&store, staged.clone(), None, false).unwrap();
        let found = store.imported_media(&staged).unwrap().unwrap();
        assert_eq!(first.info.id, found.id);
        assert_eq!(
            attach(&store, staged.clone(), None, false).unwrap().info.id,
            found.id
        );
        assert_eq!(
            attach(&store, staged.clone(), Some(&found.id), true)
                .unwrap()
                .info
                .id,
            found.id
        );
        fs::write(path, b"changed video").unwrap();
        assert!(attach(&store, staged, Some(&found.id), true).is_err());
        assert_eq!(store.list().unwrap().len(), 1);
    }

    #[test]
    fn export_keeps_sidecars_and_namesakes_and_requires_a_finished_project() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let store = Store::open(&root.join("studio.db")).unwrap();
        fs::write(root.join("发布.srt"), "old").unwrap();
        for (index, sub) in ["one", "two"].iter().enumerate() {
            fs::create_dir(root.join(sub)).unwrap();
            let source = root.join(sub).join("发布.mp4");
            fs::write(&source, b"video").unwrap();
            let mut info = pending(source.clone());
            info.stage = Stage::Complete;
            let ready = store
                .create(info, vec![Cue::new(0, 1000, sub.to_string())])
                .unwrap();
            assert_eq!(store.cue_counts(&ready.info.id).unwrap(), (1, 0, 1));
            let output =
                export_one(&store, &ready.info.id, Some(root), root, Content::Source).unwrap();
            assert_eq!(output, root.join(format!("发布 ({}).srt", index + 2)));
            assert!(fs::read_to_string(output).unwrap().contains(*sub));
            assert_eq!(
                export_one(&store, &ready.info.id, None, root, Content::Source).unwrap(),
                source.with_extension("srt")
            );
            assert_eq!(fs::read(source).unwrap(), b"video");
        }
        assert_eq!(fs::read_to_string(root.join("发布.srt")).unwrap(), "old");
        let unfinished = store
            .create(
                ProjectInfo::new("draft".into(), super::super::text_media(1000)),
                vec![],
            )
            .unwrap();
        assert!(export_one(&store, &unfinished.info.id, None, root, Content::Source).is_err());
    }

    #[test]
    fn translation_exports_use_current_cues_and_never_drop_an_untranslated_line() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let store = Store::open(&root.join("studio.db")).unwrap();
        let path = root.join("短片.mp4");
        fs::write(&path, b"video").unwrap();
        let mut info = pending(path);
        info.stage = Stage::Complete;
        let mut first = Cue::new(30, 700, "おはよう".into());
        first.translation = "早上好".into();
        let mut locked = Cue::new(800, 1300, "駅".into());
        locked.locked = true;
        let third = Cue::new(1800, 2500, "明日".into());
        let project = store.create(info, vec![first, locked, third]).unwrap();
        let id = &project.info.id;
        assert_eq!(store.cue_counts(id).unwrap(), (3, 1, 1));
        let export = |content| export_one(&store, id, None, root, content);
        let error = export(Content::Translation).unwrap_err();
        assert!(error.to_string().contains("第 2 句"));
        assert!(!root.join("短片.srt").exists());
        for (mode, lines) in [
            (Content::Both, "早上好\nおはよう"),
            (Content::SourceFirst, "おはよう\n早上好"),
            (Content::Source, "おはよう"),
        ] {
            let text = fs::read_to_string(export(mode).unwrap())
                .unwrap()
                .replace("\r\n", "\n");
            assert!(text.contains(&format!("00:00:00,030 --> 00:00:00,700\n{lines}\n\n")));
            assert!(text.contains("\n駅\n"));
            assert!(text.contains("\n明日\n"));
            if matches!(mode, Content::Source) {
                assert!(!text.contains("早上好"));
            }
        }
    }
}
