"""Optional real-speaker regression. Run with --prepare once to fetch test speech.

Google FLEURS test split, CC BY 4.0, Conneau et al.
https://huggingface.co/datasets/google/fleurs
https://creativecommons.org/licenses/by/4.0/
We concatenate and encode public recordings only for local tests. No recordings,
transcripts, user paths or results are uploaded. No dataset files ship in the app.
"""

import argparse
import hashlib
import json
import re
import sys
import tarfile
import tempfile
import time
import unicodedata
import urllib.request
import wave
from pathlib import Path

from acceptance import CLI, ff, run, subtitles, video
from quality import distance, units

REVISION = "70bb2e84b976b7e960aa89f1c648e09c59f894dd"
URL = f"https://huggingface.co/datasets/google/fleurs/resolve/{REVISION}/data"
CONFIGS = {"zh": "cmn_hans_cn", "en": "en_us", "ja": "ja_jp"}
FILM = "多人朗读.mp4"

# Audited by replaying all 10 Mandarin recordings with parentheticals in
# this fixed excerpt. Five speakers omit the Latin-script gloss next to
# an already spoken Chinese name. Keep the published reference score too.
# Only the scorer knows these IDs. Never edit audio, cues or hypotheses.
UNREAD_GLOSSES = {
    "10112798408996336578.wav",
    "10147383166642115307.wav",
    "10325559490685159122.wav",
    "10604423531103587528.wav",
    "10777625043982141593.wav",
}


def spoken_mandarin(sources, actual):
    reference, positions = [], []
    frame = 0
    for row in sources:
        text = row["text"]
        if row["name"] in UNREAD_GLOSSES:
            text, edits = re.subn(r"[（(]\s*[A-Za-z][^）)]*[）)]", "", text)
            assert edits == 1
            positions.append(round(frame / 16000, 3))
        reference.append(text)
        frame += row["frames"]
    expected = units(" ".join(reference).lower(), True)
    errors = distance(expected, actual)
    return {
        "skippedGlossRecordingStarts": positions,
        "units": len(expected),
        "errors": errors,
        "CER": round(errors / len(expected), 5),
    }


def fetch(url, limit):
    req = urllib.request.Request(url, headers={"Range": f"bytes=0-{limit - 1}"})
    response = urllib.request.urlopen(req, timeout=60)
    if (
        response.geturl().split(":", 1)[0] != "https"
        or int(response.headers.get("Content-Length", limit + 1)) > limit
    ):
        response.close()
        raise ValueError("Expected a bounded HTTPS response")
    return response


def prepare(folder, config):
    source = f"{URL}/{config}"
    with fetch(f"{source}/test.tsv", 1024 * 1024) as response:
        rows = [line.split("\t") for line in response.read().decode("utf8").splitlines()]
    lookup = {row[1]: row for row in rows}
    refs = []
    frames = 0
    # Stream only the start of the archive. Do not extract paths, links or
    # command-line arguments from it. Generate numbered local filenames.
    with tempfile.TemporaryDirectory(dir=folder) as scratch:
        dest = Path(scratch)
        with (
            fetch(f"{source}/audio/test.tar.gz", 44 * 1024 * 1024) as data,
            tarfile.open(fileobj=data, mode="r|gz") as archive,
        ):
            for item in archive:
                if not item.isfile() or not re.fullmatch(r"test/[0-9]+\.wav", item.name):
                    continue
                name = item.name.split("/")[-1]
                if name not in lookup:
                    continue
                row = lookup[name]
                length = int(row[5])
                assert 0 < length <= 60 * 16000 and item.size == 58 + length * 4
                wav = archive.extractfile(item).read()
                assert wav[:4] == b"RIFF" and wav[8:12] == b"WAVE"
                (dest / f"{len(refs)}.wav").write_bytes(wav)
                refs.append(
                    {
                        "name": name,
                        "text": row[2],
                        "frames": length,
                        "sha256": hashlib.sha256(wav).hexdigest(),
                    }
                )
                frames += length
                if frames >= 600 * 16000:
                    break
        assert frames >= 600 * 16000
        playlist = dest / "list.txt"
        playlist.write_text("".join(f"file '{i}.wav'\n" for i in range(len(refs))), encoding="ascii")
        speech = dest / "speech.wav"
        ff("-f", "concat", "-i", playlist, "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", speech)
        with wave.open(str(speech)) as out:
            assert out.getnframes() == frames
        media = folder / "media"
        media.mkdir(exist_ok=True)
        # No language hint for the automatic recognition test.
        video(media / FILM, [speech], frames / 16000, tags=("und",))
    (folder / "reference.json").write_text(
        json.dumps({"config": config, "revision": REVISION, "sources": refs}, ensure_ascii=False, indent=2),
        encoding="utf8",
    )
    print(f"Prepared {config}, {len(refs)} recordings, {frames / 16000:.2f}s", flush=True)


def score_units(text, lang):
    if lang == "ja":
        # Retain Japanese kana, kanji and numbers. Do not simplify kanji.
        return [c for c in unicodedata.normalize("NFKC", text).lower() if c.isalnum()]
    return units(text.lower(), lang == "zh")


def measure(folder, lang, score_only, force_language, mode="fast", cli=None):
    media = folder / "media"
    film = media / FILM
    assert list(media.iterdir()) == [film]
    suffix = ("" if mode == "fast" else "-" + mode) + ("-forced" if force_language else "")
    result = folder / f"recognized{suffix}.srt"
    progress = folder / f"progress{suffix}.log"
    if not score_only:
        start = time.monotonic()
        extra = ["--language", lang] if force_language else []
        proc = run(cli or CLI, film, "--mode", mode, "--output", result, "--overwrite", *extra, timeout=3600)
        print(f"{lang} {time.monotonic() - start:.2f}s", proc.stdout.strip(), flush=True)
        progress.write_text(proc.stderr, encoding="utf8")
    # The engine was given only the MP4. Load the reference after recognition.
    reference = json.loads((folder / "reference.json").read_text(encoding="utf8"))
    assert reference["revision"] == REVISION and reference["config"] == CONFIGS[lang]
    sources = reference["sources"]
    duration = sum(row["frames"] for row in sources) / 16000
    cues = subtitles(result)
    assert 600 <= duration and cues[-1][1] <= duration * 1000 + 200
    expected = score_units(" ".join(row["text"] for row in sources), lang)
    actual = score_units(" ".join(row[2] for row in cues), lang)
    if lang == "ja":
        assert re.search(r" ja \+\d+", progress.read_text("utf8")), "Japanese was not recognized"
        assert len(expected) > 1000 and sum("\u3040" <= c <= "\u30ff" for c in actual) > 400
    errors = distance(expected, actual)
    report = {
        "mode": mode,
        "language": lang,
        "seconds": round(duration, 2),
        "recordings": len(sources),
        "cues": len(cues),
        "units": len(expected),
        "errors": errors,
        "CER" if lang != "en" else "WER": round(errors / len(expected), 5),
        "forced": force_language,
    }
    if lang == "zh":
        report["spokenMandarin"] = spoken_mandarin(sources, actual)
    print(json.dumps(report), flush=True)
    (folder / f"score{suffix}.json").write_text(json.dumps(report, indent=2), encoding="utf8")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf8")
    parser = argparse.ArgumentParser()
    parser.add_argument("folder", type=Path)
    parser.add_argument("--cli", type=Path, default=CLI)
    parser.add_argument("--language", choices=[*CONFIGS, "both", "all"], default="both")
    parser.add_argument("--mode", choices=["fast", "dialogue", "film"], default="fast")
    parser.add_argument("--force-language", action="store_true", help="Override automatic detection")
    options = parser.add_mutually_exclusive_group()
    options.add_argument(
        "--prepare", action="store_true", help="Download bounded public test excerpts, then measure"
    )
    options.add_argument("--score-only", action="store_true")
    args = parser.parse_args()
    for language, config in CONFIGS.items():
        if args.language not in ("all", language) and not (args.language == "both" and language != "ja"):
            continue
        folder = args.folder.resolve() / config
        folder.mkdir(parents=True, exist_ok=True)
        if args.prepare:
            prepare(folder, config)
        measure(folder, language, args.score_only, args.force_language, args.mode, args.cli)
