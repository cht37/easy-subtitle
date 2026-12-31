use crate::{args::Output, fail, Result};
use anyhow::Context;
use clap::ValueEnum;
use ez_subtitle::{
    domain::Cue,
    subtitles::{self, Content, ExportOptions, Format},
    workspace::Workspace,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    fs::File,
    io::{self, IsTerminal, Read},
    path::{self, Path, PathBuf},
};

const MAX_BYTES: u64 = 16 * 1024 * 1024;

pub fn input_file(path: &Path) -> Result<PathBuf> {
    let path = path::absolute(path).map_err(|e| fail("invalid_path", e))?;
    if !path.is_file() {
        return Err(fail(
            "input_not_found",
            format!("找不到文件 {}", path.display()),
        ));
    }
    Ok(path)
}

// Keep the wire format independent of database ids, job provenance and edits.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct InputCue {
    start_ms: u64,
    end_ms: u64,
    text: String,
    #[serde(default)]
    translation: String,
    #[serde(default)]
    locked: bool,
}

fn parse_json(text: &str) -> anyhow::Result<Vec<Cue>> {
    let mut value: Value = serde_json::from_str(text)?;
    let items = if value.is_array() {
        value
    } else {
        let field = match value.get("ok") {
            None => value.get_mut("cues"),
            Some(Value::Bool(true)) => value.pointer_mut("/data/cues"),
            _ => None,
        };
        field
            .context("需要 cues 数组或包含 data.cues 的成功 CLI 结果")?
            .take()
    };
    let items: Vec<InputCue> = serde_json::from_value(items)?;
    anyhow::ensure!(!items.is_empty(), "字幕不能为空");
    let cues: Vec<_> = items
        .into_iter()
        .map(|item| {
            let mut cue = Cue::new(item.start_ms, item.end_ms, item.text);
            cue.translation = item.translation;
            cue.locked = item.locked;
            cue
        })
        .collect();
    subtitles::validate(&cues, u64::MAX)?;
    Ok(cues)
}

pub fn read(input: &Path) -> Result<Vec<Cue>> {
    let reader: Box<dyn Read> = if input == Path::new("-") {
        if io::stdin().is_terminal() {
            return Err(fail("invalid_arguments", "请通过管道向 stdin 提供字幕"));
        }
        Box::new(io::stdin().lock())
    } else {
        Box::new(File::open(input_file(input)?).map_err(|e| fail("read_failed", e))?)
    };
    let mut bytes = vec![];
    reader
        .take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| fail("read_failed", e))?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err(fail("input_too_large", "字幕输入超过 16 MiB"));
    }
    let text = std::str::from_utf8(&bytes)
        .map_err(|_| fail("invalid_subtitles", "请使用 UTF-8 编码"))?
        .trim_start_matches('\u{feff}')
        .trim_start();
    // ASS files also start with '[' (e.g. [Script Info]).
    let array = text
        .strip_prefix('[')
        .is_some_and(|rest| rest.trim_start().starts_with(['{', ']']));
    if text.starts_with('{') || array {
        parse_json(text)
    } else {
        subtitles::parse(text)
    }
    .map_err(|e| fail("invalid_subtitles", e))
}

pub struct Destination {
    path: Option<PathBuf>,
    source: Option<PathBuf>,
    format: Option<Format>,
    options: ExportOptions,
    overwrite: bool,
}

impl Output {
    /// Catch conflicts before loading models. write_atomic repeats the safety
    /// checks and publishes with no-clobber semantics even if another job won.
    pub fn prepare(&self, source: Option<&Path>, default: Content) -> Result<Destination> {
        let path = self
            .output
            .as_ref()
            .map(path::absolute)
            .transpose()
            .map_err(|e| fail("invalid_path", e))?;
        let mut format = self.format;
        if let Some(path) = &path {
            let ext = path.extension().unwrap_or_default();
            let inferred = Format::value_variants()
                .iter()
                .copied()
                .find(|f| ext.eq_ignore_ascii_case(f.extension()))
                .ok_or_else(|| {
                    fail(
                        "invalid_arguments",
                        "输出路径必须以 .srt、.vtt、.ass 或 .txt 结尾",
                    )
                })?;
            if format.is_some_and(|f| f != inferred) {
                return Err(fail("invalid_arguments", "--format 与输出文件扩展名不一致"));
            }
            format = Some(inferred);
            if !path.parent().is_some_and(Path::is_dir) {
                return Err(fail("invalid_path", "输出目录不存在"));
            }
            if path.try_exists().map_err(|e| fail("invalid_path", e))? {
                let real = path.canonicalize().map_err(|e| fail("invalid_path", e))?;
                if !path.is_file() || source.and_then(|p| p.canonicalize().ok()) == Some(real) {
                    return Err(fail("unsafe_output", "不能覆盖输入文件或目录"));
                }
                if !self.overwrite {
                    return Err(
                        fail("output_exists", "输出已存在，请换名或明确指定 --overwrite")
                            .details(json!({"path":path})),
                    );
                }
            }
        }
        if self.content.is_some() && format.is_none() {
            return Err(fail(
                "invalid_arguments",
                "--content 需要 --output 或 --format",
            ));
        }
        if self.first == Some(0)
            || self.last == Some(0)
            || matches!((self.first, self.last), (Some(a), Some(b)) if a > b)
        {
            return Err(fail(
                "invalid_arguments",
                "字幕范围从 1 开始，--last 不能小于 --first",
            ));
        }
        Ok(Destination {
            path,
            source: source.map(Path::to_path_buf),
            format,
            overwrite: self.overwrite,
            options: ExportOptions {
                format: format.unwrap_or_default(),
                content: self.content.unwrap_or(default),
                first: self.first,
                last: self.last,
                zero_start: self.zero_start,
            },
        })
    }
}

impl Destination {
    pub fn range(&self, count: usize) -> Result<std::ops::Range<usize>> {
        self.options
            .range(count)
            .map_err(|e| fail("invalid_range", e))
    }

    pub fn finish(
        &self,
        cues: &[Cue],
        duration: u64,
        workspace: Option<&Workspace>,
        mut data: Value,
    ) -> Result<Value> {
        let selected = &cues[self.range(cues.len())?];
        subtitles::validate(cues, duration).map_err(|e| fail("invalid_subtitles", e))?;
        let offset = if self.options.zero_start {
            selected[0].start_ms
        } else {
            0
        };
        data["cueCount"] = json!(selected.len());
        data["startMs"] = json!(selected[0].start_ms - offset);
        data["endMs"] = json!(selected[selected.len() - 1].end_ms - offset);
        if let Some(format) = self.format {
            let text = subtitles::render(cues, duration, &self.options)
                .map_err(|e| fail("render_failed", e))?;
            data["format"] = json!(format);
            if let Some(path) = &self.path {
                // In-memory conversions don't require an accessible workspace.
                let temp = match workspace {
                    Some(ws) => ws.temp.clone(),
                    None => crate::workspace()?.temp,
                };
                subtitles::write_atomic(
                    path,
                    self.source.as_deref(),
                    &text,
                    format,
                    self.overwrite,
                    &temp,
                )
                .map_err(|e| fail("write_failed", e))?;
                data["output"] = json!(path);
            } else {
                data["text"] = Value::String(text);
            }
        } else {
            data["cues"] = selected
                .iter()
                .map(|cue| {
                    json!({
                        "startMs": cue.start_ms - offset, "endMs": cue.end_ms - offset,
                        "text": cue.text, "translation": cue.translation, "locked": cue.locked,
                    })
                })
                .collect();
        }
        Ok(data)
    }
}
