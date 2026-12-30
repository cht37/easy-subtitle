"""Opt-in timing regression. Repeat the repository narration on a new 90+ minute timebase.

This is a synthetic drift and resource test, not a benchmark on a feature film.
The reference stays in the repository and is only read for scoring after recognition.
"""

import argparse
import json
import re
import subprocess
import sys
import time
from pathlib import Path

from acceptance import CLI, H264, NO_WINDOW, ROOT, ff, run, subtitles

LENGTH = 38
CYCLES = 143


def words(text):
    return re.findall(r"[a-z]+", text.lower())


def score(target):
    observed = subtitles(target)
    reference = subtitles(ROOT / "assets" / "color.srt")
    positions = [(a, b, words(t)) for a, b, t in observed]
    report, all_phrases, openings = [], [], []
    for cycle in range(CYCLES):
        base = cycle * LENGTH * 1000
        for number, (a, b, text) in enumerate(reference):
            needle = words(text)
            # A cue can be merged or split. Match contiguous words in a local
            # window, then compare the outermost subtitle timestamps.
            candidates = [
                (word, start, end)
                for start, end, tokens in positions
                if start < base + b + 2500 and end > base + a - 2500
                for word in tokens
            ]
            idx = next(
                (
                    i
                    for i in range(len(candidates))
                    if [w for w, _, _ in candidates[i : i + len(needle)]] == needle
                ),
                None,
            )
            errors = (
                None
                if idx is None
                else (candidates[idx][1] - base - a, candidates[idx + len(needle) - 1][2] - base - b)
            )
            row = {
                "at": base + a,
                "text": " ".join(needle),
                "errors": errors,
                "passed": bool(errors and max(map(abs, errors)) <= 500),
            }
            all_phrases.append(row)
            # Keep the original 30-phrase sample fixed. Also inspect every
            # repeat boundary so an early first word cannot escape detection.
            if number == 0:
                openings.append(row)
            elif cycle in (0, CYCLES // 2, CYCLES - 1):
                report.append(row)

    def summary(rows):
        matched = [row["errors"] for row in rows if row["errors"] is not None]
        return {
            "phrases": len(rows),
            "matched": len(matched),
            "passing": sum(row["passed"] for row in rows),
            "maxStartErrorMs": max((abs(pair[0]) for pair in matched), default=None),
            "maxEndErrorMs": max((abs(pair[1]) for pair in matched), default=None),
        }

    scorecard = {
        "count": len(positions),
        "last": positions[-1][1],
        **summary(report),
        "byPosition": {
            name: summary(report[index * 10 : index * 10 + 10])
            for index, name in enumerate(("start", "middle", "end"))
        },
        "allPhrases": summary(all_phrases),
        "loopOpenings": summary(openings),
        "samples": report,
    }
    result = json.dumps(scorecard, indent=2)
    print(result)
    (target.parent / "timing.json").write_text(result, encoding="utf8")
    assert len(report) == 30 and sum(row["passed"] for row in report) >= 27
    duration = CYCLES * LENGTH * 1000
    assert duration - 1500 <= positions[-1][1] <= duration, "Missing final phrase or invalid end time"
    assert report[-1]["errors"] is not None
    return report


def measured_run(args, base):
    # Read aggregate working set, so the model process and the decoder are
    # included along with Rust. Shared pages may be counted more than once.
    import psutil

    peak = 0
    start = time.monotonic()
    with (
        (base / "progress.log").open("wb") as log,
        subprocess.Popen(
            args, stderr=log, stdout=subprocess.PIPE, creationflags=NO_WINDOW
        ) as child,
    ):
        root = psutil.Process(child.pid)
        while child.poll() is None:
            try:
                family = root.children(recursive=True) + [root]
                usage = sum(p.memory_info().rss for p in family)
                peak = max(peak, usage)
            except psutil.NoSuchProcess:
                pass
            if time.monotonic() - start > 7200:
                child.kill()
                raise TimeoutError("Recognition timed out")
            time.sleep(0.1)
        if child.returncode:
            raise RuntimeError((base / "progress.log").read_text("utf8")[-500:])
        output = child.stdout.read().decode("utf8").strip()
    stats = {
        "peakWorkingSetMiB": round(peak / 1048576, 2),
        "seconds": round(time.monotonic() - start, 2),
        "summary": output,
    }
    (base / "measurement.json").write_text(json.dumps(stats, ensure_ascii=False, indent=2), encoding="utf8")
    print(stats, file=sys.stderr)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("folder", type=Path)
    parser.add_argument("--mode", choices=["fast", "dialogue", "film"], default="fast")
    parser.add_argument("--cli", type=Path, default=CLI)
    parser.add_argument("--score-only", action="store_true")
    parser.add_argument("--measure", action="store_true", help="Sample the process tree using psutil")
    args = parser.parse_args()
    base = args.folder.resolve()
    video = base / "media" / "90 分钟测试片.mp4"
    video.parent.mkdir(exist_ok=True, parents=True)
    result = base / "output.srt"
    if not args.score_only:
        if not video.exists():
            # Decode once to an exact PCM loop to avoid AAC encoder delay at joins.
            audio = base / "loop.wav"
            ff("-i", ROOT / "assets" / "color.mp4", "-t", LENGTH, "-vn", "-ar", "16000", "-ac", 1, audio)
            ff(
                "-f",
                "lavfi",
                "-i",
                "color=c=0x253545:s=320x180:r=2",
                "-stream_loop",
                CYCLES - 1,
                "-i",
                audio,
                "-c:v",
                H264,
                *(["-preset", "veryfast"] if H264 == "libx264" else []),
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "aac",
                "-b:a",
                "48k",
                "-t",
                CYCLES * LENGTH,
                video,
            )
        command = [args.cli, video, "--mode", args.mode, "--output", result, "--overwrite"]
        if args.measure:
            measured_run(command, base)
        else:
            start = time.monotonic()
            proc = run(*command, timeout=7200)
            (base / "progress.log").write_text(proc.stderr, "utf-8")
            print(f"{time.monotonic() - start:.2f}s", proc.stdout, file=sys.stderr)
    score(result)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
