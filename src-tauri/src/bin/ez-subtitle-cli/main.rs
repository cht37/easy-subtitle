//! Non-interactive entry point. stdout is reserved for one final JSON result.
mod args;
mod files;
mod runtime;
mod skill;

use args::{Cli, Command};
use clap::{error::ErrorKind, CommandFactory, FromArgMatches};
use ez_subtitle::{
    store::Store,
    subtitles::{self, Content},
    workspace::Workspace,
};
use runtime::Runtime;
use serde::Serialize;
use serde_json::{json, Value};
use std::{fmt::Display, io::Write, path::Path, process::ExitCode};
use tokio_util::sync::CancellationToken;

type Result<T> = std::result::Result<T, Failure>;

#[derive(Debug, Serialize)]
struct Failure {
    code: &'static str,
    message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    details: Option<Value>,
}

impl Failure {
    fn details(mut self, value: Value) -> Self {
        self.details = Some(value);
        self
    }
}

fn fail(code: &'static str, message: impl Display) -> Failure {
    Failure {
        code,
        message: format!("{message:#}"),
        details: None,
    }
}

fn cancelled() -> Failure {
    fail("cancelled", "任务已取消")
}

fn main() -> ExitCode {
    let mut command = None;
    let result = match Cli::command().try_get_matches() {
        Ok(mut matches) => {
            command = matches.subcommand_name().map(String::from);
            Cli::from_arg_matches_mut(&mut matches)
                .map_err(|e| fail("invalid_arguments", e))
                .and_then(execute)
        }
        Err(error)
            if matches!(
                error.kind(),
                ErrorKind::DisplayHelp | ErrorKind::DisplayVersion
            ) =>
        {
            let _ = error.print();
            return ExitCode::SUCCESS;
        }
        Err(error) => Err(fail("invalid_arguments", error)),
    };
    let mut response = json!({"schemaVersion": 1, "command": command, "ok": result.is_ok()});
    let exit = match result {
        Ok(data) => {
            response["data"] = data;
            0
        }
        Err(error) => {
            response["error"] = json!(error);
            match error.code {
                "invalid_arguments" => 2,
                "cancelled" => 130,
                _ => 1,
            }
        }
    };
    if writeln!(std::io::stdout().lock(), "{response}").is_err() {
        return ExitCode::FAILURE;
    }
    ExitCode::from(exit)
}

fn workspace() -> Result<Workspace> {
    Workspace::open().map_err(|e| fail("workspace_unavailable", e))
}

fn snapshot(database: &Path) -> Result<Store> {
    Store::snapshot(database).map_err(|e| fail("database_unavailable", e))
}

fn execute(cli: Cli) -> Result<Value> {
    match cli.command {
        Command::Schema => Ok(args::schema()),
        Command::InstallSkill {
            skills_dir,
            overwrite,
        } => skill::install(skills_dir, overwrite),
        Command::Validate { input, duration_ms } => {
            let cues = files::read(&input)?;
            if let Some(limit) = duration_ms {
                subtitles::validate(&cues, limit).map_err(|e| fail("invalid_subtitles", e))?;
            }
            Ok(json!({
                "cueCount": cues.len(),
                "startMs": cues[0].start_ms,
                "endMs": cues.last().unwrap().end_ms,
            }))
        }
        Command::Convert { input, output } => {
            let source = (input != Path::new("-")).then_some(input.as_path());
            let dest = output.prepare(source, Content::Source)?;
            let cues = files::read(&input)?;
            dest.finish(&cues, u64::MAX, None, json!({}))
        }
        Command::Projects => {
            let database = workspace()?.data.join("studio.sqlite3");
            if !database
                .try_exists()
                .map_err(|e| fail("database_unavailable", e))?
            {
                return Ok(json!({"projects":[]}));
            }
            let projects = snapshot(&database)?
                .list()
                .map_err(|e| fail("database_unavailable", e))?;
            let summaries: Vec<_> = projects
                .into_iter()
                .map(|p| {
                    json!({
                        "id": p.info.id, "name": p.info.name, "stage": p.info.stage,
                        "durationMs": p.info.media.duration_ms, "updatedAt": p.info.updated_at,
                        "revision": p.info.revision,
                    })
                })
                .collect();
            Ok(json!({"projects": summaries}))
        }
        Command::Export {
            id,
            revision,
            output,
        } => {
            let workspace = workspace()?;
            let project = snapshot(&workspace.data.join("studio.sqlite3"))?
                .load(&id)
                .map_err(|e| fail("project_unavailable", e))?;
            if project.info.stage.active() {
                return Err(fail("project_busy", "项目正在识别，请稍后重试"));
            }
            if revision.is_some_and(|r| r != project.info.revision) {
                return Err(fail("revision_conflict", "项目已变更，请重新读取")
                    .details(json!({"revision":project.info.revision})));
            }
            let source = project.info.media.path.as_deref();
            output.prepare(source, Content::Source)?.finish(
                &project.cues,
                project.info.media.duration_ms,
                Some(&workspace),
                json!({"projectId":id,"revision":project.info.revision}),
            )
        }
        command => {
            let workspace = workspace()?;
            #[cfg(windows)]
            workspace.configure_process();
            run(command, cli.progress, &workspace)
        }
    }
}

// Accept an agent's process-group stop as well as an interactive Ctrl+C.
async fn interrupted() -> std::io::Result<()> {
    #[cfg(windows)]
    let mut stop = tokio::signal::windows::ctrl_break()?;
    #[cfg(unix)]
    let mut stop = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())?;
    tokio::select! {
        result = tokio::signal::ctrl_c() => result,
        _ = stop.recv() => Ok(()),
    }
}

#[tokio::main(flavor = "current_thread")]
async fn run(command: Command, progress: bool, workspace: &Workspace) -> Result<Value> {
    let cancel = CancellationToken::new();
    let signal = cancel.clone();
    tokio::spawn(async move {
        if interrupted().await.is_ok() {
            signal.cancel();
        }
    });
    let runtime = Runtime::new(workspace, progress, cancel.clone())?;
    let (dest, mut cues, duration, target, mut data) = match command {
        Command::Doctor => return runtime.interruptible(runtime.doctor(workspace)).await,
        Command::Download { group, .. } => {
            return runtime.interruptible(runtime.download(group)).await
        }
        Command::Probe { media } => {
            let path = files::input_file(&media)?;
            return Ok(json!(runtime.probe(&path).await?));
        }
        Command::Transcribe {
            media,
            track,
            language,
            mode,
            target,
            output,
        } => {
            let source = files::input_file(&media)?;
            if target.is_none() && matches!(output.content, Some(Content::Translation)) {
                return Err(fail("invalid_arguments", "转写时导出译文需要指定 --target"));
            }
            let default = if target.is_some() {
                Content::Both
            } else {
                Content::Source
            };
            let dest = output.prepare(Some(&source), default)?;
            let (cues, duration, data) = runtime
                .transcribe(&source, track, &language, mode, target.is_some())
                .await?;
            (dest, cues, duration, target, data)
        }
        Command::Translate {
            input,
            target,
            output,
        } => {
            let source = (input != Path::new("-")).then_some(input.as_path());
            let dest = output.prepare(source, Content::Both)?;
            (
                dest,
                files::read(&input)?,
                u64::MAX,
                Some(target),
                json!({}),
            )
        }
        _ => unreachable!("synchronous command"),
    };
    if let Some(target) = target {
        let range = dest.range(cues.len())?;
        runtime
            .translate(&mut cues[range], target, &mut data)
            .await?;
    }
    if cancel.is_cancelled() {
        return Err(cancelled());
    }
    dest.finish(&cues, duration, Some(workspace), data)
}
