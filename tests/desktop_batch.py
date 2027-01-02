"""Windows batch workflow in disposable WebView2 profiles. No downloads or external media."""
import argparse
import json
import shutil
import sqlite3
import tempfile
from contextlib import closing
from pathlib import Path

import desktop_smoke as app
from acceptance import ff, speak, subtitles
from playwright.sync_api import expect, sync_playwright


def projects(work):
    with closing(sqlite3.connect(work / "data" / "studio.sqlite3")) as db:
        return [json.loads(row[0]) for row in db.execute("SELECT info FROM projects ORDER BY rowid")]


def project_cues(work, project):
    with closing(sqlite3.connect(work / "data" / "studio.sqlite3")) as db:
        rows = db.execute("SELECT payload FROM cues WHERE project=? ORDER BY start_ms", (project["id"],))
        return [json.loads(row[0]) for row in rows]


def select_folder(page, pid, folder):
    page.get_by_role("button", name="添加文件夹").click()
    app.file_dialog(page, pid, folder)


def clear(page):
    page.locator(".clear-batch").click()
    page.get_by_role("button", name="确定清空").click()
    expect(page.locator(".batch-empty")).to_be_visible()


def check_layout(page):
    overflow = page.locator(".application, .batch-main, .batch-board, .batch-toolbar, .batch-row, "
                            ".batch-heading, .batch-inspector, .batch-progress, .titlebar").evaluate_all(
        "items => items.filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.className)"
    )
    assert not overflow, overflow


def verify_consent(pw, work):
    folder = work / "待识别"
    nested = folder / "子目录"
    nested.mkdir(parents=True)
    first = folder / "01 采访片段.mp4"
    second = folder / "02 另一段很长的文件名用来检查最小窗口尺寸下操作按钮仍可用.mp4"
    shutil.copyfile(app.ROOT / "assets/color.mp4", first)
    shutil.copyfile(app.ROOT / "assets/iceland.mp4", second)
    (nested / "ignore.mp4").write_bytes(b"ignore")
    first.with_suffix(".srt").write_bytes(b"unrelated")
    with app.desktop(pw, work, missing=True) as (page, pid):
        ui = page.locator
        page.set_viewport_size({"width": 960, "height": 600})
        page.keyboard.press("Control+Shift+o")
        expect(ui(".batch-empty")).to_be_visible()
        select_folder(page, pid, folder)
        expect(ui(".batch-state.ready")).to_have_count(2, timeout=15000)
        expect(ui(".batch-note")).to_contain_text("已略过 2")
        check_layout(page)
        app.screenshot(page, "batch-compact")
        page.keyboard.press("Control+o")
        app.file_dialog(page, pid, first)
        expect(ui(".batch-note")).to_contain_text("重复文件")
        expect(ui(".batch-row")).to_have_count(2)
        ui(".batch-row-actions button").last.click()
        page.get_by_role("menuitem", name="优先识别").click()
        expect(ui(".batch-file strong").first).to_have_text(second.name)
        ui(".file-setting").first.click()
        page.get_by_role("menuitem", name="英语", exact=True).click()
        expect(ui(".file-setting").first).to_have_text("英语")
        ui(".clear-batch").click()
        page.keyboard.press("Escape")
        expect(ui(".batch-state.ready")).to_have_count(2)
        ui(".batch-start").click()
        expect(ui(".dialog.modal-prepare")).to_contain_text("批量识别", timeout=15000)
        page.get_by_role("button", name="暂不下载").click()
        expect(ui(".batch-state.ready")).to_have_count(2)
        assert not projects(work)
        page.keyboard.press("Escape")
        expect(ui(".home")).to_be_visible()
    # A changed source must be confirmed. Reopening a queue never starts a job.
    shutil.copyfile(app.ROOT / "assets/iceland.mp4", first)
    with app.desktop(pw, work, missing=True) as (page, _):
        ui = page.locator
        ui(".home .batch-entry").click()
        expect(ui(".batch-state.failed")).to_have_count(1)
        ui(".batch-skip").click()
        expect(ui(".batch-row").last).to_contain_text("原文件已变化")
        ui(".batch-skip").click()
        expect(ui(".file-setting").first).to_have_text("英语")
        ui(".batch-row").last.get_by_role("button", name="重新排队").click()
        expect(ui(".batch-state.ready")).to_have_count(2)
        clear(page)
        assert not projects(work)
    print("PASS folder, compact layout, duplicates, priority, language, consent and recovery", flush=True)


def verify_skip_subtitled(pw, work):
    assets = app.ROOT / "assets"
    embedded, external, plain = work / "第1集.mkv", work / "第2集.mp4", work / "第3集.mp4"
    ff("-i", assets / "color.mp4", "-i", assets / "color.srt", "-map", "0", "-map", "1", "-c", "copy", embedded)
    shutil.copyfile(assets / "iceland.mp4", external)
    sidecar = external.with_suffix(".en.srt")
    shutil.copyfile(assets / "iceland.srt", sidecar)
    shutil.copyfile(assets / "color.mp4", plain)
    with app.desktop(pw, work, missing=True) as (page, pid):
        ui = page.locator
        page.set_viewport_size({"width": 960, "height": 600})
        app.import_file(page, pid, (embedded, external, plain))
        expect(ui(".batch-state.ready")).to_have_count(3)
        expect(ui(".batch-skip input")).not_to_be_checked()
        ui(".batch-skip").click()
        expect(ui(".batch-start")).to_contain_text("开始识别 · 1")
        expect(ui(".batch-row[data-status=skipped] .file-detail")).to_have_text(["检测到内封字幕轨", "检测到同名外挂字幕"])
        check_layout(page)
        app.screenshot(page, "batch-skip")
        ui(".batch-filter").filter(has_text="已跳过").click()
        expect(ui(".batch-row")).to_have_count(2)
        ui(".batch-skip").click()
        expect(ui(".batch-state.ready")).to_have_count(3)
        ui(".batch-skip").click()
        ui(".batch-filter").filter(has_text="待出稿").click()
        expect(ui(".batch-file strong")).to_have_text(plain.name)
        ui(".batch-row-actions .icon").click()
        page.get_by_role("menuitem", name="移出队列").click()
        expect(ui(".batch-progress")).to_contain_text("全部已跳过")
        expect(ui(".batch-start")).to_have_count(0)
        assert not projects(work)
    # A restored queue rechecks the files instead of trusting stale detections.
    sidecar.unlink()
    with app.desktop(pw, work, missing=True) as (page, _):
        ui = page.locator
        ui(".home .batch-entry").click()
        expect(ui(".batch-skip input")).to_be_checked()
        expect(ui(".batch-state.skipped")).to_have_count(1)
        expect(ui(".batch-row[data-status=ready]")).to_contain_text(external.name)
        assert not projects(work)
    print("PASS optional skip for embedded and external subtitles, filters and restored queue", flush=True)


def verify_long_queue(pw, work):
    folder = work / "分集"
    folder.mkdir()
    clip = work / "片头.mp4"
    ff("-i", app.ROOT / "assets/color.mp4", "-t", "1", "-c", "copy", clip)
    for number in range(64, 0, -1):
        shutil.copyfile(clip, folder / f"第 {number} 集.mp4")
    with app.desktop(pw, work, missing=True) as (page, pid):
        ui = page.locator
        page.keyboard.press("Control+Shift+o")
        select_folder(page, pid, folder)
        expect(ui(".batch-start")).to_contain_text("开始识别 · 64", timeout=30000)
        expect(ui(".batch-file strong").nth(1)).to_have_text("第 2 集.mp4")
        assert 1 < ui(".batch-row").count() < 32
        ui(".batch-files").evaluate("e => e.scrollTo(0, e.scrollHeight)")
        expect(ui(".batch-file strong").last).to_have_text("第 64 集.mp4")
        ui(".batch-sidecar").click()
        page.keyboard.press("Escape")
        ui(".home .batch-entry").click()
        expect(ui(".batch-file strong").last).to_have_text("第 64 集.mp4")
        expect(ui(".batch-sidecar input")).to_be_checked()
        check_layout(page)
        clear(page)
        assert not projects(work)
        print("PASS natural order, long virtualized queue, scroll restoration and clear", flush=True)


def verify_batch(pw, work):
    color = work / "01 光影练习 · 风的形状.mp4"
    ice = work / "02 冰岛南岸 · 海浪与黑沙滩.mp4"
    film = work / "03 影棚访谈 · 双音轨.mp4"
    audio = work / "04 录音室 · 旁白.m4a"
    bad = work / "05 旧录像 · 待修复.mov"
    shutil.copyfile(app.ROOT / "assets/color.mp4", color)
    shutil.copyfile(app.ROOT / "assets/iceland.mp4", ice)
    ff("-i", color, "-i", ice, "-map", "0:v", "-map", "0:a", "-map", "1:a", "-c", "copy",
       "-metadata:s:a:0", "language=eng", "-metadata:s:a:1", "language=jpn",
       "-disposition:a:0", "0", "-disposition:a:1", "default", film)
    ff("-i", ice, "-vn", "-c:a", "copy", audio)
    bad.write_text("invalid input")
    old = color.with_suffix(".srt")
    old.write_bytes(b"Preserve this file")
    output = work / "导出"
    output.mkdir()
    with app.desktop(pw, work) as (page, pid):
        ui = page.locator
        expect(ui(".home-footer")).to_contain_text("就绪", timeout=20000)
        app.screenshot(page, "batch-home")
        ui(".home .batch-entry").click()
        app.screenshot(page, "batch-empty")
        page.keyboard.press("Escape")
        app.import_file(page, pid, (color, ice, film, audio, bad))
        expect(ui(".batch-state.ready")).to_have_count(4, timeout=15000)
        expect(ui(".batch-state.failed")).to_have_count(1)
        assert not projects(work)
        expect(ui(".batch-track")).to_contain_text("日语")
        ui(".batch-track").click()
        expect(ui(".track-list > div")).to_have_count(2)
        choice = ui(".track-list > div").first
        choice.get_by_role("button", name="试听").click()
        expect(choice.get_by_role("button", name="停止")).to_be_visible()
        choice.locator("button").first.click()
        ui(".track-form .solid").click()
        expect(ui(".batch-track")).to_contain_text("英语")
        ui(".file-setting").first.click()
        page.get_by_role("menuitem", name="英语", exact=True).click()
        ui(".batch-sidecar").click()
        ui(".batch-filter").filter(has_text="需检查").click()
        expect(ui(".batch-row")).to_have_count(1)
        expect(ui(".file-detail")).not_to_contain_text(str(work))
        ui(".batch-filter").first.click()
        check_layout(page)
        app.screenshot(page, "batch-before")

        ui(".batch-start").click()
        expect(ui(".batch-locate")).to_have_text("正在处理第 1 个文件", timeout=15000)
        page.get_by_role("button", name="本片后暂停").click()
        expect(ui(".batch-start")).to_contain_text("继续识别", timeout=90000)
        expect(ui(".batch-state.done")).to_have_count(1)
        assert len(projects(work)) == 1
        assert old.read_bytes() == b"Preserve this file"
        assert "-->" in color.with_name(color.stem + " (2).srt").read_text("utf8")
        app.screenshot(page, "batch-paused")
        print("PASS multi-select, track, invalid file, pause, numbered SRT", flush=True)
        ui(".batch-start").click()
        expect(ui(".batch-locate")).to_have_text("正在处理第 2 个文件", timeout=15000)
        page.wait_for_function("""() => {
            const p = document.querySelector('.batch-state.working progress')
            return (p && p.value > 0) || document.querySelectorAll('.batch-state.done').length > 1
        }""", timeout=90000)
        app.screenshot(page, "batch-working")
        # Open a finished document while the queue continues in the background.
        ui(".batch-row[data-status=done]").first.get_by_role("button", name="打开").click()
        expect(ui(".cue-main").first).to_be_visible(timeout=12000)
        ui(".cue-main").first.dblclick()
        ui(".inline-editor").fill("这句已校对，保留修改。")
        page.keyboard.press("Enter")
        expect(ui(".cue-main").first).to_have_text("这句已校对，保留修改。")
        ui(".title-actions .batch-entry").click()
        expect(ui(".batch-state.done")).to_have_count(4, timeout=180000)
        results = projects(work)
        assert len(results) == 4 and all(p["stage"] == "complete" for p in results)
        assert results[0]["language"] == "en" and results[2]["track"] == 1
        assert all("-->" in p.with_suffix(".srt").read_text("utf8") for p in [ice, film, audio])
        print("PASS background recognition and edits", ui(".batch-state.done").all_inner_texts(), flush=True)
        app.screenshot(page, "batch-after")
        ui(".batch-controls .solid").click()
        app.file_dialog(page, pid, output)
        expect(ui(".notice")).to_contain_text("已导出 4 份 SRT", timeout=15000)
        assert len(list(output.glob("*.srt"))) == 4
        assert "这句已校对" in (output / old.name).read_text("utf8")
        assert old.read_bytes() == b"Preserve this file"

    with app.desktop(pw, work) as (page, pid):
        ui = page.locator
        ui(".home .batch-entry").click()
        expect(ui(".batch-state.done")).to_have_count(4, timeout=15000)
        expect(ui(".batch-sidecar input")).to_be_checked()
        clear(page)
        assert projects(work) == results
        page.keyboard.press("Control+o")
        app.file_dialog(page, pid, color)
        expect(ui(".batch-state.existing")).to_have_count(1)
        ui(".batch-row-actions .icon").click()
        page.get_by_role("menuitem", name="另建稿件重新识别").click()
        expect(ui(".batch-fork")).to_be_visible()
        ui(".batch-sidecar").click()
        ui(".batch-start").click()
        expect(ui(".batch-state.done")).to_have_count(1, timeout=90000)
        updated = projects(work)
        assert len(updated) == 5 and updated[:4] == results
        assert not color.with_name(color.stem + " (3).srt").exists()
        print("PASS manual export, restored results, clearing, protected edits and a separate draft", flush=True)

    # The selected fork must survive a restart, even though the original
    # project's fingerprint also matches the media.
    with app.desktop(pw, work) as (page, _):
        ui = page.locator
        ui(".home .batch-entry").click()
        expect(ui(".batch-state.done small")).to_be_visible()
        ui(".batch-row-actions").get_by_role("button", name="打开").click()
        expect(ui(".cue-main").first).to_be_visible()
        expect(ui(".cue-main").first).not_to_contain_text("这句已校对")
        print("PASS restored draft points to the selected recognition attempt", flush=True)


def verify_stop(pw, work):
    files = tuple(work / f"片段 {i}.mp4" for i in range(1, 5))
    for path in files:
        shutil.copyfile(app.ROOT / "assets/color.mp4", path)
    with app.desktop(pw, work) as (page, pid):
        ui = page.locator
        app.import_file(page, pid, files[:3])
        expect(ui(".batch-state.ready")).to_have_count(3)
        ui(".batch-start").click()
        expect(ui(".batch-locate")).to_be_visible(timeout=20000)
        ui(".batch-row").last.locator(".batch-row-actions .icon").click()
        page.get_by_role("menuitem", name="优先识别").click()
        expect(ui(".batch-row").nth(1)).to_contain_text(files[2].name)
        ui(".batch-row.current").get_by_role("button", name="取消识别").click()
        expect(ui(".batch-state.cancelled")).to_have_count(1, timeout=30000)
        expect(ui(".batch-row.current")).to_contain_text(files[2].name)
        ui(".batch-controls").get_by_role("button", name="停止批次").click()
        page.get_by_role("button", name="停止识别").click()
        expect(ui(".batch-state.cancelled")).to_have_count(2, timeout=30000)
        expect(ui(".batch-start")).to_contain_text("继续识别")
        assert all(p["stage"] in {"cancelled", "waiting"} for p in projects(work))
        ui(".batch-controls .solid").click()
        expect(ui(".batch-row.current")).to_contain_text(files[1].name, timeout=20000)
        page.keyboard.press("Control+o")
        app.file_dialog(page, pid, files[3])
        expect(ui(".batch-row")).to_have_count(4)
        expect(ui(".batch-state.done")).to_have_count(2, timeout=120000)
        ready = [p["name"] for p in projects(work) if p["stage"] == "complete"]
        assert ready == [files[1].stem, files[3].stem], ready
        assert not list(work.glob("*.srt"))
        ui(".batch-controls").get_by_role("button", name="重新排队").click()
        expect(ui(".batch-state.ready")).to_have_count(2)
        expect(ui(".batch-state.done")).to_have_count(2)
        print("PASS reprioritization, cancel one, confirmed stop, resume, add mid-run and retry only failures",
              flush=True)


def verify_interruption(pw, work):
    """Closing mid-run must preserve partial cues and never launch the next job."""
    english = work / "01 English.m4a"
    chinese = work / "02 普通话.wav"
    ff("-stream_loop", "2", "-i", app.ROOT / "assets/color.mp4", "-vn", "-c:a", "copy", english)
    speak(work / "中文.wav", "今天的天气很好，我们一起去公园散步。", zh=True)
    ff("-i", work / "中文.wav", "-af", "adelay=3200:all=1,apad", "-ar", "16000", "-t", "14", chinese)
    with app.desktop(pw, work) as (page, pid):
        ui = page.locator
        app.import_file(page, pid, (english, chinese))
        expect(ui(".batch-state.ready")).to_have_count(2)
        ui(".file-setting").last.click()
        page.get_by_role("menuitem", name="中文", exact=True).click()
        ui(".batch-sidecar").click()
        ui(".batch-start").click()
        page.wait_for_function(
            "() => document.querySelector('.batch-state.working progress')?.value > 0",
            timeout=90000,
        )
        # The context manager closes the actual window via its own title bar.

    with app.desktop(pw, work) as (page, _):
        ui = page.locator
        ui(".home .batch-entry").click()
        expect(ui(".batch-state.cancelled, .batch-state.failed")).to_have_count(1, timeout=15000)
        expect(ui(".batch-state.ready")).to_have_count(1)
        expect(ui(".batch-state small").first).to_be_visible()
        expect(ui(".file-setting")).to_have_text("中文")
        assert len(projects(work)) == 1 and not list(work.glob("*.srt"))
        ui(".batch-row").first.get_by_role("button", name="重新排队").click()
        expect(ui(".batch-state.ready")).to_have_count(2)
        # Run the short Chinese file first, then stop after it.
        ui(".batch-row-actions .icon").last.click()
        page.get_by_role("menuitem", name="优先识别").click()
        ui(".batch-start").click()
        page.get_by_role("button", name="本片后暂停").click(timeout=20000)
        expect(ui(".batch-start")).to_contain_text("继续识别", timeout=90000)
        assert "公" in chinese.with_suffix(".srt").read_text("utf8")
        assert not english.with_suffix(".srt").exists()
        assert projects(work)[1]["language"] == "zh"
        print("PASS interrupted session, partial cues, saved language, Chinese speech and pause", flush=True)


def verify_translation(pw, work):
    """Use installed models only. Stop partway, relaunch without models, then fill only missing lines."""
    first, second = work / "01 光影练习.mp4", work / "02 冰岛南岸.mp4"
    shutil.copyfile(app.ROOT / "assets/color.mp4", first)
    shutil.copyfile(app.ROOT / "assets/iceland.mp4", second)
    output = work / "译文"
    output.mkdir()

    with app.desktop(pw, work) as (page, pid):
        ui = page.locator
        app.import_file(page, pid, (first, second))
        expect(ui(".batch-state.ready")).to_have_count(2)
        expect(ui(".batch-translate input")).not_to_be_checked()
        expect(ui(".batch-choice")).to_have_count(0)
        page.set_viewport_size({"width": 960, "height": 600})
        ui(".batch-translate input").focus()
        page.keyboard.press("Space")
        expect(ui(".batch-start")).to_contain_text("识别并翻译 · 2")
        expect(ui(".batch-choice").last).to_contain_text("双语 · 译文在上")
        page.get_by_role("button", name="目标语言").click()
        page.get_by_role("menuitem", name="繁体中文（台湾）").click()
        expect(page.get_by_role("button", name="目标语言")).to_be_focused()
        ui(".batch-sidecar").click()
        check_layout(page)
        assert ui(".batch-options").evaluate("e => e.scrollHeight <= e.clientHeight + 1")
        app.screenshot(page, "batch-translation-compact")
        page.set_viewport_size({"width": 1440, "height": 900})
        ui(".batch-start").click()
        progress = ui('[aria-label="本片翻译进度"]')
        expect(progress).to_be_visible(timeout=90000)
        expect(ui(".batch-translate input")).to_be_disabled()
        page.wait_for_function(
            """() => document.querySelector('[aria-label="本片翻译进度"]')?.value > 0""",
            timeout=60000,
        )
        page.get_by_role("button", name="取消翻译").click()
        expect(ui(".batch-state.incomplete")).to_have_count(1, timeout=30000)
        expect(ui(".batch-fill")).to_contain_text("补译缺失字幕 · 1", timeout=150000)
        expect(ui(".batch-filter").last).to_contain_text("1")
        a, b = projects(work)
        partial = project_cues(work, a)
        assert 0 < sum(bool(c["translation"]) for c in partial) < len(partial)
        assert not first.with_suffix(".srt").exists()
        assert subtitles(second.with_suffix(".srt")) == [
            (c["startMs"], c["endMs"], c["translation"] + "\n" + c["text"]) for c in project_cues(work, b)
        ]
        app.screenshot(page, "batch-translation-stopped")
        print("PASS opt-in, compact settings, per-file cancellation and bilingual sidecar", flush=True)
        # An interrupted translation is still a valid draft. Export the fully
        # translated film and identify the missing cue on the other one.
        incomplete = work / "部分完成"
        incomplete.mkdir()
        page.get_by_role("button", name="SRT 内容").click()
        page.get_by_role("menuitem", name="仅译文").click()
        page.get_by_role("button", name="批量导出 SRT").click()
        app.file_dialog(page, pid, incomplete)
        expect(ui(".notice")).to_contain_text("已导出 1 份 SRT，1 项未保存")
        missing = next(i for i, cue in enumerate(partial, 1) if not cue["translation"])
        expect(ui(".batch-row").first).to_contain_text(f"第 {missing} 句还没有译文")
        assert not (incomplete / first.with_suffix(".srt").name).exists()
        assert (incomplete / second.with_suffix(".srt").name).exists()
        page.get_by_role("button", name="SRT 内容").click()
        page.get_by_role("menuitem", name="双语 · 译文在上").click()
        print("PASS partial export preserves complete files and identifies the first missing cue", flush=True)

    with app.desktop(pw, work, missing=True) as (page, _):
        ui = page.locator
        ui(".home .batch-entry").click()
        expect(ui(".batch-state.incomplete")).to_have_count(1)
        expect(ui(".batch-choice").first).to_contain_text("繁体中文（台湾）")
        ui(".batch-fill").click()
        consent = ui(".dialog.modal-batchTranslation")
        expect(consent).to_contain_text("Hy-MT2")
        expect(consent).to_contain_text("1.06 GiB")
        expect(consent).not_to_contain_text("Whisper")
        page.get_by_role("button", name="暂不下载").click()
        expect(ui(".batch-fill")).to_be_enabled()
        ui(".batch-row").first.get_by_role("button", name="打开").click()
        page.get_by_role("button", name="翻译", exact=True).click()
        expect(ui(".mt-direction select")).to_have_value("tw")
        assert not (work / "测试用户" / "模型").exists()
        assert projects(work) == [a, b] and project_cues(work, a) == partial
        print("PASS independent translation consent, no download, queue and originals preserved", flush=True)

    with app.desktop(pw, work) as (page, pid):
        ui = page.locator
        ui(".home .batch-entry").click()
        ui(".batch-fill").click()
        expect(ui('[aria-label="本片翻译进度"]')).to_be_visible(timeout=30000)
        expect(ui(".batch-state.done")).to_have_count(2, timeout=150000)
        expect(ui(".batch-fill")).to_have_count(0)
        expect(ui(".batch-filter").last).to_contain_text("0")
        updated, unchanged = projects(work)
        assert updated["id"] == a["id"] and updated["jobId"] == a["jobId"]
        assert unchanged == b
        complete = project_cues(work, updated)
        for old, new in zip(partial, complete, strict=True):
            assert all(old[key] == new[key] for key in ("id", "text", "startMs", "endMs"))
            assert new["translation"] and (not old["translation"] or new == old)
        assert subtitles(first.with_suffix(".srt")) == [
            (c["startMs"], c["endMs"], c["translation"] + "\n" + c["text"]) for c in complete
        ]
        page.get_by_role("button", name="SRT 内容").click()
        page.get_by_role("menuitem", name="仅译文").click()
        ui(".batch-controls .solid").click()
        app.file_dialog(page, pid, output)
        expect(ui(".notice")).to_contain_text("已导出 2 份 SRT")
        assert subtitles(output / first.with_suffix(".srt").name) == [
            (c["startMs"], c["endMs"], c["translation"]) for c in complete
        ]
        page.get_by_role("button", name="目标语言").click()
        page.get_by_role("menuitem", name="日语").click()
        ui(".batch-row").first.get_by_role("button", name="打开").click()
        page.get_by_role("button", name="翻译", exact=True).click()
        expect(ui(".mt-direction select")).to_have_value("tw")
        expect(ui(".mt-heading b")).to_have_text(f"{len(complete)} / {len(complete)} 句")
        print("PASS resume without speech, editor translations, unchanged timings and translation-only export",
              flush=True)


def verify_translation_close(pw, work):
    first, second = work / "01 片头.mp4", work / "02 片尾.mp4"
    for clip in (first, second):
        shutil.copyfile(app.ROOT / "assets/color.mp4", clip)
    with app.desktop(pw, work) as (page, pid):
        app.import_file(page, pid, (first, second))
        expect(page.locator(".batch-state.ready")).to_have_count(2)
        page.locator(".batch-translate").click()
        page.get_by_role("button", name="目标语言").click()
        page.get_by_role("menuitem", name="繁体中文（香港）").click()
        page.locator(".batch-start").click()
        page.wait_for_function(
            """() => document.querySelector('[aria-label="本片翻译进度"]')?.value >= 2""",
            timeout=90000,
        )
        # Close via the actual window button during translation, before
        # either OpenCC dictionary has been loaded by this fresh WebView.
    (saved,) = projects(work)
    cues = project_cues(work, saved)
    assert 2 <= sum(bool(c["translation"]) for c in cues) < len(cues)
    with app.desktop(pw, work) as (page, _):
        page.locator(".home .batch-entry").click()
        expect(page.locator(".batch-state.incomplete")).to_have_count(1)
        expect(page.locator(".batch-state.ready")).to_have_count(1)
        expect(page.locator(".batch-choice").first).to_contain_text("繁体中文（香港）")
        assert projects(work) == [saved]
        page.locator(".batch-row").first.get_by_role("button", name="打开").click()
        page.get_by_role("button", name="翻译", exact=True).click()
        expect(page.locator(".mt-direction select")).to_have_value("hk")
        locked = next(i for i, cue in enumerate(cues) if not cue["translation"])
        for _ in range(locked):
            page.locator(".mt-panel [aria-label='下一句']").click()
        page.locator(".editbar [title='锁定本句']").click()
        expect(page.locator(".editbar [title='解锁本句']")).to_be_visible()
        # Locking is itself an edit with a new cue version. Compare the
        # complete saved payload before and after the fill operation.
        protected = project_cues(work, saved)[locked]
        assert protected["locked"] and not protected["translation"]
        page.locator(".title-actions .batch-entry").click()
        page.locator(".batch-fill").click()
        expect(page.locator('[aria-label="本片翻译进度"]')).to_be_visible(timeout=30000)
        expect(page.locator(".batch-fill")).to_have_count(0)
        expect(page.locator(".batch-start")).to_be_enabled(timeout=150000)
        expect(page.locator(".batch-state.ready")).to_have_count(1)
        expect(page.locator(".batch-row").first).to_contain_text("1 句锁定未译")
        expect(page.locator(".batch-fill")).to_have_count(0)
        (filled,) = projects(work)
        assert filled["jobId"] == saved["jobId"]
        result = project_cues(work, filled)
        assert result[locked] == protected
        assert all(cue["translation"] for i, cue in enumerate(result) if i != locked)
        print("PASS close and fill preserve translations and locks without starting the next file", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--exe", type=Path, help="Packaged executable, defaults to the custom-protocol debug build")
    parser.add_argument("--translation", action="store_true", help="Also test with an installed Hy-MT2 model")
    args = parser.parse_args()
    if args.exe:
        app.EXE = args.exe.resolve(strict=True)
    with sync_playwright() as playwright:
        cases = [verify_consent, verify_skip_subtitled, verify_long_queue, verify_batch, verify_stop, verify_interruption]
        if args.translation:
            cases.extend((verify_translation, verify_translation_close))
        for case in cases:
            with tempfile.TemporaryDirectory(prefix="ez-batch-", dir=app.PROOF) as root:
                case(playwright, Path(root))
