use crate::domain::Cue;
use anyhow::{bail, ensure, Context, Result};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::io::Write;
use std::path::Path;

pub fn validate(cues: &[Cue], duration_ms: u64) -> Result<()> {
    let mut end = 0;
    let mut ids = HashSet::new();
    for (i, cue) in cues.iter().enumerate() {
        let n = i + 1;
        ensure!(
            !cue.id.is_empty() && ids.insert(&cue.id),
            "第 {n} 句标识无效"
        );
        ensure!(!cue.text.trim().is_empty(), "第 {n} 句原文不能为空");
        for line in [&cue.text, &cue.translation] {
            ensure!(
                !line.contains(['\0', '\r']) && !line.trim().lines().any(|s| s.trim().is_empty()),
                "第 {n} 句不能包含空白行或无效字符"
            );
        }
        ensure!(
            cue.end_ms > cue.start_ms,
            "第 {n} 句结束时间必须晚于开始时间"
        );
        ensure!(cue.end_ms <= duration_ms, "第 {n} 句超出影片时长");
        ensure!(cue.start_ms >= end, "第 {n} 句与前一句重叠或顺序有误");
        end = cue.end_ms;
    }
    Ok(())
}

pub fn timestamp(ms: u64) -> String {
    format!(
        "{:02}:{:02}:{:02},{:03}",
        ms / 3_600_000,
        ms / 60_000 % 60,
        ms / 1000 % 60,
        ms % 1000
    )
}

fn parse_timestamp(s: &str) -> Option<u64> {
    let (time, frac) = s.trim().split_once([',', '.'])?;
    let parts: Vec<_> = time.split(':').collect();
    if !(2..=3).contains(&parts.len())
        || frac.is_empty()
        || frac.len() > 3
        || !frac.bytes().all(|b| b.is_ascii_digit())
    {
        return None;
    }
    let seconds: u64 = parts.last()?.parse().ok()?;
    let minutes: u64 = parts[parts.len() - 2].parse().ok()?;
    let hours: u64 = if parts.len() == 3 {
        parts[0].parse().ok()?
    } else {
        0
    };
    if hours > 9999 || seconds >= 60 || minutes >= 60 {
        return None;
    }
    Some(
        (hours * 3600 + minutes * 60 + seconds) * 1000
            + frac.parse::<u64>().ok()? * 10u64.pow(3 - frac.len() as u32),
    )
}

/// Read UTF-8 SRT, WebVTT and plain dialogue lines from ASS / SSA.
pub fn parse(input: &str) -> Result<Vec<Cue>> {
    let text = input
        .trim_start_matches('\u{feff}')
        .replace("\r\n", "\n")
        .replace('\r', "\n");
    let mut cues = vec![];
    let mut lines = text.lines().peekable();
    while let Some(header) = lines.next() {
        if let Some(content) = header.strip_prefix("Dialogue:") {
            let values = content.splitn(10, ',').collect::<Vec<_>>();
            ensure!(values.len() == 10, "ASS 对白格式有误");
            let mut inside = false;
            let body = values[9]
                .chars()
                .filter(|ch| match ch {
                    '{' => {
                        inside = true;
                        false
                    }
                    '}' => {
                        inside = false;
                        false
                    }
                    _ => !inside,
                })
                .collect::<String>()
                .replace("\\N", "\n")
                .replace("\\n", "\n")
                .replace("\\h", " ");
            cues.push(Cue::new(
                parse_timestamp(values[1]).context("ASS 起点有误")?,
                parse_timestamp(values[2]).context("ASS 终点有误")?,
                body.trim().into(),
            ));
        } else if let Some((a, b)) = header.split_once("-->") {
            let start = parse_timestamp(a).context("字幕起点格式有误")?;
            let end = parse_timestamp(b.split_whitespace().next().unwrap_or(""))
                .context("字幕终点格式有误")?;
            let body = lines
                .by_ref()
                .take_while(|l| !l.trim().is_empty())
                .collect::<Vec<_>>()
                .join("\n");
            cues.push(Cue::new(start, end, body.trim().into()));
        }
    }
    ensure!(
        !cues.is_empty(),
        "没有找到带有效时间码的字幕，请改用 UTF-8 SRT、VTT 或 ASS 文件"
    );
    validate(&cues, u64::MAX)?;
    Ok(cues)
}

#[cfg_attr(feature = "agent-cli", derive(clap::ValueEnum))]
#[derive(Debug, Clone, Copy, Deserialize, Serialize, Default, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Format {
    #[default]
    Srt,
    Vtt,
    Txt,
    Ass,
}

impl Format {
    pub fn extension(self) -> &'static str {
        match self {
            Self::Srt => "srt",
            Self::Vtt => "vtt",
            Self::Txt => "txt",
            Self::Ass => "ass",
        }
    }
}

#[cfg_attr(feature = "agent-cli", derive(clap::ValueEnum))]
#[derive(Debug, Default, Deserialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum Content {
    #[default]
    Source,
    Translation,
    Both,
    SourceFirst,
}

#[derive(Debug, Default, Deserialize, Clone)]
#[serde(rename_all = "camelCase", default)]
pub struct ExportOptions {
    pub format: Format,
    pub first: Option<usize>,
    pub last: Option<usize>,
    pub zero_start: bool,
    pub content: Content,
}

impl ExportOptions {
    pub fn range(&self, count: usize) -> Result<std::ops::Range<usize>> {
        ensure!(count > 0, "没有可以导出的字幕");
        let first = self.first.unwrap_or(1);
        let last = self.last.unwrap_or(count);
        ensure!(
            first > 0 && first <= last && last <= count,
            "请选择有效的字幕范围"
        );
        Ok(first - 1..last)
    }
}

fn ass_time(ms: u64) -> String {
    let cs = ms / 10;
    format!(
        "{}:{:02}:{:02}.{:02}",
        cs / 360000,
        cs / 6000 % 60,
        cs / 100 % 60,
        cs % 100
    )
}

pub fn render(cues: &[Cue], duration_ms: u64, options: &ExportOptions) -> Result<String> {
    let range = options.range(cues.len())?;
    validate(cues, duration_ms)?;
    let first = range.start + 1;
    let selected = &cues[range];
    let offset = if options.zero_start {
        selected[0].start_ms
    } else {
        0
    };
    let mut body = match options.format {
        Format::Vtt => "WEBVTT\n\n".to_owned(),
        Format::Ass => "[Script Info]\nScriptType: v4.00+\nPlayResX: 1920\nPlayResY: 1080\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,Microsoft YaHei,56,&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,2,1,2,60,60,65,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n".to_owned(),
        _ => String::new(),
    };
    for (i, cue) in selected.iter().enumerate() {
        let start = cue.start_ms - offset;
        let end = cue.end_ms - offset;
        let source = cue.text.trim();
        let translation = cue.translation.trim();
        let text = match options.content {
            Content::Translation => {
                ensure!(
                    !translation.is_empty(),
                    "第 {} 句还没有译文，请先补译或调整导出范围",
                    first + i
                );
                translation.to_owned()
            }
            Content::Both if !translation.is_empty() => format!("{translation}\n{source}"),
            Content::SourceFirst if !translation.is_empty() => format!("{source}\n{translation}"),
            _ => source.to_owned(),
        };
        let block = match options.format {
            Format::Srt => format!(
                "{}\n{} --> {}\n{text}\n\n",
                i + 1,
                timestamp(start),
                timestamp(end)
            ),
            Format::Vtt => format!(
                "{} --> {}\n{text}\n\n",
                timestamp(start).replace(',', "."),
                timestamp(end).replace(',', ".")
            ),
            Format::Txt => format!("{text}\n"),
            Format::Ass => {
                ensure!(
                    start / 10 < end / 10,
                    "第 {} 句不足 1 厘秒，请调整后导出 ASS",
                    i + first
                );
                format!(
                    "Dialogue: 0,{},{},Default,,0,0,0,,{}\n",
                    ass_time(start),
                    ass_time(end),
                    text.replace('\n', "\\N")
                )
            }
        };
        body.push_str(&block);
    }
    Ok(body)
}

/// The caller must obtain explicit confirmation before allowing replacement.
pub fn write_atomic(
    path: &Path,
    source: Option<&Path>,
    text: &str,
    format: Format,
    replace: bool,
    scratch: &Path,
) -> Result<()> {
    ensure!(!text.trim().is_empty(), "没有可以导出的字幕");
    ensure!(
        path.extension()
            .is_some_and(|s| s.eq_ignore_ascii_case(format.extension())),
        "扩展名必须是 .{}",
        format.extension()
    );
    if let Some(dir) = path.parent().filter(|p| !p.as_os_str().is_empty()) {
        ensure!(dir.is_dir(), "无法在此目录保存，请检查目标文件夹");
    }
    if path.exists() {
        if let Some(source) = source {
            if path.canonicalize()?
                == source
                    .canonicalize()
                    .unwrap_or_else(|_| source.to_path_buf())
            {
                bail!("不能覆盖原始影片，请另选保存位置");
            }
        }
        ensure!(replace, "文件已存在，请确认覆盖或另选位置");
        ensure!(path.is_file(), "目标不是文件，请另选保存位置");
    }
    let mut file = tempfile::Builder::new()
        .prefix("ez-subtitle-export-")
        .tempfile_in(scratch)
        .context("无法在工作区写入字幕，请检查临时目录权限")?;
    file.write_all(text.as_bytes())
        .context("写入失败，请检查可用空间")?;
    file.as_file_mut().sync_all()?;
    crate::workspace::publish(file, path, replace)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_times_roundtrip_and_range() {
        let srt = "1\n00:00:03,200 --> 00:00:04,800\n准备好了吗？\n\n2\n00:00:06,500 --> 00:00:08,000\n我们出发吧。\n\n";
        let cues = parse(&srt.replace('\n', "\r\n")).unwrap();
        assert_eq!(render(&cues, 8000, &ExportOptions::default()).unwrap(), srt);
        assert_eq!(
            render(
                &cues,
                8000,
                &ExportOptions {
                    first: Some(2),
                    zero_start: true,
                    ..Default::default()
                }
            )
            .unwrap(),
            "1\n00:00:00,000 --> 00:00:01,500\n我们出发吧。\n\n"
        );
        assert_eq!(timestamp(360_000_121), "100:00:00,121");
        for format in [Format::Vtt, Format::Ass] {
            let text = render(
                &cues,
                8000,
                &ExportOptions {
                    format,
                    ..Default::default()
                },
            )
            .unwrap();
            let next = parse(&text).unwrap();
            assert_eq!(next[1].start_ms, 6500);
            assert_eq!(next[0].text, cues[0].text);
        }
    }
    #[test]
    fn japanese_export_respects_content_order_range_and_missing_translations() {
        let mut cues = vec![
            Cue::new(20, 1000, "车站在哪里？".into()),
            Cue::new(1200, 2500, "前面。".into()),
        ];
        cues[0].translation = "駅はどこですか？".into();
        for format in [Format::Srt, Format::Vtt, Format::Ass, Format::Txt] {
            let mut options = ExportOptions {
                format,
                content: Content::Translation,
                ..Default::default()
            };
            assert!(render(&cues, 2500, &options)
                .unwrap_err()
                .to_string()
                .contains("第 2 句"));
            options.last = Some(1);
            let translated = render(&cues, 2500, &options).unwrap();
            assert!(
                translated.contains(&cues[0].translation) && !translated.contains(&cues[0].text)
            );
            options.last = None;
            for content in [Content::SourceFirst, Content::Both] {
                options.content = content;
                let body = render(&cues, 2500, &options).unwrap();
                assert_eq!(
                    body.find(&cues[0].text) < body.find(&cues[0].translation),
                    matches!(content, Content::SourceFirst)
                );
                assert!(body.contains(&cues[1].text));
            }
        }
    }
    #[test]
    fn refuses_invalid_subtitles() {
        for (a, b, text) in [(0, 0, "x"), (0, 11, "x"), (0, 1, " "), (0, 2, "x\n \ny")] {
            assert!(validate(&[Cue::new(a, b, text.into())], 10).is_err());
        }
        assert!(validate(
            &[Cue::new(0, 5, "a".into()), Cue::new(4, 7, "b".into())],
            10
        )
        .is_err());
        assert!(render(&[], 1000, &ExportOptions::default()).is_err());
    }
    #[test]
    fn cannot_overwrite_without_consent() {
        let dir = tempfile::tempdir().unwrap();
        let temp = tempfile::tempdir().unwrap();
        let path = dir.path().join("测试 中文.srt");
        let save = |source, text, replace| {
            write_atomic(&path, source, text, Format::Srt, replace, temp.path())
        };
        assert!(write_atomic(
            &path,
            None,
            "错",
            Format::Srt,
            false,
            &dir.path().join("missing")
        )
        .is_err());
        assert!(!path.exists());
        save(None, "旧", false).unwrap();
        assert!(save(None, "错", false).is_err());
        assert!(save(Some(&path), "错", true).is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "旧");
        save(None, "新", true).unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "新");
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
        assert_eq!(std::fs::read_dir(temp.path()).unwrap().count(), 0);
    }
}
