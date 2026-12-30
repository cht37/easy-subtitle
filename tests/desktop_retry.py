"""Regression for one import, cancellation, language change and retry in a private WebView."""
from contextlib import closing
from pathlib import Path
import argparse
import json
import shutil
import sqlite3
import tempfile

from playwright.sync_api import expect, sync_playwright
import desktop_smoke as app
from playback_scroll import check_scrolling


def projects(work):
    with closing(sqlite3.connect(work / "data" / "studio.sqlite3")) as db:
        return db.execute(
            "SELECT id, json_extract(info,'$.stage'), json_extract(info,'$.language'), "
            "(SELECT count(*) FROM cues WHERE project=projects.id) FROM projects ORDER BY rowid"
        ).fetchall()


def simulate_old_release(work):
    """Convert only the generated test fixture to the former two-project schema."""
    with closing(sqlite3.connect(work / "data" / "studio.sqlite3")) as db, db:
        db.execute("PRAGMA foreign_keys = ON")
        job, info, cues = db.execute("SELECT job,info,cues FROM recognition_drafts").fetchone()
        old = json.loads(info)
        old.pop("importKey", None)
        old["id"] = "earlier-attempt"
        db.execute("UPDATE projects SET info=json_remove(info,'$.importKey')")
        db.execute("INSERT INTO projects VALUES(?,?,?)", (old["id"], json.dumps(old), old["updatedAt"]))
        db.execute("UPDATE jobs SET project=? WHERE id=?", (old["id"], job))
        for c in json.loads(cues):
            db.execute("INSERT INTO cues VALUES(?,?,?,?,?)",
                       (old["id"], c["id"], c["startMs"], c["endMs"], json.dumps(c)))
        db.execute("DROP TABLE recognition_drafts")


def add_old_documents(work, count):
    # Put enough older documents in the isolated test library to require
    # scrolling inside the All Projects modal.
    with closing(sqlite3.connect(work / "data" / "studio.sqlite3")) as db, db:
        template = json.loads(db.execute("SELECT info FROM projects LIMIT 1").fetchone()[0])
        template.update(jobId=None, track=None, stage="complete", revision=0)
        template["media"].update(path=None, videoCodec=None, tracks=[])
        for i in range(count):
            template.update(id=f"doc-{i}", name=f"其他文稿 {i + 1}", updatedAt=i)
            db.execute("INSERT INTO projects VALUES(?,?,?)", (template["id"], json.dumps(template), i))


def check_paired_reimport(page, pid, work, video):
    ui = page.locator
    sub = video.with_suffix(".srt")
    stamp = "1\n00:00:00,500 --> 00:00:03,500\n"
    sub.write_text(stamp + "同名外挂字幕\n", encoding="utf8")
    count = len(projects(work))
    app.import_file(page, pid, (video, sub))
    expect(ui(".cue-main").first).to_have_text("同名外挂字幕")
    assert len(projects(work)) == count + 1
    ui(".cue-main").first.dblclick()
    ui(".inline-editor").fill("保留已有修改")
    page.keyboard.press("Enter")
    expect(ui(".cue-main").first).to_have_text("保留已有修改")
    before = projects(work)
    app.import_file(page, pid, (sub, video))
    expect(ui(".notice")).to_contain_text("已打开已有稿件")
    expect(ui(".cue-main").first).to_have_text("保留已有修改")
    assert projects(work) == before
    page.keyboard.press("Control+z")
    expect(ui(".cue-main").first).to_have_text("同名外挂字幕")
    sub.write_text(stamp + "外部更新后重新导入的字幕\n", encoding="utf8")
    app.import_file(page, pid, (video, sub))
    expect(ui(".cue-main").first).to_have_text("外部更新后重新导入的字幕")
    assert len(projects(work)) == count + 2
    print("PASS paired reimport keeps edits and undo history, changed input opens separately", flush=True)


def verify(pw, work):
    video = work / "换语种 重试.mp4"
    shutil.copyfile(app.ROOT / "assets" / "color.mp4", video)
    with app.desktop(pw, work) as (page, pid):
        ui = page.locator
        app.import_file(page, pid, video)
        expect(ui(".cue-main").first).to_be_visible(timeout=30000)
        ui(".job-status button[title='取消任务']").click()
        expect(ui(".job-status")).to_contain_text("已取消")
        original, = projects(work)
        assert original[1] == "cancelled" and original[3] > 0, original
        ui(".job-status button").click()
        expect(ui(".track-form")).to_contain_text("沿用当前项目")
        ui(".dialog .language").click()
        page.get_by_role("menuitem", name="英语").click()
        ui(".track-form .solid").click()
        expect(ui(".job-status")).to_have_count(0, timeout=60000)
        app.job_done(page)
        after = projects(work)
        print("Imported, cancelled, retried:", original, after, flush=True)
        assert len(after) == 1 and after[0][:3] == (original[0], "complete", "en"), after
        assert after[0][3] > original[3]
        ui("button[title='全部项目']").click()
        expect(ui(".dialog .recent-item")).to_have_count(1)
        ui(".dialog .draft-toggle").click()
        expect(ui(".draft-preview")).to_contain_text("-->")
        assert ui(".draft-preview").inner_text().count("-->") == original[3]
        app.screenshot(page, "project-history")
        page.keyboard.press("Escape")
        app.import_file(page, pid, video)
        expect(ui(".dialog")).to_have_count(0)
        expect(ui(".notice")).to_contain_text("已打开已有稿件")
        expect(ui(".busy-screen")).to_have_count(0)
        app.job_done(page)
        assert projects(work) == after
        print("PASS retry and reimport reuse the project, partial SRT remains accessible", flush=True)

    with app.desktop(pw, work) as (page, _):
        expect(page.locator(".home .recent-item")).to_have_count(1)
        page.locator(".home .draft-toggle").click()
        expect(page.locator(".draft-preview")).to_contain_text("-->")
        assert projects(work) == after
        print("PASS one project and its history survive a restart", flush=True)

    simulate_old_release(work)
    older = 12
    add_old_documents(work, older)
    legacy = projects(work)
    assert len(legacy) == older + 2
    with app.desktop(pw, work) as (page, pid):
        ui = page.locator
        expect(ui(".home .recent-item")).to_have_count(3)
        expect(ui(".open-recent").first).to_contain_text("已保存")
        expect(ui(".recent .num")).to_have_text(str(older + 1))
        ui(".draft-toggle").click()
        expect(ui(".draft-preview")).to_contain_text("-->")
        assert ui(".draft-preview").inner_text().count("-->") == original[3]
        assert projects(work) == legacy
        app.screenshot(page, "legacy-history")
        page.get_by_role("button", name="打开原稿").click()
        expect(ui(".job-status")).to_contain_text("已取消")
        expect(ui(".cue-main").first).to_be_visible()
        app.import_file(page, pid, video)
        expect(ui(".notice")).to_contain_text("已打开已有稿件")
        assert projects(work) == legacy
        ui("button[title='全部项目']").click()
        expect(ui(".dialog .recent-item")).to_have_count(older + 1)
        ui(".dialog .draft-toggle").click()
        expect(ui(".dialog .draft-preview")).to_be_in_viewport()
        expect(ui(".dialog .draft-actions")).to_be_in_viewport()
        app.screenshot(page, "project-history-long-list")
        page.get_by_role("button", name="打开原稿").click()
        ui(".cue-main").first.dblclick()
        ui(".inline-editor").fill("这份手动修改过的稿件需要保留")
        page.keyboard.press("Enter")
        expect(ui(".cue-main").first).to_have_text("这份手动修改过的稿件需要保留")
        ui(".job-status button").click()
        expect(ui(".track-form")).to_contain_text("另建")
        page.keyboard.press("Escape")
        # Refresh the recent list after the edit.
        ui("button[title='全部项目']").click()
        expect(ui(".dialog .recent-item")).to_have_count(older + 2)
        expect(ui(".dialog .draft-toggle")).to_have_count(0)
        page.keyboard.press("Escape")
        print("PASS old duplicates remain readable and edited projects remain separate", flush=True)
        check_scrolling(page)
        print("PASS independent scrolling and resuming follow in the Windows webview", flush=True)
        check_paired_reimport(page, pid, work, video)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--exe", type=Path, required=True)
    args = parser.parse_args()
    app.EXE = args.exe.resolve(strict=True)
    with tempfile.TemporaryDirectory(prefix="retry-", dir=app.PROOF) as tmp, sync_playwright() as pw:
        verify(pw, Path(tmp))
