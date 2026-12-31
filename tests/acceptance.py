"""Exercise the shipping local pipeline on new H.264/AAC files. No subtitle inputs.

Run after npm run runtime and cargo build --no-default-features --features cli
from the src-tauri manifest on Windows or macOS. Local TTS voices are used
only to make deterministic test inputs, outside the media import directory.
"""

import argparse
import base64
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import wave
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TARGET = Path(os.environ.get("CARGO_TARGET_DIR", ROOT / "src-tauri" / "target"))
SUFFIX = ".exe" if os.name == "nt" else ""
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)
H264 = "h264_videotoolbox" if sys.platform == "darwin" else "libx264"
FFMPEG = ROOT / "src-tauri" / "runtime" / ("ffmpeg" + SUFFIX)
FFPROBE = FFMPEG.with_name("ffprobe" + SUFFIX)
CLI = TARGET / "debug" / ("ez-transcribe" + SUFFIX)


def run(*args, ok=True, timeout=120):
    proc = subprocess.run(
        [str(arg) for arg in args],
        capture_output=True,
        timeout=timeout,
        encoding="utf-8",
        errors="replace",
        creationflags=NO_WINDOW,
    )
    if ok != (proc.returncode == 0):
        raise AssertionError(f"{args[0]} returned {proc.returncode}\n{proc.stdout}\n{proc.stderr[-1200:]}")
    return proc


def ff(*args):
    run(FFMPEG, "-nostdin", "-v", "error", "-y", *args)


def speak(path, content, zh=False):
    if sys.platform == "darwin":
        voice = "Tingting" if zh else "Samantha"
        run("/usr/bin/say", "-v", voice, "--file-format=WAVE", "--data-format=LEI16@22050", "-o", path, content)
        return
    # Text passed to PowerShell and SAPI never comes from a user file.
    code = """
    $ErrorActionPreference='Stop'
    Add-Type -AssemblyName System.Speech
    $voice=New-Object System.Speech.Synthesis.SpeechSynthesizer
    $voice.SelectVoice('Microsoft %s Desktop')
    $voice.SetOutputToWaveFile('%s')
    $voice.Speak('%s')
    $voice.Dispose()
    """ % ("Huihui" if zh else "Zira", str(path).replace("'", "''"), content.replace("'", "''"))
    run("powershell.exe", "-NoProfile", "-EncodedCommand", base64.b64encode(code.encode("utf-16le")).decode())


def video(path, audio, duration=14, offset=0, tags=("eng", "zho")):
    args = ["-f", "lavfi", "-i", "color=c=0x306054:size=480x270:rate=15"]
    for item in audio:
        if offset:
            args += ["-itsoffset", offset]
        args += ["-i", item]
    args += ["-map", "0:v"]
    for i in range(len(audio)):
        args += [
            "-map",
            f"{i + 1}:a",
            f"-metadata:s:a:{i}",
            f"language={tags[i]}",
            f"-disposition:a:{i}",
            "default" if i == len(audio) - 1 else "0",
        ]
    ff(*args, "-c:v", H264, "-pix_fmt", "yuv420p", "-c:a", "aac", "-t", duration, path)


def make_fixtures(work):
    media = work / "只放影片 no subtitles"
    media.mkdir(exist_ok=True)
    speak(work / "a.wav", "The red bicycle is parked outside the library.")
    speak(work / "b.wav", "Please bring a cup of coffee to the kitchen.")
    speak(work / "cn.wav", "今天的天气很好，我们一起去公园散步。", zh=True)
    for name in ["a", "b", "cn"]:
        ff(
            "-i",
            work / f"{name}.wav",
            "-af",
            "adelay=3200:all=1,apad",
            "-ar",
            "16000",
            "-t",
            "14",
            work / f"{name}-padded.wav",
        )
    a, b, cn = (work / (name + "-padded.wav") for name in ("a", "b", "cn"))
    video(media / "红色 自行车.mp4", [a])
    video(media / "coffee.mp4", [b])
    # Here the gap is in the MP4 stream timestamps, not samples of silence.
    video(media / "延迟音轨.mp4", [work / "a.wav"], offset=3.2)
    ff("-i", media / "coffee.mp4", "-c", "copy", "-bsf:a", "noise=amount=1", media / "音轨损坏.mp4")
    video(media / "两条音轨.mp4", [a, cn])
    ff(
        "-i",
        work / "a.wav",
        "-af",
        "asplit=2[a][b];[a]adelay=3200:all=1[x];[b]adelay=9200:all=1[y];[x][y]amix=inputs=2:normalize=0,apad",
        "-ar",
        "16000",
        "-t",
        "14",
        work / "repeat.wav",
    )
    video(media / "重复.mp4", [work / "repeat.wav"])
    # Damage the pause at 7.3 s. At 16 kHz and 1024 samples/frame a single
    # packet is below the 1% limit, five exceed it despite playable speech.
    for name, last in [("单帧损坏", 115), ("多帧损坏", 119)]:
        ff(
            "-i",
            media / "重复.mp4",
            "-c",
            "copy",
            "-bsf:a",
            f"noise=amount='if(between(n,115,{last}),1,0)'",
            media / f"{name}.mp4",
        )
    # Keep the MP4 index and valid speech, then cut off the end of the file.
    # FFmpeg can return success even though the demuxer reports a partial file.
    truncated = media / "读取中断.mp4"
    ff("-i", media / "重复.mp4", "-c", "copy", "-movflags", "+faststart", truncated)
    with truncated.open("r+b") as stream:
        stream.truncate(truncated.stat().st_size * 2 // 3)
    video(media / "无音轨.mp4", [], 2)
    ff("-f", "lavfi", "-i", "anullsrc=r=16000:cl=mono", "-t", "2", work / "quiet.wav")
    video(media / "静音.mp4", [work / "quiet.wav"], 2)
    ff("-f", "lavfi", "-i", "sine=frequency=440:sample_rate=16000:duration=4", work / "tone.wav")
    video(media / "测试音.mp4", [work / "tone.wav"], 4)
    (media / "损坏.mp4").write_bytes(b"not an mp4")
    return media


def subtitles(path):
    result = []

    def ms(t):
        h, m, s, part = map(int, re.split(r"[:,]", t))
        return ((h * 60 + m) * 60 + s) * 1000 + part

    for n, block in enumerate(path.read_text("utf8").strip().split("\n\n"), 1):
        index, timing, text = block.split("\n", 2)
        a, b = map(ms, timing.split(" --> "))
        assert int(index) == n and 0 <= a < b and text.strip()
        assert not result or result[-1][1] <= a
        result.append((a, b, text))
    # Independent SRT demuxer
    out = run(
        FFPROBE,
        "-v",
        "error",
        "-of",
        "json",
        "-count_packets",
        "-show_entries",
        "stream=codec_name,nb_read_packets",
        path,
    )
    parsed = json.loads(out.stdout)["streams"][0]
    assert parsed["codec_name"] == "subrip" and int(parsed["nb_read_packets"]) == len(result)
    return result


def player_check(film, target):
    """Use the independent system FFplay with a headless renderer and no sound."""
    player = shutil.which("ffplay")
    if not player:
        raise RuntimeError("--player requires FFplay with libass")
    with tempfile.TemporaryDirectory(prefix="ez-ffplay-") as tmp:
        shutil.copyfile(target, Path(tmp) / "captions.srt")
        env = dict(os.environ, SDL_VIDEODRIVER="dummy", SDL_RENDER_DRIVER="software", SDL_AUDIODRIVER="dummy")
        proc = subprocess.run(
            [
                player,
                "-v",
                "info",
                "-hide_banner",
                "-nostats",
                "-autoexit",
                "-an",
                "-t",
                "4.5",
                "-vf",
                "subtitles=captions.srt",
                str(film),
            ],
            cwd=tmp,
            env=env,
            capture_output=True,
            timeout=25,
            encoding="utf8",
            errors="replace",
            creationflags=NO_WINDOW,
        )
        assert proc.returncode == 0 and "fontselect:" in proc.stderr, proc.stderr[-600:]
        print("PASS FFplay loaded and rendered the SRT", flush=True)


def quiet_speech(work, media):
    """The second speaker is about 50 dB quieter, with normal silence in between."""
    ff(
        "-i",
        work / "a.wav",
        "-i",
        work / "b.wav",
        "-filter_complex",
        "[0:a]adelay=3200:all=1[x];[1:a]volume=0.003,adelay=9200:all=1[y];"
        "[x][y]amix=inputs=2:normalize=0,apad",
        "-ar",
        "16000",
        "-t",
        "14",
        work / "two-levels.wav",
    )
    ff("-f", "lavfi", "-i", "anoisesrc=r=16000:c=pink:a=0.002:d=7:s=3401", work / "quiet-noise.wav")
    film = media / "低声说话.mp4"
    video(film, [work / "two-levels.wav"])
    out = work / "低声说话.srt"
    run(CLI, film, "--output", out, "--overwrite")
    cues = subtitles(out)
    assert "bicycle" in cues[0][2].lower() and "coffee" in cues[-1][2].lower(), cues
    assert 8700 <= cues[-1][0] <= 9800 and all(not a <= 7800 < b for a, b, _ in cues), cues
    noise = media / "微弱底噪.mp4"
    video(noise, [work / "quiet-noise.wav"], 7)
    target = work / "微弱底噪.srt"
    err = run(CLI, noise, "--output", target, ok=False)
    assert "未检测到" in err.stderr and not target.exists()
    print("PASS level change, quiet voice, silence and low-level noise", flush=True)


def continuous_speech(work, media):
    """Force an overlap cut within one uninterrupted sentence, with no sidecar."""
    source = (
        "When I left the house this morning the rain had already stopped and I decided to walk to "
        "the river instead of taking the bus because the trail behind the library is much quieter "
        "and if you follow the path all the way past the school you will eventually see the small "
        "green bridge where my brother and I used to stand for hours watching the boats go by "
        "and even though the old wooden houses on the other side of the water have been replaced "
        "by tall buildings with glass windows the little bakery at the corner is still open "
        "and the people who work there still remember my name and always ask me how my family is doing "
        "so I stopped to buy some fresh bread and a cup of coffee before continuing along the river "
        "towards the railway station where I was planning to meet an old friend who had just returned "
        "from a long journey across the mountains and had promised to show me all the pictures "
        "that he had taken during his trip."
    )
    speak(work / "story.wav", source)
    dry = work / "continuous.wav"
    ff(
        "-i",
        work / "story.wav",
        "-ar",
        "16000",
        "-ac",
        "1",
        "-af",
        "silenceremove=stop_periods=-1:stop_duration=0.13:stop_threshold=-48dB:stop_silence=0.07",
        dry,
    )
    with wave.open(str(dry)) as voice:
        duration = voice.getnframes() / voice.getframerate()
    assert duration > 28
    film = media / "连续旁白.mp4"
    video(film, [dry], duration)
    digest = hashlib.sha256(film.read_bytes()).digest()
    target = work / "continuous.srt"
    run(CLI, film, "--output", target, "--overwrite")
    actual = " ".join(row[2] for row in subtitles(target))
    expected = re.findall("[a-z]+", source.lower())
    words = re.findall("[a-z]+", actual.lower())
    assert expected == words, (len(expected), len(words), actual)
    assert hashlib.sha256(film.read_bytes()).digest() == digest
    print(f"PASS continuous narration, {duration:.2f}s, {len(words)} words without gaps or duplication")


def check(work, media, use_player=False):
    before = {f: hashlib.sha256(f.read_bytes()).digest() for f in media.iterdir()}
    assert all(f.suffix == ".mp4" for f in before)
    multi = media / "两条音轨.mp4"
    info = json.loads(run(CLI, multi, "--probe").stdout)
    assert [(a["index"], a["language"], a["isDefault"]) for a in info["tracks"]] == [
        (1, "eng", False),
        (2, "zho", True),
    ]
    for file, track, expected in [
        ("红色 自行车", None, "bicycle"),
        ("coffee", None, "coffee"),
        ("延迟音轨", None, "bicycle"),
        ("两条音轨", 1, "bicycle"),
        ("两条音轨", 2, "天气"),
        ("重复", None, "library"),
        ("单帧损坏", None, "library"),
    ]:
        target = work / f"{file} {track}.srt"
        args = ["--track", track] if track else []
        start = time.monotonic()
        result = run(CLI, media / (file + ".mp4"), "--output", target, "--overwrite", *args)
        lines = subtitles(target)
        print(f"{file} #{track} {time.monotonic() - start:.2f}s", lines, flush=True)
        text = "".join(row[2] for row in lines).lower().replace("氣", "气")
        assert expected in text and 2700 <= lines[0][0] <= 3800 and lines[-1][1] <= 14000
        if file == "coffee" and use_player:
            player_check(media / "coffee.mp4", target)
        if file in ("重复", "单帧损坏"):
            assert text.count("library") == 2 and all(not a <= 8000 < b for a, b, _ in lines)
            assert "Reading 00:00:14,000" in result.stderr, result.stderr
            if file == "单帧损坏":
                clean = subtitles(work / "重复 None.srt")
                assert abs(clean[-1][0] - lines[-1][0]) <= 10, (clean, lines)
    for name, phrase in [
        ("无音轨", "没有音轨"),
        ("损坏", "不能读取"),
        ("静音", "未检测到"),
        ("测试音", "未检测到"),
        ("音轨损坏", "音轨解码失败"),
        ("多帧损坏", "损坏的音频帧过多"),
        ("读取中断", "未能完整读取影片"),
    ]:
        out = work / (name + ".srt")
        err = run(CLI, media / (name + ".mp4"), "--output", out, ok=False)
        assert phrase in err.stderr and not out.exists(), err.stderr
        print("PASS", name, flush=True)
    target = work / "coffee None.srt"
    contents = target.read_bytes()
    assert "已存在" in run(CLI, media / "coffee.mp4", "--output", target, ok=False).stderr
    assert target.read_bytes() == contents
    assert "多音轨" in run(CLI, multi, "--output", work / "track.srt", ok=False).stderr
    bad_path = work / "missing" / "subtitle.srt"
    assert (
        "无法在此目录保存"
        in run(CLI, media / "coffee.mp4", "--language", "en", "--output", bad_path, ok=False).stderr
    )
    assert not bad_path.exists()
    print("PASS manual language, track, overwrite and write-error guards", flush=True)
    assert before == {f: hashlib.sha256(f.read_bytes()).digest() for f in media.iterdir()}


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser()
    parser.add_argument("--keep", type=Path, help="Generate or reuse fixtures in this directory")
    parser.add_argument("--fixtures-only", action="store_true")
    parser.add_argument("--player", action="store_true", help="Also load the exported file in FFplay")
    options = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="ez-acceptance-") as tmp:
        work = (options.keep or Path(tmp)).resolve()
        work.mkdir(exist_ok=True, parents=True)
        media = make_fixtures(work)
        if not options.fixtures_only:
            check(work, media, options.player)
            quiet_speech(work, media)
            continuous_speech(work, media)
            print("PASS local voice, tracks, timing, silence, failure, export and source integrity")
