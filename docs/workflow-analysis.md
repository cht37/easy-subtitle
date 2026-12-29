# EZ Subtitle 工作流调研与产品方案

**建议把第一版做成一份能回听、能修改、能随时导出的字幕稿。** 对于用户，打开素材就进入同一份稿件。软件在后台寻找已有字幕、补齐缺失的语音片段、标出值得复听的位置。用户想从哪里看，就优先处理哪里。字幕文件、双语排版和带字幕的视频都从同一份稿件生成。

调研日期为 2026-12-29。范围包括两个项目默认分支的源码、发布资产、部分公开反馈，以及本机 FFmpeg 实验。未下载识别模型或运行两个项目的完整转录流程，无法用这份调研比较识别准确率、模型速度或翻译质量。下文的产品行为与验收目标均为建议。首版暂按 Windows 桌面、本地文件、中文及中英双语场景设计。

## 1. 拿一小时的双语访谈试一遍

设想用户要交付一份中文字幕和一份中英双语字幕，最后也许要竖屏成片。片头有音乐，素材有两条音轨，嘉宾的英文名反复出现。

| 用户正在做什么 | EZ Subtitle 同时做什么 | 能省掉的等待或返工 |
| --- | --- | --- |
| 把访谈拖进来 | 立即允许播放。检查同名字幕、容器内的文本字幕、音轨语言和时长。存在多条候选时给短试听和字幕样例 | 避免用错音轨。找到匹配的时间轴就省掉整次转录 |
| 选择「中英双语字幕」 | 记住交付偏好。没有字幕时，先识别能听到完整说话的一小段，展示真实字号、断行和译文，再连续补齐 | 在处理整片之前就能发现语言、专名或风格选错 |
| 直接跳到 32:00 看嘉宾发言 | 当前片段优先，带少量前后语境。其他片段的进度保留，定位稳定后再调整队列 | 不必等前半小时识别完。仅需片段时可只导出选区 |
| 把一个产品名改对 | 标出相同写法的候选，逐处试听或批量确认。术语表用于后续片段，已确认的其他行保持不动 | 相同问题集中处理一次，避免机器覆盖手改 |
| 查看「待确认」 | 按原因聚合专名冲突、可疑漏句、时间重叠、阅读时间不足、缺译。点击就带前后文回放 | 先用时间解决最可能影响观看的问题，全文仍可随时检查 |
| 先交中文 SRT，再做双语版 | 导出已完成的原文。翻译断网仅挂起缺失批次，切换排版复用原文和译文 | 翻译、字幕文件、视频渲染可以独立完成或重试 |

**最重要的交互是用户可以离开。** 单文件默认自动保存可编辑稿。用户也可以事先指定「完成后保存同名 SRT」，带走批量处理时无需逐条确认。多音轨歧义、缺少权限或需要付费上传时再明确询问。完整交付和「仅导出片段／未完成草稿」分别命名，避免把半成品当成成片交出去。

## 2. 两个项目各自解决了什么

### 更新记录要区分代码、正式版本和可直接安装的版本

| 项目 | 默认分支最后提交（UTC） | 发布记录与解释 |
| --- | --- | --- |
| [auto-subtitle](https://github.com/m1guelpf/auto-subtitle) · 约 2.3k 星 | [2023-11-16 · 124ccb1](https://github.com/m1guelpf/auto-subtitle/commits/main/) | [GitHub Releases](https://github.com/m1guelpf/auto-subtitle/releases) 没有正式发布条目，README 引导从 Git 安装。主分支已有三年多未变 |
| [VideoCaptioner](https://github.com/WEIFENG2333/VideoCaptioner) · 约 16.9k 星 | [2026-05-24 · 95842ec](https://github.com/WEIFENG2333/VideoCaptioner/commits/master/) | [v1.4.2](https://github.com/WEIFENG2333/VideoCaptioner/releases/tag/v1.4.2) 提供 wheel 和源码包。[v1.3.3](https://github.com/WEIFENG2333/VideoCaptioner/releases/tag/v1.3.3) 有 Windows 安装程序，发布于 2025-03-02。2026-06-17 发布的 [ffmpeg-bin](https://github.com/WEIFENG2333/VideoCaptioner/releases/tag/ffmpeg-bin) 是运行依赖 |

两库在核查时都未标为归档。VideoCaptioner 的 [PyPI 发布](https://pypi.org/project/videocaptioner/) 包含 GUI，仓库还有[桌面打包说明](https://github.com/WEIFENG2333/VideoCaptioner/blob/95842ecb5618c0b6a548a336bdfb0eb859bdb501/docs/guide/desktop-release.md)。从 GitHub 下载 Windows 安装包的人可能一直在用旧版。下文论及的是上表中的源码快照，不把源码新功能直接算到旧安装包上。

### auto-subtitle 的强项是用户只需要给出文件

一个命令接收多个视频 → 加载一次 Whisper（默认 small）→ 先逐个抽出 16 kHz 单声道 PCM WAV → 逐个识别 → 直接把模型返回的片段写成 SRT → 默认将字幕烧进 MP4。可以指定只输出 SRT，或在视频之外保留 SRT。其 translate 任务的目标是英语，无法直接指定任意目标语言。见[入口及参数](https://github.com/m1guelpf/auto-subtitle/blob/124ccb1ac17d5b7a27dd81b3d8f8fed6ef1a5408/auto_subtitle/cli.py#L10-L69)、[音频和字幕循环](https://github.com/m1guelpf/auto-subtitle/blob/124ccb1ac17d5b7a27dd81b3d8f8fed6ef1a5408/auto_subtitle/cli.py#L72-L111)、[时间戳与 SRT](https://github.com/m1guelpf/auto-subtitle/blob/124ccb1ac17d5b7a27dd81b3d8f8fed6ef1a5408/auto_subtitle/utils.py#L16-L46)。

- **保留**一条最短操作路径、跨文件复用已加载模型、能独立得到字幕的能力。EZ Subtitle 的同等操作可以是拖入一批文件，选一次交付方式。
- **改掉**全批文件先抽完音频才开始识别的顺序。首个可用结果会被其他文件拖住。模型分段直接当字幕也缺少针对竖屏宽度和阅读时长的调整。[长句反馈 #119](https://github.com/m1guelpf/auto-subtitle/issues/119) 和[压制前校对 #109](https://github.com/m1guelpf/auto-subtitle/issues/109) 都指向这一步。
- **隔离文件**。临时 WAV 和 SRT 依赖去掉扩展名的文件名，两个目录里的同名素材会冲突。默认输出目录为当前目录，MP4 输出名可和输入重合，代码允许覆盖。实际后果随 FFmpeg 和路径而异。[原片损失反馈 #95](https://github.com/m1guelpf/auto-subtitle/issues/95) 是用户报告。EZ 应拒绝写回原片，独立分配临时目录，写完并验证后才将新文件交付。
- **照顾首次运行**。入口导入 Python 的 ffmpeg 模块，[安装声明](https://github.com/m1guelpf/auto-subtitle/blob/124ccb1ac17d5b7a27dd81b3d8f8fed6ef1a5408/setup.py#L3-L16) 仅列 openai-whisper。系统 FFmpeg 程序和 Python 封装分属两层，用户遇到过[缺模块 #60](https://github.com/m1guelpf/auto-subtitle/issues/60) 和[看不到具体错误 #23](https://github.com/m1guelpf/auto-subtitle/issues/23)。

### VideoCaptioner 的强项是每个环节都有可复用的能力

桌面首页把创建任务、语音转录、字幕优化与翻译、视频合成四页通过完成信号串起来，共用任务 ID。支持从中间步骤单独操作。CLI 也能分别运行子命令，完整流程会对纯音频跳过视频合成。[桌面编排](https://github.com/WEIFENG2333/VideoCaptioner/blob/95842ecb5618c0b6a548a336bdfb0eb859bdb501/videocaptioner/ui/view/home_interface.py#L34-L104) · [命令行编排](https://github.com/WEIFENG2333/VideoCaptioner/blob/95842ecb5618c0b6a548a336bdfb0eb859bdb501/videocaptioner/cli/commands/process.py#L24-L130)

| 环节 | 具体实现 | EZ Subtitle 应当怎样用 |
| --- | --- | --- |
| 输入 | [特定目录中已有下载字幕时跳过识别](https://github.com/WEIFENG2333/VideoCaptioner/blob/95842ecb5618c0b6a548a336bdfb0eb859bdb501/videocaptioner/ui/thread/transcript_thread.py#L58-L76)。转录页[可选择音轨](https://github.com/WEIFENG2333/VideoCaptioner/blob/95842ecb5618c0b6a548a336bdfb0eb859bdb501/videocaptioner/ui/view/transcription_interface.py#L176-L241)，FFmpeg [按轨抽取单声道音频](https://github.com/WEIFENG2333/VideoCaptioner/blob/95842ecb5618c0b6a548a336bdfb0eb859bdb501/videocaptioner/core/utils/video_utils.py#L67-L95) | 把「跳过」推广到用户指定的 SRT、外挂文件、内嵌文本轨。核对语言、时间范围及抽样同步，不盲选第一份 |
| 识别 | [五类识别后端共用入口](https://github.com/WEIFENG2333/VideoCaptioner/blob/95842ecb5618c0b6a548a336bdfb0eb859bdb501/videocaptioner/core/asr/transcribe.py#L29-L158)。切块默认 10 分钟、重叠 10 秒、并发 3，本地两种 Whisper 配置为 20 分钟、串行。长音频先整体读入，再用 pydub [生成重叠块](https://github.com/WEIFENG2333/VideoCaptioner/blob/95842ecb5618c0b6a548a336bdfb0eb859bdb501/videocaptioner/core/asr/chunked_asr.py#L21-L152) | 借鉴能力抽象与并发上限。按需解码，限制预读量。分块大小依据首次可见时间、上下文和资源开销调节 |
| 拼接 | [映射到全局时间后在重叠区匹配](https://github.com/WEIFENG2333/VideoCaptioner/blob/95842ecb5618c0b6a548a336bdfb0eb859bdb501/videocaptioner/core/asr/chunk_merger.py#L63-L173)。词级精确、句级模糊，匹配不足时退回时间边界。[测试含中英混说、同音错误和空块](https://github.com/WEIFENG2333/VideoCaptioner/blob/95842ecb5618c0b6a548a336bdfb0eb859bdb501/tests/test_asr/test_chunk_merger.py) | 同时检查时间、内容和覆盖范围。相邻的两个「好」可能都说过。无法判定的接缝进入复听清单 |
| 断句 | [模型建议边界，异常时有规则分支](https://github.com/WEIFENG2333/VideoCaptioner/blob/95842ecb5618c0b6a548a336bdfb0eb859bdb501/videocaptioner/core/split/split.py#L269-L341)，再[回到原词序列取时间](https://github.com/WEIFENG2333/VideoCaptioner/blob/95842ecb5618c0b6a548a336bdfb0eb859bdb501/videocaptioner/core/split/split.py#L661-L771)。原稿仅有句级时间时可[按文本长度估算词时间](https://github.com/WEIFENG2333/VideoCaptioner/blob/95842ecb5618c0b6a548a336bdfb0eb859bdb501/videocaptioner/core/asr/asr_data.py#L165-L208) | 保留真实时间和估算时间的来源标记。先靠停顿、标点、宽度和读速出稿。语义模型只建议分界点，单独校验有无丢词、重排 |
| 翻译与校对 | [分批翻译、缓存并按序号回填](https://github.com/WEIFENG2333/VideoCaptioner/blob/95842ecb5618c0b6a548a336bdfb0eb859bdb501/videocaptioner/core/translate/base.py#L78-L163)，[检查返回的行号集合](https://github.com/WEIFENG2333/VideoCaptioner/blob/95842ecb5618c0b6a548a336bdfb0eb859bdb501/videocaptioner/core/translate/llm_translator.py#L109-L189)。支持[点行回听、合并、删除和选行重译](https://github.com/WEIFENG2333/VideoCaptioner/blob/95842ecb5618c0b6a548a336bdfb0eb859bdb501/videocaptioner/ui/view/subtitle_interface.py#L725-L769) | 改用稳定片段 ID 和修订号，插入或拆句后仍能正确回填。批次部分失败明确显示缺口，保留原文和已完成译文 |
| 导出 | [可跳过合成、封装软字幕或渲染硬字幕](https://github.com/WEIFENG2333/VideoCaptioner/blob/95842ecb5618c0b6a548a336bdfb0eb859bdb501/videocaptioner/ui/thread/video_synthesis_thread.py#L35-L98)，[单语与双语排列分离](https://github.com/WEIFENG2333/VideoCaptioner/blob/95842ecb5618c0b6a548a336bdfb0eb859bdb501/videocaptioner/core/asr/asr_data.py#L275-L302) | 同一稿件派生多种输出。切换单双语或上下顺序只更新布局。硬字幕属于最后一次成片操作 |

#### 容易被忽略的体验问题

1. **设置名没有回答用户最关心的问题。** 桌面初始配置选 [B 接口，断句、优化、翻译默认关闭，生成视频开启](https://github.com/WEIFENG2333/VideoCaptioner/blob/95842ecb5618c0b6a548a336bdfb0eb859bdb501/videocaptioner/ui/common/config.py#L144-L244)。B 接口实现会[上传音频](https://github.com/WEIFENG2333/VideoCaptioner/blob/95842ecb5618c0b6a548a336bdfb0eb859bdb501/videocaptioner/core/asr/bcut.py#L54-L104)。CLI 又有[另一组默认值](https://github.com/WEIFENG2333/VideoCaptioner/blob/95842ecb5618c0b6a548a336bdfb0eb859bdb501/videocaptioner/cli/config.py#L76-L109)。结合[接口含义的提问 #1212](https://github.com/WEIFENG2333/VideoCaptioner/issues/1212)，首屏应明示「本机处理」「需上传音频」「只发送字幕文字」与费用。引擎名放进详情。
2. **能看见时间，不一定方便调时间。** [字幕表格](https://github.com/WEIFENG2333/VideoCaptioner/blob/95842ecb5618c0b6a548a336bdfb0eb859bdb501/videocaptioner/ui/view/subtitle_interface.py#L111-L169) 里只有两个文本列可编辑。EZ 应允许在回听时直接拖动当前句边界，另提供键盘微调、整体平移和撤销。机器建议与手工稿分开保留。
3. **选项与执行能力可能脱节。** [输出选择器](https://github.com/WEIFENG2333/VideoCaptioner/blob/95842ecb5618c0b6a548a336bdfb0eb859bdb501/videocaptioner/ui/components/TranscriptionOutputDialog.py#L20-L28) 遍历[含 VTT 的枚举](https://github.com/WEIFENG2333/VideoCaptioner/blob/95842ecb5618c0b6a548a336bdfb0eb859bdb501/videocaptioner/core/entities.py#L94-L101)，但[保存分派](https://github.com/WEIFENG2333/VideoCaptioner/blob/95842ecb5618c0b6a548a336bdfb0eb859bdb501/videocaptioner/core/asr/asr_data.py#L220-L246) 未接入 VTT，[对应方法](https://github.com/WEIFENG2333/VideoCaptioner/blob/95842ecb5618c0b6a548a336bdfb0eb859bdb501/videocaptioner/core/asr/asr_data.py#L414-L423) 明确未实现。能读 VTT 不代表能写，见 [#1192](https://github.com/WEIFENG2333/VideoCaptioner/issues/1192)。EZ 的菜单和执行端应共用能力表，启动任务前验证目标格式。
4. **进度缓存与项目恢复的语义不同。** [识别缓存](https://github.com/WEIFENG2333/VideoCaptioner/blob/95842ecb5618c0b6a548a336bdfb0eb859bdb501/videocaptioner/core/asr/base.py#L99-L118) 能复用结果，批量任务仍由[内存队列](https://github.com/WEIFENG2333/VideoCaptioner/blob/95842ecb5618c0b6a548a336bdfb0eb859bdb501/videocaptioner/ui/thread/batch_process_thread.py#L38-L71) 管理。[取消单项](https://github.com/WEIFENG2333/VideoCaptioner/blob/95842ecb5618c0b6a548a336bdfb0eb859bdb501/videocaptioner/ui/view/batch_process_interface.py#L437-L443) 调到 [stop_task](https://github.com/WEIFENG2333/VideoCaptioner/blob/95842ecb5618c0b6a548a336bdfb0eb859bdb501/videocaptioner/ui/thread/batch_process_thread.py#L312-L321) 后会清空等待队列。EZ 的取消操作按任务隔离，重启时恢复进度和人工修改，清理缓存不删项目。

以上是代码路径及个别公开反馈，不能据此估计所有用户的故障比例。两个仓库的许可证文件分别为 [VideoCaptioner GPL-3.0](https://github.com/WEIFENG2333/VideoCaptioner/blob/95842ecb5618c0b6a548a336bdfb0eb859bdb501/LICENSE) 和 [auto-subtitle MIT](https://github.com/m1guelpf/auto-subtitle/blob/124ccb1ac17d5b7a27dd81b3d8f8fed6ef1a5408/LICENSE)。VideoCaptioner [网站](https://www.videocaptioner.cn/) 页脚写有 MIT，与本次读取的仓库文件不同。本方案仅借鉴工作流，未引入两库代码。

## 3. 重新安排工作，让人和机器能同时推进

### 三种意图共用同一份稿

| 用户的目的 | 软件应优先做什么 | 主要代价与处理方式 |
| --- | --- | --- |
| 只想看懂正在播放的内容 | 直接在播放器里叠加临时字幕，优先播放处和接下来的语音。可以随时把已看部分留成稿件 | 识别速度可能跟不上播放。明确展示字幕准备到哪里，允许等字幕、继续无字幕播放或先处理一段，不承诺所有机器实时出字 |
| 要交一份校对过的字幕 | 后台补齐全片，前台只把人名、数字、缺译和时间冲突等问题集中给人看。已确认句可锁定 | 分段可能削弱上下文。先形成较完整的语义段再翻译，整片完成时做一次术语与覆盖检查，只有变化处需要复核 |
| 一批文件，无人值守 | 拖入多文件一次选好目标，完成一份就交付一份，后台复用模型。仅把需要决策或失败的项目集中列出 | 优先整体吞吐，默认不为每个文件抢先解码预览。出错的文件单独暂停，其他文件继续。用户打开其中一份时，才提高它的优先级 |

**无需在启动时选择三种模式。** 单文件打开就能看，点击任意一句展开校对，拖入多个文件就出现队列。用户只想在视频中看懂一个片段时，可以在那一段结束后停止。用户要全片交付时，范围始终显示为「全片」，避免跳转让其余部分被遗漏。

最值得先验证的弹性在于工作可以重叠。假设整片识别耗时 12 分钟，人工校对需 8 分钟，第一段半分钟后能改。全片识别完才开始校对要 20 分钟。若两者完全重叠，理论下界为 12 分钟，前提是末段不再需要额外校对、系统能持续提供可编辑内容。这是说明调度收益的假设算例。真实收益要扣除等待末段、跨段复核、计算资源争用等开销。批量无人值守时人工等待接近零，优先减少重复计算和失败重跑。

### 一份可回听的稿件，三个注意点

- **当前位置。** 左侧播放器显示最终字幕，右侧正文随播放滚动。有可靠词级时间时点词回听，只有句级时间时点句回听。选中一段即可重识别。底部只展开当前句附近的波形。首屏显示结果类型、语言与处理位置，模型、并发、提示词放在高级设置。
- **待确认。** 每项解释「为什么值得看」。如同一个人名有两种写法、语音段没有字、译文为空、竖屏字幕超宽。支持先听前后一句、应用建议、保留原稿、下一个。不要把模型的一个分数当作正确率。允许抽查未标记的句子，以免漏检。
- **交付。** 默认先给可编辑 SRT。已有译文可以切换上下行、单语或双语。视频输出分「可开关字幕」和「画面内固定字幕」。前者在封装兼容时复制音视频流，后者要重新编码。先预览复杂片段再压整片。改字永远不剪掉原视频。

这套交互可参考 [Premiere 的文本定位](https://helpx.adobe.com/premiere/desktop/edit-projects/edit-video-using-text-based-editing/overview-of-text-based-editing.html)、[Subtitle Edit 的波形调时](https://subtitleedit.github.io/subtitleedit/features/audio-visualizer.html)和[错误列表](https://subtitleedit.github.io/subtitleedit/features/list-errors.html)。EZ 可以更进一步，把校对优先级直接连接到后台任务队列。

### 先判断缺什么，再启动计算

1. **用户明确给了字幕或项目**，立即打开。内嵌文本轨及同名外挂可作为候选，先抽查开头、中间、结尾的同步与覆盖。多语言、仅含少量强制字幕、同名不同剪辑都要防误用。未覆盖区间先查有没有人声，避免把静音当漏句。
2. **有稿无时间轴**，可在后续版本尝试原稿与语音对齐。标出增删段，低匹配区再识别。对齐能力受语言和模型影响，可参考 [WhisperX 的限制说明](https://github.com/m-bain/whisperX#limitations)。图片字幕和已经烧进画面的文字另需 OCR，不把它们当作可提取文本。
3. **只有音视频**，优先给播放头附近及首个有语音的短窗口出稿。空闲时顺序补齐。连续拖动进度条时只保留最后一个稳定位置。按语音停顿选边界，重叠仅供上下文，给每个时间段分配唯一负责写回的任务。长任务保留后台配额，避免反复跳转导致整片一直无法完成。
4. **只有音频**，省略画面和视频合成。**只需局部片段**，只转该区间和必要上下文，导出时明确采用原片时间或从零开始。

首选验证一个本地引擎。比如 [faster-whisper](https://github.com/SYSTRAN/faster-whisper#usage) 提供逐段迭代、词级时间与语音活动检测，便于验证渐进出稿。任意跳转还需要应用自己管理解码范围、上下文和写回顺序。小窗太碎会损失语境并增加调度成本，优先尝试同一常驻模型，避免全片先用小模型跑一遍、再用大模型覆盖已改好的内容。

### 两种常见的「切分」要分开处理

示例原话为「请打开 EZ Subtitle，然后把画面切成竖屏」。假设有可靠的词级时间，逗号处停顿明显。

| 选择 | 屏幕上显示的内容 | 时间与计算 |
| --- | --- | --- |
| 只改变显示换行 | 第 1 行「请打开 EZ Subtitle，」<br>第 2 行「然后把画面切成竖屏」 | 整条仍为 00:12.000–00:16.400。复用原文和译文 |
| 按停顿拆成两条 | 先出现「请打开 EZ Subtitle」，再出现「然后把画面切成竖屏」 | 例为 00:12.000–00:13.900、00:14.100–00:16.400。重算局部读速和双语对应关系 |

保存语义完整的原话和译文后，再按画幅、字体、行宽和时间生成显示行。专名、数字和单位尽量放在一起。竖屏或双语排不下时优先提示复核，避免擅自删改原意。SRT 播放器实际换行受终端影响，严格样式应通过 ASS 或硬字幕预览确认。

### 让修改只影响必要的部分

项目以本地事务存储保存素材、片段、人工修订、译文、布局和任务进度。原始识别结果只读。每条带稳定 ID、起止毫秒、时间来源、正文修订号和人工锁定标志。翻译与排版引用相应版本。SRT 作为交换格式，无法单独保存全部编辑状态。

| 用户操作 | 需要更新 | 保持不动 |
| --- | --- | --- |
| 只调一条字幕的入点 | 该条和相邻条的重叠、最短时长、读速检查 | 文本、识别结果、译文 |
| 改一处人名 | 该句及用户选择的同名项，核对依赖该上下文的译文 | 其他时间轴、已锁定译文。旧译文可对比 |
| 翻译到一半断网 | 只补失败或缺失的句子。按批返回后核对条目 ID 与版本 | 原文可导出，已完成的译文可以继续编辑 |
| 重新识别选区 | 带上下文解码，只对选区给出新旧差异 | 选区外内容和锁定句。旧任务迟到时不能覆盖新修订 |
| 换画幅、字体或双语顺序 | 重排显示行，必要时重新渲染视频 | 识别、语义文本与未变化的译文 |
| 第 7 块中断后重开 | 验证素材和设置仍匹配，从未提交的块继续。换音轨另存修订 | 已提交的 1–6 块和手工稿。缓存过期不影响项目 |
| 压制失败 | 验证目录、空间、字体和编码器，只重新执行导出 | 已保存的字幕、译文与源视频 |

每项任务保存素材标识、音轨、时间范围、引擎及版本、语言、术语或提示设置等真正依赖的输入。按块提交。排队、处理中、部分可用、待处理、已完成和失败分开显示。翻译服务只收到必要的字幕上下文，联网前说明范围、费用与重试上限。结果存档与可清除的临时音频分开管理。

## 4. 实际做过的验证

在当前 Windows 环境用 FFmpeg / ffprobe 8.1.1 生成临时测试素材。使用合成音调区分音轨，未使用真实视频或上传文件。测试结束已清理临时素材。

| 实验 | 观察 | 对产品的影响 |
| --- | --- | --- |
| 两条音轨，一条 440 Hz，另一条 880 Hz 且推迟 750 ms 开始 | 自动选轨得到 440 Hz。指定第二条音轨得到 880 Hz。该轨在容器中的起点是 0.750 秒，抽取为 16 kHz 单声道 WAV 后声音起点约为 0 | 在这段素材上直接套用 WAV 时间会提前约 750 ms。以媒体播放时间为准记录音频偏移。插入静音与回填偏移二选一，避免补偿两次 |
| MKV 内含中英两行 SRT | 取出字幕后，文本、换行和起止时间一致。单独转 VTT 时间保留。重新封装为 MKV 后两条音轨都在，视频流摘要一致 | 对合适的文本轨可省掉识别，输出可开关字幕时也可以省掉视频重编码。该结果只覆盖本次容器与编码组合 |
| 两个目录都含「访谈 01.mkv」，音轨分别为 440 与 660 Hz | 按 auto-subtitle 的命名规则在内存映射临时路径，只剩一个键。没有在真实文件上执行覆盖 | 临时位置按项目和任务隔离。交付文件冲突时另存带序号的文件 |
| 一小时单声道 AAC，从开头或第 32 分钟取 30 秒 | 解码到 16 kHz 单声道 16 位 PCM，首段 41.10 ms，32:00 片段 40.72 ms，各 0.96 MB。全量 1,021.65 ms，115.2 MB | 可以先给模型当前窗口。只证明这份可定位素材可以快速分段读取，不代表整片转录加速相同比例 |

**测量口径。** 长音频由 48 kHz、440 Hz 测试信号编码成 64 kb/s AAC，封装 M4A。每个场景预热一次，轮换顺序各运行五次取中位数，计入 FFmpeg 进程启动及读完管道的时间。局部读取将 `-ss 1920` 放在输入之前，限制 `-t 30`。完整解码移除这两项，均选择 `-map 0:a:0 -ac 1 -ar 16000 -c:a pcm_s16le -f s16le`。输出字节数不等于峰值内存。本实验未计入模型加载、识别、对齐、翻译、渲染或人工校对。

产品实现可使用 [ffprobe 的结构化输出](https://ffmpeg.org/ffprobe.html)读取流信息，结合 [FFmpeg 显式选流与流复制](https://ffmpeg.org/ffmpeg.html#Stream-selection)处理。若原始时间戳不连续、存在剪辑列表或移除了中间静音，需保留分段时间映射，单一固定偏移不一定够用。

## 5. 第一版的取舍与验收

优先把一条完整使用路径做通，再增加引擎、站点下载、配音、说话人分离、画面 OCR 和高级特效。安装包可借鉴 VideoCaptioner 的 [doctor 自检](https://github.com/WEIFENG2333/VideoCaptioner/blob/95842ecb5618c0b6a548a336bdfb0eb859bdb501/videocaptioner/cli/commands/doctor.py#L37-L49)，将检查移到相应能力首次使用前。比如缺少渲染字体仍能转录，缺少本地模型仍能编辑已有字幕。模型下载失败时保留进度并提供本地导入入口，这也回应了 [#1184 的下载反馈](https://github.com/WEIFENG2333/VideoCaptioner/issues/1184)。以下是建议验收项，尚未作为软件实现。

| 优先级 | 要验证的用户体验 | 可执行的验收场景 |
| --- | --- | --- |
| 首先 | 安装后能开始 | 干净 Windows 机器无需手装 Python 或 FFmpeg。模型下载显示大小、位置并能续传，支持导入本地模型。无 GPU 能在 CPU 运行。未配置密钥仍可编辑 SRT 和本地识别。不因本机运行失败而静默上传 |
| 首先 | 第一段能用、后续不丢 | 同一小时访谈，首段可回听时后台继续。跳到 32:00 后优先处理该处。强制关闭再打开，已提交片段重复识别数为 0，已改行丢失数为 0。取消任务 A 后 B、C 仍正常排队 |
| 首先 | 能听准、改准、调准 | 中英混说、重复短句、片头静音、双音轨偏移分别测试。可点句回听、拆合、拖边界、整体平移、术语批改和撤销。检查接缝有无漏字、重复和时间倒退 |
| 首先 | 有可靠的第一份交付物 | 对中英两行、中文路径、同名文件、无音轨但有字幕、只含音频等分别测试。SRT 回读验证文本与时间。导出与原片同路径时拒绝写入，原片内容不变 |
| 接着 | 翻译与排版可独立返工 | 先接一个翻译后端。模拟漏行、超时和乱序回包。缺译明确标出，原文可以独立交付。改一行只重译受影响内容，切换原文、双语上下顺序时识别和翻译调用均为 0 |
| 接着 | 可靠地交付多种格式 | VTT、ASS、内嵌软字幕和压制逐项做真实读回或播放器验证，验证通过才开放选项。渲染中途磁盘不足，保留稿件和原文件，换目录后只重试渲染 |

**如何判断新流程更好。** 用同一机器、引擎、模型、素材和字幕规范对比「整片处理后校对」与「分段可编辑、按问题校对」。分别测冷启动和热启动。记录从导入到首条可校对字幕、跳转到目标段可用、人工实际操作时长、整片交付耗时、恢复后的重复运算与付费调用。再对照人工参考稿抽查错漏字、时间边界偏差、未译句、断句可读性和未被标记的错误。只有在最终质量相当、原片与手改不丢的情况下，减少的等待和操作才算收益。

**最小可行验证**可以只用一条带独立 SRT 的访谈和一条无字幕的长访谈。第一条验证能否零识别开始校对，第二条验证能否边生成边改、跳转优先和中断恢复。用同一个术语修改与双语导出任务收尾。这个验证比先接入五家识别服务更能说明 EZ Subtitle 的价值。
