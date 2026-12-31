"""Windows integration test for the actual embedded WebView2 and native dialogs.

Build debug with --features custom-protocol first or use --exe with a packaged build. The test controls only its
own instance, uses temporary project and WebView directories, and leaves the
user's projects, models and originals alone. Requires Playwright and pywin32.
"""

import argparse
import hashlib
import json
import os
import shutil
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import urllib.request
from contextlib import closing, contextmanager
from pathlib import Path
from urllib.parse import urlparse

import win32con
import win32gui
import win32process
from acceptance import ROOT, TARGET, make_fixtures, subtitles
from playwright.sync_api import expect, sync_playwright

PROOF = ROOT / "output" / "playwright"
PROOF.mkdir(parents=True, exist_ok=True)
EXE = TARGET / "debug" / "ez-subtitle.exe"


def model_directory():
    if "EZ_MODEL_DIR" in os.environ:
        return Path(os.environ["EZ_MODEL_DIR"])
    data = Path(os.environ["LOCALAPPDATA"]) / "com.ezsubtitle.studio"
    if "EZ_SUBTITLE_DATA_DIR" in os.environ:
        data = Path(os.environ["EZ_SUBTITLE_DATA_DIR"])
    elif (data / "workspace.txt").exists():
        data = Path((data / "workspace.txt").read_text("utf-8-sig").strip())
    return data / "models"


MODELS = model_directory()
sys.stdout.reconfigure(encoding="utf8")


def screenshot(page, name):
    page.mouse.move(1, 1)
    page.wait_for_timeout(280)
    page.screenshot(path=PROOF / ("studio-" + name + ".png"), scale="css")


def children(parent, cls):
    result = []

    def visit(h, _):
        if win32gui.GetClassName(h) == cls and win32gui.IsWindowVisible(h):
            result.append(h)

    win32gui.EnumChildWindows(parent, visit, None)
    return result


def dialogs(pid):
    result = []

    def visit(h, _):
        if (
            win32process.GetWindowThreadProcessId(h)[1] == pid
            and win32gui.GetClassName(h) == "#32770"
            and win32gui.IsWindowVisible(h)
        ):
            result.append(h)

    win32gui.EnumWindows(visit, None)
    return result


def file_dialog(page, pid, path):
    """Enter a path into this test process's IFileOpenDialog / IFileSaveDialog."""
    for _ in range(120):
        for d in dialogs(pid):
            # The folder-only variant uses edt1 (1152) for its path field.
            inputs = [h for h in children(d, "Edit") if win32gui.GetDlgCtrlID(h) in (1148, 1001, 1152)]
            if inputs:
                page.wait_for_timeout(180)
                if isinstance(path, tuple):
                    value = " ".join(f'"{p.resolve()}"' for p in path)
                else:
                    value = str(path.resolve())
                win32gui.SendMessage(inputs[0], win32con.WM_SETTEXT, 0, value)
                page.wait_for_timeout(100)
                win32gui.PostMessage(win32gui.GetDlgItem(d, 1), win32con.BM_CLICK, 0, 0)
                return
        page.wait_for_timeout(60)
    raise AssertionError("Native picker did not open")


def answer_overwrite(page, pid, replace):
    """A save may proceed only after the native overwrite question."""
    for _ in range(90):
        for d in dialogs(pid):
            buttons = {}
            for b in children(d, "Button"):
                control = win32gui.GetDlgCtrlID(b)
                caption = win32gui.GetWindowText(b).replace("&", "").lower()
                if control == 0:
                    # Modern DirectUI Save As dialogs expose zero-valued control IDs.
                    control = {"是(y)": 6, "yes": 6, "否(n)": 7, "no": 7}.get(caption, 0)
                buttons[control] = b
            if 6 in buttons and 7 in buttons:
                win32gui.PostMessage(buttons[6 if replace else 7], win32con.BM_CLICK, 0, 0)
                page.wait_for_timeout(220)
                return
        page.wait_for_timeout(50)
    raise AssertionError("No overwrite confirmation was shown")


@contextmanager
def desktop(pw, work, missing=False, *, workspace_file=False):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    tmp = work / "temp"
    tmp.mkdir(exist_ok=True)
    env = dict(
        os.environ,
        EZ_SUBTITLE_DATA_DIR=str(work / "data"),
        EZ_TEMP_DIR=str(tmp),
        TEMP=str(tmp),
        TMP=str(tmp),
        EZ_MODEL_DIR=str(work / "测试用户" / "模型" if missing else MODELS),
        WEBVIEW2_USER_DATA_FOLDER=str(work / "profile"),
        WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=f"--remote-debugging-port={port} --remote-debugging-address=127.0.0.1 --mute-audio",
    )
    profile = work / "profile"
    if workspace_file:
        # Launch like Explorer with a private Windows profile. The old OS temp
        # directory must stay empty even while real workers are processing.
        profile = work / "data"
        profile.mkdir(exist_ok=True)
        settings = work / "local" / "com.ezsubtitle.studio"
        settings.mkdir(parents=True, exist_ok=True)
        (settings / "workspace.txt").write_text(str(profile), encoding="utf-8-sig")
        env["LOCALAPPDATA"] = str(settings.parent)
        for key in ("EZ_SUBTITLE_DATA_DIR", "EZ_TEMP_DIR", "EZ_MODEL_DIR", "WEBVIEW2_USER_DATA_FOLDER"):
            env.pop(key, None)
        env["TMPDIR"] = str(tmp)
    if EXE.parent.name != "debug":
        # Neither a local FFmpeg on PATH nor any build tools should mask packaging errors.
        env["PATH"] = os.pathsep.join(
            [str(Path(os.environ["SYSTEMROOT"]) / "System32"), os.environ["SYSTEMROOT"]]
        )
        for key in ("CARGO_HOME", "RUSTUP_HOME", "CARGO_TARGET_DIR", "EZ_RUNTIME_DIR"):
            env.pop(key, None)
    if not missing:
        # Simulate blocked HTTP(S) for this instance only. Do not modify system networking.
        env.update({key: "http://127.0.0.1:9" for key in ("HTTPS_PROXY", "HTTP_PROXY", "ALL_PROXY")})
        env["NO_PROXY"] = "localhost,127.0.0.1"
        env["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] += (
            " --proxy-server=127.0.0.1:9 --disable-background-networking"
        )
    startup = subprocess.STARTUPINFO()
    startup.dwFlags = subprocess.STARTF_USESHOWWINDOW
    startup.wShowWindow = win32con.SW_HIDE
    proc = subprocess.Popen([EXE], cwd=work, env=env, startupinfo=startup)
    page = None
    errors = []
    try:
        endpoint = f"http://127.0.0.1:{port}"
        for _ in range(160):
            if proc.poll() is not None:
                raise RuntimeError(f"App stopped with {proc.returncode}")
            try:
                pages = json.load(urllib.request.urlopen(endpoint + "/json/list", timeout=0.3))
                if any("tauri.localhost" in item["url"] for item in pages):
                    break
            except OSError:
                pass
            time.sleep(0.1)
        else:
            raise RuntimeError("Build the debug app with --features custom-protocol")
        browser = pw.chromium.connect_over_cdp(endpoint)
        page = browser.contexts[0].pages[0]
        page.set_default_timeout(6000)
        page.on("pageerror", lambda err: errors.append(str(err)))
        page.on("console", lambda msg: errors.append(msg.text[:400]) if msg.type == "error" else None)
        page.on(
            "request",
            lambda req: (
                errors.append("Unexpected request " + req.url[:150])
                if req.url.startswith(("https:", "http:"))
                and urlparse(req.url).hostname not in {"ipc.localhost", "tauri.localhost", "asset.localhost"}
                else None
            ),
        )
        expect(page.locator(".home")).to_be_visible()
        if workspace_file:
            assert (profile / "EBWebView").is_dir()
            assert (profile / "studio.sqlite3").is_file()
            assert list((profile / "temp").glob("ez-subtitle-preview-*"))
            assert not list(tmp.iterdir())
        yield page, proc.pid
        assert not errors, errors
    except Exception:
        if page and not page.is_closed():
            print("Page", page.locator("body").inner_text()[-1100:], "Errors", errors, flush=True)
            screenshot(page, "failure")
        raise
    finally:
        for dlg in dialogs(proc.pid):
            win32gui.PostMessage(dlg, win32con.WM_CLOSE, 0, 0)
        if page and not page.is_closed():
            try:
                page.keyboard.press("Escape")
                page.locator(".window-buttons button").last.click(no_wait_after=True, timeout=1500)
            except Exception:
                pass
        try:
            proc.wait(timeout=6)
        except subprocess.TimeoutExpired:
            proc.terminate()
            proc.wait()
        # The WebView2 utility process may release the profile after the host.
        for _ in range(40):
            if not (profile / "EBWebView" / "lockfile").exists():
                break
            time.sleep(0.1)
        if not sys.exc_info()[0]:
            assert not list(tmp.glob("ez-subtitle-*")), list(tmp.glob("ez-subtitle-*"))
            if workspace_file:
                assert not list(tmp.iterdir()), list(tmp.iterdir())
                assert not list((profile / "temp").glob("ez-subtitle-*"))


def import_file(page, pid, path):
    page.keyboard.press("Control+o")
    page.locator(".dialog .drop-target").click()
    file_dialog(page, pid, path)


def job_done(page):
    expect(page.locator(".export")).to_be_enabled(timeout=45000)
    expect(page.locator(".job-status")).to_have_count(0)


def verify_download(work, media, pw):
    """Only opt in when permitted. Reuse the big model, request the missing VAD."""
    cache = work / "测试用户" / "模型"
    cache.mkdir(parents=True)
    shutil.copyfile(MODELS / "ggml-small.bin", cache / "ggml-small.bin")
    vad = "ggml-silero-v6.2.0.bin"
    (cache / vad).write_bytes(b"incomplete")
    with desktop(pw, work, missing=True) as (page, pid):
        import_file(page, pid, media / "coffee.mp4")
        expect(page.locator(".dialog")).to_contain_text("1 MiB")
        page.locator(".models .solid").click()
        expect(page.locator(".models progress")).to_be_visible()
        expect(page.locator(".cue-main").first).to_contain_text("coffee", timeout=95000)
        job_done(page)
        assert (
            hashlib.sha256((cache / vad).read_bytes()).hexdigest()
            == "2aa269b785eeb53a82983a20501ddf7c1d9c48e33ab63a41391ac6c9f7fb6987"
        )
        assert len(list(cache.iterdir())) == 2
        print("PASS explicit download, SHA-256 verification and automatic continuation", flush=True)


def verify(work, media, pw, check_download):
    onboarding = work / "consent"
    onboarding.mkdir()
    with desktop(pw, onboarding, missing=True) as (page, pid):
        import_file(page, pid, media / "coffee.mp4")
        expect(page.locator(".dialog")).to_contain_text("466 MiB")
        screenshot(page, "consent")
        page.keyboard.press("Escape")
        expect(page.locator(".job-status")).to_contain_text("等待识别")
        assert not (onboarding / "测试用户" / "模型").exists()
        print("PASS model consent and refusal", flush=True)

    if check_download:
        verify_download(onboarding, media, pw)

    with desktop(pw, work) as (page, pid):
        ui = page.locator
        press = page.keyboard.press
        expect(ui(".home-footer")).to_contain_text("本机就绪")
        screenshot(page, "home")
        ui(".sample-card").click()
        expect(ui("video")).to_have_js_property("readyState", 4)
        expect(ui(".caption-overlay")).to_contain_text("树叶")
        expect(ui(".cue-row.active")).to_contain_text("03")
        screenshot(page, "transcript")
        press("r")
        expect(ui("video")).to_have_js_property("paused", False)
        expect(ui("video")).to_have_js_property("paused", True)
        expect(ui(".clock-readout strong")).to_have_text("00:09.07")
        press("Control+e")
        expect(ui(".export-preview")).to_contain_text("00:00:06,820")
        screenshot(page, "export")
        press("Escape")
        print("PASS embedded playback, replay and export preview", flush=True)

        raw = media / "红色 自行车.mp4"
        import_file(page, pid, raw)
        expect(ui(".job-status")).to_be_visible()
        screenshot(page, "recognizing")
        job_done(page)
        expect(ui(".cue-row").first).to_contain_text("bicycle")
        expect(ui(".caption-overlay")).to_have_count(0)
        press("r")
        expect(ui("video")).to_have_js_property("paused", False)
        expect(ui(".caption-overlay")).to_contain_text("bicycle")
        expect(ui("video")).to_have_js_property("paused", True)
        ui(".cue-main").first.dblclick()
        ui(".inline-editor").fill("现场校对 · A red bicycle")
        press("Enter")
        expect(ui(".cue-main").first).to_have_text("现场校对 · A red bicycle")
        ui(".cue-time").click()
        ui(".dialog input").nth(0).fill("00:03.201")
        ui(".dialog input").nth(1).fill("00:06.123")
        press("Control+Enter")
        expect(ui(".cue-time")).to_contain_text("00:03.201")
        press("Control+e")
        expect(ui(".suffix input")).to_have_value("红色 自行车")
        expect(ui(".export-preview")).to_contain_text("00:00:03,201 --> 00:00:06,123")
        ui(".dialog .solid").click()
        sentinel = work / "已存在.srt"
        sentinel.write_text("untouched", encoding="utf8")
        file_dialog(page, pid, sentinel)
        answer_overwrite(page, pid, False)
        assert sentinel.read_bytes() == b"untouched"
        target = work / "最终 字幕.srt"
        file_dialog(page, pid, target)
        expect(ui(".notice")).to_contain_text(str(target))
        assert subtitles(target) == [(3201, 6123, "现场校对 · A red bicycle")]
        screenshot(page, "saved")
        press("Control+e")
        ui(".dialog .solid").click()
        file_dialog(page, pid, sentinel)
        answer_overwrite(page, pid, True)
        expect(ui(".notice")).to_contain_text(str(sentinel))
        assert sentinel.read_bytes() == target.read_bytes()
        print(
            "PASS blocked proxy, original audio, exact edits, overwrite decline/accept, native save and SRT demux",
            flush=True,
        )

        import_file(page, pid, media / "两条音轨.mp4")
        expect(ui(".track-list .chosen")).to_contain_text("中文")
        expect(ui("audio")).to_have_count(0)
        screenshot(page, "tracks")
        ui(".track-list .tool").first.click()
        expect(ui(".track-list")).to_contain_text("停止")
        page.wait_for_timeout(550)
        assert not ui(".form-error").count()
        ui(".track-list .tool").first.click()
        ui(".dialog .solid").click()
        job_done(page)
        expect(ui(".cue-row").first).to_contain_text("今天")
        expect(ui("audio")).to_have_js_property("readyState", 4)
        ui(".cue-main").first.dblclick()
        ui(".inline-editor").fill("今天的天气很好。")
        press("Enter")
        expect(ui(".cue-main").first).to_have_text("今天的天气很好。")
        ui("[aria-label='更多选项']").click()
        page.get_by_role("menuitem", name="中文简繁转换").click()
        ui(".dialog select").last.select_option("tw")
        expect(ui(".script-preview")).to_contain_text("今天的天氣很好。")
        screenshot(page, "script")
        ui(".dialog .solid").click()
        expect(ui(".cue-main").first).to_have_text("今天的天氣很好。")
        press("Control+z")
        expect(ui(".cue-main").first).to_have_text("今天的天气很好。")
        print("PASS local Chinese script preview, conversion and undo", flush=True)
        switch = ui(".editbar button[title='切换音轨或重新识别']")
        switch.click()
        expect(ui(".dialog")).to_contain_text("另建")
        expect(ui(".dialog")).to_contain_text("上次识别语种为中文")
        ui(".track-list>div>button:first-child").first.click()
        press("Escape")
        switch.click()
        expect(ui(".track-list .chosen")).to_contain_text("中文")
        ui(".track-list>div>button:first-child").first.click()
        ui(".dialog .language").click()
        page.get_by_role("menuitem", name="英语").click()
        expect(ui(".dialog .language")).to_contain_text("英语")
        ui(".dialog .solid").click()
        expect(ui(".dialog")).to_have_count(0)
        job_done(page)
        expect(ui(".cue-row").first).to_contain_text("bicycle")
        print("PASS multi-track audition, switching and retranscription", flush=True)

        import_file(page, pid, media / "音轨损坏.mp4")
        expect(ui(".job-status")).to_contain_text("音轨解码失败", timeout=14000)
        expect(ui(".export")).to_be_disabled()
        import_file(page, pid, media / "无音轨.mp4")
        expect(ui(".job-status")).to_contain_text("没有音轨")
        expect(ui(".export")).to_be_disabled()
        import_file(page, pid, media / "静音.mp4")
        expect(ui(".job-status")).to_contain_text("未检测到", timeout=12000)
        expect(ui(".export")).to_be_disabled()
        import_file(page, pid, media / "损坏.mp4")
        expect(ui(".form-error")).to_contain_text("不能读取")
        press("Escape")
        print("PASS no audio, silent and corrupt media", flush=True)

        import_file(page, pid, work / "第一次导入 影片.mp4")
        expect(ui(".project-tab strong")).to_have_text("第一次导入 影片")
        expect(ui(".job-status button[title='取消任务']")).to_be_enabled()
        expect(ui("video")).to_have_js_property("readyState", 4)
        press("Space")
        expect(ui("video")).to_have_js_property("paused", False)
        press("ArrowRight")
        press("Space")
        expect(ui("video")).to_have_js_property("paused", True)
        expect(ui(".cue-main").first).to_be_visible(timeout=25000)
        ui(".job-status button").click()
        expect(ui(".job-status")).to_contain_text("已取消")
        expect(ui(".export")).to_be_enabled()
        press("Control+e")
        expect(ui(".dialog")).to_contain_text("仅导出已生成")
        expect(ui(".export-preview")).to_contain_text("light")
        press("Escape")
        n = ui(".cue-row").count()
        page.wait_for_timeout(750)
        assert n > 0 and n == ui(".cue-row").count()
        assert not list((work / "temp").glob("ez-subtitle-job-*"))
        screenshot(page, "cancelled")
        print("PASS cancel preserves stable cues and cleans temporary audio", flush=True)

    with desktop(pw, work) as (page, _):
        page.locator(".recent-item").first.locator(".open-recent").click()
        expect(page.locator(".job-status")).to_contain_text("已取消")
        assert page.locator(".cue-row").count() == n
        with closing(sqlite3.connect(work / "data" / "studio.sqlite3")) as db:
            changed = db.execute(
                "SELECT COUNT(*) FROM cues WHERE json_extract(payload,'$.text') LIKE '现场校对%' AND start_ms=3201 AND end_ms=6123"
            ).fetchone()[0]
            assert changed == 1
            tracks = db.execute(
                "SELECT track,language FROM jobs JOIN projects ON projects.id=jobs.project "
                "WHERE json_extract(info,'$.name')='两条音轨' ORDER BY track"
            ).fetchall()
            assert tracks == [(1, "en"), (2, "auto")], tracks
            assert (
                db.execute(
                    "SELECT COUNT(*) FROM cues WHERE json_extract(payload,'$.text')='今天的天气很好。'"
                ).fetchone()[0]
                == 1
            )
        print("PASS SQLite after process restart", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--check-download",
        action="store_true",
        help="Consent to redownload only Silero VAD to an isolated test folder",
    )
    parser.add_argument(
        "--exe", type=Path, help="Use the packaged EZ Subtitle executable with the same isolated workspaces"
    )
    args = parser.parse_args()
    if args.exe:
        EXE = args.exe.resolve(strict=True)
    with tempfile.TemporaryDirectory(prefix="ez-desktop-", dir=PROOF) as root:
        work = Path(root)
        media = make_fixtures(work)
        shutil.copyfile(ROOT / "assets" / "color.mp4", work / "第一次导入 影片.mp4")
        with sync_playwright() as playwright:
            verify(work, media, playwright, args.check_download)
