#!/bin/bash
# Package the native Tauri application, without mounting a Finder window or
# changing the user's installed applications.
set -euo pipefail
cd "$(dirname "$0")/../.."
case "${1:-}" in
  '') npm run package ;;
  --skip-build) ;;
  *) echo 'Usage: npm run release [-- --skip-build]' >&2; exit 2 ;;
esac

arch=$(uname -m)
version=$(node -p "require('./src-tauri/tauri.conf.json').version")
target=$(cargo metadata --manifest-path src-tauri/Cargo.toml --no-deps --locked --offline --format-version 1 |
  node -p "JSON.parse(require('fs').readFileSync(0, 'utf8')).target_directory")
app="EZ Subtitle.app"
source_app="$target/release/bundle/macos/$app"
name="EZ-Subtitle-$version-macOS-$arch.dmg"
out="$PWD/release"
mkdir -p "$out"
work=$(mktemp -d "$out/.macos.XXXXXX")
mounted=false
cleanup() {
  if "$mounted"; then hdiutil detach "$work/mount" || return 1; fi
  rm -rf "$work"
}
trap cleanup EXIT

verify() {
  local bundle="$1" contents="$1/Contents" helper file
  local -a helpers notices
  helpers=(ffmpeg ffprobe whisper-cli whisper-vad-speech-segments speech/ez-speech-worker translation/ez-translate-worker)
  notices=(THIRD_PARTY.md THIRD-PARTY-NOTICES.txt
    {EZ-Subtitle,LUCIDE,ffmpeg,llama,nlohmann-json,silero-vad,whisper,whisper-cpp}-LICENSE.txt
    {geist,geist-mono,noto-sans-sc}-OFL.txt)
  [[ "$(plutil -extract CFBundleIdentifier raw "$contents/Info.plist")" == com.ezsubtitle.studio ]]
  [[ "$(plutil -extract CFBundleShortVersionString raw "$contents/Info.plist")" == "$version" ]]
  [[ -s "$contents/Resources/EZ-Subtitle.icns" ]]
  codesign --verify --strict --deep "$bundle"
  for helper in MacOS/ez-subtitle MacOS/ez-subtitle-cli "${helpers[@]/#/Resources/runtime/}"; do
    file="$contents/$helper"
    [[ -x "$file" ]]
    lipo "$file" -verify_arch "$arch"
    codesign --verify --strict "$file"
    if otool -L "$file" | tail -n +2 | grep -Ev '^[[:space:]]+(/usr/lib/|/System/Library/)'; then
      echo "Non-system library in $helper" >&2
      return 1
    fi
  done
  # Do not ship stale sidecars, private files or model weights from a local cache.
  diff -u <(printf './%s\n' "${helpers[@]}" "${notices[@]}" | LC_ALL=C sort) \
    <(cd "$contents/Resources/runtime" && find . ! -type d | LC_ALL=C sort)
  for file in "${notices[@]}"; do [[ -s "$contents/Resources/runtime/$file" ]]; done
  # Exercise Skill installation and the bound CLI, including on the mounted DMG.
  local agent skill
  agent=$(mktemp -d "$work/agent.XXXXXX")
  CODEX_HOME="$agent" "$contents/MacOS/ez-subtitle-cli" install-skill > /dev/null
  skill="$agent/skills/ez-subtitle"
  cmp skills/ez-subtitle/SKILL.md "$skill/SKILL.md"
  cmp skills/ez-subtitle/agents/openai.yaml "$skill/agents/openai.yaml"
  [[ "$(cat "$skill/cli-path.txt")" -ef "$contents/MacOS/ez-subtitle-cli" ]]
  env -u EZ_RUNTIME_DIR -u EZ_MODEL_DIR -u EZ_TEMP_DIR EZ_SUBTITLE_DATA_DIR="$work/cli" \
    "$(cat "$skill/cli-path.txt")" probe assets/color.mp4 |
    node -e 'const r = JSON.parse(require("fs").readFileSync(0, "utf8")); if (!r.ok || !r.data.tracks.length) process.exit(1)'
}

verify "$source_app"
mkdir "$work/image" "$work/mount"
ditto "$source_app" "$work/image/$app"
ln -s /Applications "$work/image/Applications"
hdiutil create -quiet -volname 'EZ Subtitle' -srcfolder "$work/image" -fs HFS+ \
  -format UDZO "$work/$name"
hdiutil verify -quiet "$work/$name"
hdiutil attach -quiet -readonly -nobrowse -noautoopen -mountpoint "$work/mount" "$work/$name"
mounted=true
[[ "$(readlink "$work/mount/Applications")" == /Applications ]]
verify "$work/mount/$app"
hdiutil detach -quiet "$work/mount"
mounted=false
(cd "$work" && shasum -a 256 "$name" > "$name.sha256")
mv "$work/$name" "$work/$name.sha256" "$out/"
(cd "$out" && shasum -a 256 -c "$name.sha256")
echo "$source_app"
echo "$out/$name"
