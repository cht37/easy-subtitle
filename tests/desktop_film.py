"""Offline WebView2 regression for the film recognizer and old project safety.

Only hardlink/copy previously installed models into disposable workspaces.
No downloads and no changes to actual user projects or preferences.
"""

import argparse
import os
import shutil
import sqlite3
import tempfile
from contextlib import closing
from pathlib import Path

import desktop_smoke as studio
from acceptance import make_fixtures
from desktop_smoke import desktop, import_file, job_done, screenshot
from playwright.sync_api import expect, sync_playwright

SMALL = "ggml-small.bin"
LARGE = "ggml-large-v3.bin"
VAD = "ggml-silero-v6.2.0.bin"


def models(root, names):
    dest = root / "测试用户" / "模型"
    dest.mkdir(parents=True)
    for name in names:
        source = studio.MODELS / name
        try:
            (dest / name).hardlink_to(source)
        except OSError:
            shutil.copyfile(source, dest / name)
    return dest


def select(page, selector, label):
    page.locator(selector).click()
    page.get_by_role("menuitem", name=label).click()


def smaller(pw, root, movie):
    folder = models(root, [SMALL, VAD])
    with desktop(pw, root, missing=True) as (page, pid):
        ui = page.locator
        expect(ui(".home-footer")).to_contain_text("small · 本机就绪", timeout=15000)
        select(page, ".home .recognition", "影片精识")
        import_file(page, pid, movie)
        expect(ui(".models")).to_contain_text("2.88 GiB")
        expect(ui(".models")).to_contain_text("large-v3")
        screenshot(page, "film-consent")
        page.get_by_role("button", name="暂不下载").click()
        expect(ui(".job-status")).to_contain_text("等待识别")
        ui(".job-status button").click()
        select(page, ".models .recognition", "对白增强")
        expect(ui(".models")).to_contain_text("模型已校验")
        page.get_by_role("button", name="开始识别", exact=True).last.click()
        job_done(page)
        expect(ui(".cue-row").first).to_contain_text("coffee")
    assert sorted(p.name for p in folder.iterdir()) == sorted([SMALL, VAD])
    with desktop(pw, root, missing=True) as (page, _):
        expect(page.locator(".home .recognition")).to_contain_text("对白增强")
    print("PASS opt-in large model, decline, reuse small and persist selection", flush=True)


def film(pw, root, movie, require_gpu):
    models(root, [SMALL, LARGE, VAD])
    with desktop(pw, root, missing=True) as (page, pid):
        ui = page.locator
        expect(ui(".home-footer")).to_contain_text("large-v3 · 本机就绪", timeout=20000)
        expect(ui(".home .recognition")).to_contain_text("影片精识")
        screenshot(page, "film-home")
        ui(".home .recognition").click()
        screenshot(page, "film-modes")
        page.keyboard.press("Escape")
        select(page, ".home .language", "多语种")
        import_file(page, pid, movie)
        expect(ui(".job-status")).to_contain_text("影片精识", timeout=20000)
        job_done(page)
        expect(ui(".cue-row").first).to_contain_text("bicycle")
        ui(".cue-main").first.dblclick()
        ui(".inline-editor").fill("保留这句手工校对。")
        page.keyboard.press("Enter")
        expect(ui(".cue-main").first).to_have_text("保留这句手工校对。")
        ui(".editbar button[title='切换音轨或重新识别']").click()
        expect(ui(".previous-device")).to_contain_text("影片精识")
        if require_gpu:
            expect(ui(".previous-device")).to_contain_text("Vulkan")
        expect(ui(".dialog .language")).to_contain_text("多语种")
        screenshot(page, "film-tracks")
        select(page, ".dialog .recognition", "基础识别")
        select(page, ".dialog .language", "英语")
        ui(".dialog .solid").click()
        expect(ui(".job-status")).to_be_visible(timeout=15000)
        job_done(page)
        expect(ui(".cue-row").first).to_contain_text("bicycle")
    with closing(sqlite3.connect(root / "data" / "studio.sqlite3")) as db:
        records = db.execute(
            "SELECT model,language,json_extract(info,'$.recognitionMode'),"
            "json_extract(info,'$.recognitionDevice') FROM jobs JOIN projects "
            "ON jobs.project=projects.id ORDER BY jobs.rowid"
        ).fetchall()
        assert len(records) == 2, records
        assert records[0][:3] == ("ggml-large-v3+silero-v6.2.0", "multi", "film") and records[0][3], records
        assert records[1] == ("ggml-small+silero-v6.2.0", "en", "fast", "CPU"), records
        assert db.execute(
            "SELECT COUNT(*) FROM cues WHERE json_extract(payload,'$.text')=?", ("保留这句手工校对。",)
        ).fetchone() == (1,)
    print(
        "PASS installed film default, Unicode paths, device, multilingual and new draft", records, flush=True
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--exe", type=Path)
    parser.add_argument("--gpu", action="store_true")
    args = parser.parse_args()
    if args.exe:
        studio.EXE = args.exe.resolve(strict=True)
    os.environ.update({k: "http://127.0.0.1:9" for k in ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY")})
    os.environ["NO_PROXY"] = "localhost,127.0.0.1"
    with tempfile.TemporaryDirectory(prefix="ez-影片-", dir=studio.PROOF) as tmp, sync_playwright() as pw:
        work = Path(tmp)
        media = make_fixtures(work)
        smaller(pw, work / "已有小模型", media / "coffee.mp4")
        film(pw, work / "含大模型", media / "红色 自行车.mp4", args.gpu)
