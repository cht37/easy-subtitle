# EZ Subtitle 0.2.0 本机字幕工作台

[产品需求](PRD.md) · [交互设计](DESIGN.md) · [技术架构](TECH_STACK.md) · [运行组件与许可](THIRD_PARTY.md)

## 从原片到字幕

1. Windows 10 / 11 x64 上打开 `release\EZ-Subtitle-0.2.0-Windows-x64\EZ Subtitle.exe`。可直接运行，须保留同层的 `runtime` 目录。也可以运行 `release\EZ-Subtitle-0.2.0-x64-setup.exe` 安装到当前账户。
2. 直接拖入影片或点击「选择影片」。首轮推荐 H.264 画面、AAC 音轨的 MP4。只有一条音轨时会自动开始。多音轨可先试听 12 秒，拖动滑块可跳过片头。
3. 首次使用前，应用会列出缺失的本机模型和所需空间。点「同意并下载」后，仅请求缺失或校验失败的模型文件。准备完成会接续当前影片。点「暂不下载」可以保留项目，稍后再识别。
4. 左侧会逐段显示字幕。空格播放，单击一句定位，R 回听，L 循环。双击改字，点击起止时间精调。可直接拖动选中片段的边缘，按住 Alt 暂停吸附，Esc 放弃拖动。
5. 按 Ctrl+E 核对预览。默认保留原片时间，按影片主文件名另存为 UTF-8 SRT。确认路径后写入。若重名，Windows 会先询问是否覆盖。完成后可打开所在文件夹。

应用需要 WebView2 Runtime。构建产物没有代码签名，未在全新 Windows 10 电脑上验证安装。使用便携版时请先完整解压 ZIP。构建产物、模型、临时目录和个人稿件均不入库。

![本机工作台内置样片与文稿](ez-studio-windows.png)

### 日语原声与中日翻译

1. 导入前打开「原声语种」，选择「自动检测」或「日语」。若开头是其他语言、音效或很短的对白，建议指定日语。多音轨可先试听。已完成的项目可点「识别」另建一份稿件，不会覆盖校对结果。
2. 出稿后点「翻译」，或按 Ctrl+K 搜索「中日双向翻译」。也可直接导入已有字幕或粘贴文稿。应用参考识别语种、假名和音轨标记预选方向。只有汉字的短句可能判断不准，可手动调整。支持中文到日语，以及日语到简体中文、台湾繁体或香港繁体。
3. 点「翻译全部」或「补译缺失的」后，若本机缺少翻译模型，会单独列出下载来源、空间和目录。点击「同意并下载」才会请求 [Hy-MT2-1.8B Q4_K_M](https://huggingface.co/tencent/Hy-MT2-1.8B-GGUF) 约 1.06 GiB。点击「暂不下载」仍可编辑、导入译文和导出原文。两种方向共用同一模型。模型就绪后，翻译全程在本机 CPU 上运行。
4. 批量翻译会跳过锁定句和已有译文。点「停止并保留已译」可保存已完成的句子，之后继续补译。使用「翻译此句」或「重新翻译」处理单句，替换已有内容前会再确认。点击「编辑此句」可手填译文。每次操作保留原文和时间轴，按 Ctrl+Z 撤销。
5. 「导入译文」接受带时间码的 UTF-8 SRT 和 VTT，以起点相差不超过 350 毫秒且时间有交集为条件，一对一匹配。预览确认后只填入空白译文。中文译文的简繁设置不会改动日文原稿。
6. 预览下方的「字幕显示」可切换仅原文、仅译文或双语上下顺序。Ctrl+E 可另选导出内容。仅译文模式会检查所选范围，缺译时提示第一句待补译字幕的编号。双语模式下，尚未翻译的句子只显示原文。

本机翻译逐条处理。建议先回听日语人名、地名、同音词以及跨句的台词，再校对代词、语气和上下文。影片、声音和字幕只在本机处理。

![使用导入的中文译文校对日语原文](ez-studio-translation.png)

图中使用 [项目原有样片](../assets/color.mp4) 和[专门编写的日文测试字幕](../tests/fixtures/color.ja.srt)。样片原声是英语，中文来自[已有稿件](../assets/color.srt)。这组素材用于核对双语排版与时间码。真实日语识别使用下文的 FLEURS 录音。

### 校对和恢复

- Ctrl+B 切换文稿栏，T 切换时间线，F 专注预览，G 切换辅助线。Ctrl+G 输入时间，Ctrl+K 搜索命令或字幕。时间可写成 `8.12`、`00:08.120` 或 `01:03:20,500`。
- Ctrl+F 查找或替换。N 在空隙添加，S 在播放头处拆句，M 合并下一句。Ctrl+Z 撤销，Ctrl+Y 重做。锁定的句子不能直接改动。撤销历史只在当前编辑会话中保留。
- 识别结束后，打开右上角「更多选项 → 中文简繁转换」。选择原文或译文，可逐处核对简体中文、台湾繁体或香港繁体的字形差异，确认后一次保存。锁定句和时间码不变。支持 Ctrl+Z 撤销整次转换。
- 点击「识别」可换音轨或手动指定原声语种。重新识别会另建稿件，原稿仍在「全部项目」里。取消保留已稳定的段落和手改，标注「未完成」，允许导出已有部分。异常退出后再次启动会将中断的任务标为未完成。重试从头识别。
- 选择同名影片和字幕可直接校对，也可单独导入 UTF-8 SRT、WebVTT 或基础 ASS/SSA。导入单独影片时不会自动读取相邻字幕。Ctrl+N 新建文稿，纯文本按每行三秒暂排，仅用于手动制轴。样片使用预置双语字幕。
- 可复制全文，或导出指定范围、双语字幕、WebVTT、基础 ASS 和 TXT。ASS 使用厘秒精度。预览字号与高度不写入 SRT。工作台支持本机翻译，尚未接入视频压制和多影片批处理。

## 数据和处理路径

默认目录为 `%LOCALAPPDATA%\com.ezsubtitle.studio`。项目保存在 `studio.sqlite3`，模型保存在 `models\`。可在启动前通过绝对路径 `EZ_SUBTITLE_DATA_DIR` 和 `EZ_MODEL_DIR` 分别指定项目目录和模型目录。移动项目数据前请先退出程序。每个工作区同时只允许一个窗口写入。

| 模块 | 实际行为 |
| --- | --- |
| [媒体读取](../src-tauri/src/media.rs) | ffprobe 获取媒体时长和容器流号，FFmpeg 校验首帧。按所选音轨流式解码为 16 kHz 单声道 PCM，按原片起点补足延迟与静音。 |
| [本机模型](../src-tauri/src/models.rs) | 固定多语言 Whisper small 与 Silero VAD 6.2.0 版本，合计 488,487,065 字节。下载到临时文件并确认长度和 SHA-256 后就位。识别时不会自动请求网络或切换到云端。 |
| [翻译任务](../src-tauri/src/translation.rs) | Rust 从当前项目版本读出候选句，验证独立的翻译模型文件（1,133,080,448 字节），启动一个[本机工作进程](../tools/translation/worker.cpp)。通过有长度限制的 UTF-8 管道逐句推理，同一任务内复用相同台词的译文。无 HTTP 服务，不将台词写入命令行。原文和译文按字幕 ID 配对，保存复用 SQLite 编辑事务和撤销历史。 |
| [翻译侧栏](../app/TranslationPanel.tsx) | 通过 Tauri 通道显示进度，忽略文稿版本不一致的结果。只对新生成的中文译文应用本地 OpenCC 字典。已有译文、锁定句和手动导入的文字保持原样。 |
| [推理](../src-tauri/src/engine.rs) | 使用随包的 whisper.cpp b5907 CPU 进程。按 28 秒窗口处理 PCM。临时副本上根据局部峰值平滑提升低音量片段，保留采样位置。先检查人声，优先从停顿切块。连续说话时在交界两侧各保留 1.8 秒上下文。独立获取 VAD 时间，避免把去除静音后的相对时间当成原片时间。 |
| [断句](../src-tauri/src/alignment.rs) | 使用整数毫秒和左闭右开区间。结合原声停顿、词级时间、标点和词组确定边界。缺少词级依据时保留原段回听。仅在人工加入的重叠区按时间与文本去重。 |
| [项目存储](../src-tauri/src/store.rs) | SQLite 事务按批保存项目、任务、原始片段及可编辑字幕。过期任务不能写入。编辑按版本提交，后续批次跳过与已存在字幕重叠的区间。拆句、合并保留来源。 |
| [工作台](../app/) | React、TypeScript、Zustand、Radix UI、Tailwind CSS 和 Lucide。播放时钟单独驱动画面、读数和播放头。文稿按可见行渲染。时间线按视口绘制刻度、波形和缩略图，密集字幕切换为 Canvas。 |
| [交付](../src-tauri/src/subtitles.rs) | 导出检查版本、非空正文、正时长、顺序、重叠和片长。按显示顺序编号。先在目标目录写入并同步临时文件，再保存到确认的路径。 |

原片只保存路径。移动原片会影响预览和重新识别，已保存的字幕仍可打开和导出。临时推理音频在任务结束或取消时清理。多音轨预览、试听音频和缩略图在窗口关闭时清理。普通话原始结果可能混用简繁体，可在校对时统一。自动检测依赖首个有效语音片段，混合语言、背景音乐、口音和重叠说话建议抽查。部分格式可解码但 WebView2 无法直接播放，届时仍可校对和导出。

## 构建

本机验证使用 Windows 11 x64、Node.js 24、Rust stable MSVC 1.101、Visual Studio C++ 工具、Windows SDK 与 WebView2。构建需要 npm、Cargo、Windows PowerShell 和 curl.exe。首次构建从固定版本的发布包准备运行组件，下载校验规则见 [prepare-runtime.ps1](../tools/prepare-runtime.ps1)。构建脚本不下载模型。翻译进程由 MSVC 编译，使用固定版本的 llama.cpp 头文件、导入库定义与预编译 CPU DLL。若无法自动定位工具链，请使用 x64 Developer PowerShell。

```powershell
npm.cmd ci
npm.cmd run desktop
```

开发命令启动 Tauri 与本机 Vite。只运行 `npm.cmd run dev` 可在浏览器预览样片和文稿编辑，浏览器预览不执行转写和机器翻译，可验证译文导入、编辑与导出。生成安装包和便携版请先关闭开发进程及正在使用的便携版，然后执行下列命令。

```powershell
npm.cmd run release
Get-Content .\release\SHA256SUMS.txt
```

[打包脚本](../tools/package-studio.ps1) 将 NSIS 安装包、便携目录、ZIP 和 SHA-256 清单放在 `release\`，并逐项复读压缩包核对散列。只需安装包时使用 `npm.cmd run package`。若在其他电脑分发，请先核对[第三方组件](THIRD_PARTY.md)与安装环境。

### 独立运行转写引擎

```powershell
npm.cmd run runtime
cargo build --manifest-path src-tauri/Cargo.toml --no-default-features --features cli --bin ez-transcribe
$target = (cargo metadata --manifest-path src-tauri/Cargo.toml --no-deps --format-version 1 | ConvertFrom-Json).target_directory
$cli = Join-Path $target 'debug\ez-transcribe.exe'
& $cli '.\影片.mp4' --probe
& $cli '.\影片.mp4' --language auto --output '.\影片.srt'
```

多音轨须指定 `--track` 并使用探测结果中的容器流号。可指定 `--language ja`、`--language zh` 或 `--language en`。CLI 使用同一引擎与 SRT 写入模块，默认不覆盖文件，不会自行下载模型。可通过 `EZ_RUNTIME_DIR` 指定 CLI 的独立运行组件目录。

## 回归验证

```powershell
npm.cmd run check
npm.cmd test
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo test --manifest-path src-tauri/Cargo.toml --features cli
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --features cli,custom-protocol -- -D warnings
```

集成测试依赖 Python 3、Playwright、Chrome、pywin32、psutil 和 Windows 的 Huihui、Zira 合成语音。先按上文生成 CLI 和便携版。编辑器测试另开一个终端运行 `npm.cmd run dev`。外部播放器测试需要带 libass 的 FFplay。

```powershell
python tests/studio_smoke.py
python tests/translation_session.py
python tests/acceptance.py --player
$exe = '.\release\EZ-Subtitle-0.2.0-Windows-x64\EZ Subtitle.exe'
python tests/desktop_smoke.py --exe $exe
python tests/translation_worker.py
python tests/desktop_translation.py --exe $exe
python tests/distribution.py
python tests/quality.py .work/quality-studio
python tests/long_media.py .work/long-studio --measure
python tests/desktop_long.py .work/long-studio --exe $exe
```

生成测试素材和首次转写后，给 `quality.py` 或 `long_media.py` 加 `--score-only` 可以只重读字幕计分。语言测试目录下的 `score.json` 记录字符或词的编辑距离。长片目录中的 `timing.json` 逐条记录固定的 30 句抽样时间差，还汇总全部参考句和各轮首句的匹配结果。`measurement.json` 和 `desktop.json` 分别记录 CLI 及桌面性能。

[发行包测试](../tests/distribution.py)会比对 SHA-256 清单，核对完整 ZIP 内容并在临时中文路径解压。加 `--desktop` 直接从解压目录运行桌面回归。加 `--seven-zip 'C:\Program Files\7-Zip\7z.exe'` 可调用支持 NSIS 的 7-Zip 解包核对安装文件，不执行系统安装。

[翻译回归](../tests/desktop_translation.py)默认使用独立空目录确认授权、拒绝下载、人工译文导入、重启恢复和双语导出。配对样片会生成 11 句样例 `output/playwright/color.zh-ja.srt`。[翻译会话测试](../tests/translation_session.py)需要运行 Vite 开发服务器，在独立浏览器上下文模拟模型返回值，验证取消、继续、繁简转换、撤销和防止迟到的结果覆盖手改。[进程测试](../tests/translation_worker.py)本地生成单层测试文件，仅验证 DLL、控制标记、Unicode 路径与多轮数据传递，不包含训练权重。仅当已同意并下载正式模型时，才可给翻译回归加入 `--model` 实测双向译文。该测试本身不会下载模型。

识别测试默认使用已准备好的模型。需要验证首次模型准备且允许联网下载 Silero VAD 时，才给 `desktop_smoke.py` 增加 `--check-download`。它在临时目录复用本地 Whisper small，验证拒绝、同意、校验和自动继续。桌面测试使用独立项目和 WebView2 目录，操作自己进程的文件选择框，退出后清理测试稿。测试不会修改操作系统的联网设置或系统音量。

## 本机验证记录

2026 年 12 月 30 日，Windows 11 Pro x64，Intel Core Ultra 7 270K Plus，24 个逻辑处理器，32 GB 内存。使用打包的 CPU 推理组件，Whisper small 多语种模型，Silero VAD 6.2.0，最多 8 个推理线程。第一次准备期间，两份模型从开始落盘到最后写入相隔约 45 秒，均已核对 SHA-256。这个区间根据文件时间记录，未计入连接和确认耗时。

### 构建和回归结果

- Rust 单元与集成测试 34 项、前端单元测试 17 项通过。类型检查、Clippy、Rust 格式、前端格式和集成脚本静态检查通过。
- 编辑器自动化覆盖 960 × 600 到 1920 × 1080 的 7 种窗口尺寸，以及 1,800 条字幕的长稿。桌面测试覆盖 Windows 原生文件选择、保存、拒绝覆盖、简繁转换、试听、取消和项目恢复。
- 从隔离目录按锁文件重新构建，18 个前端产物与打包时的文件逐字节相同。构建工具对按需加载的简转繁字典给出体积提醒，约 1.1 MB，未进入首屏脚本。
- NSIS 包已解包核对。68 个运行文件与便携版一致，另有运行时版本标记。两个主程序仅 Tauri 的安装类型标记有差异。未进行系统安装测试。

### 0.2.0 日语与翻译

日语自动检测和手动指定分别耗时 78.44 秒和 77.80 秒，输出的 114 条 SRT 字幕逐字节相同。对照参考稿采用 Unicode NFKC 归一化，保留假名、日文汉字与数字，不做中文简繁归一。日语长句优先在标点、停顿和短语间断开，对跨越窗口的短片段最多暂留一句，避免把「外交関係」这样的词拆成两条。

Windows 实机覆盖日语音轨选择、译文导入、保护锁定句和手改、撤销、双语顺序、缺译拦截与仅译文另存。发行版实测 11 句中文和日文的原文、译文、起止时间逐句吻合，关闭再打开项目后仍可校对。普通话和英语两份公开录音的输出与 0.1.0 逐字节一致。已核对 Hy-MT2 权重的远端文件头和固定版本摘要，尚未下载正式权重做翻译质量测试。测试用的中文译文为人工示例。

### 首版流程

| 覆盖项 | 观察结果 |
| --- | --- |
| A01、A02　声音来源 | 新建相同画面、不同配音的 MP4，分别得到自行车和咖啡两段内容。双音轨影片能试听并分别识别英文和普通话。FFprobe 正确解复用，独立 FFplay 加载并渲染了 SRT。 |
| A03　停顿与重叠 | 首音轨延迟 3.2 秒时，首句从 3.27 秒开始。分隔重复的两句均保留，中间清屏。去掉长停顿的 44.95 秒英文连续旁白，归一化后 178 个词全部吻合。 |
| A04　长片 | 新建 90 分 34 秒 MP4，音轨取自项目 38 秒样片，循环 143 次。只导入影片，出稿后读取样片参考 SRT。首、中、尾各取 10 句，30 句的起点和终点绝对误差均在 500 毫秒内，最大分别为 200、230 毫秒。最后一句结束于 `01:30:33,570`。 |
| A05　保存和恢复 | 桌面端可在识别期间校对，后续批次保留修改。核对改字、起止时间、撤销、中文路径、拒绝和确认覆盖。长片导出后重读 1,574 条字幕，与撤销手改后的预期稿逐条一致，重启后数量和内容保留。 |
| A06　失败 | 无音轨、全静音、纯测试音、微弱底噪、损坏容器及音轨、取消、无效输出目录均走相应处理分支。取消清理推理音频，稳定稿可导出。检查原片哈希未改变。 |
| A07　本机运行 | 在带中文及空格的目录解压便携 ZIP，41 个文件逐项验哈希。另在中文模型和临时目录下，用包含井号、空格、方括号和百分号的中文片名成功出稿。仅为测试进程保留 Windows 系统路径，HTTP(S) 和 WebView2 指向不可用的本机代理。入口、导入、出稿、回放和导出通过，页面未发起外部资源请求。未对系统物理断网。 |

测试使用独立的 WebView2 配置目录，从启动到检测到「本机就绪」为 0.79 秒，包含自动化连接和模型校验。导入长片后，桌面端第 4.66 秒出现首批字幕，第 587.85 秒完成识别，约为片长的 10.8%。采样时可见列表最多挂载 13 行，进程树工作集峰值约 1,421 MiB。在 1,574 条字幕的文稿上，从触发一次撤销到看到修改生效且已保存为 40.98 毫秒。同一轮测试中的 CLI 在第 2.82 秒交付首批字幕，总耗时 630.02 秒，其中 SRT 写入 7.39 毫秒，进程树工作集峰值约 786 MiB。峰值由 psutil 采样并累加，可能重复计入共享内存。部分测试并行执行，会争用 CPU。这组数据用于检查累积漂移和长稿编辑，仅代表本机和这段循环素材。

固定抽样的 30 句，起点和终点平均绝对误差分别为 49、60 毫秒。全片保留了 10,153 个归一化词，最短一条字幕 1.30 秒，最长 3.84 秒。自动断句允许合并或拆开参考句，因此字幕条数与参考句数可能不同。

| 时间核对范围 | 满足文字匹配且起止均在 ±500 毫秒内 | 匹配句最大起点偏差 | 匹配句最大终点偏差 |
| --- | ---: | ---: | ---: |
| 片头抽查 | 10 / 10 | 185 毫秒 | 220 毫秒 |
| 中段抽查 | 10 / 10 | 170 毫秒 | 230 毫秒 |
| 片尾抽查 | 10 / 10 | 200 毫秒 | 230 毫秒 |
| 每次循环的首句 | 142 / 143 | 75 毫秒 | 930 毫秒 |
| 全部参考句 | 1,565 / 1,573 | 740 毫秒 | 930 毫秒 |

全片中有 3 句存在单词差异，另外 5 句时间偏差超出半秒。只读参考稿做比对时，要求在局部窗口内连续找到全部参考词，比较第一条覆盖字幕的起点和最后一条覆盖字幕的终点。未对识别内容做自动纠错。

### 文字质量

[合成语音测试](../tests/quality.py)使用 Windows Huihui 和 Zira，从不同的句子生成普通话和英语两部 MP4，参考稿留在导入目录外。普通话 652.36 秒，2,344 字中出现 24 个编辑错误，字错率 1.02%。英语 630.97 秒，2,011 词中出现 5 个编辑错误，词错率 0.25%。两次独立转写输出的字幕文件一致。

[真人朗读测试](../tests/recorded_speech.py)使用 Conneau 等人发布的 [Google FLEURS](https://huggingface.co/datasets/google/fleurs) 测试集，按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 使用。固定数据版本 `70bb2e84b976b7e960aa89f1c648e09c59f894dd`，按压缩包顺序取各语种前 600 秒以上的完整录音，拼接并编码为 H.264/AAC 影片。测试素材不随软件分发。转写期间应用只接收影片路径。出稿后用动态规划计算替换、插入和删除次数。比较前统一大小写，去除标点和空格，普通话简繁归一，保留数字的不同写法。

| 样本 | 时长 | 字幕数 | 和参考稿对照 | 错误率 |
| --- | ---: | ---: | ---: | ---: |
| 普通话，56 段，完整参考稿 | 605.62 秒 | 103 | 255 / 1,923 字符 | 13.26% |
| 同一份普通话结果，扣除未朗读的外文括注 | 605.62 秒 | 103 | 176 / 1,844 字符 | 9.54% |
| 英语，63 段，完整参考稿 | 601.14 秒 | 181 | 84 / 1,386 词 | 6.06% |
| 日语，46 段，完整参考稿 | 602.64 秒 | 114 | 337 / 2,283 字符 | 14.76% |

普通话完整参考稿的字错率高于首轮建议目标 10%。逐段回听了全部 10 段含括注的普通话音频，第 9、13、21、34、44 段只读了中文名，未念外文括注。第二行仅从评分参考稿去掉这些括注。保留全部音频、其余括注及原始字幕输出，脚本按固定录音文件名复现两种计分。这里统计的是公开朗读录音片段，未对整份数据集或多人重叠的影视对白作出评估。

最初英语词错率为 19.26%。排查发现部分录音音量过低。每个窗口中有持续约 2 秒的低音量片段时，或不足 2 秒的短片整体很轻时，程序在临时副本上启用平滑增益。按 100 毫秒一帧估算局部峰值，预留前后约 400 毫秒保护正常音量。调整后英语词错率降至 6.06%。保留了正常音量接极轻人声、微弱粉红噪声、长停顿和连续旁白的回归用例。

可选的真人朗读测试首次需下载公开测试片段。每种语言的请求上限为 45 MiB。之后去掉 `--prepare` 可直接从测试目录中的影片重新转写，`--score-only` 只复核已有字幕。

```powershell
python tests/recorded_speech.py .work/fleurs-studio --prepare
python tests/recorded_speech.py .work/fleurs-studio --score-only
python tests/recorded_speech.py .work/fleurs-studio --prepare --language ja
python tests/recorded_speech.py .work/fleurs-studio --language ja --force-language
python tests/desktop_translation.py --exe $exe --speech ".work/fleurs-studio/ja_jp/media/多人朗读.mp4"
```
