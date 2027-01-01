# EZ Subtitle 桌面运行时

EZ Subtitle 的原创程序代码采用 GNU General Public License 第 3 版（`GPL-3.0-only`）。许可证全文见源码根目录的 [LICENSE](../LICENSE)，桌面安装包和便携版在 `runtime/EZ-Subtitle-LICENSE.txt` 中提供副本。程序按原样提供，不附带担保。

第三方程序、依赖、模型、图标和字体各自适用其原有许可。项目附带的两段演示样片由生成画面和合成旁白制作，演示字幕为预先编写的稿件，详见[素材说明](prototype.md#素材说明)。代码许可不涵盖单独的样片、品牌素材和外部参考图。

## 组件与模型

Windows 运行时由 [prepare-runtime.ps1](../tools/prepare-runtime.ps1) 从固定版本的发布包提取并编译本机工作进程。macOS 运行时由 [prepare-runtime.sh](../tools/macos/prepare-runtime.sh) 从固定版本的源码构建。两者均使用 SHA-256 校验下载文件。语音识别和翻译模型分开管理，安装包不含模型。

[EZ Subtitle 0.3.0 源码](https://github.com/cht37/easy-subtitle/archive/refs/tags/v0.3.0.zip)包含[桌面版构建说明](STUDIO.md#构建)、依赖锁定文件和打包脚本。两端均通过独立进程调用 FFmpeg 和 ffprobe，可从同一发布页下载 [FFmpeg 8.1.1 源码](https://github.com/cht37/easy-subtitle/releases/download/v0.3.0/ffmpeg-8.1.1.tar.xz)。Windows 版沿用 Gyan 的 GPLv3 构建，macOS 版使用下述 LGPL 构建。

### macOS 运行组件

应用包中位于 `Contents/Resources/runtime/`，系统提供 WKWebView、Accelerate、Metal 及 VideoToolbox。

- FFmpeg 和 ffprobe 从 [FFmpeg 8.1.1 原始源码](https://ffmpeg.org/releases/ffmpeg-8.1.1.tar.xz) 编译为独立命令行程序。编译选项见 [ffmpeg.sh](../tools/macos/ffmpeg.sh) 或 `ffmpeg -buildconf`。未启用 GPL、nonfree 和网络支持。许可为 LGPL 2.1 或更新版本，见 `ffmpeg-LICENSE.txt`。
- 识别进程、命令行和 VAD 使用 [whisper.cpp b5907](https://github.com/ggml-org/whisper.cpp/tree/b5907) 与该版本自带的 ggml，内嵌 Metal 着色器。翻译进程独立使用 [llama.cpp b13368](https://github.com/ggml-org/llama.cpp/tree/b13368) 的 CPU 后端。[构建配置](../tools/macos/CMakeLists.txt)分别静态链接两个引擎，许可见 `whisper-cpp-LICENSE.txt`、`llama-LICENSE.txt` 和 `nlohmann-json-LICENSE.txt`。
- 部分 Rust 依赖的 crate 包未附带仓库级许可说明。随附声明补入 [objc2 仓库的许可说明](https://github.com/madsmtm/objc2/blob/d7d2fa23ceaa5e6096c923b081040e5d81b3b9df/LICENSE.md)。

### Windows 运行组件及两端共用的模型与素材

- [FFmpeg 8.1.1](https://ffmpeg.org/releases/ffmpeg-8.1.1.tar.xz) 和 ffprobe 使用 [Gyan Windows essentials](https://github.com/GyanD/codexffmpeg/releases/tag/8.1.1) 的独立程序。保留发行包中的 `ffmpeg-LICENSE.txt`、`ffmpeg-README.txt` 和编译配置（运行 `ffmpeg -buildconf` 查看）。该 Windows 构建启用 GPL。
- [whisper.cpp b5907](https://github.com/ggml-org/whisper.cpp/releases/tag/b5907) 提供 Windows x64 CPU 版的 CLI、VAD 和 ggml 库。MIT 许可全文见下。
- Windows [本机识别进程](../tools/speech/worker.cpp) 编译自同一版 [whisper.cpp 源码](https://github.com/ggml-org/whisper.cpp/tree/b5907)。使用 [llama.cpp b13368](https://github.com/ggml-org/llama.cpp/releases/tag/b13368) 发布的 ggml 头文件和 Windows x64 Vulkan 包中的 CPU、Vulkan 和 OpenMP 库。其许可在 `runtime/speech` 下的 `llama-LICENSE.txt` 及 `LLVM-OpenMP-LICENSE.txt`。进程内使用 [JSON for Modern C++ 3.11.2](https://github.com/nlohmann/json/tree/v3.11.2)，许可见 `nlohmann-json-LICENSE.txt`。
- 用户同意后按所选模式下载 [Whisper small 或 large-v3 多语种权重](https://huggingface.co/ggerganov/whisper.cpp/tree/5359861c739e955e79d9a303bcbc70fb988958b1) 和 [Silero VAD 6.2.0](https://huggingface.co/ggml-org/whisper-vad)，两者分别源于 [OpenAI Whisper](https://github.com/openai/whisper/blob/main/LICENSE) 和 [Silero VAD](https://github.com/snakers4/silero-vad/blob/master/LICENSE)。许可文件为 `whisper-LICENSE.txt` 和 `silero-vad-LICENSE.txt`。模型地址、字节数和 SHA-256 固定在 [models.rs](../src-tauri/src/models.rs)。
- Windows 翻译进程使用 [llama.cpp b13368](https://github.com/ggml-org/llama.cpp/releases/tag/b13368) 的 Windows x64 CPU 库和同版本头文件。应用自行编译 `ez-translate-worker.exe`。库与许可保存在 `runtime/translation`，包括 `llama-LICENSE.txt` 和 `LLVM-OpenMP-LICENSE.txt`。不随包提供服务器、RPC 插件或网络工具。
- 用户另行同意后，应用从腾讯的 [Hy-MT2-1.8B-GGUF](https://huggingface.co/tencent/Hy-MT2-1.8B-GGUF/tree/6c541cd9ceb0f6ae60efb2c29fb597a498203db1) 下载 Q4_K_M 权重。模型卡标示为 [Apache 2.0](https://www.apache.org/licenses/LICENSE-2.0)。文件大小为 1,133,080,448 字节，SHA-256 为 `dc5f44fcf1fa496ee7ad725982c0c8c553a4de00259b53af84c4b89fb0c06699`。模型文件独立存放，不随安装包或 ZIP 分发。
- Windows 使用 WebView2 和 Visual C++ x64 运行库。构建工具从 Visual Studio Redist 目录复制可再发行的运行库文件。
- Geist、Geist Mono、Noto Sans SC 和 Lucide 的许可文本随运行时保留。
- 中文简繁转换使用 [opencc-js](https://github.com/nk2028/opencc-js) 与其内置字典。随包的 `THIRD-PARTY-NOTICES.txt` 收录库与字典声明。只在打开转换预览时加载所需的本机字典。
- 打包时 [runtime-notices.mjs](../tools/runtime-notices.mjs) 会生成 `THIRD-PARTY-NOTICES.txt`，列出 JavaScript 和 Rust 包的版本、源码入口与许可证文本。包含部分传递依赖和构建期依赖。对未随 crate 附带仓库许可的包，补入 [alloc-stdlib](https://github.com/dropbox/rust-alloc-no-stdlib/blob/0a81fd6928ea3b33c8cd484aa4575d50ffb98012/LICENSE) 与 [webview2-rs](https://github.com/wravery/webview2-rs/blob/edc2caf886175ccaebe86078c9cfe1ae2a187328/LICENSE) 仓库原文，`selectors` 复用同版本的 MPL-2.0 许可文本。

## whisper.cpp

MIT License

Copyright (c) 2023-2026 The ggml authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
