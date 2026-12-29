# EZ Subtitle 的桌面界面参考

[查看 13 张参考图](visual-references.html)　·　单张视图可按 A 到 M 选图，左右方向键翻页，点图放大，Esc 退出。

参考图由原站提供，打开图册需要联网。图册中的说明是针对 EZ Subtitle 的设计判断。编辑器用本地字体、图标和样片，离线可用。

## 本版选用的两张参考图

- [主参考 M · Video Editor Interface](https://cdn.dribbble.com/userupload/16260739/file/original-4fc62038fe1590a6b439eb1377f3ca07.png?format=webp&resize=1200x900&vertical=center)　沿用大画面、上下两排工具、居中回放、带镜头的时间线和浅黄色播放头。当前剪辑台收起文稿，拖动字幕时把位置反馈放回画面。
- [次参考 I · Hashib Hossain](https://dribbble.com/shots/25257964-Ai-Video-Editor)　把逐句文稿放到左侧。点选文字和镜头定位到同一句，时间线与画面共用一个播放位置。用 Ctrl+B 临时腾出画面空间。
- [查看设计稿](../design/index.html#04)　窗口标志采用两个相向的弧面。摄影样片与配音为本项目单独生成，两张参考图只用于设计研究。

## 桌面软件参考

| 原图与出处 | 建议看的位置 | 在字幕工作中怎样取舍 |
| --- | --- | --- |
| [A　Screen Studio](https://screen.studio/landing/media/v-edit-transcript-poster.jpg) · [产品演示](https://screen.studio/4) | 右侧文字的段落间隔和停顿标记 | 阅读时保留连续的双语句子。把需要注意的词直接标在句中，选中后才出现修改建议。 |
| [B　Premiere](https://helpx-prod.scene7.com/is/image/HelpxProd/Overview%20Text-Based%20Editing?%24png%24=&jpegSize=300&wid=1920) · [文本剪辑说明](https://helpx.adobe.com/premiere/desktop/edit-projects/edit-video-using-text-based-editing/overview-of-text-based-editing.html) | 独立贯穿左侧的文稿和预览下方的时间线 | 让文字有完整的纵向空间。选择一句时，文稿、播放位置和轨道都要指向同一句。 |
| [C　Cap](https://cap.so/illustrations/app.webp) · [工作台介绍](https://cap.so/features/studio-mode) | 标题栏、右侧检查器和画面下的播放键 | 预览旁只放与当前内容有关的工具。颜色只给当前操作和需要确认的状态。 |

## 细节对照

- **D、E　文字层级和边界**　[Linear 的设计复盘](https://linear.app/now/behind-the-latest-design-refresh)展示了[侧栏](https://webassets.linear.app/images/ornj730p/production/b6d6be14c96978b10553cfb9205be1065087e793-3904x2720.png?auto=format&dpr=2&q=95)和[边界](https://webassets.linear.app/images/ornj730p/production/67561baa677fbc429d94edd080e95aecabb6bae2-3904x2720.png?auto=format&dpr=2&q=95)的前后对照。删掉每行重复的按钮，用稳定的缩进和间距维持列对齐，给当前句更清晰的层次。
- **F　审片**　[Frame.io 的播放器](https://blog.frame.io/2024/05/28/frame-io-v4-features-player-and-commenting/)把播放工具固定在监视器下方。回听、跳句、单句循环应当有稳定的位置。悬停时间尺可以看对应帧，移开后继续原来的播放。
- **G　调时**　[Final Cut Pro 的字幕索引](https://support.apple.com/en-my/guide/final-cut-pro/ver4a54140fd/mac)把起止位置分列。调时时需要毫秒精度，读稿时只需要能找到句首。让这两种信息量可以切换。
- **H　轨道**　[Jitter 旧版界面图](https://assets.jitter.video/20200807-ui-revamp.png)里的灰色片段衬托了选中的时间区间。[DaVinci Resolve](https://www.blackmagicdesign.com/products/davinciresolve/edit)让字幕在时间线上直接修剪。原文和译文共用起止时间时，可以把它们作为一段来操作。
- **快捷操作**　参考 [IDEA 工具窗口](https://www.jetbrains.com/help/idea/new-ui.html) 和 [VS Code 布局](https://code.visualstudio.com/docs/configure/custom-layout)。按需要收起面板，恢复时保持之前的尺寸和位置。菜单提供稳定的名称和键盘提示。

## 设计师概念稿

概念稿用来研究画面构成和选择状态，功能是否真的顺手，还要在原型里试。

| 来源 | 值得测试的细节 | 潜在问题 |
| --- | --- | --- |
| [I　Hashib Hossain](https://dribbble.com/shots/25257964-Ai-Video-Editor) | 镜头缩略图和段落的对应关系 | 连续同一镜头时，重复缩略图会浪费文稿宽度。 |
| [J　Kristy · Orizon](https://dribbble.com/shots/22315456-Video-Editor-Web-Application) | 直接点选预览中的文字 | 编辑期间需要暂停播放，避免输入中的字幕被下一句替换。 |
| [K　Arditø · Emura](https://dribbble.com/shots/25940048-ClipBot-AI-Video-Editing-Web-App) | 工具跟随选中的片段出现 | 工具浮层容易挡住波形或拖动把手。 |
| [L　Eugene Dobrik](https://dribbble.com/shots/25875475-Video-Editor-prototype-designed-in-Figma) | 安静的监视器和集中排布的工具 | 频繁切换模式会打断回听。主操作应保留在同一窗口。 |

## 必须在真实内容上检验的三个问题

1. **扫读**　用同一份《光影练习》样片，检查长译文、空译文和普通双语句混排时，是否仍能轻松找到下一句。
2. **定位**　在第 8 句回听、改字、校时，再撤销。观察选中状态、时间码、画面和轨道会不会失去对应关系。
3. **窗口变化**　在 Windows 常见缩放下拖动分隔线，保持文稿、监视器和时间线可同时操作。
