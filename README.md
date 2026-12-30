# EZ Subtitle

**产品目标**　导入一部影片，自动把对白和旁白转成文字，生成与原片同步的字幕并导出。

[首版产品需求](docs/PRD.md)　·　[需求评审稿 PDF](docs/EZ-Subtitle-PRD.pdf)　·　[技术选型](docs/TECH_STACK.md)　·　[系统与交互设计](docs/DESIGN.md)　·　[桌面设计稿 PDF](design/EZ-Subtitle-Design.pdf)

## Windows 工作台 0.3.0

[Rust 与 Tauri 2 宿主](src-tauri/)和 [React 工作台](app/)已接入本地语音识别和中日双向翻译。拖入一部没有字幕的影片，单音轨自动出稿，多音轨可试听和选择。双击改字，按 R 回听，拖动时间线边界调时，按 Ctrl+E 保存同名 UTF-8 SRT。模型准备好后可离线使用。

- **直接运行**　打开 `release\EZ-Subtitle-0.3.0-Windows-x64\EZ Subtitle.exe`，或运行 `release\EZ-Subtitle-0.3.0-x64-setup.exe`。复制到其他电脑时需完整解压便携 ZIP。构建产物由 Git 忽略。
- **工作区**　可指定[项目数据目录](docs/STUDIO.md#数据和处理路径)。转写音频、预览、下载和导出暂存文件位于工作区的 `temp` 子目录，模型保存在 `models`。
- **影片对白**　有耳语、环境噪声或多人对话时，优先试「影片精识」和 Whisper large-v3。已装 small 也可选「对白增强」。两种模式优先使用独显。不同影片各用一种语言时选「自动检测」，同一音轨交替说多种语言时选「多语种」。[识别方式和实测](docs/RECOGNITION.md)
- **首次准备**　Windows 10 / 11 x64 需要 WebView2。应用会先征求下载同意。small 和 Silero VAD 合计约 466 MiB，large-v3 和 Silero VAD 合计约 2.88 GiB。已校验的文件会复用。影片、原声和文稿留在本机。样片使用预置双语文稿，可随时打开。
- **日语和翻译**　原声语种支持自动检测或手动指定「日语」。出稿或导入字幕后，点「翻译」选日译中或中译日。首次使用机器翻译会单独征求同意，下载 [Hy-MT2-1.8B Q4_K_M](https://huggingface.co/tencent/Hy-MT2-1.8B-GGUF) 约 1.06 GiB。可补译、重译单句或导入已有译文。支持仅原文、仅译文和双语两种排列顺序。
- **校对中文**　按 Ctrl+K 搜索「简繁」，预览简体中文、台湾繁体或香港繁体转换。按 Ctrl+Z 可整批撤销。锁定的句子保持原样。
- **重试与浏览**　未手改的识别任务取消后，换语种重试沿用同一项目。已生成的部分可从「历史稿」找回。播放中可以独立滚动时间轴和文稿，点「回到播放头」或文稿定位按钮恢复跟随。
- **从源码构建**　准备 Node.js、Rust MSVC、Visual Studio C++ 工具及 Windows SDK，执行 `npm ci` 和 `npm run desktop`。执行 `npm run release` 生成安装包、便携目录、ZIP 与 SHA-256 清单。

[工作台使用、架构及验证记录](docs/STUDIO.md) · [运行组件来源与许可](docs/THIRD_PARTY.md)

![新 Windows 桌面工作台](docs/ez-studio-windows.png)

## 保留的交互原型

原有 C#、WebView2 与原生 JavaScript 原型作为设计对照保留。以下入口与构建说明仅针对原型。

克隆仓库后可在本地打开 [编辑器](index.html)、[14 页设计稿](design/index.html)和 [Logo 图册](design/brand/index.html)。在 GitHub 上可直接查看[画板目录](design/README.md)和[51 秒录屏](docs/ez-subtitle-tour.mp4)。

![剪辑台，画面下方提供播放、缩放、字幕、镜头和波形](docs/ez-subtitle-preview.png)

### 原型体验

- **Windows 桌面版**　如果已有构建产物，直接打开 `windows\EZ Subtitle.exe`。移动到其他电脑时请完整解压 `EZ-Subtitle-Windows-x64.zip`。目标为 Windows 10 / 11 x64、.NET Framework 4.8 和 Edge WebView2 Runtime。本地构建未签名。
- **离线浏览版**　使用桌面 Chrome 或 Edge 打开 [index.html](index.html)，无需启动服务器。可复制单文件构建产物 `EZ-Subtitle-PC.html` 到其他电脑。
- **样片**　第一次打开会停在《光影练习》第 3 句。按空格播放或双击字幕改字。点「导入素材 → 从头体验自动出稿」可从第 1 句重新体验，原稿会保留在项目列表中。
- **本地素材**　一起拖入同名视频和 SRT、VTT、ASS 或 SSA，也可单独打开媒体或字幕。按 Ctrl+N 新建空稿或粘贴文稿。Ctrl+E 导出 SRT、WebVTT、ASS 或 TXT。

**原型能力**　样片的转录、术语建议和机器翻译采用预置结果。外部音视频支持实际播放、手动制轴、字幕编辑、导入译文和导出文件。尚未接入识别或翻译模型，也不渲染带字幕视频。文字项目保存在本机，外部素材重启后需要重新关联。Windows 和浏览版各自保存工作记录。

![打开文稿后，逐句缩略图位于画面左侧](docs/ez-subtitle-transcript.png)

## 设计与调研

- [设计交付说明](design/README.md) · [PDF](design/EZ-Subtitle-Design.pdf) · [可编辑 SVG](design/source/) · [PNG 画板](design/screens/)
- [操作、快捷键和已知限制](docs/prototype.md) · [13 张参考图](docs/visual-references.html) · [设计取舍](docs/design-references.md)
- [VideoCaptioner 与 auto-subtitle 的工作流分析](docs/workflow-analysis.md)

## 原型本地构建

`index.html`、`src/` 和 `assets/` 是可直接运行的前端源码，`desktop/` 是 Windows 的 WebView2 宿主。生成的安装目录、单文件网页和 zip 归档由 Git 忽略。主程序无需 npm 安装。

```powershell
node tools/bundle.mjs
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\tools\build-windows.ps1
```

Windows 脚本在本地 .NET Framework C# 编译器上构建，第一次会从 NuGet 获取固定版本的 Microsoft.Web.WebView2，并检查包的 SHA-256。使用 `-SkipBundle` 可以复用已有的单文件原型。

## 原型测试与重建设计稿

下列脚本需要 Python 3、Playwright 和 Chrome。生成 PDF 还需 pypdf，安装 Poppler 后会额外渲染校样。录屏需要 FFmpeg。

```powershell
python tools/make_icon.py
node tools/bundle.mjs
python tests/prototype_smoke.py EZ-Subtitle-PC.html
python tools/render_design.py --svg
python tools/print_design.py
python tools/record_tour.py
python tools/package_design.py
```

C# 原型支持 `--verify` 自检，用独立临时工作区验证播放、文稿切换、文件输出和窗口状态，结果位于 `output/playwright/native.log`。工具默认不修改个人工作记录。
