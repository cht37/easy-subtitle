#!/bin/bash
# Build native helpers from pinned sources. Never fetch model weights here.
set -euo pipefail
cd "$(dirname "$0")/../.."
root="$PWD"
runtime="$root/src-tauri/runtime"
cache="$root/.work/runtime-cache"
arch="$(uname -m)"
build="$cache/macos-$arch"
ffmpeg=ffmpeg-8.1.1
whisper=b5907
llama=b13368
export MACOSX_DEPLOYMENT_TARGET="$(node -p "require('./src-tauri/tauri.macos.conf.json').bundle.macOS.minimumSystemVersion")"
export JOBS="${CMAKE_BUILD_PARALLEL_LEVEL:-$(sysctl -n hw.ncpu)}"
mkdir -p "$build" "$runtime/speech" "$runtime/translation"

# Check the binaries too. A deleted, replaced or wrong-architecture helper
# must invalidate the cache even if the build scripts are unchanged.
fingerprint="$MACOSX_DEPLOYMENT_TARGET $(shasum -a 256 tools/macos/{prepare-runtime.sh,ffmpeg.sh,CMakeLists.txt} tools/{speech,translation}/worker.cpp)"
cp docs/THIRD_PARTY.md assets/{*-OFL,*-LICENSE}.txt tools/licenses/{silero-vad,whisper,nlohmann-json}-LICENSE.txt "$runtime/"
if [[ -f "$build/fingerprint" && "$(cat "$build/fingerprint")" == "$fingerprint" ]] &&
   (cd "$runtime" && shasum -a 256 -c "$build/runtime.sha256" >/dev/null 2>&1); then
  echo "macOS $arch runtime ready"
  exit 0
fi
command -v cmake >/dev/null || { echo 'Install CMake first (brew install cmake).' >&2; exit 1; }

fetch() {
  local file="$cache/$1" url="$2" digest="$3"
  if [[ ! -f "$file" || "$(shasum -a 256 "$file" | cut -d' ' -f1)" != "$digest" ]]; then
    echo "Downloading $1"
    curl --fail --location --proto '=https' --retry 3 --connect-timeout 20 \
      --speed-limit 1024 --speed-time 60 -o "$file.part" "$url"
    echo "$digest  $file.part" | shasum -a 256 -c -
    mv "$file.part" "$file"
  fi
}

fetch "$ffmpeg.tar.xz" "https://ffmpeg.org/releases/$ffmpeg.tar.xz" \
  b6863adde98898f42602017462871b5f6333e65aec803fdd7a6308639c52edf3
fetch "whisper-api-$whisper.zip" "https://codeload.github.com/ggml-org/whisper.cpp/zip/refs/tags/$whisper" \
  c4ada18a578ef5e40b71737088182e0bae6249b46fc84e4634d1a582d7a687c3
fetch "llama-api-$llama.zip" "https://codeload.github.com/ggml-org/llama.cpp/zip/refs/tags/$llama" \
  4b7bd84e4dd0d35bd086dc6c29e165edad1b6276014d584203f71b06b52d3efb

ff_version="$ffmpeg $MACOSX_DEPLOYMENT_TARGET $(shasum -a 256 tools/macos/ffmpeg.sh)"
if [[ ! -x "$build/$ffmpeg/ffmpeg" || ! -x "$build/$ffmpeg/ffprobe" ||
      ! -f "$build/ff-version" || "$(cat "$build/ff-version")" != "$ff_version" ]]; then
  tar -xf "$cache/$ffmpeg.tar.xz" -C "$build"
  (cd "$build/$ffmpeg" && /bin/bash "$root/tools/macos/ffmpeg.sh")
  echo "$ff_version" > "$build/ff-version"
fi

build_worker() {
  local component="$1" project="$2" version="$3"
  shift 3
  unzip -qo "$cache/$project-api-$version.zip" -d "$cache"
  cmake -S tools/macos -B "$build/$component" -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_OSX_DEPLOYMENT_TARGET="$MACOSX_DEPLOYMENT_TARGET" \
    -DEZ_COMPONENT="$component" -DEZ_SOURCE="$cache/$project.cpp-$version"
  cmake --build "$build/$component" --parallel "$JOBS" --target "$@"
}
build_worker speech whisper "$whisper" ez-speech-worker whisper-cli whisper-vad-speech-segments
build_worker translation llama "$llama" ez-translate-worker

install_helper() {
  local file="$runtime/$2"
  install -m 755 "$1" "$file"
  if otool -L "$file" | tail -n +2 | grep -Ev '^[[:space:]]+(/usr/lib/|/System/Library/)' ; then
    echo "Non-system library in $2" >&2
    exit 1
  fi
  lipo "$file" -verify_arch "$arch"
  codesign --force --sign - "$file"
}
for name in ffmpeg ffprobe; do install_helper "$build/$ffmpeg/$name" "$name"; done
for name in whisper-cli whisper-vad-speech-segments; do install_helper "$build/speech/bin/$name" "$name"; done
install_helper "$build/speech/bin/ez-speech-worker" speech/ez-speech-worker
install_helper "$build/translation/bin/ez-translate-worker" translation/ez-translate-worker
install -m 644 "$build/$ffmpeg/COPYING.LGPLv2.1" "$runtime/ffmpeg-LICENSE.txt"
cp "$cache/llama.cpp-$llama/LICENSE" "$runtime/llama-LICENSE.txt"
cp "$cache/whisper.cpp-$whisper/LICENSE" "$runtime/whisper-cpp-LICENSE.txt"
(cd "$runtime" && shasum -a 256 ffmpeg ffprobe whisper-cli whisper-vad-speech-segments \
  speech/ez-speech-worker translation/ez-translate-worker ffmpeg-LICENSE.txt \
  llama-LICENSE.txt whisper-cpp-LICENSE.txt) > "$build/runtime.sha256"
echo "$fingerprint" > "$build/fingerprint"
echo "macOS $arch runtime ready"
