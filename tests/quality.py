"""Opt-in speech regression on 10+ minutes per language of local Windows TTS.

The input folder contains only H.264/AAC. References are generated outside it.
This exercises the real offline inference path, but the synthetic voices are
not representative of a human-transcribed field recording.
"""

import argparse
import ctypes
import json
import random
import re
import sys
import time
import wave
from pathlib import Path

from acceptance import CLI, ff, run, speak, subtitles


def lines(zh):
    rng = random.Random(17)
    if zh:
        when = "今天早上 昨天下午 明天中午 下个星期天 晚饭以后 放学的时候 雨停之后 周末的早晨".split()
        where = "公园 码头 电影院 图书馆 动物园 火车站 博物馆 商店 学校 展览馆".split()
        what = (
            "一把雨伞 一瓶水 一个苹果 一本书 一个空箱子 一张地图 一条围巾 一副手套 一台相机 一束鲜花".split()
        )
        who = "我的朋友 弟弟 爸爸 妈妈 隔壁的孩子 老师 同事 客人 姐姐 邻居".split()
        patterns = [
            "{t}，我们约好在{p}门口见面，你能带上{v}吗？",
            "{n}想知道从这里走到{p}需要多长时间，我觉得应该很快。",
            "如果你在{p}附近看到{v}，请帮我带回来。",
            "我刚才跟{n}通了电话，我们决定{t}一起去{p}。",
            "你还记得上次去{p}的路吗？那天我在路上捡到了{v}。",
            "{n}把{v}放在桌子上，然后转身走出了房间。",
            "我担心{p}那边的路不好走，我们还是坐公共汽车过去吧。",
            "真没想到，会在{p}旁边的小路上碰到{n}。",
            "这个房间的窗户很大，站在这里正好可以看到{p}。",
            "{t}有个活动，大家都要准备{v}，请你也来参加吧。",
        ]
    else:
        when = [
            "this morning",
            "last Friday",
            "yesterday",
            "after dinner",
            "on a sunny afternoon",
            "over the weekend",
        ]
        where = [
            "park",
            "museum",
            "train station",
            "river",
            "school",
            "library",
            "movie theater",
            "corner store",
        ]
        what = [
            "red umbrella",
            "coffee cup",
            "train ticket",
            "blue notebook",
            "small camera",
            "rain jacket",
            "black hat",
        ]
        who = [
            "my friend",
            "the teacher",
            "our new neighbor",
            "my sister",
            "my brother",
            "a young visitor",
            "the driver",
        ]
        patterns = [
            "We went for a walk near the {p} {t} and found a {v} on the ground.",
            "Could you please bring the {v} to the {p} before you go home?",
            "Do you remember the last time we visited the {p} together? It was a beautiful day.",
            "I met {n} at the {p} {t}, just as it was starting to rain.",
            "Nobody told me that the {p} would be closed, so I went to the market instead.",
            "I asked {n} about the missing {v} and we looked for it together.",
            "Take the next left and you will see the {p} on the other side of the street.",
            "The {v} belongs to {n}. I promised to give it back as soon as possible.",
            "When you get to the {p}, please call me and let me know if you need a ride.",
            "It was very cold {t}, but we still had a wonderful time with {n}.",
        ]
    for _ in range(20):
        rng.shuffle(patterns)
        for pattern in patterns:
            yield pattern.format(
                t=rng.choice(when), n=rng.choice(who), p=rng.choice(where), v=rng.choice(what)
            )


def generate(folder, zh):
    # Build in short blocks so the reference always ends at a complete sentence.
    script = list(lines(zh))
    reference = []
    duration = 0
    pcm = folder / "speech.wav"
    with wave.open(str(pcm), "wb") as out:
        for i in range(0, len(script), 10):
            block = " ".join(script[i : i + 10])
            part = folder / "part.wav"
            speak(part, block, zh)
            with wave.open(str(part)) as src:
                if i == 0:
                    out.setparams(src.getparams())
                out.writeframes(src.readframes(src.getnframes()))
                duration += src.getnframes() / src.getframerate()
            reference.append(block)
            if duration >= 630:
                break
    assert duration >= 600
    (folder / "reference.txt").write_text("\n".join(reference), encoding="utf8")
    video = folder / "media" / "新片.mp4"
    video.parent.mkdir(exist_ok=True)
    ff(
        "-f",
        "lavfi",
        "-i",
        "color=c=0x2a4455:s=320x180:r=5",
        "-i",
        pcm,
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "80k",
        "-t",
        f"{duration:.3f}",
        video,
    )
    return video


def units(text, zh):
    if not zh:
        return re.findall("[a-z0-9]+", text.lower())
    # Map traditional/simplified variants for scoring only. Export stays verbatim.
    out = ctypes.create_unicode_buffer(len(text) * 2 + 2)
    assert ctypes.windll.kernel32.LCMapStringW(0x804, 0x02000000, text, -1, out, len(out))
    return [c for c in out.value if c.isalnum()]


def distance(a, b):
    costs = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        row = [i]
        for j, cb in enumerate(b, 1):
            row.append(min(costs[j] + 1, row[-1] + 1, costs[j - 1] + (ca != cb)))
        costs = row
    return costs[-1]


def evaluate(folder, lang, score_only):
    zh = lang == "zh"
    folder.mkdir(exist_ok=True, parents=True)
    target = folder / "recognized.srt"
    if not score_only:
        video = generate(folder, zh)
        begin = time.monotonic()
        proc = run(CLI, video, "--output", target, "--overwrite", timeout=3600)
        elapsed = time.monotonic() - begin
        (folder / "progress.log").write_text(proc.stderr, encoding="utf8")
        print(f"{lang} {elapsed:.2f}s", proc.stdout.strip(), flush=True)
    cues = subtitles(target)
    ref = units((folder / "reference.txt").read_text(encoding="utf8"), zh)
    result = units(" ".join(t for _, _, t in cues), zh)
    errors = distance(ref, result)
    with wave.open(str(folder / "speech.wav")) as audio:
        duration = audio.getnframes() / audio.getframerate()
    assert duration >= 600 and 0 <= cues[-1][1] <= round(duration * 1000) + 200
    report = {
        "language": lang,
        "seconds": round(duration, 2),
        "cues": len(cues),
        "shorterThan650ms": sum(b - a < 650 for a, b, _ in cues),
        "units": len(ref),
        "errors": errors,
        "CER" if zh else "WER": round(errors / len(ref), 5),
    }
    print(json.dumps(report), flush=True)
    (folder / "score.json").write_text(json.dumps(report, indent=2), encoding="utf8")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser()
    parser.add_argument("folder", type=Path)
    parser.add_argument("--language", choices=["zh", "en", "both"], default="both")
    parser.add_argument("--score-only", action="store_true")
    args = parser.parse_args()
    for language in ["zh", "en"] if args.language == "both" else [args.language]:
        evaluate(args.folder.resolve() / language, language, args.score_only)
