use clap::{Args, CommandFactory, Parser, Subcommand};
use ez_subtitle::{
    domain::RecognitionMode,
    engine::LANGUAGES,
    models::ModelGroup,
    subtitles::{Content, Format},
    translation::Target,
};
use serde_json::{json, Value};
use std::path::PathBuf;

/// EZ Subtitle · 本机字幕工具。每次调用在 stdout 返回一个 JSON 对象。
#[derive(Parser)]
#[command(name = "ez-subtitle-cli", version, disable_help_subcommand = true)]
#[command(
    after_help = "使用 <命令> --help 查看参数。字幕输入支持 UTF-8 SRT、VTT、ASS 或 JSON，用 - 从 stdin 读取。\n默认返回带毫秒时间码的 cues。只有指定 --output 才写字幕文件。只有 download --yes 会联网。"
)]
pub struct Cli {
    /// 将逐行 JSON 进度写入 stderr
    #[arg(long, global = true)]
    pub progress: bool,
    #[command(subcommand)]
    pub command: Command,
}

#[derive(Subcommand)]
pub enum Command {
    /// 列出机器可读的命令、参数、默认值和可选值
    Schema,
    /// 为当前用户安装 ez-subtitle Skill，并记录此 CLI 的绝对路径
    InstallSkill {
        /// 技能的父目录，默认使用 $CODEX_HOME/skills 或 ~/.codex/skills
        #[arg(long, value_name = "DIR")]
        skills_dir: Option<PathBuf>,
        /// 更新已有的技能说明、界面信息和 CLI 路径，保留其他文件
        #[arg(long)]
        overwrite: bool,
    },
    /// 检查运行组件、工作区及各组模型的校验结果和下载来源
    Doctor,
    /// 仅下载指定组缺少的模型并校验 SHA-256
    Download {
        #[arg(value_enum)]
        group: ModelGroup,
        /// 确认已获准下载该组模型，先用 doctor 检查来源和大小
        #[arg(long, required = true)]
        yes: bool,
    },
    /// 读取本地音视频的时长、画面和音轨信息
    Probe { media: PathBuf },
    /// 从音视频生成字幕，可同时翻译
    Transcribe {
        media: PathBuf,
        /// 容器内的音频流编号，来自 probe 的 tracks[].index。多音轨必填
        #[arg(long)]
        track: Option<u32>,
        /// 原声语种，multi 按对白段检测
        #[arg(long, value_parser = LANGUAGES, default_value = "auto")]
        language: String,
        /// fast 基础识别，dialogue 对白增强，film 影片精识
        #[arg(long, value_enum, default_value = "dialogue")]
        mode: RecognitionMode,
        /// 中日互译的目标语种，省略时仅转写
        #[arg(long, value_enum)]
        target: Option<Target>,
        #[command(flatten)]
        output: Output,
    },
    /// 用本机模型补齐缺失的中日译文，保留原文和时间码
    Translate {
        input: PathBuf,
        /// 中文译日语用 ja，日语译中文用 zh
        #[arg(long, value_enum)]
        target: Target,
        #[command(flatten)]
        output: Output,
    },
    /// 校验字幕和时间码，仅返回摘要
    Validate {
        input: PathBuf,
        /// 可选的影片时长上限（毫秒）
        #[arg(long)]
        duration_ms: Option<u64>,
    },
    /// 读取字幕为 JSON，或按指定格式转换
    #[command(visible_alias = "inspect")]
    Convert {
        input: PathBuf,
        #[command(flatten)]
        output: Output,
    },
    /// 只读列出桌面版项目
    Projects,
    /// 按项目 ID 读取或导出桌面版字幕
    Export {
        id: String,
        /// 仅在项目的编辑版本与此值一致时导出
        #[arg(long)]
        revision: Option<u64>,
        #[command(flatten)]
        output: Output,
    },
}

#[derive(Args)]
pub struct Output {
    /// 写入本地文件，按 .srt、.vtt、.ass 或 .txt 扩展名选择格式
    #[arg(short, long, value_name = "FILE")]
    pub output: Option<PathBuf>,
    /// 不指定输出文件时，将渲染结果放入 JSON 的 text 字段
    #[arg(long, value_enum)]
    pub format: Option<Format>,
    /// 导出内容。both 译文在上，source-first 原文在上
    #[arg(long, value_enum)]
    pub content: Option<Content>,
    /// 从第几句开始，从 1 计数（包含）
    #[arg(long)]
    pub first: Option<usize>,
    /// 到第几句结束（包含）
    #[arg(long)]
    pub last: Option<usize>,
    /// 将所选第一句的开始时间移到零
    #[arg(long)]
    pub zero_start: bool,
    /// 允许替换已存在的输出文件，始终保护输入文件
    #[arg(long, requires = "output")]
    pub overwrite: bool,
}

/// Derive the machine-readable catalog from the very same parser as --help.
pub fn schema() -> Value {
    let mut cli = Cli::command();
    cli.build();
    let mut commands = json!({});
    for command in cli.get_subcommands() {
        let mut args = vec![];
        for arg in command.get_arguments() {
            if arg.get_id() == "help" {
                continue;
            }
            let mut spec = json!({
                "name": arg.get_id().as_str(),
                "required": arg.is_required_set(),
                "takesValue": arg.get_action().takes_values(),
            });
            if let Some(long) = arg.get_long() {
                spec["flag"] = json!(format!("--{long}"));
            }
            if let Some(help) = arg.get_help() {
                spec["description"] = json!(help.to_string());
            }
            if let Some(default) = arg
                .get_default_values()
                .first()
                .filter(|_| arg.get_action().takes_values())
            {
                spec["default"] = json!(default.to_string_lossy());
            }
            let values = arg.get_possible_values();
            if !values.is_empty() {
                spec["choices"] = values.iter().map(|v| json!(v.get_name())).collect();
            }
            args.push(spec);
        }
        commands[command.get_name()] = json!({
            "description": command.get_about().map(ToString::to_string),
            "aliases": command.get_visible_aliases().collect::<Vec<_>>(),
            "arguments": args,
        });
    }
    let mut schema = json!({"version": env!("CARGO_PKG_VERSION")});
    schema["commands"] = commands;
    schema
}
