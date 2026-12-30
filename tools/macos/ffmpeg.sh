#!/bin/bash
# Run in the extracted FFmpeg tree. Keep decoding local and link only system
# frameworks so the bundle can move to a Mac without Homebrew.
set -euo pipefail
if [[ "$(uname -m)" == x86_64 ]]; then
  set -- --disable-x86asm
fi
./configure --disable-autodetect --disable-network --disable-doc --disable-ffplay \
  --disable-indevs --enable-indev=lavfi --disable-outdevs \
  --disable-shared --enable-static --enable-zlib --enable-bzlib \
  --enable-iconv --extra-libs=-liconv --enable-audiotoolbox --enable-videotoolbox \
  --disable-protocols --enable-protocol=file,pipe \
  --disable-encoders --enable-encoder=aac,pcm_s16le,mjpeg,wrapped_avframe,h264_videotoolbox \
  --extra-cflags="-mmacosx-version-min=$MACOSX_DEPLOYMENT_TARGET" \
  --extra-ldflags="-mmacosx-version-min=$MACOSX_DEPLOYMENT_TARGET" \
  "$@"
make -j"$JOBS" ffmpeg ffprobe
