"""Serial wall-clock comparison on one local clip. No download or upload.

Each entry runs in a new process, including file probing, model validation,
audio decoding, recognition, alignment and writing a complete SRT. Compare
CPU/GPU within a mode to keep the model and segmentation settings fixed.
"""

import argparse
import hashlib
import json
import os
import re
import statistics
import subprocess
import sys
import time
from pathlib import Path

from acceptance import CLI, FFPROBE, ff, run, subtitles
from recorded_speech import CONFIGS, FILM


def prepare(target, fleurs, whispers):
    """Join seven FLEURS recordings with eight whispered takes including their gaps."""
    assert not target.exists(), f"Choose an unused filename for the benchmark sample: {target}"
    source = fleurs / CONFIGS["en"]
    refs = json.loads((source / "reference.json").read_text("utf8"))
    seconds = sum(row["frames"] for row in refs["sources"][:7]) / 16000
    assert seconds == 63.08
    rows = json.loads((whispers / "reference.json").read_text("utf8"))
    assert rows[7]["end"] < 58920 < rows[8]["start"]
    ff(
        "-i",
        source / "media" / FILM,
        "-i",
        whispers / "speech.wav",
        "-filter_complex",
        "[0:a]atrim=duration=63.08,aresample=16000,asetpts=PTS-STARTPTS[a];"
        "[1:a]atrim=duration=58.920,asetpts=PTS-STARTPTS[b];[a][b]concat=n=2:v=0:a=1",
        "-vn",
        "-c:a",
        "aac",
        "-b:a",
        "80k",
        target,
    )


def measure(cli, source, output, lang, mode, cpu):
    env = os.environ.copy()
    env["EZ_SUBTITLE_CPU_ONLY"] = "1" if cpu else "0"
    start = time.perf_counter()
    proc = subprocess.run(
        [cli, source, "--mode", mode, "--language", lang, "--output", output, "--overwrite"],
        env=env,
        check=False,
        capture_output=True,
        encoding="utf8",
        errors="replace",
        timeout=7200,
        creationflags=subprocess.CREATE_NO_WINDOW,
    )
    elapsed = time.perf_counter() - start
    assert proc.returncode == 0, proc.stderr[-650:]
    output.with_suffix(".log").write_text(proc.stderr, "utf8")
    devices = re.findall(r"^ggml-.*?\.bin · (.+)$", proc.stderr, re.MULTILINE)
    assert len(devices) == 1, "Device unavailable or changed during run: " + str(devices)
    assert devices[0].startswith("CPU" if cpu else "Vulkan"), devices
    first = re.search(r"^([\d.]+)s Composing .* \+[1-9]", proc.stderr, re.MULTILINE)
    assert first
    return {
        "mode": mode,
        "device": devices[0],
        "seconds": round(elapsed, 3),
        "firstCueSeconds": float(first[1]),
        "decodes": proc.stderr.count("s Recognizing "),
        "cues": len(subtitles(output)),
    }


def compare(args):
    args.work.mkdir(exist_ok=True, parents=True)
    if args.prepare:
        prepare(args.source, *args.prepare)
    source = args.source.resolve(strict=True)
    duration = float(
        run(
            FFPROBE, "-v", "error", "-of", "csv=p=0", "-show_entries", "format=duration", source
        ).stdout.strip()
    )
    order = [("fast", True), ("dialogue", True), ("dialogue", False), ("film", False), ("film", True)]
    rows = []
    with source.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
    for i in range(args.runs):
        for mode, cpu in reversed(order) if i % 2 else order:
            tag = mode + ("-cpu" if cpu else "-gpu")
            result = measure(args.cli, source, args.work / f"{tag}-{i}.srt", args.language, mode, cpu)
            print(tag, result, flush=True)
            rows.append(dict(case=tag, **result))
            summary = {}
            for case in sorted({r["case"] for r in rows}):
                samples = [r["seconds"] for r in rows if r["case"] == case]
                median = statistics.median(samples)
                summary[case] = {"seconds": round(median, 3), "realtime": round(duration / median, 2)}
            payload = {
                "clipSeconds": duration,
                "sha256": digest,
                "language": args.language,
                "medians": summary,
                "runs": rows,
            }
            (args.work / "speed.json").write_text(json.dumps(payload, indent=2, ensure_ascii=False), "utf8")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf8")
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=Path)
    parser.add_argument("work", type=Path)
    parser.add_argument("--cli", type=Path, default=CLI)
    parser.add_argument("--language", default="en")
    parser.add_argument("--runs", type=int, default=2)
    parser.add_argument(
        "--prepare",
        nargs=2,
        type=Path,
        metavar=("FLEURS", "WHISPERS"),
        help="Build a new 122 s source file from already prepared evaluation folders",
    )
    compare(parser.parse_args())
