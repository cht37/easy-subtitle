//! SQLite is authoritative. Keep inference out of transactions; commit a
//! stable batch and its provenance together, then notify the webview.
use crate::{
    domain::{now_ms, Batch, Cue, Edit, Project, ProjectInfo, RecognitionMode, Stage},
    subtitles::validate,
};
use anyhow::{ensure, Context, Result};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use std::{
    collections::{HashMap, HashSet},
    path::Path,
    sync::Mutex,
};

pub struct Store(Mutex<Connection>);

#[derive(Serialize)]
pub struct RecentProject {
    #[serde(flatten)]
    pub info: ProjectInfo,
    pub drafts: Vec<ProjectInfo>,
}

fn read_info(db: &Connection, id: &str) -> Result<ProjectInfo> {
    let json: String = db
        .query_row("SELECT info FROM projects WHERE id=?1", [id], |row| {
            row.get(0)
        })
        .context("找不到此项目")?;
    Ok(serde_json::from_str(&json)?)
}

fn save_info(db: &Connection, info: &ProjectInfo) -> Result<()> {
    db.execute(
        "INSERT INTO projects(id,info,updated) VALUES(?1,?2,?3)
        ON CONFLICT(id) DO UPDATE SET info=excluded.info,updated=excluded.updated",
        params![
            info.id,
            serde_json::to_string(info)?,
            i64::try_from(info.updated_at)?
        ],
    )?;
    if let Some(job) = &info.job_id {
        db.execute(
            "UPDATE jobs SET stage=?1, processed_ms=?2, error=?3 WHERE id=?4",
            params![
                serde_json::to_value(info.stage)?.as_str(),
                i64::try_from(info.processed_ms)?,
                info.error,
                job
            ],
        )?;
    }
    Ok(())
}

fn read_cues(db: &Connection, project: &str) -> Result<Vec<Cue>> {
    let mut query =
        db.prepare_cached("SELECT payload FROM cues WHERE project=?1 ORDER BY start_ms")?;
    let rows = query.query_map([project], |row| row.get::<_, String>(0))?;
    rows.map(|row| Ok(serde_json::from_str(&row?)?)).collect()
}

fn insert_cues(db: &Connection, project: &str, cues: &[Cue]) -> Result<()> {
    let mut insert = db.prepare_cached(
        "INSERT INTO cues(project,id,start_ms,end_ms,payload) VALUES(?1,?2,?3,?4,?5)",
    )?;
    for cue in cues {
        insert.execute(params![
            project,
            cue.id,
            i64::try_from(cue.start_ms)?,
            i64::try_from(cue.end_ms)?,
            serde_json::to_string(cue)?
        ])?;
    }
    Ok(())
}

fn current(db: &Connection, project: &str, job: &str) -> Result<ProjectInfo> {
    let info = read_info(db, project)?;
    ensure!(
        info.job_id.as_deref() == Some(job) && info.stage.active(),
        "任务已结束，已忽略过期的识别结果"
    );
    Ok(info)
}

impl Store {
    /// Read a consistent desktop snapshot without initialization, migrations
    /// or the recovery pass that would mark a running job as interrupted.
    pub fn snapshot(path: &Path) -> Result<Self> {
        let db = Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
            .context("无法只读打开本机项目数据库")?;
        // The transaction ends when this short-lived connection is dropped.
        db.execute_batch("BEGIN DEFERRED")?;
        Ok(Self(Mutex::new(db)))
    }

    pub fn open(path: &Path) -> Result<Self> {
        let mut db = Connection::open(path).context("打不开本机项目数据库")?;
        db.execute_batch("PRAGMA foreign_keys=ON;
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS projects(
                id TEXT PRIMARY KEY,info TEXT NOT NULL,updated INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS jobs(
                id TEXT PRIMARY KEY,project TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                engine TEXT NOT NULL,model TEXT NOT NULL,track INTEGER NOT NULL,language TEXT NOT NULL,
                stage TEXT NOT NULL,processed_ms INTEGER NOT NULL,error TEXT
            );
            CREATE TABLE IF NOT EXISTS segments(
                id TEXT PRIMARY KEY,job TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,payload TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS recognition_drafts(
                job TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,
                info TEXT NOT NULL,cues TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS cues(
                project TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,id TEXT NOT NULL,
                start_ms INTEGER NOT NULL,end_ms INTEGER NOT NULL,payload TEXT NOT NULL,
                PRIMARY KEY(project,id),CHECK(start_ms>=0 AND end_ms>start_ms)
            );
            CREATE INDEX IF NOT EXISTS by_time ON cues(project,start_ms);")?;
        let tx = db.transaction()?;
        let active:Vec<String>=tx.prepare("SELECT id FROM projects WHERE json_extract(info,'$.stage') IN ('reading','recognizing','composing')")?
            .query_map([],|r|r.get(0))?.collect::<rusqlite::Result<_>>()?;
        for id in active {
            let mut info = read_info(&tx, &id)?;
            info.stage = Stage::Failed;
            info.error = Some("上次任务被中断，已保留出稿内容。可重新识别。".into());
            save_info(&tx, &info)?;
        }
        tx.commit()?;
        Ok(Self(Mutex::new(db)))
    }

    fn db(&self) -> Result<std::sync::MutexGuard<'_, Connection>> {
        self.0
            .lock()
            .map_err(|_| anyhow::anyhow!("项目数据库不可用，请重新启动"))
    }

    pub fn list(&self) -> Result<Vec<RecentProject>> {
        let db = self.db()?;
        // Only fetch metadata here. Even a long draft is read lazily on request.
        let mut history: HashMap<String, Vec<ProjectInfo>> = HashMap::new();
        let mut archived = db.prepare("SELECT info FROM recognition_drafts ORDER BY rowid DESC")?;
        for row in archived.query_map([], |r| r.get::<_, String>(0))? {
            let info: ProjectInfo = serde_json::from_str(&row?)?;
            history.entry(info.id.clone()).or_default().push(info);
        }
        let mut q = db.prepare("SELECT info FROM projects ORDER BY updated DESC, rowid DESC")?;
        let rows = q.query_map([], |r| r.get::<_, String>(0))?;
        let mut recent: Vec<RecentProject> = Vec::new();
        let mut newer = HashMap::new();
        for row in rows {
            let info: ProjectInfo = serde_json::from_str(&row?)?;
            let drafts = history.remove(&info.id).unwrap_or_default();
            // Old builds forked even an untouched, cancelled attempt. Keep the
            // original rows intact and link only earlier attempts on the same track.
            if let (Some(path), Some(_), None) = (&info.media.path, &info.job_id, &info.import_key)
            {
                let key = (path.clone(), info.media.duration_ms, info.track);
                if info.can_retry() {
                    if let Some(&i) = newer.get(&key) {
                        let parent: &mut RecentProject = &mut recent[i];
                        parent.drafts.push(info);
                        parent.drafts.extend(drafts);
                        continue;
                    }
                }
                newer.insert(key, recent.len());
            }
            recent.push(RecentProject { info, drafts });
        }
        for project in &mut recent {
            project
                .drafts
                .sort_by_key(|p| std::cmp::Reverse(p.updated_at));
        }
        Ok(recent)
    }

    pub fn draft(&self, job: &str) -> Result<Project> {
        let db = self.db()?;
        let saved = db
            .query_row(
                "SELECT info,cues FROM recognition_drafts WHERE job=?1",
                [job],
                |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
            )
            .optional()?;
        if let Some((info, cues)) = saved {
            return Ok(Project {
                info: serde_json::from_str(&info)?,
                cues: serde_json::from_str(&cues)?,
            });
        }
        // Older releases stored the unfinished attempt as a separate project.
        let id: String =
            db.query_row("SELECT project FROM jobs WHERE id=?1", [job], |r| r.get(0))?;
        let info = read_info(&db, &id)?;
        ensure!(
            info.can_retry() && info.job_id.as_deref() == Some(job),
            "历史稿已变更，请重新打开项目列表"
        );
        Ok(Project {
            info,
            cues: read_cues(&db, &id)?,
        })
    }

    pub fn load(&self, id: &str) -> Result<Project> {
        let db = self.db()?;
        Ok(Project {
            info: read_info(&db, id)?,
            cues: read_cues(&db, id)?,
        })
    }

    pub fn info(&self, id: &str) -> Result<ProjectInfo> {
        read_info(&*self.db()?, id)
    }

    /// Total, already translated, and eligible for translation. Queue inspection
    /// needs only these counts, even when a project has thousands of cues.
    pub fn cue_counts(&self, id: &str) -> Result<(i64, i64, i64)> {
        Ok(self.db()?.query_row(
            "SELECT COUNT(*), COUNT(*) FILTER (WHERE translated),
                    COUNT(*) FILTER (WHERE NOT translated AND NOT locked)
             FROM (SELECT trim(coalesce(json_extract(payload,'$.translation'),'')) <> '' AS translated,
                          coalesce(json_extract(payload,'$.locked'),0) AS locked
                   FROM cues WHERE project=?1)",
            [id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )?)
    }

    // Queue inspection and actual import must agree on duplicate identity.
    // Only create() commits a project, and it checks again in the transaction.
    fn matching_id(
        db: &Connection,
        info: &ProjectInfo,
        media_only: bool,
    ) -> Result<Option<String>> {
        let Some(key) = &info.import_key else {
            return Ok(None);
        };
        // A legacy project has no source fingerprint. Never treat an input
        // last changed after that project's last save as the old recording.
        let modified = if media_only {
            info.media
                .path
                .as_ref()
                .and_then(|p| p.metadata().ok()?.modified().ok())
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .and_then(|elapsed| i64::try_from(elapsed.as_millis()).ok())
                .unwrap_or_default()
        } else {
            0
        };
        Ok(db.query_row(
                "SELECT id FROM projects WHERE json_extract(info,'$.importKey')=?1 OR
                 (?2 AND json_extract(info,'$.importKey') IS NULL AND updated>=?5 AND
                  json_extract(info,'$.media.path')=?3 AND json_extract(info,'$.media.durationMs')=?4 AND
                  (json_extract(info,'$.jobId') IS NOT NULL OR json_extract(info,'$.stage')='waiting'))
                 ORDER BY json_extract(info,'$.importKey') IS NOT NULL DESC,updated DESC,rowid DESC LIMIT 1",
                params![
                    key, media_only,
                    info.media.path.as_ref().map(|p| p.to_string_lossy()),
                    i64::try_from(info.media.duration_ms)?, modified
                ],
                |r| r.get(0),
            ).optional()?)
    }

    pub fn imported_media(&self, info: &ProjectInfo) -> Result<Option<ProjectInfo>> {
        let db = self.db()?;
        Self::matching_id(&db, info, true)?
            .map(|id| read_info(&db, &id))
            .transpose()
    }

    pub fn create(&self, info: ProjectInfo, cues: Vec<Cue>) -> Result<Project> {
        validate(&cues, info.media.duration_ms)?;
        let mut db = self.db()?;
        let tx = db.transaction()?;
        if let Some(id) = Self::matching_id(&tx, &info, cues.is_empty())? {
            return Ok(Project {
                info: read_info(&tx, &id)?,
                cues: read_cues(&tx, &id)?,
            });
        }
        save_info(&tx, &info)?;
        insert_cues(&tx, &info.id, &cues)?;
        tx.commit()?;
        Ok(Project { info, cues })
    }

    pub fn remove(&self, id: &str) -> Result<()> {
        let db = self.db()?;
        ensure!(!read_info(&db, id)?.stage.active(), "请先取消当前识别任务");
        db.execute("DELETE FROM projects WHERE id=?1", [id])?;
        Ok(())
    }

    pub fn start(
        &self,
        project: &str,
        job: &str,
        track: u32,
        language: String,
        mode: RecognitionMode,
    ) -> Result<ProjectInfo> {
        let mut db = self.db()?;
        let tx = db.transaction()?;
        let mut info = read_info(&tx, project)?;
        info.media.check_track(track)?;
        let cues = read_cues(&tx, project)?;
        if info.can_retry() {
            ensure!(
                cues.iter()
                    .all(|c| !c.edited && !c.locked && c.translation.is_empty()),
                "请保留修改过的稿件，在新项目中重新识别"
            );
            // Archive, clear the visible cues and start the replacement job
            // together. A failure anywhere rolls the entire retry back.
            if !cues.is_empty() {
                tx.execute(
                    "INSERT INTO recognition_drafts(job,info,cues) VALUES(?1,?2,?3)",
                    params![
                        info.job_id,
                        serde_json::to_string(&info)?,
                        serde_json::to_string(&cues)?
                    ],
                )?;
                tx.execute("DELETE FROM cues WHERE project=?1", [project])?;
            }
        } else {
            ensure!(
                info.stage == Stage::Waiting
                    && info.job_id.is_none()
                    && cues.is_empty()
                    && info.revision == 0,
                "请先保留当前稿件，在新项目中重新识别"
            );
        }
        info.processed_ms = 0;
        info.detected_language = None;
        info.track = Some(track);
        info.language = language;
        info.recognition_mode = mode;
        info.recognition_device = None;
        info.stage = Stage::Reading;
        info.job_id = Some(job.into());
        info.updated_at = now_ms();
        info.error = None;
        tx.execute(
            "INSERT INTO jobs(id,project,engine,model,track,language,stage,processed_ms)
            VALUES(?1,?2,'whisper.cpp-b5907',?3,?4,?5,'reading',0)",
            params![
                job,
                project,
                format!(
                    "{}+silero-v6.2.0",
                    mode.model_name().trim_end_matches(".bin")
                ),
                track,
                info.language
            ],
        )?;
        save_info(&tx, &info)?;
        tx.commit()?;
        Ok(info)
    }

    pub fn append(&self, project: &str, job: &str, batch: Batch) -> Result<Project> {
        let mut db = self.db()?;
        let tx = db.transaction()?;
        let mut info = current(&tx, project, job)?;
        ensure!(batch.stage.active(), "无效的识别阶段");
        info.stage = batch.stage;
        info.processed_ms = info
            .processed_ms
            .max(batch.processed_ms)
            .min(info.media.duration_ms);
        info.updated_at = now_ms();
        if let Some(language) = batch.language {
            info.detected_language = Some(
                if info.language == "multi"
                    && info
                        .detected_language
                        .as_ref()
                        .is_some_and(|l| l != &language)
                {
                    "multi".into()
                } else {
                    language
                },
            );
        }
        if batch.device.is_some() {
            info.recognition_device = batch.device;
        }
        for s in batch.segments {
            tx.execute(
                "INSERT INTO segments(id,job,payload) VALUES(?1,?2,?3)",
                params![s.id, job, serde_json::to_string(&s)?],
            )?;
        }
        validate(&batch.cues, info.media.duration_ms)?;
        let mut cues = vec![];
        {
            let mut intersects = tx.prepare_cached(
                "SELECT EXISTS(SELECT 1 FROM cues WHERE project=?1 AND start_ms<?2 AND end_ms>?3)",
            )?;
            for cue in batch.cues {
                let overlap: bool = intersects.query_row(
                    params![
                        project,
                        i64::try_from(cue.end_ms)?,
                        i64::try_from(cue.start_ms)?
                    ],
                    |r| r.get(0),
                )?;
                if !overlap {
                    cues.push(cue)
                }
            }
        }
        insert_cues(&tx, project, &cues)?;
        save_info(&tx, &info)?;
        tx.commit()?;
        Ok(Project { info, cues })
    }

    pub fn finish(
        &self,
        project: &str,
        job: &str,
        stage: Stage,
        error: Option<String>,
    ) -> Result<ProjectInfo> {
        ensure!(!stage.active(), "任务尚未结束");
        let mut db = self.db()?;
        let tx = db.transaction()?;
        let mut info = current(&tx, project, job)?;
        info.stage = stage;
        info.error = error;
        info.updated_at = now_ms();
        if matches!(stage, Stage::Complete | Stage::Silent) {
            info.processed_ms = info.media.duration_ms
        }
        save_info(&tx, &info)?;
        tx.commit()?;
        Ok(info)
    }

    pub fn edit(&self, id: &str, edit: Edit) -> Result<Project> {
        let mut db = self.db()?;
        let tx = db.transaction()?;
        let mut info = read_info(&tx, id)?;
        ensure!(
            info.revision == edit.revision,
            "稿件已更新，请重新打开后再编辑"
        );
        let mut cues = read_cues(&tx, id)?;
        let removing: HashSet<_> = edit.remove_ids.iter().collect();
        let mut found = 0;
        for c in cues.iter().filter(|c| removing.contains(&c.id)) {
            found += 1;
            if c.locked {
                ensure!(
                    edit.insert.iter().any(|next| !next.locked
                        && next.id == c.id
                        && next.start_ms == c.start_ms
                        && next.end_ms == c.end_ms
                        && next.text == c.text
                        && next.translation == c.translation
                        && next.source_ids == c.source_ids),
                    "请先解锁此句"
                );
            }
        }
        ensure!(found == removing.len(), "找不到要修改的字幕");
        cues.retain(|c| !removing.contains(&c.id));
        info.revision += 1;
        info.updated_at = now_ms();
        let mut changes = edit.insert;
        for cue in &mut changes {
            cue.text = cue.text.trim().into();
            cue.translation = cue.translation.trim().into();
            cue.version = info.revision + 1;
            cue.edited = true;
        }
        cues.extend(changes.iter().cloned());
        cues.sort_by_key(|c| c.start_ms);
        validate(&cues, info.media.duration_ms)?;
        for key in removing {
            tx.execute(
                "DELETE FROM cues WHERE project=?1 AND id=?2",
                params![id, key],
            )?;
        }
        insert_cues(&tx, id, &changes)?;
        save_info(&tx, &info)?;
        tx.commit()?;
        Ok(Project { info, cues })
    }
}
