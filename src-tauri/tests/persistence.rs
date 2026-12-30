use ez_subtitle::{
    domain::{AudioTrack, Batch, Cue, Edit, Media, ProjectInfo, RecognitionMode, Segment, Stage},
    store::Store,
};
use std::path::Path;

fn new_draft() -> ProjectInfo {
    ProjectInfo::new(
        "中文 影片".into(),
        Media {
            path: Some("some.mp4".into()),
            sample: None,
            duration_ms: 12_000,
            width: 640,
            height: 360,
            video_codec: Some("h264".into()),
            tracks: vec![AudioTrack {
                index: 2,
                codec: "aac".into(),
                language: Some("zh".into()),
                title: None,
                channels: 2,
                channel_layout: None,
                is_default: true,
            }],
        },
    )
}

fn pending(db: &Store) -> String {
    let info = new_draft();
    let id = info.id.clone();
    db.create(info, vec![]).unwrap();
    db.start(&id, "current", 2, "auto".into(), RecognitionMode::Fast)
        .unwrap();
    id
}

#[test]
fn older_drafts_keep_their_track_and_original_recognizer() {
    let mut legacy = serde_json::to_value(new_draft()).unwrap();
    let info = legacy.as_object_mut().unwrap();
    assert!(info.remove("recognitionMode").is_some());
    info.remove("recognitionDevice");
    info["media"]["tracks"][0]
        .as_object_mut()
        .unwrap()
        .remove("channelLayout");
    let project: ProjectInfo = serde_json::from_value(legacy).unwrap();
    assert_eq!(project.recognition_mode, RecognitionMode::Fast);
    assert!(project.recognition_device.is_none());
    assert_eq!(project.media.tracks[0].index, 2);
    assert!(project.media.tracks[0].channel_layout.is_none());
}

#[test]
fn keeps_mixed_language_and_records_cpu_failover() {
    let dir = tempfile::tempdir().unwrap();
    let db = Store::open(&dir.path().join("film.sqlite")).unwrap();
    let id = db.create(new_draft(), vec![]).unwrap().info.id;
    db.start(&id, "film", 2, "multi".into(), RecognitionMode::Film)
        .unwrap();
    for (at, language, device, expected) in [
        (100, "ja", Some("Vulkan"), "ja"),
        (2300, "zh", Some("CPU"), "multi"),
        (4800, "ja", None, "multi"),
    ] {
        let mut next = batch(at, language);
        next.language = Some(language.into());
        next.device = device.map(String::from);
        db.append(&id, "film", next).unwrap();
        assert_eq!(
            db.info(&id).unwrap().detected_language.as_deref(),
            Some(expected)
        );
    }
    let info = db.info(&id).unwrap();
    assert_eq!(info.recognition_mode, RecognitionMode::Film);
    assert_eq!(info.recognition_device.as_deref(), Some("CPU"));
}

fn batch(start: u64, text: &str) -> Batch {
    let mut b = Batch::progress(Stage::Composing, start + 1100);
    let source = format!("s-{start}");
    b.segments.push(Segment {
        id: source.clone(),
        start_ms: start,
        end_ms: start + 1100,
        text: text.into(),
        tokens: vec![],
    });
    let mut cue = Cue::new(start, start + 1100, text.into());
    cue.source_ids.push(source);
    b.cues.push(cue);
    b
}

#[test]
fn stable_batch_cancellation_and_restart() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("本机 项目.sqlite");
    let db = Store::open(&path).unwrap();
    let id = pending(&db);
    assert!(db.append(&id, "old", batch(0, "过期")).is_err());
    let original = db.append(&id, "current", batch(300, "红色")).unwrap();
    let mut changed = original.cues[0].clone();
    changed.text = "蓝色".into();
    changed.end_ms = 1720;
    let edited = db
        .edit(
            &id,
            Edit {
                revision: 0,
                remove_ids: vec![changed.id.clone()],
                insert: vec![changed],
            },
        )
        .unwrap();
    assert!(edited.cues[0].edited);
    let skipped = db.append(&id, "current", batch(1500, "覆盖")).unwrap();
    assert!(skipped.cues.is_empty());
    db.append(&id, "current", batch(2600, "另一句")).unwrap();
    db.finish(&id, "current", Stage::Cancelled, None).unwrap();
    assert!(db.append(&id, "current", batch(7000, "迟到")).is_err());
    drop(db);
    let db = Store::open(&path).unwrap();
    let after = db.load(&id).unwrap();
    assert_eq!(after.info.stage, Stage::Cancelled);
    assert_eq!(after.cues.len(), 2);
    assert_eq!(after.cues[0].text, "蓝色");
    assert_eq!(after.cues[0].end_ms, 1720);
    assert_eq!(after.cues[0].source_ids, ["s-300"]);
    let conn = rusqlite::Connection::open(&path).unwrap();
    let raw: String = conn
        .query_row(
            "SELECT json_extract(payload,'$.text') FROM segments WHERE id='s-300'",
            [],
            |q| q.get(0),
        )
        .unwrap();
    assert_eq!(raw, "红色");
    assert!(db
        .start(&id, "some", 2, "zh".into(), RecognitionMode::Film)
        .is_err());
    db.remove(&id).unwrap();
    assert!(db.list().unwrap().is_empty());
}

#[test]
fn interrupted_job_recovers_last_commit() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("recover.sqlite");
    let db = Store::open(&path).unwrap();
    let id = pending(&db);
    db.append(&id, "current", batch(2900, "停在这里")).unwrap();
    drop(db);
    let db = Store::open(&path).unwrap();
    let project = db.load(&id).unwrap();
    assert_eq!(project.info.stage, Stage::Failed);
    assert_eq!(project.info.processed_ms, 4000);
    assert_eq!(project.cues[0].text, "停在这里");
    db.start(&id, "restart", 2, "en".into(), RecognitionMode::Fast)
        .unwrap();
    assert!(db.load(&id).unwrap().cues.is_empty());
    assert_eq!(db.draft("current").unwrap().cues, project.cues);
}

#[test]
fn retry_is_atomic_and_preserves_history_without_duplicate_projects() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("重试.sqlite");
    let db = Store::open(&path).unwrap();
    let id = pending(&db);
    let mut first = batch(100, "旧稿");
    first.language = Some("ja".into());
    first.device = Some("CPU".into());
    let previous = db.append(&id, "current", first).unwrap().cues;
    db.finish(&id, "current", Stage::Cancelled, None).unwrap();

    // The duplicate job ID fails after archiving and clearing the old cues.
    // The transaction must roll all of that back.
    assert!(db
        .start(&id, "current", 2, "en".into(), RecognitionMode::Fast)
        .is_err());
    assert_eq!(db.load(&id).unwrap().cues, previous);
    assert!(db.list().unwrap()[0].drafts.is_empty());
    assert_eq!(db.info(&id).unwrap().stage, Stage::Cancelled);

    let retry = db
        .start(&id, "retry", 2, "en".into(), RecognitionMode::Film)
        .unwrap();
    assert_eq!(retry.processed_ms, 0);
    assert!(retry.detected_language.is_none());
    assert_eq!(retry.recognition_mode, RecognitionMode::Film);
    assert!(retry.recognition_device.is_none());
    assert!(db.append(&id, "current", batch(2200, "过期")).is_err());
    assert!(db.finish(&id, "current", Stage::Cancelled, None).is_err());
    assert!(db.load(&id).unwrap().cues.is_empty());
    db.append(&id, "retry", batch(200, "新稿")).unwrap();
    db.finish(&id, "retry", Stage::Complete, None).unwrap();
    assert!(db
        .start(&id, "again", 2, "ja".into(), RecognitionMode::Fast)
        .is_err());
    drop(db);

    let db = Store::open(&path).unwrap();
    let list = db.list().unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].info.id, id);
    assert_eq!(list[0].info.language, "en");
    assert_eq!(list[0].info.recognition_mode, RecognitionMode::Film);
    assert_eq!(list[0].drafts.len(), 1);
    assert_eq!(list[0].drafts[0].recognition_mode, RecognitionMode::Fast);
    assert_eq!(list[0].drafts[0].recognition_device.as_deref(), Some("CPU"));
    assert_eq!(list[0].drafts[0].detected_language.as_deref(), Some("ja"));
    assert_eq!(db.draft("current").unwrap().cues, previous);
    let result = db.load(&id).unwrap();
    assert_eq!(result.cues.len(), 1);
    assert_eq!(result.cues[0].text, "新稿");
    let conn = rusqlite::Connection::open(&path).unwrap();
    let count = |table: &str| -> i64 {
        conn.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))
            .unwrap()
    };
    assert_eq!(count("projects"), 1);
    assert_eq!(count("jobs"), 2);
    assert_eq!(count("recognition_drafts"), 1);
    db.remove(&id).unwrap();
    for table in ["projects", "cues", "recognition_drafts", "jobs", "segments"] {
        assert_eq!(count(table), 0);
    }
}

#[test]
fn empty_failed_or_silent_retries_keep_one_project_and_no_empty_snapshots() {
    let db = Store::open(Path::new(":memory:")).unwrap();
    let id = pending(&db);
    db.finish(&id, "current", Stage::Silent, Some("无声".into()))
        .unwrap();
    let next = db
        .start(&id, "second", 2, "ja".into(), RecognitionMode::Fast)
        .unwrap();
    assert!(next.error.is_none());
    assert_eq!(next.processed_ms, 0);
    db.finish(&id, "second", Stage::Failed, Some("中断".into()))
        .unwrap();
    db.start(&id, "third", 2, "en".into(), RecognitionMode::Fast)
        .unwrap();
    let recent = db.list().unwrap();
    assert_eq!(recent.len(), 1);
    assert!(recent[0].drafts.is_empty());
}

#[test]
fn old_cancelled_projects_are_accessible_beside_the_newer_result() {
    let db = Store::open(Path::new(":memory:")).unwrap();
    let id = pending(&db);
    let old = db.append(&id, "current", batch(100, "初稿")).unwrap();
    db.finish(&id, "current", Stage::Cancelled, None).unwrap();
    // Old releases used a separate project for each attempt.
    let next = db.create(new_draft(), vec![]).unwrap().info.id;
    db.start(&next, "second", 2, "en".into(), RecognitionMode::Fast)
        .unwrap();
    db.append(&next, "second", batch(200, "新稿")).unwrap();
    db.finish(&next, "second", Stage::Complete, None).unwrap();
    let recent = db.list().unwrap();
    assert_eq!(recent.len(), 1);
    assert_eq!(recent[0].info.id, next);
    assert_eq!(recent[0].drafts[0].id, id);
    assert_eq!(db.draft("current").unwrap().cues, old.cues);
    assert_eq!(db.load(&id).unwrap().cues, old.cues);
    let mut reimport = new_draft();
    reimport.import_key = Some("same-video".into());
    assert_eq!(db.create(reimport, vec![]).unwrap().info.id, next);
    assert_eq!(db.list().unwrap().len(), 1);

    let mut cue = old.cues[0].clone();
    cue.text = "保留手改".into();
    db.edit(
        &id,
        Edit {
            revision: 0,
            remove_ids: vec![cue.id.clone()],
            insert: vec![cue],
        },
    )
    .unwrap();
    assert!(db.draft("current").is_err());
    assert_eq!(db.list().unwrap().len(), 2);
    assert!(db
        .start(&id, "third", 2, "zh".into(), RecognitionMode::Fast)
        .is_err());
}

#[test]
fn separate_media_tracks_and_completed_projects_keep_their_own_entries() {
    let db = Store::open(Path::new(":memory:")).unwrap();
    let id = pending(&db);
    db.finish(&id, "current", Stage::Cancelled, None).unwrap();
    for (i, (path, track)) in [("other/some.mp4", 2), ("some.mp4", 3), ("some.mp4", 3)]
        .into_iter()
        .enumerate()
    {
        let mut info = new_draft();
        info.media.path = Some(path.into());
        info.media.tracks[0].index = track;
        let project = db.create(info, vec![]).unwrap().info.id;
        let job = format!("track-{i}");
        db.start(&project, &job, track, "ja".into(), RecognitionMode::Fast)
            .unwrap();
        db.finish(&project, &job, Stage::Complete, None).unwrap();
    }
    assert_eq!(db.list().unwrap().len(), 4);
}

#[test]
fn repeated_file_imports_reopen_edits_but_different_inputs_are_separate() {
    let db = Store::open(Path::new(":memory:")).unwrap();
    let create = |key: &str, text: &str| {
        let mut info = new_draft();
        info.import_key = Some(key.into());
        let mut cues = vec![];
        if !text.is_empty() {
            info.stage = Stage::Complete;
            cues.push(Cue::new(10, 500, text.into()));
        }
        db.create(info, cues).unwrap()
    };
    let video = create("video", "");
    assert_eq!(video.info.id, create("video", "").info.id);
    let pair = create("video+srt", "字幕");
    let mut cue = pair.cues[0].clone();
    cue.text = "已校对".into();
    db.edit(
        &pair.info.id,
        Edit {
            revision: 0,
            remove_ids: vec![cue.id.clone()],
            insert: vec![cue],
        },
    )
    .unwrap();
    let saved = create("video+srt", "字幕");
    assert_eq!(pair.info.id, saved.info.id);
    assert_eq!(saved.cues[0].text, "已校对");
    assert_ne!(saved.info.id, create("video+changed-srt", "新文件").info.id);
    assert_ne!(video.info.id, create("changed-video", "").info.id);
    assert_eq!(db.list().unwrap().len(), 4);
}

#[test]
fn stale_overlapping_or_locked_edit_does_not_mutate_the_draft() {
    let db = Store::open(Path::new(":memory:")).unwrap();
    let id = pending(&db);
    let mut cue = db
        .append(&id, "current", batch(100, "Keep me"))
        .unwrap()
        .cues
        .remove(0);
    let edit = |revision: u64, c: &Cue| Edit {
        revision,
        remove_ids: vec![c.id.clone()],
        insert: vec![c.clone()],
    };
    assert!(db.edit(&id, edit(1, &cue)).is_err());
    db.append(&id, "current", batch(1700, "Next")).unwrap();
    cue.end_ms = 1710;
    assert!(db.edit(&id, edit(0, &cue)).is_err());
    assert_eq!(db.load(&id).unwrap().cues[0].end_ms, 1200);
    cue.end_ms = 1700;
    cue.locked = true;
    db.edit(&id, edit(0, &cue)).unwrap();
    cue.text = "changed".into();
    assert!(db.edit(&id, edit(1, &cue)).is_err());
    cue.locked = false;
    assert!(db.edit(&id, edit(1, &cue)).is_err());
    cue.text = "Keep me".into();
    assert!(db.edit(&id, edit(1, &cue)).is_ok());
}

#[test]
fn split_and_join_keep_provenance_and_order_after_restart() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("sessions.sqlite");
    let store = Store::open(&path).unwrap();
    let id = pending(&store);
    let mut a = store
        .append(&id, "current", batch(100, "红色气球"))
        .unwrap()
        .cues
        .remove(0);
    let b = store
        .append(&id, "current", batch(1800, "起飞了。"))
        .unwrap()
        .cues
        .remove(0);
    store.finish(&id, "current", Stage::Complete, None).unwrap();
    let original = a.id.clone();
    let mut second = a.clone();
    second.id = "right".to_owned();
    second.start_ms = 600;
    second.text = "气球".to_owned();
    a.end_ms = 600;
    a.text = "红色".to_owned();
    let split = store
        .edit(
            &id,
            Edit {
                revision: 0,
                remove_ids: vec![a.id.clone()],
                insert: vec![second.clone(), a.clone()],
            },
        )
        .unwrap();
    assert_eq!(split.cues[0].id, original);
    assert_eq!(split.cues[1].source_ids, ["s-100"]);
    let mut joined = second.clone();
    joined.end_ms = b.end_ms;
    joined.text.push_str(&b.text);
    joined.source_ids.extend(b.source_ids);
    store
        .edit(
            &id,
            Edit {
                revision: 1,
                remove_ids: vec![second.id, b.id],
                insert: vec![joined],
            },
        )
        .unwrap();
    drop(store);
    let saved = Store::open(&path).unwrap().load(&id).unwrap();
    assert_eq!(saved.info.revision, 2);
    assert_eq!(saved.cues[0].id, original);
    assert_eq!(saved.cues[1].id, "right");
    assert_eq!(saved.cues[1].source_ids, ["s-100", "s-1800"]);
    assert_eq!(saved.cues[1].text, "气球起飞了。");
    assert_eq!(saved.cues[1].version, 3);
}
