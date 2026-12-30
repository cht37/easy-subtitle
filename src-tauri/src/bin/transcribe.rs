//! Acceptance harness. The desktop app calls the same engine and writer.
use anyhow::{bail, ensure, Context, Result};
use ez_subtitle::{
    domain::{RecognitionMode, Stage},
    engine::Engine,
    media::Tools,
    models::Models,
    subtitles::{render, timestamp, write_atomic, ExportOptions, Format},
    workspace::Workspace,
};
use std::{env, path::PathBuf, time::Instant};
use tokio_util::sync::CancellationToken;

const USAGE: &str = "ez-transcribe <影片> [--track <流编号>] [--mode fast|dialogue|film] [--language auto|multi|zh|ja|en|ko|fr|de|es|it|pt|ru] [--output <字幕.srt>] [--overwrite] [--probe]\nfast 用 small 做基础识别。dialogue 用 small 增强对白。film 用 large-v3 精识。multi 按对白段检测语种。\n可用 EZ_RUNTIME_DIR、EZ_MODEL_DIR 和 EZ_TEMP_DIR 指定运行组件、模型与临时目录。EZ_SUBTITLE_CPU_ONLY=1 禁用显卡。命令行不会下载模型。";

fn main() -> Result<()> {
    if env::args().nth(1).as_deref() == Some("--help") {
        println!("{USAGE}");
        return Ok(());
    }
    let workspace = Workspace::open()?;
    #[cfg(windows)]
    workspace.configure_process();
    run(workspace)
}

#[tokio::main(flavor = "current_thread")]
async fn run(workspace: Workspace) -> Result<()> {
    let mut args = env::args().skip(1);
    let Some(file) = args.next() else {
        bail!(USAGE)
    };
    let source = env::current_dir()?.join(file);
    let mut output = source.with_extension("srt");
    let mut track = None;
    let mut language = String::from("auto");
    let mut mode = RecognitionMode::Fast;
    let mut overwrite = false;
    let mut probe = false;
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--output" => output = PathBuf::from(args.next().context("缺少输出路径")?),
            "--track" => track = Some(args.next().context("缺少音轨编号")?.parse::<u32>()?),
            "--language" => language = args.next().context("缺少语种")?,
            "--mode" => {
                mode = match args.next().as_deref() {
                    Some("fast") => RecognitionMode::Fast,
                    Some("dialogue") => RecognitionMode::Dialogue,
                    Some("film") => RecognitionMode::Film,
                    _ => bail!("请选择 fast、dialogue 或 film"),
                }
            }
            "--overwrite" => overwrite = true,
            "--probe" => probe = true,
            _ => bail!(USAGE),
        }
    }
    let runtime = env::var_os("EZ_RUNTIME_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("runtime"));
    let engine = Engine {
        tools: Tools::new(
            runtime
                .canonicalize()
                .context("请运行 npm run runtime 准备运行组件")?,
        ),
        models: Models::new(workspace.models, &workspace.temp),
    };
    let begin = Instant::now();
    let media = engine.tools.probe(&source).await?;
    if probe {
        println!("{}", serde_json::to_string_pretty(&media)?);
        return Ok(());
    }
    ensure!(
        track.is_some() || media.tracks.len() <= 1,
        "多音轨影片请先用 --probe 查看编号并指定 --track"
    );
    let track = track
        .or(media.default_track())
        .context("影片没有音轨，无法从声音生成字幕")?;
    media.check_track(track)?;
    ensure!(
        !output.exists() || overwrite,
        "目标文件已存在，请换一个文件名或明确使用 --overwrite"
    );
    let status = engine.models.status_for(mode.group()).await;
    ensure!(
        status.missing_bytes == 0,
        "请在桌面版准备 {} 和 Silero VAD ({})",
        mode.model_name(),
        status.directory.display()
    );
    let cancel = CancellationToken::new();
    let signal = cancel.clone();
    tokio::spawn(async move {
        if tokio::signal::ctrl_c().await.is_ok() {
            signal.cancel()
        }
    });
    let mut cues = vec![];
    let mut device = None;
    let result = engine
        .transcribe(&media, track, &language, mode, cancel, |batch| {
            if batch.device.is_some() && device != batch.device {
                device = batch.device;
                eprintln!("{} · {}", mode.model_name(), device.as_deref().unwrap());
            }
            eprintln!(
                "{:.2}s {:?} {} / {} {} +{}",
                begin.elapsed().as_secs_f64(),
                batch.stage,
                timestamp(batch.processed_ms),
                timestamp(media.duration_ms),
                batch.language.as_deref().unwrap_or(""),
                batch.cues.len()
            );
            cues.extend(batch.cues);
            Ok(())
        })
        .await?;
    match result {
        Stage::Complete => {}
        Stage::Silent => bail!("未检测到可识别的人声"),
        _ => bail!("任务已停止，未写入文件"),
    }
    let save_start = Instant::now();
    let srt = render(&cues, media.duration_ms, &ExportOptions::default())?;
    write_atomic(
        &output,
        Some(&source),
        &srt,
        Format::Srt,
        overwrite,
        &workspace.temp,
    )?;
    println!(
        "{} 句 · 总计 {:.2} 秒 · 导出 {:.2} 毫秒 · {}",
        cues.len(),
        begin.elapsed().as_secs_f64(),
        save_start.elapsed().as_secs_f64() * 1000.0,
        output.display()
    );
    Ok(())
}
