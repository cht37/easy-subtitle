# EZ Subtitle CLI

`ez-subtitle-cli` 一次运行一个任务，结束后退出。无需启动桌面窗口或本地服务。除明确授权的模型下载外，字幕处理都在本机完成。

## 找到命令

**Windows** 安装完成页可勾选「将 CLI 添加到当前用户的 PATH（新终端生效）」。首次安装默认不勾选。勾选后，重新打开终端或重启 Agent 宿主，即可从任意目录运行 `ez-subtitle-cli schema`。仅将安装目录追加到当前用户的 PATH，系统 PATH 保持不变。静默安装不会自动开启。重装相同目录时可取消勾选，卸载时也只清理由安装程序添加的条目。

未勾选或使用便携版时，在安装目录或解压后的目录中打开 PowerShell。保留程序旁的 `runtime` 目录。

```powershell
$cli = (Resolve-Path .\ez-subtitle-cli.exe).Path
& $cli schema
& $cli doctor
```

**macOS** 直接使用应用包中的程序。

```sh
cli="/Applications/EZ Subtitle.app/Contents/MacOS/ez-subtitle-cli"
"$cli" schema
"$cli" doctor
```

**从源码运行** 需要 Rust stable 和本机编译工具。以下命令在仓库根目录运行，Windows PowerShell 可将 `npm` 写为 `npm.cmd`。

```sh
npm run --silent cli -- validate assets/color.srt
npm run --silent cli -- inspect assets/color.srt --first 2 --last 3
npm run build:cli
```

独立程序在 `src-tauri/target/release/`，设置过 `CARGO_TARGET_DIR` 时在该目录的 `release/` 下。`npm run --silent cli` 优先使用环境变量 `EZ_CLI` 指定的可执行文件，否则调用 Cargo。找不到 Cargo 时可直接使用已有的本机 release 构建。也可直接用 Cargo 构建。

```sh
cargo build --locked --release --manifest-path src-tauri/Cargo.toml --no-default-features --features agent-cli --bin ez-subtitle-cli
```

从源码探测、识别或翻译前，按 [Windows](STUDIO.md#构建) 或 [Mac](MACOS.md#从源码构建) 说明准备环境，执行一次 `npm run runtime`。字幕文件校验和转换无需这些组件。下文示例用 `ez-subtitle-cli` 指代程序路径，Agent 可直接传入可执行文件的绝对路径。

## 安装 Agent Skill

运行随包 CLI 即可安装[技能说明](../skills/ez-subtitle/SKILL.md)和界面信息。命令不联网，不启动桌面应用，也不需要 Node.js、Python 或模型。

```sh
ez-subtitle-cli install-skill
```

未加入 PATH 时，在上述 PowerShell 示例中运行 `& $cli install-skill`，Mac 运行 `"$cli" install-skill`。默认写入 `$CODEX_HOME/skills/ez-subtitle/`，未设置 `CODEX_HOME` 时写入 `~/.codex/skills/ez-subtitle/`。重启 Codex 或打开能加载新技能的会话，然后直接发出请求。

> $ez-subtitle 检查「访谈.srt」的时间码，导出第 2 到第 5 句为 VTT，时间从零开始。

其他支持 SKILL.md 的 Agent 可用 `ez-subtitle-cli install-skill --skills-dir "/path/to/skills"` 指定技能的父目录。命令会在其中创建 `ez-subtitle`，返回 `data.directory`、`data.cli` 和 `data.changed`。也可以直接复制仓库中的 `skills/ez-subtitle`，并让 Agent 通过 PATH 或 `EZ_CLI` 找到程序。

安装命令将当前程序的绝对路径写入技能目录的 `cli-path.txt`，便携版无需修改 PATH。内容相同时重复执行不会改写文件。搬动程序或升级技能后，用新程序运行 `install-skill --overwrite` 来更新 `SKILL.md`、`agents/openai.yaml` 和 `cli-path.txt`。如有自定义内容，请先备份这三个文件。其他文件保持不变。卸载桌面应用会保留用户的技能目录。

## 给 Agent 的调用约定

- 用 `schema` 读取命令和参数。每个参数的 `flag` 是实际选项名，省略该字段表示位置参数。`required`、`takesValue`、`choices` 和 `default` 分别说明是否必填、是否带值、枚举和默认值。`--help`、`<命令> --help` 和 `--version` 提供纯文本。
- 正常命令的 **stdout 只有一个 UTF-8 JSON 对象**，失败时也要解析。检查 `schemaVersion` 和 `ok`，成功取 `data`，失败按 `error.code` 分支。参数解析失败时 `command` 可能为 `null`。使用 `inspect` 时返回规范命令名 `convert`。
- 可选 `--progress` 将转写、翻译或下载的进度以每行一个 JSON 对象写入 **stderr**。分别读取两条流，长任务要持续消费进度。不要把 stderr 合并进 stdout。
- 退出码 `0` 表示成功，`1` 表示任务失败，`2` 表示参数错误，`130` 表示任务已取消。长任务可用 Ctrl+C，在 Windows 独立进程组中也可发 Ctrl+Break，在 macOS 可发 SIGTERM。

运行 `ez-subtitle-cli validate assets/color.srt` 的返回示例。

```json
{"command":"validate","data":{"cueCount":11,"endMs":37570,"startMs":320},"ok":true,"schemaVersion":1}
```

## 识别、翻译与导出

```sh
ez-subtitle-cli probe "访谈.mp4"
ez-subtitle-cli transcribe "访谈.mp4" --track 1 --language ja --mode dialogue --progress
ez-subtitle-cli transcribe "访谈.mp4" --track 1 --language ja --target zh -o "访谈.双语.srt"
ez-subtitle-cli translate "日文.srt" --target zh --content translation -o "中文.vtt"
ez-subtitle-cli convert "日文.srt" --first 2 --last 5 --zero-start --format srt
ez-subtitle-cli validate "中文.vtt" --duration-ms 38000
```

| 命令 | 行为 |
| --- | --- |
| `probe <媒体>` | 返回 `durationMs`、画面尺寸、编码和 `tracks`。多音轨时必须给转写命令传 `--track`，使用 **`tracks[].index` 中的容器流号**，不要使用数组下标。 |
| `transcribe <媒体>` | 默认 `--mode dialogue --language auto`。模式还可选 `fast` 或 `film`。混合语言用 `multi`，已知语种可指定 `zh en ja ko fr de es it pt ru` 中的一种。结果包含所用音轨、模型、设备和 `detectedLanguages`。 |
| `translate <字幕> --target zh\|ja` | 日译中用 `zh`，中译日用 `ja`。只补所选范围内未锁定且没有译文的句子。转写时指定 `--target` 也能直接生成双语字幕。 |
| `convert <字幕>` 或 `inspect <字幕>` | 默认读取并返回结构化字幕。指定 `--format` 或 `-o` 可转换格式。 |
| `validate <字幕>` | 校验内容、顺序、时长和重叠，返回句数与首尾时间。用 `--duration-ms` 检查是否超出片长。 |
| `projects` | 返回桌面工作区的项目摘要，含 `id`、`stage` 和 `revision`。 |
| `export <项目 ID>` | 只读获取桌面项目字幕。用 `--revision 3` 限定读取版本，稿件已变更或仍在出稿时返回错误。 |

转写、翻译、转换和项目导出共享以下输出规则。普通文件处理不会新建或修改桌面项目。

- 不指定格式和路径时返回 `data.cues`。用 `--format srt|vtt|ass|txt` 在 `data.text` 中取得渲染结果。
- `-o` 或 `--output` 写入独立 UTF-8 文件，返回 `data.output` 绝对路径。格式由扩展名决定，若同时传 `--format` 两者必须一致。目标目录须存在。默认不覆盖，只有明确传 `--overwrite` 才允许替换其他输出文件。不能覆盖直接输入的文件。跨盘保存只支持新文件名。
- `--content` 配合格式或路径使用。`source` 仅原文，`translation` 仅译文，`both` 译文在上，`source-first` 原文在上。执行翻译时默认 `both`，其余默认 `source`。仅译文模式会报告缺译的第一句。
- `--first` 和 `--last` 从 1 开始，包含两端。`--zero-start` 让所选第一句从 0 毫秒开始。转写仍会分析整段媒体。

## 字幕管道与 Python 示例

字幕输入可以是 UTF-8 SRT、WebVTT、基础 ASS/SSA 或 JSON。用 `-` 从 stdin 读到 EOF，单个输入上限 16 MiB。普通多行字幕保留在同一个 `text` 中，不猜测语言和行序。JSON 可传数组、`{"cues":[...]}` 或上一步含 `data.cues` 的成功结果。

```json
[{"startMs":320,"endMs":2900,"text":"おはよう。","translation":"早上好。","locked":false}]
```

`startMs`、`endMs` 为非负整数毫秒，`text` 必填，`translation` 和 `locked` 可省略。以下脚本从样片读取第三句，修改后通过 stdin 转为 SRT，全程无需写入文件。把 `EZ_CLI` 设为程序绝对路径后，在仓库根目录运行。

```python
import json
import os
import subprocess

def call(*args, payload=None):
    result = subprocess.run(
        [os.environ["EZ_CLI"], *args],
        input=None if payload is None else json.dumps(payload, ensure_ascii=False),
        capture_output=True, encoding="utf-8", check=False,
    )
    reply = json.loads(result.stdout)
    if result.returncode or not reply["ok"]:
        raise RuntimeError(reply["error"])
    return reply["data"]

draft = call("inspect", "assets/color.srt", "--first", "3", "--last", "3")
draft["cues"][0]["text"] = "剩下的，就交给树叶。"
srt = call("convert", "-", "--format", "srt", payload=draft)
print(srt["text"])
```

## 运行组件和模型

`doctor` 返回运行目录、`missingTools` 和三组模型的 `ready`、`missingBytes`、文件名、下载 URL 和 SHA-256。检查完成即返回成功，各项是否就绪要单独判断。语音基础识别和对白增强共用 `speech`，影片精识使用 `film`，中日互译使用 `translation`。两组语音模型共用 Silero VAD。

只有在用户同意下载指定组后，才运行例如 `ez-subtitle-cli download speech --yes --progress`。省略 `--yes` 会直接返回参数错误。其他命令遇到模型缺失时不会下载。

CLI 遵循[桌面工作区设置](STUDIO.md#数据和处理路径)。可用 `EZ_SUBTITLE_DATA_DIR`、`EZ_MODEL_DIR`、`EZ_TEMP_DIR` 分别指定项目、模型和临时目录的绝对路径。通过 `EZ_RUNTIME_DIR` 指向完整的本机运行组件目录。`EZ_SUBTITLE_CPU_ONLY=1` 让语音识别仅使用 CPU。

| 常见错误码 | Agent 可采取的动作 |
| --- | --- |
| `track_required`、`invalid_track` | 查看 `error.details.tracks`，选择正确的音频流编号。 |
| `no_audio`、`silent` | 检查音源和所选音轨。没有可用人声时不会写出空字幕。 |
| `runtime_missing`、`model_missing` | 查看 `error.details` 和 `doctor`。模型下载需单独授权。 |
| `input_not_found`、`invalid_subtitles`、`invalid_range` | 检查输入路径、UTF-8 编码、时间码和句子范围。 |
| `output_exists`、`unsafe_output` | 选用新的输出路径，保留已有文件。 |
| `project_busy`、`revision_conflict` | 重新读取项目列表，核对状态和版本。 |
| `cancelled` | 任务已停止。需要时重新发起。 |
