# EZ Subtitle for Mac

当前构建面向 **Apple Silicon、macOS 14 及以上**。已在 Apple M4 上实测。安装包包含应用、FFmpeg、语音识别与本地翻译程序。使用时无需另装 Homebrew、Node.js 或 Python。

![Mac 工作台中的双语字幕、影片预览和时间线](ez-studio-macos.jpg)

## 安装和首次使用

1. 打开 `EZ-Subtitle-1.1.0-macOS-arm64.dmg`，把 **EZ Subtitle** 拖到「应用程序」，推出磁盘映像后启动应用。当前版本使用本地临时签名，未做 Developer ID 签名和 Apple 公证。跨电脑传输后系统可能拦截打开。可在目标机按下文从源码构建。
2. 点右侧样片即可试用校对、播放和导出，无需模型。按 ⌘O 导入自己的素材。也可以拖入文件，或在访达中选择「打开方式」→「EZ Subtitle」。同时选择同名影片和字幕可直接校对。只选影片时会从原声识别。
3. 首次识别默认使用「对白增强」，需要约 466 MiB 的 Whisper small 和 Silero VAD。选择「影片精识」需要约 2.88 GiB，已安装且尚未设置偏好时会自动选中。两者优先使用 Metal，可用内存不足或处理失败时回退到 CPU。「基础识别」始终使用 CPU。
4. 中文和日语双向翻译另需约 1.06 GiB 的 Hy-MT2 模型。下载前会显示来源和空间需求，可选「暂不下载」。安装包不含模型，模型准备好后可以离线使用。
5. 按 ⌘E 检查原文、译文或双语排列，在系统存储面板选好路径。导出后可点「在访达中显示」。导出已有字幕时如需保留原稿，请使用新文件名。

处理多部影片时，按 ⇧⌘O 打开[批量识别](STUDIO.md#批量识别)。勾选「跳过已有字幕的影片」可跳过带内封字幕轨或同名外挂字幕的影片，无法检测画面中的硬字幕。需要双语字幕时，勾选「识别后翻译字幕」，选好目标语言和 SRT 内容，再点「开始识别并翻译」。已有稿件可直接点「补译缺失字幕」。

### 预览和校对

MP4 中的 H.264 画面和 AAC 音轨可直接播放。遇到系统无法播放的 MKV 等素材，可点「生成兼容预览」。应用会在本机生成限于 1280 × 720 以内的 H.264 画面和 AAC 声音副本，纯音频生成 M4A。视频每小时约需 1.2 GB 临时空间，实际大小随片源而变。可随时取消，退出项目后会清理副本。识别、字幕时间码和导出仍使用原片信息。

| 操作 | 快捷键 |
| --- | --- |
| 导入素材、新建文稿 | ⌘O、⌘N |
| [批量识别](STUDIO.md#批量识别) | ⇧⌘O |
| 查命令或跳转时间、查找替换 | ⌘K、⌘F |
| 切换文稿栏、切换时间线 | ⌘B、T |
| 播放暂停、回听本句、循环 | 空格、R、L |
| 编辑、拆句、合并、删除 | Return、S、M、⌫ |
| 临时关闭吸附 | 拖动时按住 ⌥ |
| 撤销、重做 | ⌘Z、⇧⌘Z |
| 导出、本机识别模型 | ⌘E、⌘, |

### 数据位置

默认工作区为 `~/Library/Application Support/com.ezsubtitle.studio/`。访达中按 ⇧⌘G 可直接输入此路径。项目和字幕保存在 `studio.sqlite3`，已校验的模型在 `models/`，任务临时文件在 `temp/`。项目仅记录影片路径，移动原片后仍可打开和导出已保存的字幕。

要改用外接磁盘，请先关闭应用，备份并复制数据库、同名辅助文件和模型到新目录。将新目录的绝对路径写入默认工作区的 `workspace.txt`，保存为单行 UTF-8 文本。请使用完整的 `/Volumes/…` 路径。磁盘断开时应用会提示检查路径。调试时也可以给进程单独设置 `EZ_SUBTITLE_DATA_DIR`、`EZ_MODEL_DIR` 或 `EZ_TEMP_DIR`。

### 从终端调用

应用包内提供 [Agent CLI](CLI.md)，无需启动工作台。可先检查本机环境，再读取影片的音轨编号。

```sh
cli="/Applications/EZ Subtitle.app/Contents/MacOS/ez-subtitle-cli"
"$cli" doctor
"$cli" probe "/Volumes/素材/影片.mp4"
```

将应用移入「应用程序」后，运行 `"$cli" install-skill` 可[安装 Codex 技能](CLI.md#安装-agent-skill)。新会话中用 `$ez-subtitle` 调用，无需编辑 shell 配置。

## 从源码构建

准备 Xcode Command Line Tools、Node.js 24、Rust stable 和 CMake。以下命令均在仓库根目录运行。

```sh
npm ci
npm run desktop
```

首次启动会调用 [prepare-runtime.sh](../tools/macos/prepare-runtime.sh)，下载并核验 FFmpeg、whisper.cpp 和 llama.cpp 的固定版本源码，再编译当前架构的运行组件。缓存位于 `.work/runtime-cache/`。如需限制并行编译，可设置 `CMAKE_BUILD_PARALLEL_LEVEL=4`。构建过程不会下载模型。

| 命令 | 产物 |
| --- | --- |
| `npm run runtime` | `src-tauri/runtime/` 中的本机运行组件 |
| `npm run package` | Cargo 目标目录下的 `release/bundle/macos/EZ Subtitle.app` |
| `npm run release` | 重新构建应用，在仓库 `release/` 生成 DMG 及对应的 `.sha256` |

[打包脚本](../tools/macos/package-studio.sh)会校验签名、架构、系统库依赖及许可文件，挂载只读映像并用其中的 ffprobe 读取样片。可以在保存 DMG 和校验文件的目录中运行 `shasum -a 256 -c EZ-Subtitle-1.1.0-macOS-arm64.dmg.sha256` 核验文件。

## 回归验证

先运行 `npm ci` 和 `npm run runtime`。以下测试无需下载模型。

```sh
npm run check
npm test
cargo test --locked --manifest-path src-tauri/Cargo.toml --features cli
python3 tests/translation_worker.py
```

浏览器回归需要 Python 3.10 或更高版本、Playwright、WebKit 和 Chrome。先在另一终端运行 `npm run dev`。

```sh
python3 -m playwright install webkit
EZ_BROWSER=webkit python3 tests/studio_smoke.py
python3 tests/studio_smoke.py
python3 tests/translation_session.py
```

WebKit 用例在页面内隔离剪贴板和声音。翻译会话测试使用模拟推理结果。真实模型需在应用内单独准备。已有 small 和 Silero VAD 后，可用下列命令验证中英文转写、延迟音轨、微弱人声、损坏文件和进程故障恢复。测试片生成依赖 macOS 的 Samantha、Tingting 系统语音，进程监测需要 Python 的 psutil 包。

```sh
cargo build --locked --manifest-path src-tauri/Cargo.toml --no-default-features --features cli
python3 tests/acceptance.py
python3 tests/speech_recovery.py
python3 tests/long_media.py .work/long-mac --mode dialogue --measure
```

最后一项把样片旁白重复到 90 分 34 秒，验证长时间轴。结果只反映这段合成素材。更多工作流见[工作台手册](STUDIO.md)，运行组件来源见[第三方说明](THIRD_PARTY.md)。

### 本机验证记录

2026 年 12 月 31 日，Apple M4，16 GB 内存，macOS 27.3.1。已验证本机 arm64 包，未验证 Intel Mac 和最低版本 macOS 14 的实机表现。

- 访达「打开方式」识别 12 种音视频和 4 种字幕扩展名。中文、空格和井号文件名可以导入。同名 MP4、SRT 的 11 句日文经本机翻译后导出双语 SRT，起止时间、原文和译文均与项目记录一致。原始文件逐字节不变。
- H.264/AAC 的 MKV 样片可生成兼容预览，播放和定位正常。取消转码或离开项目均会清理临时副本。手动中断测试程序的识别子进程后，CPU 重试成功并保留首尾内容。
- 英语、中文双音轨和延迟音轨检查通过。45.74 秒连续英语合成旁白的 178 个词均与参考稿匹配。静音、测试音、损坏音轨和低声对白另有独立用例。
- 长片测试使用 release CLI、随包运行组件和 Metal「对白增强」。处理用时 511 秒，期间还进行了编译及浏览器测试。片头、中段、片尾各抽 10 句，30 句的起止误差均不超过 235 毫秒。全片 1,573 句参考文稿中，1,571 句逐词匹配，另两处将 “We’d left” 识别为 “We left”，对应时间段都有字幕。143 个重复段的首句均匹配。不同断句会影响输出字幕条数。
