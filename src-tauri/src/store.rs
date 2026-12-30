//! SQLite is authoritative. Keep inference out of transactions; commit a
//! stable batch and its provenance together, then notify the webview.
use crate::{
    domain::{now_ms, Batch, Cue, Edit, Project, ProjectInfo, RecognitionMode, Stage},
    subtitles::validate,
};
use anyhow::{ensure, Context, Result};
use rusqlite::{params, Connection};
use std::{collections::HashSet, path::Path, sync::Mutex};

pub struct Store(Mutex<Connection>);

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

    pub fn list(&self) -> Result<Vec<ProjectInfo>> {
        let db = self.db()?;
        let mut q = db.prepare("SELECT info FROM projects ORDER BY updated DESC, rowid DESC")?;
        let rows = q.query_map([], |r| r.get::<_, String>(0))?;
        rows.map(|r| Ok(serde_json::from_str(&r?)?)).collect()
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

    pub fn create(&self, info: ProjectInfo, cues: Vec<Cue>) -> Result<Project> {
        validate(&cues, info.media.duration_ms)?;
        let mut db = self.db()?;
        let tx = db.transaction()?;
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
        ensure!(
            info.job_id.is_none() && read_cues(&tx, project)?.is_empty(),
            "请先保留当前稿件，在新项目中重新识别"
        );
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
