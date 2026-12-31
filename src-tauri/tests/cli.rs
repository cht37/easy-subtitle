#![cfg(feature = "agent-cli")]

use ez_subtitle::{
    domain::{Cue, Media, ProjectInfo, Stage},
    store::Store,
};
use serde_json::{json, Value};
use std::{
    fs,
    io::Write,
    path::Path,
    process::{Command, Stdio},
};

const SRT: &str = "\u{feff}1\r\n00:00:01,000 --> 00:00:02,000\r\n你好\r\n\r\n2\r\n00:00:03,120 --> 00:00:04,500\r\n再见\r\n";

fn cli(dir: &Path) -> Command {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_ez-subtitle-cli"));
    cmd.current_dir(dir)
        .env("CODEX_HOME", dir.join("agent home"))
        .env("EZ_SUBTITLE_DATA_DIR", dir.join("项目 data"))
        .env("EZ_RUNTIME_DIR", dir.join("runtime"))
        .env_remove("EZ_MODEL_DIR")
        .env_remove("EZ_TEMP_DIR");
    cmd
}

fn call(dir: &Path, args: &[&str], input: &str, exit: i32) -> Value {
    let mut child = cli(dir)
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(input.as_bytes())
        .unwrap();
    let result = child.wait_with_output().unwrap();
    assert_eq!(result.status.code(), Some(exit), "{args:?} {result:?}");
    assert!(result.stderr.is_empty(), "{result:?}");
    let stdout = String::from_utf8(result.stdout).unwrap();
    assert_eq!(stdout.lines().count(), 1, "{stdout}");
    let response: Value = serde_json::from_str(&stdout).unwrap();
    assert_eq!(response["schemaVersion"], 1);
    assert_eq!(response["ok"], exit == 0, "{response}");
    response
}

#[test]
fn discoverable_commands_and_noninteractive_errors() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path();
    let help = cli(dir).arg("--help").output().unwrap();
    assert!(help.status.success());
    let usage = String::from_utf8(help.stdout).unwrap();
    let schema = call(dir, &["schema"], "", 0);
    let commands = &schema["data"]["commands"];
    for command in [
        "schema",
        "install-skill",
        "probe",
        "transcribe",
        "translate",
        "convert",
        "validate",
        "projects",
        "export",
        "doctor",
        "download",
    ] {
        assert!(usage.contains(command));
        assert!(commands[command]["arguments"].is_array());
    }
    let mode = commands["transcribe"]["arguments"]
        .as_array()
        .unwrap()
        .iter()
        .find(|a| a["flag"] == "--mode")
        .unwrap();
    assert_eq!(mode["default"], "dialogue");
    assert_eq!(mode["choices"], json!(["fast", "dialogue", "film"]));
    for args in [
        vec!["unknown"],
        vec!["transcribe", "a.mp4", "--language", "bad"],
        vec!["download", "speech"],
        vec!["translate", "-", "--target", "en"],
        vec!["convert", "-", "--overwrite"],
    ] {
        assert_eq!(
            call(dir, &args, "", 2)["error"]["code"],
            "invalid_arguments"
        );
    }
    assert!(!dir.join("项目 data").exists());
}

#[test]
fn installs_a_relocatable_skill_without_touching_the_workspace() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path();
    let root = dir.join("agent home/skills/ez-subtitle");
    let result = call(dir, &["install-skill"], "", 0);
    let data = &result["data"];
    assert_eq!(Path::new(data["directory"].as_str().unwrap()), root);
    assert_eq!(data["changed"], true);
    let program = fs::read_to_string(root.join("cli-path.txt")).unwrap();
    assert_eq!(program.trim(), data["cli"].as_str().unwrap());
    assert!(Path::new(program.trim()).is_absolute());
    let schema = Command::new(program.trim())
        .arg("schema")
        .current_dir(&root)
        .output()
        .unwrap();
    assert!(schema.status.success());
    assert_eq!(
        fs::read_to_string(root.join("SKILL.md")).unwrap(),
        include_str!("../../skills/ez-subtitle/SKILL.md")
    );
    assert!(fs::read_to_string(root.join("agents/openai.yaml"))
        .unwrap()
        .contains("$ez-subtitle"));
    assert_eq!(
        call(dir, &["install-skill"], "", 0)["data"]["changed"],
        false
    );

    let custom = dir.join("其他 Agent/ez-subtitle");
    fs::create_dir_all(&custom).unwrap();
    fs::write(custom.join("SKILL.md"), "personal").unwrap();
    fs::write(custom.join("extra.md"), "keep").unwrap();
    let args = ["install-skill", "--skills-dir", "其他 Agent"];
    assert_eq!(call(dir, &args, "", 1)["error"]["code"], "output_exists");
    assert_eq!(
        fs::read_to_string(custom.join("SKILL.md")).unwrap(),
        "personal"
    );
    assert!(!custom.join("cli-path.txt").exists());
    let mut update = args.to_vec();
    update.push("--overwrite");
    assert_eq!(call(dir, &update, "", 0)["data"]["changed"], true);
    assert_eq!(fs::read_to_string(custom.join("extra.md")).unwrap(), "keep");
    assert_eq!(
        fs::read(custom.join("SKILL.md")).unwrap(),
        fs::read(root.join("SKILL.md")).unwrap()
    );
    assert!(!dir.join("项目 data").exists());
}

#[test]
fn offline_diagnostics_expose_requirements_without_installing_anything() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path();
    let r = call(dir, &["doctor"], "", 0);
    let models = r["data"]["models"].as_array().unwrap();
    assert_eq!(models.len(), 3);
    for group in models {
        assert_eq!(group["ready"], false);
        assert!(group["missingBytes"].as_u64().unwrap() > 0);
        assert!(group["files"][0]["url"]
            .as_str()
            .unwrap()
            .starts_with("https://"));
    }
    assert_eq!(r["data"]["missingTools"].as_array().unwrap().len(), 6);
    assert_eq!(
        call(dir, &["probe", "absent.mp4"], "", 1)["error"]["code"],
        "input_not_found"
    );
    fs::write(dir.join("a.mp4"), b"").unwrap();
    assert_eq!(
        call(dir, &["probe", "a.mp4"], "", 1)["error"]["code"],
        "runtime_missing"
    );
    assert_eq!(
        call(dir, &["projects"], "", 0)["data"]["projects"],
        json!([])
    );
    assert!(!dir.join("项目 data/models").exists());
    assert!(!dir.join("项目 data/studio.sqlite3").exists());
}

// The desktop build prepares the real native helpers before these tests.
#[cfg(feature = "desktop")]
#[test]
fn media_commands_see_the_bundled_streams_but_never_fetch_models() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path();
    let project = Path::new(env!("CARGO_MANIFEST_DIR"));
    let run = |command: &str, input: &str, args: &[&str], exit: i32| {
        let result = cli(dir)
            .env("EZ_RUNTIME_DIR", project.join("runtime"))
            .arg(command)
            .arg(project.join("..").join(input))
            .args(args)
            .output()
            .unwrap();
        assert_eq!(result.status.code(), Some(exit), "{result:?}");
        assert!(result.stderr.is_empty());
        serde_json::from_slice::<Value>(&result.stdout).unwrap()
    };
    let sample = "assets/color.mp4";
    let media = run("probe", sample, &[], 0);
    assert_eq!(media["data"]["tracks"][0]["index"], 1);
    let bad = run("transcribe", sample, &["--track", "0"], 1);
    assert_eq!(bad["error"]["code"], "invalid_track");
    let speech = run(
        "transcribe",
        sample,
        &["--mode", "film", "-o", "out.srt"],
        1,
    );
    assert_eq!(speech["error"]["code"], "model_missing");
    assert_eq!(speech["error"]["details"]["group"], "film");
    let translation = run(
        "translate",
        "tests/fixtures/color.ja.srt",
        &["--target", "zh"],
        1,
    );
    assert_eq!(translation["error"]["code"], "model_missing");
    assert_eq!(translation["error"]["details"]["group"], "translation");
    assert!(!dir.join("项目 data/models").exists());
    assert!(!dir.join("out.srt").exists());
}

#[test]
fn subtitle_pipeline_round_trips_json_ranges_and_translations() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path();
    let mut first = call(dir, &["inspect", "-"], SRT, 0);
    assert_eq!(first["data"]["cueCount"], 2);
    assert_eq!(first["data"]["cues"][0]["text"], "你好");
    first["data"]["cues"][1]["translation"] = json!("さようなら");
    let second = call(
        dir,
        &["convert", "-", "--first", "2", "--zero-start"],
        &first.to_string(),
        0,
    );
    assert_eq!(second["data"]["startMs"], 0);
    assert_eq!(second["data"]["endMs"], 1380);
    assert_eq!(second["data"]["cueCount"], 1);
    let input = second["data"].to_string();
    let bilingual = call(
        dir,
        &["convert", "-", "--format", "vtt", "--content", "both"],
        &input,
        0,
    );
    assert_eq!(
        bilingual["data"]["text"],
        "WEBVTT\n\n00:00:00.000 --> 00:00:01.380\nさようなら\n再见\n\n"
    );
    let text = call(
        dir,
        &[
            "translate",
            "-",
            "--target",
            "ja",
            "--format",
            "txt",
            "--content",
            "source-first",
        ],
        &second["data"]["cues"].to_string(),
        0,
    );
    assert_eq!(text["data"]["translatedCount"], 0);
    assert_eq!(text["data"]["text"], "再见\nさようなら\n");
    let summary = call(dir, &["validate", "-", "--duration-ms", "4500"], SRT, 0);
    assert_eq!(
        summary["data"],
        json!({"cueCount":2,"startMs":1000,"endMs":4500})
    );
    assert_eq!(
        call(dir, &["validate", "-", "--duration-ms", "4499"], SRT, 1)["error"]["code"],
        "invalid_subtitles"
    );
}

#[test]
fn in_memory_operations_do_not_open_a_workspace_or_load_models() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path();
    call(dir, &["validate", "-"], SRT, 0);
    call(dir, &["convert", "-", "--format", "vtt"], SRT, 0);
    assert!(!dir.join("项目 data").exists());
    let input = json!([
        {"startMs":0,"endMs":10,"text":"在范围外"},
        {"startMs":10,"endMs":20,"text":"已锁定","locked":true},
        {"startMs":20,"endMs":30,"text":"你好","translation":"こんにちは"}
    ]);
    let selected = call(
        dir,
        &["translate", "-", "--first", "2", "--target", "ja"],
        &input.to_string(),
        0,
    );
    assert_eq!(selected["data"]["translatedCount"], 0);
    assert_eq!(selected["data"]["cues"][0]["locked"], true);
    assert_eq!(selected["data"]["cues"][1]["translation"], "こんにちは");
}

#[test]
fn malformed_or_overlapping_input_never_produces_a_partial_file() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path();
    for input in [
        "",
        "bad",
        "[]",
        r#"{"ok":true,"data":5}"#,
        r#"{"ok":true,"data":[]}"#,
        r#"{"ok":false,"data":{"cues":[]}}"#,
        r#"[{"startMs":0,"endMs":0,"text":"x"}]"#,
        r#"[{"startMs":1,"endMs":9,"text":"x"},{"startMs":8,"endMs":10,"text":"y"}]"#,
    ] {
        let result = call(dir, &["convert", "-", "-o", "out.srt"], input, 1);
        assert_eq!(result["error"]["code"], "invalid_subtitles");
        assert!(!dir.join("out.srt").exists());
    }
    assert_eq!(
        call(dir, &["convert", "-", "--first", "3"], SRT, 1)["error"]["code"],
        "invalid_range"
    );
    assert_eq!(
        call(
            dir,
            &["convert", "-", "--format", "srt", "-o", "out.vtt"],
            "",
            2
        )["error"]["code"],
        "invalid_arguments"
    );
}

#[test]
fn output_is_explicit_and_never_replaces_the_source() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path();
    let name = "校对 原文.srt";
    fs::write(dir.join(name), SRT).unwrap();
    let target = "双语 输出.ASS";
    let args = ["convert", name, "-o", target];
    let result = call(dir, &args, "", 0);
    assert_eq!(result["data"]["format"], "ass");
    assert!(Path::new(result["data"]["output"].as_str().unwrap()).is_absolute());
    assert!(result["data"].get("cues").is_none());
    assert_eq!(
        call(dir, &["validate", target], "", 0)["data"]["cueCount"],
        2
    );
    fs::write(dir.join(target), "keep").unwrap();
    assert_eq!(call(dir, &args, "", 1)["error"]["code"], "output_exists");
    assert_eq!(fs::read_to_string(dir.join(target)).unwrap(), "keep");
    call(dir, &["convert", name, "-o", target, "--overwrite"], "", 0);
    assert!(fs::read_to_string(dir.join(target))
        .unwrap()
        .contains("你好"));
    let err = call(
        dir,
        &["convert", name, "-o", "./校对 原文.srt", "--overwrite"],
        "",
        1,
    );
    assert_eq!(err["error"]["code"], "unsafe_output");
    assert_eq!(fs::read_to_string(dir.join(name)).unwrap(), SRT);
    assert_eq!(fs::read_dir(dir.join("项目 data/temp")).unwrap().count(), 0);
}

#[test]
fn desktop_snapshot_does_not_recover_active_jobs_or_overwrite_edits() {
    let temp = tempfile::tempdir().unwrap();
    let dir = temp.path();
    fs::create_dir(dir.join("项目 data")).unwrap();
    let db = Store::open(&dir.join("项目 data/studio.sqlite3")).unwrap();
    let media = Media {
        path: None,
        sample: None,
        duration_ms: 5000,
        video_codec: None,
        width: 0,
        height: 0,
        tracks: vec![],
    };
    let mut working = ProjectInfo::new("正在出稿".into(), media.clone());
    working.stage = Stage::Recognizing;
    let active = db.create(working, vec![]).unwrap().info.id;
    let mut edited = ProjectInfo::new("手改稿".into(), media);
    edited.stage = Stage::Complete;
    edited.revision = 3;
    let mut cue = Cue::new(300, 800, "你好".into());
    cue.translation = "こんにちは".into();
    let id = db.create(edited, vec![cue]).unwrap().info.id;
    let projects = call(dir, &["projects"], "", 0);
    assert_eq!(projects["data"]["projects"].as_array().unwrap().len(), 2);
    assert_eq!(
        call(dir, &["export", &active], "", 1)["error"]["code"],
        "project_busy"
    );
    let conflict = call(
        dir,
        &["export", &id, "--revision", "2", "-o", "bad.srt"],
        "",
        1,
    );
    assert_eq!(conflict["error"]["code"], "revision_conflict");
    assert!(!dir.join("bad.srt").exists());
    let draft = call(
        dir,
        &[
            "export",
            &id,
            "--revision",
            "3",
            "--content",
            "both",
            "--format",
            "txt",
        ],
        "",
        0,
    );
    assert_eq!(draft["data"]["text"], "こんにちは\n你好\n");
    assert_eq!(db.info(&active).unwrap().stage, Stage::Recognizing);
    assert_eq!(db.info(&id).unwrap().revision, 3);
}
