# EZ Subtitle 技术选型

[产品需求](PRD.md) · [系统与交互设计](DESIGN.md) · [桌面设计稿](../design/README.md)

**首版目标为 Windows 10 / 11 x64。** 用户拖入一部没有配套字幕的影片，软件在本机转写原声、按讲话时间生成字幕，允许校对并导出 UTF-8 SRT。模型准备好后，这条路径可以断网执行。

## 已确定的方向与当前进度

| 范围 | 正式版方案 | 当前仓库 |
| --- | --- | --- |
| 桌面端 | Rust + Tauri 2，Windows 使用 WebView2 | [Rust 宿主](../src-tauri/src/desktop/)、WebView2 和 NSIS，保留原 C# 原型 |
| 界面 | React + TypeScript + Vite | [React 工作台](../app/)已接入 Tauri，原型仍可独立运行 |
| 字幕编辑 | 文稿、画面、时间线共享同一份字幕，首要交付格式为 SRT | SQLite 保留原始片段和编辑稿，支持逐句回放、调时和原子写入 |
| 自动转写 | whisper.cpp 和多语言 Whisper small、large-v3 | [本机转写引擎](../src-tauri/src/engine.rs)接入音轨解码、Silero VAD、轻声复检和分段语种检测，日文长句按假名与词组边界调整切分 |
| 中日双向翻译 | 本机 CPU 推理，翻译模型独立准备 | [Rust 翻译任务](../src-tauri/src/translation.rs)通过匿名管道调用 [llama.cpp 工作进程](../tools/translation/worker.cpp)，复用现有字幕 ID、SQLite 编辑事务和撤销历史 |

原有 [C# 宿主](../desktop/Program.cs)与[静态页面](../index.html)作为交互对照保留。Windows 和 macOS 版的构建、验证与限制见[工作台说明](STUDIO.md)。下文保留初始选型依据。

## 组件选择

| 职责 | 首选方案 | 选择依据与使用边界 |
| --- | --- | --- |
| 窗口与系统集成 | Rust、Tauri 2、NSIS | 管理文件访问、后台进程、取消任务和安装包。Windows 继续使用 [WebView2](https://v2.tauri.app/reference/webview-versions/)，能沿用原型的页面布局和字体。 |
| 交互与构建 | React、TypeScript、Vite | 文稿、播放器、时间线和导出对话框分组件维护。TypeScript 定义命令与返回数据类型。Node.js 用于开发和构建。 |
| 状态与绘制 | Zustand、Canvas、虚拟列表 | 按字幕 ID 更新可见行。波形、缩略图和播放头按可见时间范围绘制。逐帧播放位置由播放器驱动，避免整棵 React 组件树逐帧更新。 |
| 视觉与控件 | Tailwind CSS、Radix UI、Lucide React | 用 CSS 变量统一设计稿中的颜色和尺寸。复用菜单、对话框的键盘行为，字幕轨和调时手柄单独实现。 |
| 后台任务 | Tokio、Serde、Tauri 命令与通道 | 命令发起一次操作，[通道](https://v2.tauri.app/develop/calling-rust/)持续返回进度和分段结果。视频帧、原始音频和模型权重留在本机处理端。 |
| 媒体读取 | [ffprobe](https://ffmpeg.org/ffprobe.html)、[FFmpeg](https://ffmpeg.org/ffmpeg.html#Stream-selection) | 探测媒体和音轨，显式选择音轨，按需解码为 16 kHz 单声道 PCM。首轮验证 MP4、H.264、AAC。播放支持和音频解码能力分别检查。 |
| 语音与静音 | [whisper.cpp](https://github.com/ggml-org/whisper.cpp)、Silero VAD | CPU 检测人声。对白增强和影片精识通过独立进程复用模型，优先在 Vulkan 独显上推理，失败时可用 CPU 重试。字幕按原片时钟和原声语种输出。 |
| 字幕生成 | Rust 时间轴与断句模块 | 保留原片时间，综合停顿、标点、词组和显示长度断句。导出前检查时间合法性，使用编辑后的稿件。 |
| 本地数据 | SQLite、rusqlite | 保存项目、任务、原始转写片段和编辑稿。一次提交一批稳定结果，失败重试保留已确认的修改。 |

### 为什么选择 Rust 和 Tauri

C# 宿主已能完成窗口管理、保存对话框和 WebView2 通信，直接复用的迁移成本最低。正式版选择 Rust，主要考虑本地进程与缓冲区的生命周期管理，以及后续复用桌面代码的空间。需要付出的成本是重接 Windows 窗口行为、文件交互和构建流程。首版只验收 Windows。

音频解码和模型推理仍由 FFmpeg 与原生推理引擎完成。更换宿主语言不能直接推算整片处理速度。评估时分别记录冷启动、首句出现、整片处理、内存峰值和编辑延迟。

## 识别引擎如何定型

基础识别使用 [Whisper 多语言 small](https://github.com/ggml-org/whisper.cpp/blob/master/models/README.md) 作为基线。对白增强复用 small，影片精识使用 large-v3。含 Silero VAD 的下载大小分别约为 466 MiB 和 2.88 GiB。首次下载前显示空间需求并征得同意。模型与应用分开管理，用户无需手动安装推理环境。[同机对比与边界](RECOGNITION.md)

| 对照项 | 要验证的问题 |
| --- | --- |
| whisper.cpp | 原生分发和纯 CPU 推理是否满足普通电脑的需求。官方将[逐词时间戳](https://github.com/ggml-org/whisper.cpp#word-level-timestamp-experimental)标为实验能力，重点检查长句拆分时的对齐误差。 |
| [Faster-Whisper](https://github.com/SYSTRAN/faster-whisper) | 用同一批素材对比逐词时间戳、VAD、耗时和内存。若对齐改善明显，再评估 Python 与 CTranslate2 的分发成本。 |
| 模型和硬件 | 先固定模型、语言、解码参数与硬件比较引擎，再单独改变精度、模型或加速后端。记录实际使用的配置和回退原因。 |

用普通话、英语各至少 10 分钟清晰对白，以及包含背景音乐、长静音、多音轨和重复台词的片段进行对照。再选一部至少 90 分钟的影片检查累积漂移。按[验收标准](PRD.md#首版验收)记录字错率、词错率和 30 句人工标注的起止误差。速度同时记录总耗时与影片时长的比值。已有样片和交互测试只验证界面行为。

## 实施顺序

1. **验证真实识别。** 做通单音轨 MP4 到 SRT 的本地路径，用无配套字幕的影片验证声音来源、断句、静音、时间同步和导出。
2. **接入桌面工作台。** 用 React 复现关键画板，在 Tauri 中接入选轨、进度、取消、校对和保存。对照[原型测试](../tests/prototype_smoke.py)逐项检查行为。
3. **验证交付。** 在无开发环境的 Windows 电脑上检查安装、首次模型准备、断网运行、长片资源占用及异常恢复。发布前核对随包二进制、模型、字体和图标的来源及许可。

0.2.0 新增的翻译入口在识别结束或导入字幕后使用。它与语音识别分别征得模型下载同意。两种模型都固定版本、字节数和 SHA-256。翻译组件没有网络端口，运行库与 whisper.cpp 分目录放置。不使用翻译功能也能直接导出原文。当前的[批量识别](STUDIO.md#批量识别)支持逐片翻译、补译缺失字幕和批量导出 SRT，尚未接入字幕压制或云端识别。

0.2.1 的[工作区配置](../src-tauri/src/workspace.rs)由桌面应用和 CLI 共用。二者在启动推理、媒体处理或 WebView2 之前解析路径。模型与个人文稿保留在工作区，下载、预览、识别和导出暂存文件放入独立的临时目录。配置指向的工作区不可用时会报告错误，不回退到系统临时目录。
