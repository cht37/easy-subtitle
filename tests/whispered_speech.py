"""Whispered English regressions using fixed, public recording shards.

Daniel Rosehill, Hebrish/Whispered-Sentences, CC BY 4.0.
https://huggingface.co/datasets/Hebrish/Whispered-Sentences
Use the first shard for tuning and the second for independent checks.
Each complete take is decoded, resampled and separated by 1.6 seconds. Do not
distribute the audio, reference text or output with EZ Subtitle.
"""

import argparse
import hashlib
import json
import subprocess
import sys
import urllib.request
import wave
from pathlib import Path

from acceptance import CLI, FFMPEG, ff, run, subtitles
from quality import distance, units

REVISION = "30f7625d1397cd7f1df29bf83eae2a5d730bf5e4"
BASE = "https://huggingface.co/datasets/Hebrish/Whispered-Sentences/resolve/" + REVISION
INDEX = "meta/train.jsonl"
SHARD = "data/train-20261106T005638Z-8ihs.parquet"
SECOND = "data/train-20261106T005848Z-y5ke.parquet"
FILES = {
    INDEX: ("index.jsonl", 776370, "849fadeefdcf4e548ad3f89a0bc35ab7a122f62f98e77a24d3aca170c98eb856"),
    SHARD: ("shard.parquet", 39832705, "02f5ba61ca4aca166c33b42c7b5690118a4baa981316869bf505ec2e8d7e03d5"),
    SECOND: ("shard-2.parquet", 44894672, "049be2b5161ce9ff4f026737986e49be70f103b1b10364b0477f15c97d7c8dac"),
}


def asset(folder, key):
    filename, size, sha = FILES[key]
    path = folder / filename
    if not path.exists():
        with urllib.request.urlopen(f"{BASE}/{key}", timeout=90) as source:
            assert source.geturl().startswith("https://")
            data = source.read(size + 1)
        assert len(data) == size and hashlib.sha256(data).hexdigest() == sha
        path.write_bytes(data)
    payload = path.read_bytes()
    assert len(payload) == size and hashlib.sha256(payload).hexdigest() == sha
    return payload


def prepare(folder, shard=SHARD, ambient=False):
    records = [json.loads(line) for line in asset(folder, INDEX).splitlines()]
    clips = [r for r in records if r["shard"] == shard]
    assert len(clips) == 99 and all(r["task"] == "whispered" for r in clips)
    source = asset(folder, shard)
    reference = []
    gap = b"\x00\x00" * 25600
    with wave.open(str(folder / "speech.wav"), "wb") as audio:
        audio.setparams((1, 2, 16000, 0, "NONE", "NONE"))
        audio.writeframes(gap[: len(gap) // 2])
        for clip in clips:
            offset = clip["audio_offset"]
            raw = source[offset : offset + clip["audio_length"]]
            assert raw[:4] in (b"RIFF", b"fLaC")
            pcm = subprocess.run(
                [
                    FFMPEG,
                    "-v",
                    "error",
                    "-nostdin",
                    "-protocol_whitelist",
                    "pipe",
                    "-i",
                    "pipe:0",
                    "-ac",
                    "1",
                    "-ar",
                    "16000",
                    "-f",
                    "s16le",
                    "pipe:1",
                ],
                input=raw,
                capture_output=True,
                timeout=15,
                check=True,
                creationflags=subprocess.CREATE_NO_WINDOW,
            ).stdout
            assert abs(len(pcm) / 32000 - clip["duration_s"]) < 0.1
            start = audio.tell() // 16
            audio.writeframes(pcm)
            reference.append(
                {"id": clip["id"], "start": start, "end": audio.tell() // 16, "text": clip["text"]}
            )
            audio.writeframes(gap)
    (folder / "reference.json").write_text(json.dumps(reference, ensure_ascii=False), "utf8")
    media = folder / "media"
    media.mkdir(exist_ok=True)
    background = (
        [
            "-f",
            "lavfi",
            "-i",
            "anoisesrc=r=16000:c=pink:a=0.015:s=3470",
            "-filter_complex",
            "[0:a][1:a]amix=inputs=2:duration=first:normalize=0",
        ]
        if ambient
        else []
    )
    ff("-i", folder / "speech.wav", *background, "-c:a", "aac", "-b:a", "80k", media / "whispers.m4a")


def measure(folder, mode, language, score_only=False, cli=None):
    target = folder / f"result-{mode}-{language}.srt"
    if not score_only:
        proc = run(
            cli or CLI,
            folder / "media" / "whispers.m4a",
            "--mode",
            mode,
            "--language",
            language,
            "--output",
            target,
            "--overwrite",
            timeout=3600,
        )
        print(proc.stdout.strip(), flush=True)
        target.with_suffix(".log").write_text(proc.stderr, "utf8")
    cues = subtitles(target)
    rows = json.loads((folder / "reference.json").read_text("utf8"))
    expected = units(" ".join(row["text"] for row in rows), False)
    actual = units(" ".join(text for _, _, text in cues), False)
    missing = []
    unrelated = []
    half_recovered = 0
    for i, row in enumerate(rows):
        inside = [text for a, b, text in cues if row["start"] <= (a + b) / 2 < row["end"]]
        target_words = units(row["text"], False)
        hypothesis = units(" ".join(inside), False)
        if not inside:
            missing.append(i + 1)
        elif set(target_words).isdisjoint(hypothesis):
            unrelated.append(i + 1)
        if distance(target_words, hypothesis) * 2 <= len(target_words):
            half_recovered += 1
    errors = distance(expected, actual)
    report = {
        "mode": mode,
        "language": language,
        "takes": len(rows),
        "missing": missing,
        "noWordInCommon": unrelated,
        "takesAtMost50PercentWER": half_recovered,
        "cues": len(cues),
        "errors": errors,
        "words": len(expected),
        "WER": round(errors / len(expected), 5),
    }
    print(json.dumps(report), flush=True)
    target.with_suffix(".json").write_text(json.dumps(report, indent=2), "utf8")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf8")
    parser = argparse.ArgumentParser()
    parser.add_argument("folder", type=Path)
    parser.add_argument("--cli", type=Path, default=CLI)
    parser.add_argument("--mode", choices=["fast", "dialogue", "film"], default="film")
    parser.add_argument("--language", choices=["auto", "en", "multi"], default="en")
    options = parser.add_mutually_exclusive_group()
    options.add_argument("--prepare", action="store_true", help="Fetch public recordings, approx. 39–44 MiB")
    options.add_argument("--score-only", action="store_true")
    parser.add_argument("--second", action="store_true", help="With --prepare, use 99 other takes")
    parser.add_argument("--ambient", action="store_true", help="With --prepare, add continuous pink noise")
    args = parser.parse_args()
    if (args.second or args.ambient) and not args.prepare:
        parser.error("--second and --ambient require --prepare. Use separate working folders.")
    args.folder.mkdir(exist_ok=True, parents=True)
    if args.prepare:
        prepare(args.folder, SECOND if args.second else SHARD, args.ambient)
    measure(args.folder, args.mode, args.language, args.score_only, args.cli)
