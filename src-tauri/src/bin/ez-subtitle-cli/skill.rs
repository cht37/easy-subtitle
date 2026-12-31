use crate::{fail, Failure, Result};
use serde_json::{json, Value};
use std::{
    env, fs,
    io::{self, Write},
    path::{self, PathBuf},
};
use tempfile::NamedTempFile;

// Embed the same files that can be installed directly from a source checkout.
const SKILL: &str = include_str!("../../../../skills/ez-subtitle/SKILL.md");
const INTERFACE: &str = include_str!("../../../../skills/ez-subtitle/agents/openai.yaml");

fn default_directory() -> Option<PathBuf> {
    env::var_os("CODEX_HOME")
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .or_else(|| env::home_dir().map(|p| p.join(".codex")))
        .map(|p| p.join("skills"))
}

fn install_failed(error: io::Error) -> Failure {
    fail("skill_install_failed", error)
}

pub fn install(skills_dir: Option<PathBuf>, overwrite: bool) -> Result<Value> {
    let parent = skills_dir
        .or_else(default_directory)
        .ok_or_else(|| fail("invalid_path", "无法确定用户目录，请指定 --skills-dir"))?;
    let dir = path::absolute(parent)
        .map_err(install_failed)?
        .join("ez-subtitle");
    let exe = env::current_exe().map_err(install_failed)?;
    let cli = exe
        .to_str()
        .filter(|s| !s.contains(['\r', '\n']))
        .ok_or_else(|| fail("invalid_path", "无法将 CLI 路径保存为单行 UTF-8"))?;
    let binding = format!("{cli}\n");

    // Check every destination before publishing anything. Never follow a link
    // inside the skill, even when updating an existing installation.
    for folder in [dir.clone(), dir.join("agents")] {
        if folder.is_symlink() {
            return Err(fail(
                "unsafe_output",
                format!("技能目录不能为链接 {}", folder.display()),
            ));
        }
    }
    let mut pending = Vec::new();
    for (name, content) in [
        ("cli-path.txt", binding.as_str()),
        ("agents/openai.yaml", INTERFACE),
        ("SKILL.md", SKILL),
    ] {
        let path = dir.join(name);
        match path.symlink_metadata() {
            Ok(meta) if !meta.is_file() => {
                return Err(fail(
                    "unsafe_output",
                    format!("需要普通文件 {}", path.display()),
                ));
            }
            Ok(meta) => {
                if meta.len() == content.len() as u64
                    && fs::read(&path).map_err(install_failed)? == content.as_bytes()
                {
                    continue;
                }
                if !overwrite {
                    return Err(fail(
                        "output_exists",
                        "技能文件有差异，请核对后用 --overwrite 更新",
                    )
                    .details(json!({"path":path})));
                }
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            Err(e) => return Err(install_failed(e)),
        }
        pending.push((path, content));
    }
    let changed = !pending.is_empty();
    if changed {
        fs::create_dir_all(dir.join("agents")).map_err(install_failed)?;
        for (path, content) in pending {
            let mut file = NamedTempFile::new_in(&dir).map_err(install_failed)?;
            file.write_all(content.as_bytes()).map_err(install_failed)?;
            if overwrite {
                file.persist(path)
            } else {
                file.persist_noclobber(path)
            }
            .map_err(|e| install_failed(e.error))?;
        }
    }
    Ok(json!({"directory": dir, "cli": cli, "changed": changed}))
}
