"""Studio regression with local Vite. Use EZ_BROWSER=webkit to exercise Mac shortcuts."""

import os
import sys
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright
from playback_scroll import check_scrolling

ROOT = Path(__file__).resolve().parents[1]
PROOF = ROOT / "output" / "playwright"
WEBKIT = os.environ.get("EZ_BROWSER") == "webkit"
if WEBKIT:
    PROOF /= "webkit"
PROOF.mkdir(parents=True, exist_ok=True)
sys.stdout.reconfigure(encoding="utf8")
URL = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:1420"
assert urlparse(URL).hostname in {"127.0.0.1", "localhost", "::1"}


def snap(name):
    page.mouse.move(1, 1)
    page.wait_for_timeout(150)
    page.screenshot(path=PROOF / ("editor-" + name + ".png"))


def jump(value):
    press("Control+g")
    ui(".command-query input").fill(value)
    expect(ui(".command-list .chosen")).to_contain_text("跳转到")
    press("Enter")
    expect(ui(".dialog")).to_have_count(0)


def drag(css, dx, dy=0, abort=False):
    rect = ui(css).first.bounding_box()
    x, y = rect["x"] + rect["width"] / 2, rect["y"] + rect["height"] / 2
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + dx, y + dy, steps=10)
    if abort:
        press("Escape")
    page.mouse.up()
    page.wait_for_timeout(100)


def playback():
    expect(ui(".clock-readout strong")).to_have_text("00:08.12")
    expect(ui(".cue-row.active")).to_contain_text("树叶")
    expect(ui("video")).to_have_js_property("readyState", 4)
    ui(".speed").click()
    page.get_by_role("menuitem", name="1.5×").click()
    expect(ui("video")).to_have_js_property("playbackRate", 1.5)
    press("r")
    expect(ui("video")).to_have_js_property("paused", False)
    expect(ui("video")).to_have_js_property("paused", True)
    expect(ui(".clock-readout strong")).to_have_text("00:09.07")
    jump("00:09.080")
    expect(ui(".caption-overlay")).to_have_count(0)
    jump("10.08")
    expect(ui(".caption-overlay")).to_contain_text("影子")
    press("ArrowUp")
    expect(ui(".clock-readout strong")).to_have_text("00:06.82")
    press("l")
    expect(ui("button[aria-label^='循环本句']")).to_have_attribute("aria-pressed", "true")
    press("Space")
    page.wait_for_timeout(1800)
    expect(ui("video")).to_have_js_property("paused", False)
    assert 6.82 <= ui("video").evaluate("v => v.currentTime") < 8.5
    press("Space")
    press("l")
    press("Control+b")
    expect(ui(".transcript")).to_have_count(0)
    expect(ui(".grid-guides")).to_be_visible()
    press("Control+b")
    press("t")
    expect(ui(".track-view")).to_have_count(0)
    press("t")
    press("f")
    expect(ui(".expanded")).to_be_visible()
    press("Escape")
    expect(ui(".track-view")).to_be_visible()


def check_layout():
    bounds = page.evaluate("""() => {
        const rect=s=>document.querySelector(s).getBoundingClientRect()
        const collisions=[]
        for(const s of ['.history-tools','.play-controls','.play-options','.titlebar','.editbar',
                        '.transcript>header','.transcript>footer','.caption-overlay','.track-view']) {
          const r=rect(s)
          if(r.left<-.5||r.right>innerWidth+.5||r.bottom>innerHeight+.5) collisions.push([s,r.left,r.right,r.bottom])
          if(s!=='.track-view'&&s!=='.caption-overlay'){
            const el=document.querySelector(s)
            if(el.scrollWidth>el.clientWidth+1) collisions.push([s,el.scrollWidth,el.clientWidth])
          }
        }
        const a=rect('.history-tools'),b=rect('.play-controls'),c=rect('.play-options')
        if(a.right>b.left||b.right>c.left) collisions.push(['transport',a.right,b.left,b.right,c.left])
        return collisions
    }""")
    assert not bounds, (page.viewport_size, bounds)


def batch_preview():
    page.set_viewport_size(dict(width=960, height=600))
    press("Control+Shift+o")
    expect(ui(".batch-empty")).to_contain_text("预置文稿")
    ui(".batch-empty .drop-target").click()
    expect(ui(".batch-state.ready")).to_have_count(2)
    expect(ui(".batch-start")).to_contain_text("打开预置文稿")
    ui(".batch-start").click()
    expect(ui(".batch-state.done")).to_have_count(2)
    ui(".batch-row").last.get_by_role("button", name="打开").click()
    expect(ui(".project-tab")).to_contain_text("冰岛南岸")
    expect(ui(".cue-row").first).to_be_visible()
    ui(".title-actions .batch-entry").click()
    expect(ui(".batch-state.done")).to_have_count(2)
    press("Escape")
    expect(ui(".project-tab")).to_contain_text("冰岛南岸")


def layout():
    for w, h in [(960, 600), (1024, 640), (1152, 720), (1280, 720), (1366, 768), (1440, 900), (1920, 1080)]:
        page.set_viewport_size(dict(width=w, height=h))
        page.wait_for_timeout(120)
        if w in (960, 1366, 1920):
            snap(str(w))
        check_layout()
        ui(".transcript button[aria-label='显示详细时间码']").click()
        expect(ui(".time-pair").first).to_be_visible()
        check_layout()
        if w == 960:
            snap("precision-960")
        ui(".transcript button[aria-label='显示详细时间码']").click()
    page.set_viewport_size(dict(width=1440, height=900))
    old = ui(".transcript").bounding_box()["width"]
    drag(".resize-side", -87)
    assert ui(".transcript").bounding_box()["width"] < old - 80
    drag(".resize-time", 0, -85)
    assert ui(".tracks").bounding_box()["height"] >= 350


def translation():
    original = "1\n00:00:00,000 --> 00:00:02,500\n今日はいい天気ですね。\n\n2\n00:00:03,000 --> 00:00:05,000\n散歩しましょう。"
    incoming = "WEBVTT\n\n00:00.030 --> 00:02.600\n今天天气真好。\n\n00:03.200 --> 00:05.000\n去散步吧。"

    def upload(selector, name, text):
        ui(selector).set_input_files(dict(name=name, mimeType="text/plain", buffer=text.encode("utf8")))

    upload("#web-files", "日本語.srt", original)
    expect(ui(".cue-main").first).to_have_text("今日はいい天気ですね。")
    press("Control+k")
    ui(".command-query input").fill("翻译")
    press("Enter")
    expect(ui(".mt-direction select")).to_have_value("zh")
    expect(ui(".mt-panel .solid")).to_be_disabled()
    for width, height in [(960, 600), (1152, 680), (1440, 900), (1920, 1080)]:
        page.set_viewport_size(dict(width=width, height=height))
        for selector in (".mt-scroll", ".mt-direction", ".editbar"):
            assert ui(selector).evaluate("(el)=>el.scrollWidth <= el.clientWidth+1"), (width, selector)
    ui(".mt-direction select").select_option("hk")
    expect(ui(".mt-direction select")).to_have_value("hk")
    ui(".mt-direction select").select_option("zh")
    upload(".mt-panel input[type=file]", "繁簡.vtt", incoming)
    expect(ui(".mt-import")).to_contain_text("匹配到 2 / 2 句")
    ui(".mt-import [aria-label='下一个匹配']").click()
    expect(ui(".mt-import .translated")).to_have_text("去散步吧。")
    ui(".mt-panel .solid").click()
    expect(ui(".mt-panel .translated")).to_have_text("今天天气真好。")
    expect(ui(".caption-overlay>div").last).to_have_text("今日はいい天気ですね。")
    press("Control+k")
    ui(".command-query input").fill("简繁")
    press("Enter")
    expect(ui(".dialog select").first).to_have_value("translation")
    ui(".dialog select").last.select_option("hk")
    expect(ui(".script-preview p").last).to_contain_text("天氣")
    ui(".dialog .solid").click()
    expect(ui(".mt-panel .translated")).to_have_text("今天天氣真好。")
    expect(ui(".mt-panel .translation-pair p").first).to_have_text("今日はいい天気ですね。")
    press("Control+z")
    expect(ui(".mt-panel .translated")).to_have_text("今天天气真好。")
    press("Control+e")
    ui(".export-form select").first.select_option("sourceFirst")
    expect(ui(".export-preview")).to_contain_text("今日はいい天気ですね。\n今天天气真好。")
    ui(".export-form select").first.select_option("translation")
    expect(ui(".export-preview")).to_contain_text("去散步吧。")
    expect(ui(".export-preview")).not_to_contain_text("散歩しましょう。")
    press("Escape")
    press("Control+b")
    expect(ui(".cue-sub").first).to_have_text("今日はいい天気ですね。")
    press("Control+z")
    expect(ui(".cue-main").first).to_have_text("今日はいい天気ですね。")


def script_conversion():
    active = ui(".cue-row.active")
    expect(active).to_contain_text("树叶")
    page.set_viewport_size(dict(width=960, height=600))
    ui("[aria-label='更多选项']").click()
    page.get_by_role("menuitem", name="中文简繁转换").click()
    expect(ui(".dialog select").first).to_have_value("translation")
    expect(ui(".script-preview")).to_contain_text("没有需要转换")
    ui(".dialog select").last.select_option("hk")
    expect(ui(".script-preview p")).to_have_count(2)
    first = ui(".script-preview p").first.text_content()
    ui("[aria-label='下一处改动']").click()
    expect(ui(".script-preview p").first).not_to_have_text(first)
    expect(ui(".dialog .solid")).to_be_in_viewport()
    snap("script-preview")
    ui(".dialog .solid").click()
    expect(active).to_contain_text("樹葉")
    expect(active).to_contain_text("The leaves did the rest.")
    press("Control+z")
    expect(active).to_contain_text("树叶")
    press("Control+Shift+z")
    expect(active).to_contain_text("樹葉")
    press("Control+k")
    ui(".command-query input").fill("简繁")
    press("Enter")
    expect(ui(".script-preview p")).to_have_count(2)
    ui(".dialog .solid").click()
    expect(active).to_contain_text("树叶")


def editing():
    active = ui(".cue-row.active")
    cue_id = active.get_attribute("data-cue")
    active.locator(".cue-sub").dblclick()
    ui(".inline-editor").fill("temporary")
    expect(ui(".caption-overlay")).to_contain_text("temporary")
    press("Escape")
    expect(active).to_contain_text("The leaves did the rest.")
    active.locator(".cue-sub").dblclick()
    ui(".inline-editor").fill("Local correction.")
    press("Enter")
    expect(active).to_contain_text("Local correction.")
    press("Control+z")
    expect(active).to_contain_text("The leaves did the rest.")
    press("Control+Shift+z")
    expect(active).to_contain_text("Local correction.")
    press("Control+z")
    jump("8.12")
    press("s")
    expect(ui(".export span")).to_have_text("12")
    press("m")
    expect(ui(".export span")).to_have_text("11")
    expect(active).to_contain_text("The leaves did the rest.")
    assert active.get_attribute("data-cue") == cue_id
    ui(".transcript footer button[aria-label='锁定']").click()
    expect(ui(".cue-time")).to_be_disabled()
    press("Delete")
    expect(ui(".dialog")).to_have_count(0)
    ui(".transcript footer button[aria-label='解锁']").click()
    expect(ui(".cue-time")).to_be_enabled()
    press("Delete")
    ui(".dialog .danger-solid").click()
    expect(ui(".export span")).to_have_text("10")
    press("Control+z")
    expect(ui(".export span")).to_have_text("11")
    assert active.get_attribute("data-cue") == cue_id
    press("Control+f")
    ui(".find-bar input").first.fill("leaves")
    expect(ui(".cue-row")).to_have_count(1)
    ui("[aria-label='显示替换']").click()
    ui(".find-bar input").last.fill("shadows")
    ui(".find-bar button").last.click()
    expect(ui(".find-bar")).to_contain_text("确认替换 1 句")
    ui(".find-bar button").last.click()
    expect(ui(".empty-list")).to_contain_text("没有匹配")
    ui("button[aria-label='关闭查找']").click()
    expect(active).to_contain_text("The shadows did the rest.")
    press("Control+z")
    expect(active).to_contain_text("The leaves did the rest.")


def timing():
    edge = ".clip.selected .clip-text [data-edge=end]"
    drag(edge, -35, abort=True)
    expect(ui(".cue-time")).to_contain_text("00:09.080")
    expect(ui(".clock-readout strong")).to_have_text("00:08.12")
    drag(edge, -35)
    expect(ui(".cue-time")).not_to_contain_text("00:09.080")
    expect(ui(".caption-overlay")).to_contain_text("树叶")
    press("Control+z")
    expect(ui(".cue-time")).to_contain_text("00:09.080")
    drag(edge, 160)
    expect(ui(".cue-time")).to_contain_text("00:10.080")
    press("Control+z")
    ui(".cue-time").click()
    ui(".dialog input").first.fill("00:06.000")
    press("Control+Enter")
    expect(ui(".form-error")).to_contain_text("重叠")
    ui(".dialog input").first.fill("00:06.999")
    ui(".dialog input").last.fill("00:09.222")
    press("Control+Enter")
    expect(ui(".cue-time")).to_contain_text("00:06.999")
    press("Control+e")
    expect(ui(".export-preview")).to_contain_text("00:00:06,999 --> 00:00:09,222")
    press("Escape")
    jump("0")
    press("n")
    ui(".dialog textarea").first.fill("片头")
    press("Control+Enter")
    expect(ui(".export span")).to_have_text("12")
    expect(ui(".caption-overlay")).to_contain_text("片头")
    press("Control+z")
    expect(ui(".export span")).to_have_text("11")


def delivery():
    press("Control+e")
    ui(".export-form select").first.select_option("source")
    ui(".export-form select").last.select_option("range")
    ui("input[aria-label=起始句]").fill("3")
    ui("input[aria-label=结束句]").fill("4")
    ui(".range-fields [type=checkbox]").check()
    expect(ui(".export-preview")).to_contain_text(
        "1\n00:00:00,000 --> 00:00:02,260\nThe leaves did the rest."
    )
    expect(ui(".export-preview")).not_to_contain_text("树叶")
    ui(".segmented button").nth(1).click()
    expect(ui(".export-preview")).to_contain_text("WEBVTT")
    ui(".segmented button").last.click()
    expect(ui(".export-preview")).not_to_contain_text("-->")
    ui(".segmented button").first.click()
    ui(".suffix input").fill("截取 两句")
    expect(ui(".export-preview")).to_contain_text("00:00:00,000")
    preview = ui(".export-preview").text_content()
    with page.expect_download() as download:
        ui(".dialog .solid").click()
    file = download.value
    assert file.suggested_filename == "截取 两句.srt"
    assert file.path().read_text(encoding="utf8") == preview
    ui(".home-button").click()
    ui(".open-recent").first.click()
    expect(ui(".cue-row.active")).to_contain_text("树叶")
    page.get_by_role("button", name="复制全文").click()
    expect(ui(".notice")).to_contain_text("已复制全文")
    assert page.evaluate("navigator.clipboard.readText()").endswith("And we waited for the wind.")


def scrolling():
    check_scrolling(page, press)


def documents():
    ui("#web-files").set_input_files(
        dict(
            name="已有 稿件.vtt",
            mimeType="text/vtt",
            buffer="WEBVTT\n\n00:00:03.200 --> 00:00:04.800 align:start\n准备好了吗？\n\n00:06.500 --> 00:08.000\n我们出发吧。\n".encode(),
        )
    )
    expect(ui(".cue-main").first).to_have_text("准备好了吗？")
    jump("4.80")
    expect(ui(".caption-overlay")).to_have_count(0)
    jump("6.50")
    expect(ui(".caption-overlay")).to_have_text("我们出发吧。")
    ui("#web-files").set_input_files(dict(name="错误.srt", mimeType="text/plain", buffer=b"bad"))
    expect(ui(".notice.error")).to_contain_text("时间码")
    expect(ui(".export span")).to_have_text("2")
    press("Control+n")
    ui(".modal-new input").fill("中文 片名")
    ui(".modal-new textarea").fill("\n".join(f"校对第 {i} 句" for i in range(1, 1801)))
    press("Control+Enter")
    expect(ui(".export span")).to_have_text("1800")
    assert 1 < ui(".cue-row").count() < 30
    assert 1 < ui(".clip").count() < 25
    jump("01:00:06")
    expect(ui(".cue-row.active .cue-main")).to_have_text("校对第 1203 句")
    expect(ui(".clip.selected")).to_be_in_viewport()
    ui("[aria-label='适配整部影片']").click()
    expect(ui(".overview-cues")).to_be_visible()
    expect(ui(".clip")).to_have_count(1)
    jump("01:29:58")
    expect(ui(".cue-row.active .cue-main")).to_have_text("校对第 1800 句")
    snap("long")
    page.set_viewport_size(dict(width=960, height=600))
    page.wait_for_timeout(180)
    check_layout()
    expect(ui(".cue-row.active")).to_be_in_viewport()
    check_label = ui(".playhead span").bounding_box()
    assert (
        check_label["x"] + check_label["width"]
        <= ui(".track-view").bounding_box()["width"] + ui(".track-view").bounding_box()["x"]
    )
    snap("long-960")
    press("Control+e")
    expect(ui(".export-preview")).to_contain_text("1800\n01:29:57,000 --> 01:30:00,000")
    expect(ui(".suffix input")).to_have_value("中文 片名")
    expect(ui(".dialog .solid")).to_be_in_viewport()


def run(browser, case):
    global ui, page, press
    context = browser.new_context(
        viewport=dict(width=1440, height=900),
        locale="zh-CN",
        permissions=[] if WEBKIT else ["clipboard-read", "clipboard-write"],
        accept_downloads=True,
    )
    if WEBKIT:
        # Playwright WebKit lacks clipboard permissions and --mute-audio.
        # Keep the test's clipboard and sound local to this page.
        context.add_init_script("""
            let clipboardText = '';
            Object.defineProperty(navigator, 'clipboard', { value: {
              writeText: async value => { clipboardText = value },
              readText: async () => clipboardText,
            } });
            const play = HTMLMediaElement.prototype.play;
            HTMLMediaElement.prototype.play = function() {
              this.muted = true;
              return play.call(this);
            };
        """)
    page = context.new_page()
    page.set_default_timeout(5000)
    errors = []
    external = []
    page.on("pageerror", lambda err: errors.append(str(err)))
    page.on("console", lambda msg: errors.append(msg.text[:250]) if msg.type == "error" else None)
    page.on(
        "request",
        lambda req: (
            external.append(req.url)
            if req.url.startswith(("http:", "https:")) and urlparse(req.url).netloc != urlparse(URL).netloc
            else None
        ),
    )
    ui = page.locator

    def press(key):
        if WEBKIT and sys.platform == "darwin":
            key = key.replace("Control+", "Meta+").replace("Delete", "Backspace")
        page.keyboard.press(key)

    try:
        page.goto(URL)
        ui(".sample-card").click()
        expect(ui(".cue-row.active")).to_be_visible()
        expect(ui(".clip.selected")).to_be_visible()
        case()
        assert not errors, errors
        assert not external, external
        print("PASS", case.__name__, flush=True)
    except Exception:
        print("FAIL", case.__name__, errors, ui("body").inner_text()[-420:], flush=True)
        snap("failed-" + case.__name__)
        raise
    finally:
        context.close()


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = (
            pw.webkit.launch()
            if WEBKIT
            else pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
        )
        for case in (layout, playback, scrolling, editing, script_conversion, translation, timing, delivery,
                     documents, batch_preview):
            if len(sys.argv) < 3 or case.__name__ in sys.argv[2:]:
                run(browser, case)
        browser.close()
