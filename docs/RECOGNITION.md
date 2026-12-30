# EZ Subtitle 0.3.0 识别实测

在这台配有 RTX 5070 Ti 的电脑上，建议用 **影片精识** 处理轻声、底噪和多人对白。先要一份快稿时选 **对白增强**。两种模式都能利用独显，并在单次任务中复用已经加载的模型。没有可用独显时会用 CPU。

每部影片各有一种主要语言时选「自动检测」。已知原声语种，尤其片头对白很短时，可直接指定语种。同一条音轨里不同语言交替出现时选「多语种」。它会在停顿处分段判断，同一句里的语种切换仍可能听错。

已有稿件点「识别」可查看上次使用的模型和设备。取消或中断后，未手改的稿件可在原项目换模式重试，已生成的部分会存入「历史稿」。已完成、已修改或导入字幕的稿件重新识别时会另建项目，保留原稿。多音轨影片可先试听，选对白最清楚的那一轨。

本文使用公开真人录音、人工混音和项目样片。没有拿到用户所试影片的路径和漏句时间点。表中的错误率只代表这些测试材料。语音、参考稿、识别结果均在本机处理。

## 速度由哪些因素决定

模型大小会改变计算量。应用还决定用哪块设备、每部片加载模型几次、检测哪些声音、怎么分段，以及哪些片段需要补听。同一段录音用时会随这些条件变化。

测试机为 Windows 11 x64、Intel Core Ultra 7 270K Plus、32 GB 内存、NVIDIA GeForce RTX 5070 Ti 16 GB。使用发布配置编译的命令行转写引擎，CPU 推理最多用 8 个线程。显卡通过 [whisper.cpp 的 Vulkan 后端](https://github.com/ggml-org/whisper.cpp#vulkan-gpu-support)工作。

同一段 **122 秒** 英语录音由 7 段正常朗读和 8 段真人耳语拼成，包含停顿。每组单独启动进程，从探测媒体、检查模型完整性、加载模型开始，到生成 SRT 结束。第一轮按测试顺序运行，第二轮逆序运行。下表取两轮均值。首句时间按识别引擎首次提交字幕计，不含打开桌面程序。

| 模式 | 模型 | 设备 | 两轮用时 | 平均完成 | 首句出现 |
|---|---|---|---|---:|---:|
| 基础识别 | small | CPU | 17.331 / 17.133 秒 | 17.23 秒 | 1.81 秒 |
| 对白增强 | small | CPU | 16.328 / 16.270 秒 | 16.30 秒 | 1.65 秒 |
| 对白增强 | small | 独显 | 4.347 / 4.203 秒 | **4.28 秒** | 1.62 秒 |
| 影片精识 | large-v3 | CPU | 93.590 / 92.816 秒 | 93.20 秒 | 8.33 秒 |
| 影片精识 | large-v3 | 独显 | 9.755 / 9.648 秒 | **9.70 秒** | 4.51 秒 |

固定 large-v3 和识别参数，独显的处理速度约为 CPU 的 **9.6 倍**。固定同一块独显和增强流程，large-v3 用时约为 small 的 **2.27 倍**。因此在这台电脑上，换上更大的模型并启用独显后，整段用时比旧的基础识别减少约 43.7%，不过要多等约 2.7 秒才能看到第一句。

基础识别这次处理 12 组对白，两种增强模式都处理了 18 组。它们多听到了一些轻声片段。影片长短、静音比例、对白密度、语种切换、显存占用和冷启动都会影响速度，不建议按 122 秒样本直接换算整部影片的用时。

为检查显卡争用，也曾同时运行多份测试。这时 16 GB 显存的可用空间一度降到约 0.8 GB，处理明显变慢。上述速度表只使用逐个运行的数据。发现长片突然变慢时，可以在「识别」里确认设备，再看任务管理器中的独显和专用显存占用。

## 轻声和气声

使用 Daniel Rosehill 录制的 [Whispered-Sentences](https://huggingface.co/datasets/Hebrish/Whispered-Sentences)，按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 在本地重采样，分两组各 99 段，段间插入 1.6 秒静音，编码为 AAC。每组另做连续粉红噪声版。两组由同一位说话人录制，第二组包含较多专名和外来词。两组都用于检查和改进程序。

原声语种均指定英语。**漏段**指一次录音的时间范围内没有任何字幕的中点。**词错率**计入整份文稿的替换、漏词和多写的词。两项都越低越好。字幕覆盖一段录音时，文字仍可能有错。

| 录音 | 基础识别漏段 | 影片精识漏段 | 基础识别词错率 | 影片精识词错率 |
|---|---:|---:|---:|---:|
| 第一组，1,212 词 | 32 / 99 | 0 / 99 | 54.54% | 3.88% |
| 第一组加底噪 | 51 / 99 | 0 / 99 | 67.08% | 7.59% |
| 第二组，1,295 词 | 20 / 99 | 0 / 99 | 52.51% | 15.29% |
| 第二组加底噪 | 38 / 99 | 0 / 99 | 68.96% | 21.16% |

两组共 198 段、2,507 词。按总词数合并统计，**原录音漏段从 52 降至 0，词错率从 53.49% 降至 9.77%**。同一批录音加噪后，漏段从 89 降至 0，词错率从 68.05% 降至 14.60%。

第一组再用 **对白增强** 测了一遍。沿用 small 时，漏段从 32 段降至 0 段，词错率从 54.54% 降到 9.24%。同样经过增强处理，换成 large-v3 后降到 3.88%。改用「自动检测」复测第一组时，影片精识同样漏掉 0 段，词错率为 3.88%。

只要检测阶段把一句话跳过，后面的模型就没有机会听到它。第二组加噪后的 99 段中，仍有 14 段的词错率超过 50%，建议重点回听专名、金额和口音较重的段落。

## 普通话、英语、日语

使用 Conneau 等人的 [Google FLEURS 测试集](https://huggingface.co/datasets/google/fleurs)，按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 在本地拼接为三段各约 10 分钟的 MP4。每份含多位朗读者，分别用自动检测识别。参考文字仅在识别后评分时读取。

| 语种与评分方式 | 基础识别 | 影片精识 |
|---|---:|---:|
| 普通话 56 段，原始参考稿字错率 | 255 / 1,923 = 13.26% | 155 / 1,923 = 8.06% |
| 普通话同组，剔除未读括注后的字错率 | 176 / 1,844 = 9.54% | 76 / 1,844 = 4.12% |
| 英语 63 段，词错率 | 84 / 1,386 = 6.06% | 73 / 1,386 = 5.27% |
| 日语 46 段，字错率 | 337 / 2,283 = 14.76% | 102 / 2,283 = 4.47% |

普通话有五段参考稿含录音中没读出的英文括注，表中保留两种统计口径。简繁体只在评分时统一。日语保留汉字、假名和数字。英语按连续字母或数字分词，数字写法、缩写和空格也会影响得分。各语种应在同一行比较。

在日语朗读的第二句，基础识别把「住所」写成了「重所」。影片精识把这个词写对后，使用同一台电脑上的 Hy-MT2 翻译，得到「当地企业的地址」。这一小段还验证了离线双语 SRT 导出，译文与原文保持相同的时间码。

## 影片里容易出错的场景

[场景测试](../tests/film_speech.py)把公开语音按固定音量混合。用同一条 19 词的英语录音作为目标，统计编辑距离。插入了其他说话者的话时，错误数可以超过 19。

| 场景 | 基础识别词错误数 | 影片精识词错误数 |
|---|---:|---:|
| 英语叠加低 3 dB 的粉红噪声 | 5 | 1 |
| 单声道，日语说话人比英语说话人低 10 dB | 2 | 1 |
| 5.1，中置英语，侧边是日语和噪声 | 28 | 2 |
| 5.1，中置静音，只有左前声道说话 | 1 | 1 |

以上只衡量能否听清目标人声。**同一声道两个人同时说话时，仍不能保证两路都能写出来。** 增强模式会在声道布局明确时突出中置，保留其他方向的声音。预览、导出时间轴和原片音轨不会经过这一步处理。

另外测试了三种情况。日语、低 30 dB 的普通话和英语依次出现时，「多语种」识别出了三种语言。两段响亮对白中间插入一条低 35 dB 的合成英语短答，识别出了 “Blue door”。37 秒静音、强弱粉红噪声和纯音的组合没有生成字幕。短样本通过仍不能排除实际影片中出现误识别。

## 90 分钟的时间轴检查

[长片测试](../tests/long_media.py)把项目里同一段 38 秒的英语旁白连续播放 143 次，得到 **90 分 34 秒**的素材。11 句参考词组共出现 1,573 次。用重复素材可以对比同一句在片头、片中和片尾的时间误差，无法据此预测剧情片的准确率或用时。

| 检查项 | 基础识别既有记录 | 影片精识 |
|---|---:|---:|
| 命令行从启动到输出 SRT | 630.02 秒 | 236.56 秒 |
| 参考词组完全匹配 | 1,570 / 1,573 | 1,544 / 1,573 |
| 文字匹配且起止误差均在 0.5 秒内 | 1,565 / 1,573 | 1,544 / 1,573 |
| 完全匹配词组的最大起点误差 | 0.74 秒 | 0.29 秒 |
| 完全匹配词组的最大终点误差 | 0.93 秒 | 0.25 秒 |

影片精识输出 1,680 条字幕。分句不同会让字幕条数与参考词组数量不同。固定抽查的 30 句和每轮第一句均通过。29 次文字差异集中在两处，18 次把 “moves” 写成 “moved”，11 次把 “We’d” 写成 “We”。因此，清晰旁白用 small 也有优势，建议根据实际片段选择模式。

**直接运行便携版**，相同样片从导入后到识别完成用了 **255.65 秒，约 4 分 16 秒**。首批字幕在 5.21 秒出现。应用启动到显示模型就绪另用 1.79 秒。引擎和桌面分两次运行，桌面测试同时进行界面操作和性能采样，两者用时之差不能全部归于界面开销。

桌面测试边识别边修改第一句，完成后撤销这次修改。跳到片尾时播放头和字幕均定位到最后一句，导出的 1,680 条字幕与命令行输出的文字、起止时间逐条一致，关闭重启后可以恢复。两次测试都记录到 Vulkan 使用 RTX 5070 Ti。

## 识别流程

1. **先找出对白。** 不改动原文件和播放音轨。在选中的原声上减少低频轰鸣，同时用整句与短句两种增益检测人声。原来的音量增强需要窗口中出现连续两秒的低音量，现在也会单独提升短暂轻声的音量。
2. **缺口单独补听。** 如果空档里有足够长的声音高于底噪，暂时遮掉已识别区域，用新的检测状态复查空档。细小敲击、平稳底噪、明显不合时长的长句和部分低置信度文本会被过滤。整段解码后发现有语音却没有字幕的区间，也会单独复查。
3. **给相邻对白保留少量上文。** 确认语种后可参考短停顿前的文字，辅助判断时态和专名。长停顿、音频重叠、存疑片段和「多语种」模式不带入这部分上文。
4. **在本机推理。** 单片由独立进程加载一次语音模型。显卡不可用时走 CPU，显卡进程意外中断时用同一段音频重试。文字和时间戳回到原片的时钟上。停止任务或退出程序时释放模型。

语音模型使用 [Whisper large-v3 的固定 ggml 权重](https://huggingface.co/ggerganov/whisper.cpp/blob/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-large-v3.bin)，文件大小 3,095,033,483 字节，SHA-256 为 `64d182b440b98d5203c4f9bd541544d84c605196c4f7b845dfa11fb23594d1e2`。两种 Whisper 模型共用 Silero VAD 6.2.0。模型不随发行包分发。

## 复现实测

在已准备本机模型、运行组件和[开发环境](STUDIO.md#构建)的 Windows 电脑上执行。以下命令使用新的临时目录。只有带 `--prepare` 的录音准备命令需要下载上述公开数据。`speech_speed.py --prepare` 只拼接已准备好的本机录音。

```powershell
cargo build --manifest-path src-tauri/Cargo.toml --locked --release --no-default-features --features cli --bin ez-transcribe
$target = (cargo metadata --manifest-path src-tauri/Cargo.toml --no-deps --format-version 1 | ConvertFrom-Json).target_directory
$cli = Join-Path $target 'release/ez-transcribe.exe'
$base = Join-Path '.work' ('speech-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $base | Out-Null

python tests/recorded_speech.py "$base/fleurs" --cli $cli --language all --mode fast --prepare
python tests/recorded_speech.py "$base/fleurs" --cli $cli --language all --mode film
python tests/whispered_speech.py "$base/a" --cli $cli --mode film --prepare
python tests/whispered_speech.py "$base/b" --cli $cli --mode film --prepare --second
python tests/whispered_speech.py "$base/a-noise" --cli $cli --mode film --prepare --ambient
python tests/whispered_speech.py "$base/b-noise" --cli $cli --mode film --prepare --ambient --second
foreach ($name in 'a','b','a-noise','b-noise') {
    python tests/whispered_speech.py "$base/$name" --cli $cli --mode fast
}
python tests/whispered_speech.py "$base/a" --cli $cli --mode dialogue
python tests/whispered_speech.py "$base/a" --cli $cli --mode film --language auto
python tests/film_speech.py "$base/fleurs" "$base/mix" --cli $cli --compare
python tests/speech_speed.py "$base/sample.m4a" "$base/speed" --cli $cli --runs 2 --prepare "$base/fleurs" "$base/a"
python tests/long_media.py "$base/long" --mode film --measure --cli $cli
```

测速要求独显可用。进程只回退到 CPU 时，脚本会中止 GPU 对比。已准备好的录音目录可以省略准备选项。若只重算已有 SRT 的错误率，选择相同模式和语种，给录音测试加上 `--score-only`。

以下桌面验证使用隔离工作区和已经准备好的本机模型。日语翻译一项还要有 Hy-MT2，不会自动下载。长片验证会在识别时修改和撤销第一句，跳到片尾，导出后与命令行输出逐句比对，并通过重启检查恢复情况。

```powershell
$exe = '.\release\EZ-Subtitle-0.3.0-Windows-x64\EZ Subtitle.exe'
python tests/desktop_film.py --exe $exe --gpu
python tests/desktop_translation.py --exe $exe --film --model --speech "$base/fleurs/ja_jp/media/多人朗读.mp4"
python tests/desktop_long.py "$base/long" --mode film --exe $exe
python tests/speech_recovery.py --cli $cli
```
