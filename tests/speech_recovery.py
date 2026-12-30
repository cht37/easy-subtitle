"""Interrupt one worker belonging to a private test CLI, then verify CPU recovery."""

import argparse
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import psutil
from acceptance import CLI, NO_WINDOW, ROOT, SUFFIX, subtitles


def check(cli, base):
    target = base / "recovered.srt"
    # Use a private temp tree. An explicit process handle limits the test
    # fault to the worker of this invocation, even with other studios open.
    env = dict(os.environ, EZ_TEMP_DIR=str(base), EZ_SUBTITLE_CPU_ONLY="0")
    command = [
        cli,
        ROOT / "assets" / "color.mp4",
        "--language",
        "en",
        "--mode",
        "dialogue",
        "--output",
        target,
    ]
    with subprocess.Popen(
        command,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        creationflags=NO_WINDOW,
    ) as process:
        try:
            parent = psutil.Process(process.pid)
            until = time.monotonic() + 20
            while time.monotonic() < until and process.poll() is None:
                try:
                    worker = next(
                        (p for p in parent.children() if Path(p.exe()).name == "ez-speech-worker" + SUFFIX),
                        None,
                    )
                except psutil.NoSuchProcess:
                    continue
                if worker:
                    assert worker.ppid() == process.pid and worker.cmdline()[-1] == "auto"
                    worker.kill()
                    break
                time.sleep(0.02)
            else:
                raise AssertionError("No automatic speech worker started")
            _, errors = process.communicate(timeout=180)
        finally:
            if process.poll() is None:
                process.kill()
    log = errors.decode("utf8")
    assert process.returncode == 0 and "CPU · 显卡处理失败，已重试" in log, log
    lines = subtitles(target)
    transcript = " ".join(row[2] for row in lines).lower()
    assert "back home" in transcript and "wind" in transcript, transcript
    assert not list(base.glob("ez-subtitle-job-*"))
    print("PASS lost speech process, retried the same audio on CPU, preserved start and end, released files")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf8")
    parser = argparse.ArgumentParser()
    parser.add_argument("--cli", type=Path, default=CLI)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="speech-recovery-") as temp:
        check(args.cli, Path(temp))
