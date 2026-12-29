# EZ Subtitle

**产品目标**　导入一部影片，自动把对白和旁白转成文字，生成与原片同步的字幕并导出。

[首版产品需求](docs/PRD.md)　·　[需求评审稿 PDF](docs/EZ-Subtitle-PRD.pdf)　·　[技术选型](docs/TECH_STACK.md)　·　[系统与交互设计](docs/DESIGN.md)　·　[桌面设计稿 PDF](design/EZ-Subtitle-Design.pdf)

当前仓库提供 Windows 桌面交互原型，采用 C#、WebView2 和原生 JavaScript。文稿、预览和时间线可以联动，外部影片的自动语音识别尚未接入。正式版计划采用 Rust、Tauri 2、React 和 TypeScript。

克隆仓库后可在本地打开 [编辑器](index.html)、[14 页设计稿](design/index.html)和 [Logo 图册](design/brand/index.html)。在 GitHub 上可直接查看[画板目录](design/README.md)和[51 秒录屏](docs/ez-subtitle-tour.mp4)。

![剪辑台，画面下方提供播放、缩放、字幕、镜头和波形](docs/ez-subtitle-preview.png)

## 如何体验

- **Windows 桌面版**　如果已有构建产物，直接打开 `windows\EZ Subtitle.exe`。移动到其他电脑时请完整解压 `EZ-Subtitle-Windows-x64.zip`。目标为 Windows 10 / 11 x64、.NET Framework 4.8 和 Edge WebView2 Runtime。本地构建未签名。
- **离线浏览版**　使用桌面 Chrome 或 Edge 打开 [index.html](index.html)，无需启动服务器。可复制单文件构建产物 `EZ-Subtitle-PC.html` 到其他电脑。
- **样片**　第一次打开会停在《光影练习》第 3 句。按空格播放或双击字幕改字。点「导入素材 → 从头体验自动出稿」可从第 1 句重新体验，原稿会保留在项目列表中。
- **本地素材**　一起拖入同名视频和 SRT、VTT、ASS 或 SSA，也可单独打开媒体或字幕。按 Ctrl+N 新建空稿或粘贴文稿。Ctrl+E 导出 SRT、WebVTT、ASS 或 TXT。

**当前能力**　样片的转录、术语建议和机器翻译采用预置结果。外部音视频支持实际播放、手动制轴、字幕编辑、导入译文和导出文件。尚未接入识别或翻译模型，也不渲染带字幕视频。文字项目保存在本机，外部素材重启后需要重新关联。Windows 和浏览版各自保存工作记录。

![打开文稿后，逐句缩略图位于画面左侧](docs/ez-subtitle-transcript.png)

## 设计与调研

- [设计交付说明](design/README.md) · [PDF](design/EZ-Subtitle-Design.pdf) · [可编辑 SVG](design/source/) · [PNG 画板](design/screens/)
- [操作、快捷键和已知限制](docs/prototype.md) · [13 张参考图](docs/visual-references.html) · [设计取舍](docs/design-references.md)
- [VideoCaptioner 与 auto-subtitle 的工作流分析](docs/workflow-analysis.md)

## 本地构建

`index.html`、`src/` 和 `assets/` 是可直接运行的前端源码，`desktop/` 是 Windows 的 WebView2 宿主。生成的安装目录、单文件网页和 zip 归档由 Git 忽略。主程序无需 npm 安装。

```powershell
node tools/bundle.mjs
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\tools\build-windows.ps1
```

Windows 脚本在本地 .NET Framework C# 编译器上构建，第一次会从 NuGet 获取固定版本的 Microsoft.Web.WebView2，并检查包的 SHA-256。使用 `-SkipBundle` 可以复用已有的单文件原型。

## 测试与重建设计稿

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

Windows 程序支持 `--verify` 自检，用独立临时工作区验证播放、文稿切换、文件输出和窗口状态，结果位于 `output/playwright/native.log`。工具默认不修改个人工作记录。
