<p align="center">
  <img src="docs/ez-subtitle-cover.png" width="100%" alt="EZ Subtitle · 在本机制作双语字幕。样片《光影练习》的画面、双语字幕与时间线。">
</p>

<p align="center">
  <a href="#快速开始">快速开始</a>　·　<a href="docs/CLI.md">Agent CLI</a>　·　<a href="docs/STUDIO.md">工作台手册</a>　·　<a href="docs/RECOGNITION.md">识别实测</a>　·　<a href="#参与开发">参与开发</a>　·　<a href="LICENSE">GPL-3.0</a>
</p>

**EZ Subtitle** 是一款适用于 macOS 和 Windows 的本地字幕编辑器。拖入影片，用 Whisper 把对白转成带时间码的初稿。对着画面和波形逐句回听、改字、调时，再把字幕保存到原片旁边。

影片、声音和文稿留在本机。首次识别或翻译时，应用会列出缺少的模型、下载来源和所需空间，等你确认后再下载。模型准备好后可以离线工作。

## 快速开始

### 下载桌面版

登录 GitHub，打开 [Actions → Desktop builds](https://github.com/cht37/easy-subtitle/actions/workflows/desktop.yml)，选择 `main` 上最近一次成功的构建。运行摘要中会显示文件的 SHA-256。

- 私有草稿模式下，点击摘要中的「下载 Windows 和 Mac 构建包」，或在 [Releases](https://github.com/cht37/easy-subtitle/releases) 找到对应构建编号的 **Draft**。查看草稿需要仓库写入权限。
- 常规模式下，在运行页面下方的 **Artifacts** 下载。附件保留 3 天。

| 系统 | 下载文件 | SHA-256 校验文件 |
| --- | --- | --- |
| Windows 10 / 11 x64 | 安装版 `*-x64-setup.exe` 或便携版 `*-Windows-x64.zip` | `SHA256SUMS.txt` |
| Mac（Apple Silicon，macOS 14+） | `*-macOS-arm64.dmg` | 同名 `.dmg.sha256` |

### 先试一段 38 秒的样片

克隆仓库后，用浏览器打开根目录的 [`home.html`](home.html)。拖动播放头，切换「原文」「双语」「译文」，还可以下载[样片的双语 SRT](assets/color.srt)。整个过程无需安装程序或下载模型。

在桌面浏览器中点「试用编辑器」，会打开[交互原型](index.html)。找到第 3 句「剩下的，就交给树叶。」，按 <kbd>R</kbd> 回听，双击改字，拖动黄色片段的边缘调时。样片使用预先编写的中英字幕，自动转写和机器翻译需要桌面版。

### 在 Mac 上处理自己的影片

**Apple Silicon，macOS 14 或更高版本。** 打开 DMG，把 EZ Subtitle 拖到「应用程序」。当前构建使用本地临时签名，未做 Apple 开发者签名和公证。也可以按[Mac 版说明](docs/MACOS.md)从源码启动。

按 ⌘O 选片，或在访达中同时选中影片和同名字幕，用 EZ Subtitle 打开。首次使用默认以「对白增强」识别，优先使用 Metal。系统无法直接播放的素材可按需生成临时兼容预览。按 ⌘E 导出字幕。

![Mac 工作台，系统窗口按钮在项目名左侧，画面、双语文稿和时间线同步定位](docs/ez-studio-macos.jpg)

### 在 Windows 上处理自己的影片

桌面版支持 **Windows 10 / 11 x64**，需要 WebView2。若已有安装包，安装后即可打开。使用便携版时，请完整解压 ZIP，保留主程序旁的 `runtime` 目录。

从源码启动前，请准备 Node.js 24、Rust stable MSVC、Visual Studio C++ 工具和 Windows SDK。在仓库根目录打开 PowerShell，运行以下命令。

```powershell
npm.cmd ci
npm.cmd run desktop
```

首次构建会下载并校验运行组件。语音识别和翻译模型由应用按需管理，可在设置中更改[项目数据目录](docs/STUDIO.md#数据和处理路径)。

![Windows 工作台，文稿、画面、镜头和波形同步定位到第三句](docs/ez-studio-windows.png)

### 用命令行和 Agent 处理字幕

桌面构建包含 `ez-subtitle-cli`，可直接探测音轨、转写、翻译、校验、转换字幕，也能只读导出桌面稿件。Windows 在安装或便携目录中运行 `ez-subtitle-cli.exe`，Mac 在应用包的 `Contents/MacOS/` 中运行。无需打开工作台。

Windows 安装完成时可勾选「将 CLI 添加到当前用户的 PATH」，然后在新终端运行 `ez-subtitle-cli install-skill`。未加入 PATH 时，在程序目录运行 `.\ez-subtitle-cli.exe install-skill`。Mac 使用 `"/Applications/EZ Subtitle.app/Contents/MacOS/ez-subtitle-cli" install-skill`。

在新的 Codex 会话里试试 `$ez-subtitle 把访谈.mp4 转成 SRT，保留已有文件`。[Skill](skills/ez-subtitle/SKILL.md) 会按安装时记录的路径调用 CLI。其他 Agent 可[指定技能目录](docs/CLI.md#安装-agent-skill)。

有 Rust 工具链时，在仓库根目录就能试读样片字幕。以下两条命令无需模型和音视频组件。

```sh
npm run --silent cli -- schema
npm run --silent cli -- inspect assets/color.srt --first 1 --last 2
```

每次调用向 stdout 输出一个 JSON 对象。默认返回带毫秒时间码的字幕，指定 `-o` 才写文件。`--progress` 将逐行 JSON 进度发往 stderr。见 [CLI 调用手册](docs/CLI.md)中的转写、双语导出、stdin 和 Python 示例。

## 从原声到双语字幕

1. **选音轨。** 拖入影片。单音轨自动开始，多音轨可先试听，选对白最清楚的一轨。已有字幕也可以直接导入。
2. **校对时间和文字。** 单击一句定位，按 <kbd>R</kbd> 回听、<kbd>L</kbd> 循环。播放中可独立翻看文稿和时间线，点「回到播放头」恢复跟随。
3. **补上译文。** 内置[中文和日语双向翻译](docs/ez-studio-translation.png)，可单句重译或只补空白行。其他语言可以导入带时间码的 SRT 或 VTT 译稿。按 ⌘K 或 Ctrl+K 搜索「简繁」可预览中文字形转换。
4. **保存字幕。** 按 ⌘E 或 Ctrl+E [预览导出内容](docs/ez-studio-export.png)，选择原文、译文或双语的上下顺序。默认保存同名 UTF-8 SRT，也支持 WebVTT、基础 ASS 和 TXT。导出生成独立文件，原片保持不变。

### 一次处理多部影片

拖入多个音视频文件或一个文件夹即可打开[批量识别](docs/STUDIO.md#批量识别)。也可以在 Mac 上按 ⇧⌘O，在 Windows 上按 Ctrl+Shift+O。可以统一选择识别模式，逐片指定原声语种、试听音轨。第一份稿件完成后就能打开校对，其余文件继续排队识别。

默认只识别原文。需要双语字幕时，在右侧勾选「识别后翻译字幕」，选好目标语言，再点「开始识别并翻译」。每个文件都保存为独立项目，原文和译文共用时间码。已有稿件可点「补译缺失字幕」，跳过已有译文和锁定句。

「SRT 内容」可选仅原文、仅译文或双语上下顺序。可以先校对再批量导出，也可以勾选「同时在原片旁保存 SRT」。重名时自动编号，保留已有字幕。

<img src="docs/ez-studio-batch.png" alt="批量识别界面，左侧显示逐片翻译进度，右侧可选目标语言、SRT 内容和保存方式" width="100%">

### 识别模式怎么选

| 场景 | 推荐模式 | 模型 | 首次下载 |
| --- | --- | --- | ---: |
| 轻声、气声、背景嘈杂或多人对白 | 影片精识 | Whisper large-v3 | 约 2.88 GiB |
| 先出一版快稿，或已经装了 small | 对白增强 | Whisper small | 约 466 MiB |

两种模式在 Mac 上优先用 Metal，在 Windows 上优先用支持 Vulkan 的独显，无法使用时回退到 CPU。表中大小包含共用的 Silero VAD 人声检测模型。中日翻译另需约 1.06 GiB 的 Hy-MT2 模型。

- **不同影片的原声各不相同**，选择「自动检测」。如果片头对白很短，直接指定已知语种通常更稳。
- **同一音轨交替使用多种语言**，选择「多语种」，程序会在停顿处分段判断。同一句内切换语种，或几个人同时开口时，仍要回听确认。
- **想换模型重试**，取消后尚未手改的识别稿可以在原项目重试，已生成的部分会保存在「历史稿」。已完成或手改过的稿件会另建项目，保留原稿。

在 RTX 5070 Ti 上处理同一段 122 秒的英语朗读和耳语录音，「对白增强」平均用时 **4.28 秒**，「影片精识」为 **9.70 秒**。两组均包含加载模型和写出 SRT 的时间。影片的对白密度和硬件会影响实际耗时，详见[速度、漏段与词错率实测](docs/RECOGNITION.md)。

## 参与开发

[`app/`](app/) 是 React 与 TypeScript 工作台，[`src-tauri/`](src-tauri/) 是 Rust 与 Tauri 2 桌面宿主。[语音识别](tools/speech/)和[中日翻译](tools/translation/)各自在本机进程中运行。

[桌面构建工作流](.github/workflows/desktop.yml)在每次推送时分别在 Windows 和 macOS 上运行，也可以在 Actions 中点 **Run workflow** 选择分支手动构建。同一分支连续推送时会取消尚未完成的旧构建。两端独立运行测试、打包和验包。构建不包含模型权重，不会自动发布正式版本。

默认使用 Actions 附件。私有仓库的附件存储额度用尽时，可在 **Settings → Secrets and variables → Actions → Variables** 将仓库变量 `EZ_SUBTITLE_DELIVERY` 设为 `draft`。两个平台都通过后，独立的 **Private draft** 任务会创建一份未发布的草稿，将五个文件全部下载回来校验。只有这个任务具有仓库内容写入权限。草稿需手动清理。额度恢复后，将变量改为 `artifacts` 即可让新构建恢复使用附件。

如果只有交付任务失败，解决上传问题后可选 **Re-run failed jobs**。工作流会从本次运行的缓存恢复已验过的文件，重新校验 SHA-256 后再上传。缓存已过期或被移除时，请用 **Re-run all jobs** 重新构建。

**开发 Mac 桌面版**需要 Xcode Command Line Tools、Node.js 24、Rust stable 和 CMake。在仓库根目录运行以下命令，首次启动会从校验过的源码构建运行组件。

```sh
npm ci
npm run desktop
```

仅预览前端可运行 `npm run dev`，按终端提示打开 Vite 的本地地址。浏览器预览支持样片、文稿编辑、译文导入和导出。

| 开发任务 | 在仓库根目录运行 |
| --- | --- |
| 前端类型检查与单元测试 | `npm run check` 和 `npm test` |
| 准备本机运行组件 | `npm run runtime` |
| 仅编译 Agent CLI | `npm run build:cli` |
| Rust 测试（准备好运行组件后） | `cargo test --locked --manifest-path src-tauri/Cargo.toml --features cli` |
| 生成 Mac 应用、DMG 和 SHA-256 校验文件 | `npm run release`，镜像位于 `release/` |
| 生成 Windows NSIS 安装包 | `npm.cmd run package` |
| 生成安装包、便携目录、ZIP 和 SHA-256 清单 | `npm.cmd run release`，产物位于 `release/` |

更多细节见[构建步骤](docs/STUDIO.md#构建)和[回归验证](docs/STUDIO.md#回归验证)。反馈识别问题时，请注明原声语种、所选模式、实际使用的设备和漏句时间点，无需上传整部影片。

<details>
<summary>产品文档、原型与设计稿</summary>

- [首版产品需求](docs/PRD.md) · [评审稿 PDF](docs/EZ-Subtitle-PRD.pdf) · [技术选型](docs/TECH_STACK.md) · [系统与交互设计](docs/DESIGN.md)
- [设计交付说明](design/README.md) · [14 页设计稿](design/index.html) · [PDF](design/EZ-Subtitle-Design.pdf) · [SVG](design/source/) · [PNG](design/screens/) · [标志图册](design/brand/index.html)
- [交互原型使用与构建](docs/prototype.md) · [原型录屏](docs/ez-subtitle-tour.mp4) · [文稿视图](docs/ez-subtitle-transcript.png)
- [视觉参考](docs/visual-references.html) · [设计取舍](docs/design-references.md) · [同类工具工作流分析](docs/workflow-analysis.md)

</details>

## 许可

原创程序代码采用 [GNU GPL 第 3 版](LICENSE)（`GPL-3.0-only`）。第三方组件、模型和字体依各自许可使用。独立样片、品牌素材和外部参考图不在代码许可范围内，详见[第三方声明](docs/THIRD_PARTY.md)和[样片来源](docs/prototype.md#素材说明)。
