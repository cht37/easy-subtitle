"""Local mixes of speech from recorded_speech.py --prepare --language all.

No network calls. The first FLEURS recordings (CC BY 4.0, Conneau et al.)
are cropped, mixed and level-matched here, never shipped. They exercise
specific acoustics, not a representative movie benchmark.
"""

import argparse
import array
import json
import math
import re
import sys
import wave
from pathlib import Path

from acceptance import CLI, ff, run, speak, subtitles
from quality import distance, units
from recorded_speech import CONFIGS, FILM

RATE = 16000


def read(path, db):
    with wave.open(str(path), "rb") as stream:
        assert stream.getparams()[:3] == (1, 2, RATE)
        data = array.array("h", stream.readframes(stream.getnframes()))
    rms = math.sqrt(sum(x * x for x in data) / len(data))
    gain = 32768 * 10 ** (db / 20) / rms
    return [round(x * gain) for x in data]


def write(target, *channels):
    assert len({len(c) for c in channels}) == 1
    with wave.open(str(target), "wb") as stream:
        stream.setparams((len(channels), 2, RATE, 0, "NONE", "NONE"))
        samples = array.array("h")
        for row in zip(*channels):
            samples.extend(max(-32768, min(32767, v)) for v in row)
        stream.writeframes(samples.tobytes())


def mix(*channels):
    return [sum(row) for row in zip(*channels, strict=True)]


def prepare(source, work):
    work.mkdir(exist_ok=True, parents=True)
    tracks = {}
    for language, config in CONFIGS.items():
        target = work / f"{language}.wav"
        ff("-i", source / config / "media" / FILM, "-vn", "-ac", 1, "-ar", RATE, "-t", 10, target)
        tracks[language] = read(target, -26)
        assert len(tracks[language]) == 10 * RATE
    gap = [0] * RATE
    write(work / "三种语言.wav", tracks["ja"] + gap + read(work / "zh.wav", -56) + gap + tracks["en"])

    # A brief reply surrounded by much louder speech, all in the same 28s window.
    speak(work / "reply.wav", "Blue door.")
    ff("-i", work / "reply.wav", "-ar", RATE, "-ac", 1, work / "reply16.wav")
    answer = read(work / "reply16.wav", -61)
    write(work / "短答.wav", tracks["en"][: int(9.25 * RATE)] + answer + tracks["en"][int(0.5 * RATE) :])
    ff("-f", "lavfi", "-i", "anoisesrc=r=16000:c=pink:a=1:d=10:s=7243", work / "noise.wav")
    write(work / "有底噪.wav", mix(tracks["en"], read(work / "noise.wav", -29)))
    write(work / "两人叠声.wav", mix(tracks["en"], read(work / "ja.wav", -36)))

    # Center dialogue with a different speaker and loud pink noise on the sides.
    zero = gap * 10
    side = mix(tracks["ja"], read(work / "noise.wav", -26))
    write(work / "channels.wav", side, side, tracks["en"], zero, side, side)
    ff("-channel_layout", "5.1", "-i", work / "channels.wav", "-c:a", "flac", work / "环绕声.mka")
    # The center can be silent on an actual surround mix. Keep speech
    # panned all the way to the left instead of discarding that channel.
    write(work / "left.wav", tracks["en"], zero, zero, zero, zero, zero)
    ff("-channel_layout", "5.1", "-i", work / "left.wav", "-c:a", "flac", work / "左侧对白.mka")
    ff("-f", "lavfi", "-i", "sine=f=440:r=16000:d=6", work / "tone.wav")
    write(
        work / "无人声.wav",
        zero
        + read(work / "noise.wav", -65)
        + read(work / "noise.wav", -24)
        + read(work / "tone.wav", -18)
        + gap,
    )


def recognize(cli, work, name, mode, language="en", silent=False):
    src = work / name
    out = work / f"{src.stem}-{mode}.srt"
    out.unlink(missing_ok=True)
    proc = run(cli, src, "--language", language, "--mode", mode, "--output", out, ok=not silent, timeout=600)
    out.with_suffix(".log").write_text(proc.stderr, "utf8")
    if silent:
        assert "未检测到可识别的人声" in proc.stderr and not out.exists(), proc.stderr
        return [], []
    cues = subtitles(out)
    detected = re.findall(r" (\w+) \+[1-9]", proc.stderr)
    print(name, mode, " ".join(t for _, _, t in cues), flush=True)
    return cues, detected


def check(cli, source, work, compare):
    recognize(cli, work, "无人声.wav", "film", silent=True)
    multi, detected = recognize(cli, work, "三种语言.wav", "film", "multi")
    for lang, key, start in [("ja", "住所", 0), ("zh", "篇章", 11000), ("en", "communication", 22000)]:
        assert lang in detected, detected
        text = "".join(t for a, b, t in multi if start <= (a + b) / 2 <= start + 10000)
        assert key in text, (key, multi)
    cues, _ = recognize(cli, work, "短答.wav", "film")
    reply = " ".join(t for a, b, t in cues if 8900 <= (a + b) / 2 < 11300)
    assert "blue door" in reply.lower(), cues
    test = json.loads((source / CONFIGS["en"] / "reference.json").read_text("utf8"))["sources"][0]
    target = units(test["text"], False)
    rows = []
    for name in ["有底噪.wav", "两人叠声.wav", "环绕声.mka", "左侧对白.mka"]:
        for mode in ["fast", "film"] if compare else ["film"]:
            cues, _ = recognize(cli, work, name, mode)
            words = units(" ".join(t for _, _, t in cues), False)
            errors = distance(target, words)
            rows.append({"mix": name, "mode": mode, "errors": errors, "words": len(target)})
            if mode == "film":
                assert "communication" in words and errors < len(target) / 2, (name, words)
    print(rows, flush=True)
    (work / "results.json").write_text(json.dumps(rows, indent=2, ensure_ascii=False), "utf8")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf8")
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=Path, help="Prepared FLEURS folder")
    parser.add_argument("work", type=Path, help="Scratch directory for test mixes")
    parser.add_argument("--cli", type=Path, default=CLI)
    parser.add_argument("--compare", action="store_true")
    args = parser.parse_args()
    prepare(args.source, args.work)
    check(args.cli, args.source, args.work, args.compare)
