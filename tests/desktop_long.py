"""Exercise virtual views, editing, persistence and export on the long regression movie.

Run long_media.py first to prepare the video and independent CLI result.
The desktop app can read only the movie from the isolated import directory.
"""

import argparse
import json
import shutil
import sqlite3
import tempfile
import time
from contextlib import closing
from pathlib import Path

import desktop_smoke as studio
import psutil
from acceptance import subtitles
from playwright.sync_api import expect, sync_playwright

CORRECTION = "边识别边校对 · kept across all batches"
MODES = {"fast": "基础识别", "dialogue": "对白增强", "film": "影片精识"}


def resident_bytes(root):
    size = 0
    for process in [root, *root.children(recursive=True)]:
        try:
            size += process.memory_info().rss
        except psutil.NoSuchProcess:
            continue
    return size


def verify(pw, work, folder, mode):
    media = work / "media"
    media.mkdir()
    film = media / "90 分钟测试片.mp4"
    shutil.copyfile(folder / "media" / film.name, film)
    launch = time.monotonic()
    with studio.desktop(pw, work) as (page, pid):
        root = psutil.Process(pid)
        ui, press = page.locator, page.keyboard.press
        expect(ui(".home-footer")).to_contain_text("本机就绪", timeout=20000)
        # Wall time includes WebView bootstrap, CDP connection, status
        # polling and local model integrity checks on a fresh test profile.
        startup = time.monotonic() - launch
        if MODES[mode] not in ui(".home .recognition").inner_text():
            ui(".home .recognition").click()
            page.get_by_role("menuitem", name=MODES[mode]).click()
            expect(ui(".home-footer")).to_contain_text("本机就绪", timeout=20000)
        expect(ui(".home .recognition")).to_contain_text(MODES[mode])
        studio.import_file(page, pid, film)
        started = time.monotonic()
        expect(ui(".job-status")).to_be_visible()
        expect(ui(".cue-main").first).to_be_visible(timeout=90000)
        first = time.monotonic() - started
        original = ui(".cue-main").first.inner_text()
        assert "light" in original
        ui(".cue-main").first.dblclick()
        ui(".inline-editor").fill(CORRECTION)
        press("Enter")
        expect(ui(".cue-main").first).to_have_text(CORRECTION)
        expect(ui(".save-state")).to_contain_text("已保存")
        last, rendered, peak = 0, 0, 0
        next_report = 0
        while ui(".job-status").count():
            elapsed = time.monotonic() - started
            assert elapsed < 7200, "Transcription took longer than two hours"
            assert not ui(".notice.error").count(), ui(".notice.error").inner_text()
            assert not ui(".job-status.incomplete").count(), ui(".job-status").inner_text()
            peak = max(peak, resident_bytes(root))
            count = int(ui(".export span").inner_text())
            assert count >= last
            last = count
            rendered = max(rendered, ui(".cue-row").count())
            if elapsed >= next_report:
                print(f"{elapsed:.1f}s {count} cues {peak / 1048576:.0f} MiB", flush=True)
                next_report += 60
            page.wait_for_timeout(450)
        duration = time.monotonic() - started
        expect(ui(".export")).to_be_enabled()
        # The client mounts only viewport rows. Check persistent identity and
        # seek back to the first utterance regardless of the current playhead.
        db_path = work / "data" / "studio.sqlite3"
        with closing(sqlite3.connect(db_path.as_uri() + "?mode=ro", uri=True)) as db:
            a, b, first_text = db.execute(
                "SELECT start_ms,end_ms,json_extract(payload,'$.text') FROM cues ORDER BY start_ms LIMIT 1"
            ).fetchone()
            assert first_text == CORRECTION
        press("Control+g")
        ui(".command-query input").fill(str((a + b) // 2 / 1000))
        press("Enter")
        expect(ui(".cue-row.active .cue-main")).to_have_text(CORRECTION)
        expect(ui(".caption-overlay")).to_contain_text(CORRECTION)
        assert 0 < rendered < 40
        assert ui(".clip").count() < 40
        studio.screenshot(page, "long-live")
        # An undo must revert only the manual edit, not later batches.
        undo_start = time.monotonic()
        press("Control+z")
        expect(ui(".cue-main").first).to_have_text(original)
        expect(ui(".save-state")).to_contain_text("已保存")
        undo_ms = (time.monotonic() - undo_start) * 1000
        expected = subtitles(folder / "output.srt")
        expect(ui(".export span")).to_have_text(str(len(expected)))
        press("Control+g")
        seek = round((expected[-1][0] + expected[-1][1]) / 2000)
        ui(".command-query input").fill(str(seek))
        press("Enter")
        expect(ui(".cue-row.active")).to_contain_text("wind")
        expect(ui(".clip.selected")).to_be_in_viewport()
        expect(ui(".caption-overlay")).to_contain_text("wind")
        expect(ui("video")).to_have_js_property("seeking", False)
        expect(ui("video")).to_have_js_property("currentTime", seek)
        studio.screenshot(page, "long-end")
        press("Control+e")
        expect(ui(".suffix input")).to_have_value(film.stem)
        expect(ui(".export-preview")).to_contain_text("wind")
        target = work / "导出长片.srt"
        ui(".dialog .solid").click()
        studio.file_dialog(page, pid, target)
        expect(ui(".notice")).to_contain_text(str(target))
        actual = subtitles(target)
        assert actual == expected, next(
            ((i, a, b) for i, (a, b) in enumerate(zip(actual, expected)) if a != b),
            (len(actual), len(expected)),
        )
        assert len(list(media.iterdir())) == 1
        print("PASS full desktop recognition, live edit, undo, long seek and matching SRT", flush=True)
    with closing(sqlite3.connect(work / "data" / "studio.sqlite3")) as db:
        assert db.execute("SELECT stage FROM jobs").fetchone() == ("complete",)
        info = json.loads(db.execute("SELECT info FROM projects").fetchone()[0])
        assert info["recognitionMode"] == mode and info["recognitionDevice"]
        assert db.execute("SELECT COUNT(*) FROM cues").fetchone()[0] == len(expected)
        assert db.execute("SELECT COUNT(*) FROM segments").fetchone()[0] > 0
    with studio.desktop(pw, work) as (page, _):
        page.locator(".open-recent").first.click()
        expect(page.locator(".export span")).to_have_text(str(len(expected)))
        expect(page.locator(".cue-main").first).to_have_text(original)
        print("PASS desktop restart with all cues", flush=True)
    return {
        "mode": mode,
        "device": info["recognitionDevice"],
        "launchToReadySeconds": round(startup, 2),
        "undoToSavedMs": round(undo_ms, 2),
        "firstSeconds": round(first, 2),
        "seconds": round(duration, 2),
        "peakWorkingSetMiB": round(peak / 1048576, 1),
        "cues": len(expected),
        "maxMountedRows": rendered,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("folder", type=Path)
    parser.add_argument("--exe", type=Path)
    parser.add_argument("--mode", choices=MODES, default="fast", help="Match the long_media.py run")
    args = parser.parse_args()
    if args.exe:
        studio.EXE = args.exe.resolve(strict=True)
    with (
        tempfile.TemporaryDirectory(prefix="ez-desktop-long-", dir=studio.PROOF) as root,
        sync_playwright() as pw,
    ):
        measurement = verify(pw, Path(root), args.folder.resolve(), args.mode)
    report = json.dumps(measurement, indent=2)
    print(report)
    (args.folder / "desktop.json").write_text(report, encoding="utf8")
