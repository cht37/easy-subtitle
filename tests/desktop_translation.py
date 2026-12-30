"""Exercise Japanese recognition, offline translation UI and Chinese/Japanese exports.

Use --speech after preparing the ja_jp fixture with recorded_speech.py.
Use --model only for a previously approved, locally installed Hy-MT2 model.
This script never authorizes downloads or touches the user's project database.
"""

import argparse
import hashlib
import re
import shutil
import sqlite3
import tempfile
from contextlib import closing
from pathlib import Path

import desktop_smoke as studio
from acceptance import ROOT, ff, subtitles
from desktop_smoke import desktop, file_dialog, import_file, job_done, screenshot
from playwright.sync_api import expect, sync_playwright

JAPANESE = ["おはようございます。", "駅はどこですか？", "明日は雨です。"]
CHINESE = ["早上好。", "车站在哪里？", "明天会下雨。"]
MODEL = "Hy-MT2-1.8B-Q4_K_M.gguf"


def write_srt(path, lines, delta=0):
    path.write_text(
        "".join(
            f"{idx + 1}\n00:00:{idx * 3:02},{delta:03} --> 00:00:{idx * 3 + 2:02},700\n{text}\n\n"
            for idx, text in enumerate(lines)
        ),
        encoding="utf8",
    )
    return path


def button(page, label):
    return page.get_by_role("button", name=label, exact=True)


def panel(page, target):
    button(page, "翻译").click()
    expect(page.locator(".mt-direction select")).to_have_value(target)


def check_content(page, mode, first, second=None):
    page.locator(".export-form select").first.select_option(mode)
    preview = page.locator(".export-preview")
    expect(preview).to_contain_text(first)
    if second:
        expect(preview).to_contain_text(first + "\n" + second)


def verify_without_download(pw, work):
    root = work / "拒绝与导入"
    root.mkdir()
    original = write_srt(root / "日本語.srt", JAPANESE)
    translated = write_srt(root / "中文字幕.srt", CHINESE, 350)
    initial = original.read_bytes()
    with desktop(pw, root, missing=True) as (page, pid):
        ui, press = page.locator, page.keyboard.press
        import_file(page, pid, original)
        expect(ui(".cue-main").first).to_have_text(JAPANESE[0])
        expect(ui(".cue-main").first).to_have_attribute("lang", "ja")
        panel(page, "zh")
        button(page, "翻译全部 3 句").click()
        expect(ui(".mt-task")).to_contain_text("1.06 GiB")
        expect(ui(".mt-task")).to_contain_text("日语 → 简体中文")
        expect(ui(".mt-task")).not_to_contain_text("Whisper")
        screenshot(page, "translation-consent")
        button(page, "暂不下载").click()
        expect(ui(".dialog")).to_have_count(0)
        assert not (root / "测试用户" / "模型").exists()
        button(page, "编辑此句").click()
        ui(".dialog [aria-label='译文']").fill("早安。")
        button(page, "保存修改").click()
        ui(".mt-panel [aria-label='下一句']").click()
        ui(".editbar [title='锁定本句']").click()
        expect(button(page, "翻译此句")).to_be_disabled()
        ui(".mt-panel input[type=file]").set_input_files(translated)
        expect(ui(".mt-import")).to_contain_text("匹配到 1 / 3 句")
        expect(ui(".mt-import .translated")).to_have_text(CHINESE[2])
        button(page, "确认导入 1 句").click()
        expect(ui(".mt-heading b")).to_have_text("2 / 3 句")
        press("Control+e")
        ui(".export-form select").first.select_option("translation")
        expect(ui(".form-error")).to_contain_text("第 2 句")
        expect(ui(".dialog .solid")).to_be_disabled()
        press("Escape")
        ui(".editbar [title='解锁本句']").click()
        expect(button(page, "翻译此句")).to_be_enabled()
        ui(".mt-panel input[type=file]").set_input_files(translated)
        expect(ui(".mt-import .translated")).to_have_text(CHINESE[1])
        button(page, "确认导入 1 句").click()
        expect(ui(".mt-heading b")).to_have_text("3 / 3 句")
        press("Control+z")
        expect(ui(".mt-heading b")).to_have_text("2 / 3 句")
        press("Control+y")
        expect(ui(".mt-heading b")).to_have_text("3 / 3 句")
        expect(ui(".mt-panel .translated")).to_have_text(CHINESE[1])
        expect(ui(".caption-overlay")).to_contain_text(CHINESE[1])
        screenshot(page, "translation")
        ui("[aria-label='字幕显示']").click()
        page.get_by_role("menuitem", name="仅译文").click()
        expect(ui(".caption-overlay")).to_have_text(CHINESE[1])
        press("Control+e")
        expect(ui(".export-form select").first).to_have_value("translation")
        check_content(page, "source", JAPANESE[0])
        expect(ui(".export-preview")).not_to_contain_text("早安。")
        check_content(page, "both", "早安。", JAPANESE[0])
        check_content(page, "sourceFirst", JAPANESE[0], "早安。")
        screenshot(page, "translation-export")
        check_content(page, "translation", "早安。")
        expect(ui(".export-preview")).not_to_contain_text(JAPANESE[0])
        final = root / "仅译文.srt"
        ui(".dialog .solid").click()
        file_dialog(page, pid, final)
        expect(ui(".notice")).to_contain_text(str(final))
        assert subtitles(final) == [(0, 2700, "早安。"), (3000, 5700, CHINESE[1]), (6000, 8700, CHINESE[2])]
        assert original.read_bytes() == initial
        button(page, "返回文稿").click()
        expect(ui(".cue-row").first).to_contain_text("早安。")
        import_file(page, pid, translated)
        expect(ui(".cue-main").first).to_have_text(CHINESE[0])
        panel(page, "ja")
        button(page, "翻译此句").click()
        expect(ui(".mt-task")).to_contain_text("中文 → 日语")
        press("Escape")
        expect(ui(".dialog")).to_have_count(0)
        assert not (root / "测试用户" / "模型").exists()
        print(
            "PASS separate translation consent, refusal, both directions, locking, timed import, undo, export",
            flush=True,
        )


def verify_paired_movie(pw, work):
    """Authored subtitles for the existing English clip. No machine translation."""
    root = work / "光影练习"
    root.mkdir()
    film = root / "光影练习 · 风的形状.mp4"
    original = film.with_suffix(".srt")
    shutil.copyfile(ROOT / "assets" / "color.mp4", film)
    shutil.copyfile(ROOT / "tests" / "fixtures" / "color.ja.srt", original)
    source = subtitles(original)
    translated = root / "中文.srt"
    rows = (ROOT / "assets" / "color.srt").read_text("utf8").strip().split("\n\n")
    translated.write_text("\n\n".join("\n".join(r.splitlines()[:3]) for r in rows) + "\n", encoding="utf8")
    chinese = subtitles(translated)
    output = root / "中日双语.srt"
    with desktop(pw, root, missing=True) as (page, pid):
        ui, press = page.locator, page.keyboard.press
        import_file(page, pid, (film, original))
        expect(ui("video")).to_have_js_property("readyState", 4)
        expect(ui(".cue-row").first).to_contain_text(source[0][2])
        panel(page, "zh")
        ui(".mt-panel input[type=file]").set_input_files(translated)
        expect(ui(".mt-import")).to_contain_text("匹配到 11 / 11 句")
        button(page, "确认导入 11 句").click()
        expect(ui(".mt-heading b")).to_have_text("11 / 11 句")
        press("Control+g")
        ui(".command-query input").fill("00:08.120")
        press("Enter")
        expect(ui(".caption-overlay>div").first).to_have_text(chinese[2][2])
        expect(ui(".caption-overlay>div").last).to_have_text(source[2][2])
        expect(ui(".notice")).to_have_count(0, timeout=7000)
        screenshot(page, "translation-paired")
        button(page, "预览并导出").click()
        check_content(page, "both", chinese[2][2], source[2][2])
        ui(".dialog .solid").click()
        file_dialog(page, pid, output)
        expect(ui(".notice")).to_contain_text(str(output))
        expected = [(a, b, zh[2] + "\n" + ja) for (a, b, ja), zh in zip(source, chinese, strict=True)]
        assert subtitles(output) == expected
        assert not (root / "测试用户" / "模型").exists()
        shutil.copyfile(output, studio.PROOF / "color.zh-ja.srt")
    with desktop(pw, root, missing=True) as (page, _):
        ui = page.locator
        ui(".open-recent").first.click()
        expect(ui(".cue-main").first).to_have_text(chinese[0][2])
        expect(ui(".cue-sub").first).to_have_text(source[0][2])
        panel(page, "zh")
        expect(ui(".mt-heading b")).to_have_text("11 / 11 句")
        ui(".mt-panel [aria-label='下一句']").click()
        expect(ui(".mt-panel .translated")).to_have_text(chinese[1][2])
        button(page, "重新翻译").click()
        expect(ui(".mt-task")).to_contain_text("替换本句已有译文")
        expect(ui(".mt-task")).to_contain_text("1.06 GiB")
        button(page, "暂不下载").click()
        expect(ui(".mt-panel .translated")).to_have_text(chinese[1][2])
        assert not (root / "测试用户" / "模型").exists()
    print(
        "PASS paired film with 11 authored Japanese cues, Chinese import, preview and exact bilingual SRT",
        flush=True,
    )


def verify_speech(pw, work, speech):
    root = work / "日本語 音声"
    root.mkdir()
    media = root / "日本語の音声.mp4"
    ff(
        "-i",
        speech,
        "-t",
        "23.8",
        "-map",
        "0:v",
        "-map",
        "0:a",
        "-c",
        "copy",
        "-metadata:s:a:0",
        "language=jpn",
        media,
    )
    assert list(root.iterdir()) == [media]
    with desktop(pw, root) as (page, pid):
        ui = page.locator
        expect(ui(".home-footer")).to_contain_text("本机就绪")
        ui(".home .language").click()
        page.get_by_role("menuitem", name="日语").click()
        expect(ui(".home .language")).to_contain_text("日语")
        ui(".home .drop-target").click()
        file_dialog(page, pid, media)
        expect(ui(".project-tab strong")).to_have_text(media.stem)
        job_done(page)
        expect(ui(".cue-main").first).to_contain_text("インターネット")
        ui(".editbar button[title='切换音轨或重新识别']").click()
        expect(ui(".dialog")).to_contain_text("上次识别语种为日语")
        expect(ui(".dialog .language")).to_contain_text("日语")
        screenshot(page, "japanese-track")
        page.keyboard.press("Escape")
        panel(page, "zh")
        expect(ui(".mt-panel")).to_contain_text("インターネット")
        page.keyboard.press("Control+e")
        expect(ui(".export-preview")).to_contain_text("インターネット")
        out = root / "原声.srt"
        ui(".dialog .solid").click()
        file_dialog(page, pid, out)
        expect(ui(".notice")).to_contain_text(str(out))
        assert len(subtitles(out)) >= 2
    with closing(sqlite3.connect(root / "data" / "studio.sqlite3")) as db:
        assert db.execute("SELECT language FROM jobs").fetchone()[0] == "ja"
    print(
        "PASS local Whisper Japanese speech, selected language, track metadata, translation target and SRT",
        flush=True,
    )


def verify_model(pw, work):
    root = work / "中日双向"
    root.mkdir()
    path = studio.MODELS / MODEL
    with path.open("rb") as fp:
        assert (
            hashlib.file_digest(fp, "sha256").hexdigest()
            == "dc5f44fcf1fa496ee7ad725982c0c8c553a4de00259b53af84c4b89fb0c06699"
        )
    with desktop(pw, root) as (page, pid):
        ui, press = page.locator, page.keyboard.press
        for lines, target, pattern in [(JAPANESE, "zh", "车站|車站|站在|站是"), (CHINESE, "ja", "駅")]:
            original = write_srt(root / f"to-{target}.srt", lines)
            import_file(page, pid, original)
            expect(ui(".cue-main").first).to_have_text(lines[0])
            panel(page, target)
            button(page, "翻译全部 3 句").click()
            expect(ui(".mt-task")).to_be_visible()
            expect(ui(".mt-heading b")).to_have_text("3 / 3 句", timeout=120000)
            ui(".mt-panel [aria-label='下一句']").click()
            expect(ui(".mt-panel .translated")).to_have_text(re.compile(pattern))
            screenshot(page, "translated-" + target)
            press("Control+z")
            expect(ui(".mt-heading b")).to_have_text("0 / 3 句")
            press("Control+y")
            expect(ui(".mt-heading b")).to_have_text("3 / 3 句")
            button(page, "重新翻译").click()
            expect(ui(".mt-task")).to_contain_text("替换本句已有译文")
            button(page, "确认重新翻译").click()
            expect(ui(".dialog")).to_have_count(0, timeout=60000)
            press("Control+e")
            ui(".export-form select").first.select_option("translation")
            expect(ui(".export-preview")).to_contain_text(re.compile(pattern))
            filename = root / f"{target}.srt"
            ui(".dialog .solid").click()
            file_dialog(page, pid, filename)
            expect(ui(".notice")).to_contain_text(str(filename))
            result = subtitles(filename)
            assert [(a, b) for a, b, _ in result] == [(a, b) for a, b, _ in subtitles(original)]
            assert all(row[2] != ref for row, ref in zip(result, lines, strict=True))
            print("PASS offline model", target, [row[2] for row in result], flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--exe", type=Path)
    parser.add_argument("--speech", type=Path)
    parser.add_argument("--model", action="store_true")
    args = parser.parse_args()
    if args.exe:
        studio.EXE = args.exe.resolve(strict=True)
    with tempfile.TemporaryDirectory(prefix="ez-translation-", dir=ROOT / "output" / "playwright") as tmp:
        with sync_playwright() as pw:
            verify_without_download(pw, Path(tmp))
            verify_paired_movie(pw, Path(tmp))
            if args.speech:
                verify_speech(pw, Path(tmp), args.speech.resolve(strict=True))
            if args.model:
                verify_model(pw, Path(tmp))
