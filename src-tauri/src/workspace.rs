//! Resolve the same workspace before launching the WebView, CLI or a worker.
//! A broken explicit path must never send a job back to the system temp folder.
use anyhow::{ensure, Context, Result};
use std::{
    env, fs,
    io::{self, ErrorKind, Seek},
    path::{Path, PathBuf},
};
use tempfile::NamedTempFile;

#[derive(Debug)]
pub struct Workspace {
    pub data: PathBuf,
    pub models: PathBuf,
    pub temp: PathBuf,
}

impl Workspace {
    pub fn open() -> Result<Self> {
        let path = |key| env::var_os(key).map(PathBuf::from);
        #[cfg(target_os = "macos")]
        let base = env::home_dir().map(|home| home.join("Library/Application Support"));
        #[cfg(not(target_os = "macos"))]
        let base = path("LOCALAPPDATA");
        Self::resolve(
            base.map(|p| p.join("com.ezsubtitle.studio")),
            path("EZ_SUBTITLE_DATA_DIR"),
            path("EZ_MODEL_DIR"),
            path("EZ_TEMP_DIR"),
        )
    }

    fn resolve(
        profile: Option<PathBuf>,
        data: Option<PathBuf>,
        models: Option<PathBuf>,
        temp: Option<PathBuf>,
    ) -> Result<Self> {
        let data = match data {
            Some(explicit) => explicit,
            None => {
                let profile = profile.context("找不到本机项目目录，请设置 EZ_SUBTITLE_DATA_DIR")?;
                let pointer = profile.join("workspace.txt");
                match fs::read_to_string(&pointer) {
                    Ok(text) => {
                        let path = PathBuf::from(text.trim_start_matches('\u{feff}').trim());
                        ensure!(
                            path.is_absolute() && path.is_dir(),
                            "工作区不可用。请检查磁盘连接和 {} 中的绝对路径",
                            pointer.display()
                        );
                        path
                    }
                    Err(err) if err.kind() == ErrorKind::NotFound => profile,
                    Err(err) => {
                        return Err(err).with_context(|| format!("无法读取 {}", pointer.display()))
                    }
                }
            }
        };
        let models = models.unwrap_or_else(|| data.join("models"));
        let temp = temp.unwrap_or_else(|| data.join("temp"));
        for (name, path) in [("项目", &data), ("模型", &models), ("临时", &temp)] {
            ensure!(path.is_absolute(), "{name}目录必须是绝对路径");
        }
        for path in [&data, &temp] {
            fs::create_dir_all(path).with_context(|| {
                format!("无法创建目录 {}，请检查写入权限和磁盘空间", path.display())
            })?;
        }
        Ok(Self { data, models, temp })
    }

    /// Call at process startup, before creating the runtime or starting any threads.
    /// The change is inherited by native helpers, never written to the OS settings.
    #[cfg(windows)]
    pub fn configure_process(&self) {
        for key in ["TEMP", "TMP", "TMPDIR"] {
            env::set_var(key, &self.temp);
        }
        if env::var_os("WEBVIEW2_USER_DATA_FOLDER").is_none() {
            env::set_var("WEBVIEW2_USER_DATA_FOLDER", &self.data);
        }
    }
}

/// Keep staging files inside the workspace, including when a user exports to
/// another drive. A cross-device rename cannot atomically replace an existing
/// file. Only open a new destination, so failure can never truncate a prior one.
pub(crate) fn publish(file: NamedTempFile, path: &Path, replace: bool) -> Result<()> {
    let attempt = if replace {
        file.persist(path)
    } else {
        file.persist_noclobber(path)
    };
    match attempt {
        Ok(_) => Ok(()),
        Err(err) if err.error.kind() == ErrorKind::CrossesDevices => copy_new(err.file, path),
        Err(err) => Err(err.error)
            .with_context(|| format!("无法保存 {}，请检查写入权限或文件占用", path.display())),
    }
}

fn copy_new(mut staged: NamedTempFile, path: &Path) -> Result<()> {
    staged.rewind()?;
    let expected = staged.as_file().metadata()?.len();
    let mut output = match fs::File::create_new(path) {
        Err(err) if err.kind() == ErrorKind::AlreadyExists => {
            anyhow::bail!(
                "跨盘保存无法安全覆盖 {}，请换一个文件名或保存到工作区所在磁盘",
                path.display()
            )
        }
        result => result.with_context(|| format!("无法新建 {}", path.display()))?,
    };
    let write = (|| -> Result<()> {
        ensure!(
            io::copy(&mut staged, &mut output)? == expected,
            "文件未写入完整"
        );
        output.sync_all()?;
        Ok(())
    })();
    if write.is_err() {
        drop(output);
        let _ = fs::remove_file(path);
    }
    write.context("跨盘写入失败，请检查磁盘空间")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cross_volume_copy_rewinds_and_never_truncates_an_existing_file() {
        use std::io::Write;
        let dir = tempfile::tempdir().unwrap();
        let output = dir.path().join("双语.srt");
        let stage = || {
            let mut file = NamedTempFile::new_in(dir.path()).unwrap();
            file.write_all("こんにちは\n你好".as_bytes()).unwrap();
            file
        };
        copy_new(stage(), &output).unwrap();
        assert_eq!(fs::read_to_string(&output).unwrap(), "こんにちは\n你好");
        fs::write(&output, "已有内容").unwrap();
        assert!(copy_new(stage(), &output).is_err());
        assert_eq!(fs::read_to_string(&output).unwrap(), "已有内容");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn profile_pointer_redirects_everything_without_downloading_models() {
        let profile = tempfile::tempdir().unwrap();
        let project = tempfile::Builder::new()
            .prefix("项目 製作")
            .tempdir()
            .unwrap();
        let pointer = profile.path().join("workspace.txt");
        fs::write(
            &pointer,
            format!("\u{feff}{}\r\n", project.path().display()),
        )
        .unwrap();
        let ws = Workspace::resolve(Some(profile.path().into()), None, None, None).unwrap();
        assert_eq!(ws.data, project.path());
        assert_eq!(ws.models, project.path().join("models"));
        assert_eq!(ws.temp, project.path().join("temp"));
        assert!(ws.temp.is_dir());
        assert!(!ws.models.exists());
        assert_eq!(fs::read_dir(profile.path()).unwrap().count(), 1);
    }

    #[test]
    fn bad_preferences_do_not_fall_back_and_test_overrides_are_isolated() {
        let profile = tempfile::tempdir().unwrap();
        let path = profile.path().to_owned();
        let pointer = path.join("workspace.txt");
        for text in ["", "relative", &path.join("offline").display().to_string()] {
            fs::write(&pointer, text).unwrap();
            assert!(Workspace::resolve(Some(path.clone()), None, None, None).is_err());
        }
        let data = path.join("test");
        let models = path.join("weights");
        let temp = path.join("scratch");
        let ws = Workspace::resolve(
            Some(path.clone()),
            Some(data.clone()),
            Some(models.clone()),
            Some(temp.clone()),
        )
        .unwrap();
        assert_eq!((ws.data, ws.models, ws.temp), (data.clone(), models, temp));
        assert!(!path.join("temp").exists());
        assert!(
            Workspace::resolve(None, Some(data.clone()), None, Some("relative".into())).is_err()
        );
        assert!(Workspace::resolve(None, Some(data), None, Some(pointer)).is_err());
    }

    #[test]
    fn existing_profile_keeps_its_database_and_models_by_default() {
        let profile = tempfile::tempdir().unwrap();
        let ws = Workspace::resolve(Some(profile.path().into()), None, None, None).unwrap();
        assert_eq!(ws.data, profile.path());
        assert_eq!(ws.models, profile.path().join("models"));
        assert_eq!(ws.temp, profile.path().join("temp"));
    }
}
