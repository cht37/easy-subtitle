# EZ Subtitle 桌面原型

[打开交互原型](../index.html)　·　[查看设计稿](../design/index.html)　·　[查看 51 秒录屏](ez-subtitle-tour.mp4)

## 试用一份双语文稿

1. 点「导入素材 → 从头体验自动出稿」。样片《光影练习》会边播放边逐段补齐文稿。
2. 暂停播放，点第 8 句的「待识别」。当这句就绪后按 R 回听，播到本句结束时自动停下。
3. 双击左侧译文，改成「窗户还留着一条缝。」按 Enter。也可以直接双击画面中的文字修改。
4. 在画面中上下拖动字幕，只调整当前句的位置。切换到另一句确认其他字幕保持原位。
5. 拖动黄色片段的左右边界，调整出入点。拖动文字块中间可将整句移位。按住 Alt 暂时关闭吸附。Esc 取消本次时间调整。
6. 点「校对」。依次对照第 2 句中的 studio、过长的第 6 句和缺译的第 9 句。可以采纳、手动改、保留原稿或锁定已确认的句子。
7. 到「翻译」补齐缺失的译文，检查第 8 句手改内容仍在。「样式」可以预览横屏、方形、竖屏和双语顺序。
8. 按 Ctrl+E 查看文件内容，可选择整份字幕或若干连续句。片段可以保留原始时间轴，也可将首句起点归零。尚未出稿的句子不会写入文件。

![主工作台](ez-subtitle-preview.png)

## 使用自己的素材

- 同时拖入同名视频和字幕会自动配对。单独打开媒体可在播放位置添加字幕，或通过文稿面板导入现有字幕。
- 打开「新建项目 → 空白或粘贴文稿」。留空后可写第一句，普通文本暂按每行 3 秒排列。粘贴带时间码的 SRT、WebVTT 或 ASS 时会保留有效时间。
- 「翻译 → 导入译文」只匹配起点相差不超过 0.35 秒、时间段有交集的空白译文。已锁定或已有译文的句子会跳过。导入前有匹配预览。
- 时间线左端切换合轨和分轨。右上角「…」切换画面剪辑、双语文稿和精调时间码，可调整侧栏和时间线尺寸。单击时间码可手动输入毫秒值。
- 播放时，手动滚动时间线或文稿只会暂停该区域的自动跟随。点播放时间旁的「回到播放头」可恢复时间线跟随。点文稿顶部的「回到当前字幕」或主动跳转会同时定位两处。文稿是否自动跟随仍由偏好设置决定。
- 文字、样式、时间和偏好保存在本机的当前工作区。媒体内容不会存入项目，关闭后需重新选择原文件。Windows 与浏览版的数据隔离。重要字幕请及时导出。

## 常用快捷键

| 操作 | 按键 |
| --- | --- |
| 播放、回听本句、循环 | 空格、R、L |
| 上一句、下一句 | ↑、↓ |
| 前后跳转 2 秒，或微调 0.1 秒 | ←、→ 或英文逗号、句号 |
| 编辑、新增、拆分、合并下一句 | Enter、N、S、M |
| 确认行内修改、换行、取消 | Enter、Shift+Enter、Esc |
| 切换左侧栏、时间线、构图辅助线、全屏 | Ctrl+B、T、G、F |
| 查命令或字幕、查找替换、跳转时间 | Ctrl+K、Ctrl+F、Ctrl+G |
| 放大或缩小时间轴 | Ctrl+滚轮 |
| 新建文稿、导入、保存、导出 | Ctrl+N、Ctrl+O、Ctrl+S、Ctrl+E |
| 撤销、重做、快捷键列表 | Ctrl+Z、Ctrl+Y、? |

部分桌面浏览器会优先处理窗口快捷键。工具栏和主菜单提供相应入口。

## 能力边界

- 样片使用预置时间、文案和翻译建议演示逐段出稿。外部文件暂未接入 ASR 或机器翻译。字幕导出是实际文件，当前不压制视频。
- 支持的音视频编码由当前播放环境决定。为控制内存，单文件超过 50 MiB 或音频解码失败时不绘制波形。仍可用支持的媒体进行回听和调时。
- ASS / SSA 导入提取台词和时间，忽略复杂动画和特效。ASS 导出记录基础字体、颜色和位置，播放器的实际排版可能有差别。画幅用于检查取景，不裁剪源视频。SRT 与 WebVTT 主要保留文字和时间，TXT 为纯文稿。
- 自动保存受本机可用存储限制。撤销记录只在当前会话中保留。工作区内移除项目需要确认，无法撤销，原媒体文件保留。

## 原型本地构建

以下命令从仓库根目录运行。原型由 `index.html`、`src/` 和 `assets/` 组成，`desktop/` 是原型的 C# 与 WebView2 宿主。桌面 Chrome 或 Edge 可直接打开 `index.html`。如需单文件网页或 Windows 原型，请运行以下命令。

```powershell
node tools/bundle.mjs
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\tools\build-windows.ps1
```

Windows 脚本使用本地 .NET Framework C# 编译器，第一次会从 NuGet 获取固定版本的 Microsoft.Web.WebView2 并校验 SHA-256。使用 `-SkipBundle` 可复用已有的单文件网页 `EZ-Subtitle-PC.html`。Windows 10 / 11 x64 需要 .NET Framework 4.8 和 Edge WebView2 Runtime。运行 `windows\EZ Subtitle.exe` 时请保留同层文件，跨电脑复制时请完整解压 `EZ-Subtitle-Windows-x64.zip`。本地构建未经签名，构建产物由 Git 忽略。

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

## 素材说明

两份 38 秒摄影样片均由五张生成画面剪辑，英文旁白由 Sound 合成，波形来自对应的音轨。录屏顶部的六段说明和指针用于演示，未占用编辑器的工作空间。录屏只在实际播放和回听时配入样片原声。

- [《光影练习》视频](../assets/color.mp4) · [双语字幕](../assets/color.srt) · [海报](../assets/color.jpg)
- [《冰岛南岸》视频](../assets/iceland.mp4) · [双语字幕](../assets/iceland.srt) · [海报](../assets/poster.jpg)
- [设计参考与来源](design-references.md) · [界面标志](../design/brand/index.html)

以下是生成样片图像的完整提示词。

### 光影练习 · 主画面

```text
Use case: photorealistic-natural. Generate a borderless widescreen 16:9 landscape film still, 2304 by 1296 if possible. This is a single frame of professional color photography, no type, no UI, no graphic designs. A striking analogue studio fashion editorial titled Color Studies. A beautiful adult 28-year-old fashion model with a confident, quietly curious and pensive gaze, natural warm olive skin, very slight freckles, beautifully defined dark eyebrows, a small sculptural silver earring, slick dark hair tied up into a loose sculptural bun, and a refined pastel lilac pink high-collared poplin shirt, fully clothed. Shoulders and head closeup, on the RIGHT side of the wide composition, in three-quarter profile, looking slightly past camera at a large tropical plant on left. Her eyes at 70% across and 40% down the image. Bold asymmetry. A gorgeous, real towering Burgundy rubber tree plant on the LEFT, with a few large sculptural near-black dark aubergine glossy rubber leaves at several depths filling much of the left half with curved silhouettes and very subtle burgundy and deep green reflections, an elegant stem tilted diagonally. One blurry leaf's edge across the top just grazing her hair, most of her face very clearly visible. In the background, seamless saturated burnt tangerine orange studio wall with a subtle deep coral vertical band, natural light falloff and beautiful leaf shadows. Crisp, clean warm golden-orange directional studio lighting, dynamic slashes of sunlight, soft natural shadow across one cheek, tactile fabric and skin, tasteful and arresting like an art-directed premium fashion short film on 35mm. Understated natural mouth, no caricature. Careful editorial crop, top bun may be cropped, lips and both eyes visible, shoulders in shot. Bottom 17 percent, calmer darker foreground leaf and lilac fabric to allow subtitles to be added later. Medium contrast photochemical print, fine subtle film grain. No hands, no text, no subtitles, no graphics, no grid lines, no logos, no watermark, no interface, no frame borders, full bleed rectangular 16:9 photo.
```

### 光影练习 · 其他四个画面

```text
Use case: photorealistic-natural. Create a production contact sheet of FOUR DIFFERENT live-action 16:9 photographs from this same studio fashion editorial. Overall canvas 16:9 landscape, highest available resolution, ideally 3072 by 1728. EXACT 2 by 2 quadrant layout, hard cuts straight through the centre on both axes. No gutters, no borders, no internal separators. Full bleed. Use reference for this fully clothed adult woman's identity, lilac poplin shirt, silver earring, rich tangerine orange paper studio set, sunlight, a real dark rubber plant. Make every quadrant totally different from the supplied hero portrait, not duplicates. Premium art direction, professional modern color photography, tactile film grain. TOP LEFT: a wide behind-the-scenes shot of an empty sunlit industrial studio with huge gridded windows open on left, bright marigold-orange paper backdrop sweeping across the wall curving onto the floor, one black photographic spotlight on tripod, a single lilac stool, a large burgundy rubber plant in the foreground. Strong long shadows. TOP RIGHT: moody extreme macro of waxy glossy aubergine rubber plant foliage, one gorgeous almost black multicolored leaf with vivid vermilion red midrib running across it, sunlight passing through a smaller leaf on a blurry vibrant orange background, no people. BOTTOM LEFT: Cinematic super tight detail shot of a jawline, the silver sculptural earring, the lilac fabric folds and collar of this exact woman with graphic soft leaf shadow falling across crisp lilac cloth, and a sliver of orange background. Eye area is out of the frame. BOTTOM RIGHT: Wider waist-up side profile portrait of this same adult woman in same lilac shirt, on LEFT side of frame, silhouetted with closed eyes and chin slightly upwards facing the sun, hair in high bun with few flyaway strands, striped sunlight and shadow on deep tangerine orange wall behind her, dark leaves enter from the RIGHT. No extra people, no text, no numbers, no words, no lines, no grid, no captions, no logo, no UI, no collage effects. Four simple independent landscape photographs.
```

### 冰岛南岸 · 主画面

```text
Use case: photorealistic-natural. An actual cinematic still, clean borderless 16:9 landscape for a premium Iceland travel documentary. 2048x1152 wide. The camera looks out over the mythic southern Iceland coast at Vík, sideways along towering rugged headlands falling into a restless glacial teal North Atlantic with long streaks of white sea foam and a sweeping volcanic black sand beach, a few basalt sea stacks and receding blue mountains in the distance. Windy rich olive-green moss and rough grasses on majestic dark crag cliffs. A single adult hiker with a vivid burnt orange waterproof hooded shell, hood up, black trekking pants and a small worn matte dark backpack, viewed entirely from behind, stands still on the foreground grassy bluff admiring the view. Hiker is positioned 40 percent across the frame, full body starting near the middle in height, just under 26 percent of frame height, a compelling focal point against the ocean. The ocean and blue grey sea stacks occupy the center-right, mossy cliffs left. Low slanted late-afternoon sunlight catching edges of coat, cliff and grass, shafts of warm honey-colored light break through layered dramatic silver clouds in the top quarter, soft coastal mist, sea spray, unusually beautiful but natural scenery. Cinema camera 35mm lens, detailed realistic textures, subtly analog color response, lovely depth, moody Nordic photographic realism, rich warm highlights against blue-green water and deep ink-green shadows. Bottom 20 percent is darker foreground grass suitable later for captions. Make it feel an authentic single live action film frame, neither CGI nor illustration. No tilt, no architecture, no other people, no text or letters, no titles, no watermark, no subtitles, no user interface, no black bars.
```

### 冰岛南岸 · 其他四个画面

```text
Use case: photorealistic-natural. Create ONE production contact sheet of four distinct widescreen cinematic live-action 16:9 stills from this same Iceland journey, on a wide overall 16:9 canvas at highest available resolution, ideally 3072 x 1728. Exactly 2 columns by 2 rows filling the canvas, all four edge to edge with hard cuts right on the central axes, equal width and height. NO border, NO frames, NO separators, NO gutters, NO labels, NO writing anywhere, NO subtitles. Use the single reference only for palette and atmosphere, do not repeat that view. Cinematically consistent natural 35mm film photography, exquisite details and deep depth, warm grazing gold on misty olive mossy cliffs, dark charcoal and bluish-teal water. Top left quadrant: a quiet little village of scattered white Icelandic houses and one small red-roof church on the grassy hillside just before dawn in mist, blue light with pale pink horizon, long lens. Top right quadrant: very wide aerial tracking perspective of a beautiful long bend of an unmarked black asphalt two lane country road with thin white edge lines curving through bold mossy mountains beside the blue sea and a tiny muted tan car seen from behind driving away towards the horizon, no signs. Bottom left quadrant: top down very clear beautiful graphic overhead drone shot of one pristine swirling wave of bright turquoise sea and intricate organic white sea foam washing diagonally onto a very black volcanic sand beach filling the frame, no horizon. Bottom right quadrant: close and low view across a desolate glistening wet black beach at sundown, the iconic Icelandic basalt sea stacks near Vik, distant sea mist, almost amber light on the far horizon from the very low sun through breaks in grey-blue clouds, gentle wave rolling into the foreground. No lettering, no black bars, no inset frames, nothing between the four different scenes.
```
