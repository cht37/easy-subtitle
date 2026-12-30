"""End-to-end checks for the file:// prototype. Browser profile and downloads are temporary."""
from pathlib import Path
import sys
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / (sys.argv[1] if len(sys.argv) > 1 else "EZ-Subtitle-PC.html")
PROOF = ROOT / "output" / "playwright"
PROOF.mkdir(parents=True, exist_ok=True)
sys.stdout.reconfigure(encoding="utf-8")
expect.set_options(timeout=3800)
errors, network = [], []

def file(name, text):
    return dict(name=name, mimeType="text/plain", buffer=text.encode("utf-8"))

def click(action, within=""):
    ui(within+" [data-act='"+action+"']:visible").first.click()

def press(key):
    page.keyboard.press(key)

def download():
    with page.expect_download() as info:
        click("download", "#modal")
    item = info.value
    assert item.failure() is None
    return item.suggested_filename, item.path().read_text(encoding="utf8")

def upload(action, files, within=""):
    with page.expect_file_chooser() as file_chooser:
        click(action, within)
    file_chooser.value.set_files(files)

def measure_drag(locator, x, y=0):
    bounds = ui(locator).first.bounding_box()
    sx, sy = bounds["x"]+bounds["width"]/2, bounds["y"]+bounds["height"]/2
    page.mouse.move(sx, sy)
    page.mouse.down()
    page.mouse.move(sx+x, sy+y, steps=12)
    page.mouse.up()
    page.wait_for_timeout(150)

def screenshot(name):
    page.mouse.move(1, 1)
    page.wait_for_timeout(220)
    page.screenshot(path=PROOF/(name+".png"))

def playback():
    expect(ui(".cue")).to_have_count(11)
    expect(ui(".cue.active .cue-no")).to_have_text("03")
    expect(ui("#overlayText")).to_contain_text("树叶")
    expect(ui("#currentTime")).to_have_text("00:08.12")
    page.wait_for_function("document.querySelector('video').readyState>=2")
    assert ui("#media").evaluate("v=>v.duration===38 && v.videoWidth===1440")
    screenshot("verified")
    click("togglePlay", "#playButtons")
    page.wait_for_function("document.querySelector('video').currentTime>8.28")
    press("Space")
    assert ui("#media").evaluate("v=>v.paused")
    press("ArrowDown")
    expect(ui(".cue.active .cue-no")).to_have_text("04")
    press("ArrowUp")
    expect(ui(".cue.active .cue-no")).to_have_text("03")
    click("speedMenu")
    ui("#popover [data-val='1.5']").click()
    assert ui("#media").evaluate("v=>v.playbackRate") == 1.5
    click("mute")
    assert ui("#media").evaluate("v=>v.muted")
    click("mute")
    click("listen", "#timelineTools")
    page.wait_for_function("!document.querySelector('video').paused")
    page.wait_for_function("document.querySelector('video').paused")
    assert 9.02 < ui("#media").evaluate("v=>v.currentTime") < 9.11
    click("goto")
    ui("#jumpTo").fill("8.12")
    press("Enter")
    click("loop")
    expect(ui("[data-act=loop]")).to_have_attribute("aria-pressed","true")
    click("togglePlay","#playButtons")
    page.wait_for_function("document.querySelector('video').currentTime<7.5")
    press("Space")
    press("l")
    click("viewMenu")
    ui("#popover [data-val=off]").click()
    expect(ui("#overlayText")).to_be_empty()
    click("viewMenu")
    ui("#popover [data-val=dual]").click()
    expect(ui("#overlayText")).to_contain_text("树叶")
    press("f")
    assert ui("#studio.expanded").count()
    press("f")
    assert not ui("#studio.expanded").count()

def scrolling():
    page.set_viewport_size(dict(width=1180,height=600))
    click("sideToggle")
    press("ArrowUp")
    click("togglePlay","#playButtons")
    timeline, transcript = ui("#scrollArea"), ui("#rowList")
    timeline.hover()
    page.mouse.wheel(0,1600)
    transcript.hover()
    page.mouse.wheel(0,900)
    # The next line starts more than three seconds later, beyond the old wheel timeout.
    page.wait_for_function("document.querySelector('video').currentTime>7.1")
    expect(ui(".cue.active .cue-no")).to_have_text("03")
    expect(ui("#overlayText")).to_contain_text("树叶")
    assert timeline.evaluate("e=>e.scrollLeft>0 && e.scrollLeft===e.scrollWidth-e.clientWidth")
    assert transcript.evaluate("e=>e.scrollTop>0 && e.scrollTop===e.scrollHeight-e.clientHeight")
    # Advance the media clock without invoking the editor's explicit jump action.
    click("locatePlayhead")
    expect(ui("#playhead")).to_be_in_viewport()
    ui("#media").evaluate("v=>v.currentTime=21.2")
    expect(ui(".cue.active .cue-no")).to_have_text("07")
    expect(ui("#playhead")).to_be_in_viewport()
    expect(ui("#locatePlayhead")).to_be_hidden()
    assert transcript.evaluate("e=>e.scrollTop===e.scrollHeight-e.clientHeight")
    click("locate")
    expect(ui(".cue.active")).to_be_in_viewport()
    assert ui("#media").evaluate("v=>!v.paused")

    # A horizontal trackpad scroll leaves transcript following enabled.
    timeline.hover()
    page.mouse.wheel(-1600,0)
    expect(ui("#locatePlayhead")).to_be_visible()
    ui("#media").evaluate("v=>v.currentTime=34.8")
    expect(ui(".cue.active .cue-no")).to_have_text("11")
    expect(ui(".cue.active")).to_be_in_viewport()
    assert timeline.evaluate("e=>e.scrollLeft===0")
    press("ArrowUp")
    expect(ui("#playhead")).to_be_in_viewport()
    expect(ui("#locatePlayhead")).to_be_hidden()

def editing():
    click("sideToggle")
    click("precision")
    ui(".cue.active .cue-main").dblclick()
    ui(".inline-editor").fill("第一处手动修改")
    expect(ui("#overlayText")).to_contain_text("第一处手动修改")
    press("Escape")
    expect(ui("#overlayText")).to_contain_text("树叶")
    ui(".cue.active .cue-main").dblclick()
    ui(".inline-editor").fill("第一处手动修改")
    press("Enter")
    expect(ui(".cue.active")).to_contain_text("第一处手动修改")
    press("Control+z")
    expect(ui("#overlayText")).to_contain_text("树叶")
    press("Control+y")
    expect(ui("#overlayText")).to_contain_text("第一处手动修改")
    click("edit", "#timelineTools")
    ui("#ed-target").fill("第二处手动修改")
    ui("#ed-from").fill("00:02.200")
    click("save","#modal")
    expect(ui("#formError")).to_contain_text("重叠")
    ui("#ed-from").fill("00:06.800")
    press("Control+Enter")
    expect(ui(".cue.active")).to_contain_text("第二处手动修改")
    before=ui(".cue.active .row-time").inner_text()
    measure_drag(".lane.target .active [data-edge=to]",-15)
    after=ui(".cue.active .row-time").inner_text()
    assert before!=after, (before, after)
    click("undo")
    assert ui(".cue.active .row-time").inner_text()==before
    click("goto")
    ui("#jumpTo").fill("8.5")
    press("Enter")
    press("s")
    expect(ui(".cue")).to_have_count(12)
    press("ArrowUp")
    press("m")
    expect(ui(".cue")).to_have_count(11)
    expect(ui(".cue.active .cue-main")).to_have_text("第二处手动修改")
    press("Delete")
    click("save","#modal")
    expect(ui(".cue")).to_have_count(10)
    press("Control+z")
    expect(ui(".cue")).to_have_count(11)
    click("cueMenu",".cue.active")
    click("lock","#popover")
    click("filterMenu")
    ui("#popover [data-val=locked]").click()
    expect(ui(".cue")).to_have_count(1)
    click("lock",".cue")
    click("filterMenu")
    ui("#popover [data-val=all]").click()
    click("offset")
    ui("#moveMs").fill("700")
    click("save","#modal")
    expect(ui("#formError")).to_contain_text("超出")
    ui("#moveMs").fill("120")
    click("save","#modal")
    expect(ui(".cue").first).to_contain_text("00:00.440")
    click("undo")
    press("n")
    ui("#ed-source").fill("New line")
    click("save","#modal")
    expect(ui(".cue")).to_have_count(12)
    click("undo")
    expect(ui(".cue")).to_have_count(11)
    click("search")
    ui("#query").fill("修改")
    expect(ui(".cue")).to_have_count(1)
    ui("#replace").fill("校订")
    click("replaceAll")
    click("confirmReplace")
    expect(ui(".cue")).to_contain_text("第二处手动校订")
    press("Escape")
    if ui("#query").count():
        click("search",".panel-heading")
    click("snap")
    expect(ui("[data-act=snap]")).to_have_attribute("aria-pressed","false")
    click("fit")
    assert ui("#zoomSlider").input_value()=="0"
    click("zoomIn")
    assert float(ui("#zoomSlider").input_value())>0
    w=ui("#panel").bounding_box()["width"]
    measure_drag("#resizeSide",65)
    assert ui("#panel").bounding_box()["width"]>w+55
    h=ui("#timeline").bounding_box()["height"]
    measure_drag("#resizeTime",0,-34)
    assert ui("#timeline").bounding_box()["height"]>h+25

def delivery():
    click("export", ".appbar")
    expect(ui("#exportWarn")).to_contain_text("1 句只有一种语言")
    name,txt=download()
    assert "草稿" in name and txt.count(" --> ")==11
    click("review","#rail")
    expect(ui(".issue.chosen")).to_contain_text("术语")
    screenshot("review-ready")
    click("accept")
    expect(ui(".issue.chosen")).to_contain_text("行长")
    click("accept")
    expect(ui(".issue.chosen")).to_contain_text("缺译")
    click("translation","#rail")
    click("translateMissing")
    expect(ui(".count-right")).to_have_text("11 / 11 句")
    click("review","#rail")
    expect(ui("#panel")).to_contain_text("没有待校对项")
    click("style","#rail")
    ui(".preset").nth(1).click()
    ui(".seg-control [data-val='vertical']").click()
    frame=ui("#frame").bounding_box()
    assert abs(frame["width"]/frame["height"]-9/16)<.005
    ui("#layout").select_option("source")
    assert ui("#overlayText>div").count()==1
    ui("#layout").select_option("reverse")
    assert ui("#overlayText>div").count()==2
    ui("input[data-style=font]").press("End")
    assert ui("input[data-style=font]").input_value()=="52"
    ui(".seg-control [data-val='wide']").click()
    click("resetStyle")
    for fmt in ("srt","vtt","ass","txt"):
        click("export",".appbar")
        ui("#modal [data-val='"+fmt+"']").click()
        name,txt=download()
        assert name.endswith("."+fmt) and "草稿" not in name
        assert "钉在影棚" in txt and "一点微风" in txt
        if fmt=="srt": assert "00:00:00,320 --> 00:00:02,900" in txt
        if fmt=="vtt": assert txt.startswith("WEBVTT") and txt.count(" --> ")==11
        if fmt=="ass": assert txt.count("Dialogue: ")==11
        if fmt=="txt": assert "-->" not in txt
    click("export",".appbar")
    ui("#outLayout").select_option("target")
    ui("#outRange").select_option("segment")
    ui("#outFrom").fill("3")
    ui("#outTo").fill("4")
    ui("#outShift").check()
    name,txt=download()
    assert txt.count(" --> ")==2 and "00:00:00,000" in txt and "guide" not in txt
    assert "第3-4句" in name

def files():
    wave = ROOT / "assets" / "iceland.mp4"
    sample = "1\n00:00:01,000 --> 00:00:02,800\nOne\n\n2\n00:00:03,000 --> 00:00:06,000\nTwo\n"
    subtitle = file("iceland.srt",sample)
    translated = file("zh.vtt","WEBVTT\n\n00:00:01.100 --> 00:00:02.900\n第一句\n\n00:00:03.000 --> 00:00:06.000\n第二句\n")
    click("import","#editBar")
    upload("pick",[dict(name=wave.name,mimeType="video/mp4",buffer=wave.read_bytes()),subtitle],"#modal")
    expect(ui("#fileName")).to_have_text("iceland")
    expect(ui(".cue")).to_have_count(2)
    page.wait_for_function("document.querySelector('video').readyState>=2")
    expect(ui("#overlayText")).to_have_text("One")
    click("cueMenu",".cue.active")
    click("lock","#popover")
    click("translation","#rail")
    upload("attachTranslation",translated,"#panel")
    expect(ui("#modal")).to_contain_text("1 / 1")
    click("save","#modal")
    expect(ui(".count-right")).to_have_text("1 / 2 句")
    click("sideToggle")
    expect(ui(".cue").nth(1)).to_contain_text("第二句")
    click("lock",".cue.active")
    ui(".cue").nth(1).locator(".cue-main").dblclick()
    ui(".inline-editor").fill("手改的第二句")
    press("Enter")
    press("Control+s")
    page.reload()
    expect(ui("#fileName")).to_have_text("iceland")
    expect(ui("#backdrop")).to_contain_text("重新关联媒体")
    expect(ui(".cue").nth(1)).to_contain_text("手改的第二句")
    upload("attachMedia",wave,"#backdrop")
    page.wait_for_function("document.querySelector('video').readyState>=2")
    expect(ui("#backdrop")).to_be_hidden()
    expect(ui(".cue").nth(1)).to_contain_text("手改的第二句")
    click("import","#editBar")
    upload("pick",subtitle,"#modal")
    expect(ui("#backdrop")).to_contain_text("字幕预览")
    click("togglePlay","#playButtons")
    page.wait_for_function('document.querySelector("#currentTime").textContent>"00:01.25"')
    click("togglePlay","#playButtons")
    click("import","#editBar")
    upload("pick",file("invalid.srt","broken"),"#modal")
    expect(ui("#modal")).to_contain_text("没有找到带有效时间码的字幕")
    press("Escape")
    expect(ui(".cue")).to_have_count(2)
    click("import","#editBar")
    upload("pick",[file("track.ass","[Events]\nDialogue: 0,0:00:00.05,0:00:04.58,EZ,,0,0,0,,{\\b1}字幕\\NCaption\n"),translated],"#modal")
    expect(ui(".project-row")).to_have_count(6)
    click("sideToggle")
    expect(ui(".cue-main")).to_have_text("字幕")
    expect(ui(".cue-minor")).to_have_text("Caption")
    click("projectMenu",".appbar")
    click("rename","#popover")
    ui("#renameInput").fill("新名称")
    press("Enter")
    click("projectMenu",".appbar")
    click("duplicate","#popover")
    expect(ui("#fileName")).to_have_text("新名称 副本")
    click("projectMenu",".appbar")
    click("removeProject","#popover")
    click("save","#modal")
    expect(ui(".project-row")).to_have_count(6)
    click("optionsMenu")
    click("settings","#popover")
    ui("#modal [data-pref=autoplay]").click()
    click("save","#modal")
    click("optionsMenu")
    click("guide","#popover")
    click("shortcuts","#modal")
    expect(ui("#dialogTitle")).to_have_text("键盘快捷键")
    press("Escape")

def demo():
    click("demo",".appbar")
    page.wait_for_function("document.querySelector('video').paused===false")
    expect(ui(".waiting")).to_have_count(10)
    click("pauseJob")
    press("Space")
    ui(".cue").nth(8).locator(".pending-sentence").click()
    click("pauseJob")
    page.wait_for_function("document.querySelectorAll('.waiting').length===9")
    click("pauseJob")
    expect(ui(".cue.active")).to_contain_text("smallest breeze")
    expect(ui(".cue").nth(1)).to_contain_text("待识别")
    screenshot("demo-jump")
    ui(".cue.active .cue-main").dblclick()
    ui(".inline-editor").fill("Keep my edit.")
    press("Enter")
    page.reload()
    expect(ui("#processing")).to_contain_text("已暂停")
    expect(ui(".cue").nth(8)).to_contain_text("Keep my edit.")
    click("export",".appbar")
    expect(ui("#exportWarn")).to_contain_text("9 句尚未出稿")
    name,txt=download()
    assert "草稿" in name and "Keep my edit." in txt and txt.count(" --> ")==2
    click("pauseJob")
    page.wait_for_function("document.querySelectorAll('.waiting').length===0",timeout=35000)
    expect(ui("#processing")).to_be_hidden()
    expect(ui(".cue").nth(8)).to_contain_text("Keep my edit.")
    expect(ui(".cue")).to_have_count(11)

def responsive():
    for width,height in ((1440,900),(960,600),(1024,640),(1280,720),(1366,768),(1536,864),(1920,1080),(2560,1440),(3072,1594)):
        page.set_viewport_size(dict(width=width,height=height))
        page.wait_for_timeout(140)
        if ui("#studio.collapsed").count(): click("sideToggle")
        assert page.evaluate("document.body.scrollWidth===innerWidth")
        assert page.evaluate("document.querySelector('#wave').clientHeight>12"),(width,height)
        for sel in (".appbar","#editBar",".transport","#timelineTools","#playButtons",".filters",".cap-heading","#activeTools",".play-options"):
            assert ui(sel).evaluate("e=>e.scrollWidth<=e.clientWidth+2"),(width,height,sel)
        assert ui("#inspector").bounding_box()["x"] < ui("#frame").bounding_box()["x"]
        if width==1440:
            screenshot("verified-script")
            assert ui("#rowList").evaluate("e=>[...e.children].filter(n=>n.getBoundingClientRect().bottom<=e.getBoundingClientRect().bottom).length")>=8
        click("review","#rail")
        assert ui(".issue.chosen").is_visible()
        click("sideToggle")
        click("sideToggle")
        expect(ui("#inspector")).to_be_hidden()
        if width in (1280,1920,960):screenshot('studio-'+str(width))

def desktop():
    target="#overlayText [data-line=target]"
    expect(ui("#guides")).to_have_class("thirds")
    press("g")
    expect(ui("#guides")).to_be_hidden()
    click("gridMenu")
    ui("#popover [data-val=safe]").click()
    expect(ui("#guides")).to_have_class("safe")
    press("Control+b")
    ui(target).dblclick()
    ui("[contenteditable]").fill("画面直接编辑")
    expect(ui(".cue.active")).to_contain_text("画面直接编辑")
    press("Escape")
    expect(ui(target)).to_contain_text("树叶")
    ui(target).dblclick()
    ui("[contenteditable]").fill("画面直接编辑")
    press("Enter")
    expect(ui(".cue.active")).to_contain_text("画面直接编辑")
    y=ui(target).bounding_box()["y"]
    measure_drag(target,0,-65)
    assert ui(target).bounding_box()["y"] < y-55
    press("Control+z")
    assert abs(ui(target).bounding_box()["y"]-y)<2
    press("Control+k")
    ui("#commandInput").fill("微风")
    expect(ui("#commandList")).to_contain_text("没有找到")
    ui("#commandInput").fill("smallest")
    press("Enter")
    expect(ui(".cue.active .cue-no")).to_have_text("09")
    press("Control+k")
    ui("#commandInput").fill("8.12")
    press("Enter")
    expect(ui("#currentTime")).to_have_text("00:08.12")
    expect(ui(target)).to_have_text("画面直接编辑")
    press("Control+k")
    screenshot("commands")
    ui("#commandInput").fill("精调时间码")
    press("Enter")
    expect(ui(".tc-out").first).to_be_visible()
    expect(ui(".source")).to_be_visible()
    click('workspace')
    click('theme','#popover')
    expect(ui('html')).to_have_attribute("data-theme","light")
    press("t")
    expect(ui("#timeline")).to_be_hidden()
    press("t")
    click("projects",".appbar")
    ui('.project-action').filter(has_text="冰岛南岸").click()
    expect(ui("#overlayText")).to_contain_text("向导")
    page.wait_for_function("document.querySelector('video').readyState>=2")


def during_draft():
    click("demo",".appbar")
    page.wait_for_function("!document.querySelector('video').paused")
    click("togglePlay","#playButtons")
    loc=ui("#overlayText [data-line=target]")
    b=loc.bounding_box()
    x,y=b["x"]+b["width"]/2,b["y"]+b["height"]/2
    page.mouse.move(x,y)
    page.mouse.down()
    page.mouse.move(x,y-40,steps=9)
    # Let a new transcript arrive while the pointer is still down.
    page.wait_for_timeout(3050)
    page.mouse.up()
    expect(ui(".moving-text")).to_have_count(0)
    expect(ui("#rowList .cue:not(.waiting)")).to_have_count(2)
    assert loc.bounding_box()["y"]<b["y"]-32
    click("translation","#rail")
    expect(ui(".count-right")).to_have_text("2 / 2 句")
    expect(ui(".count-right")).to_have_text("3 / 3 句",timeout=4800)
    click("sideToggle")
    expect(ui(".cue.waiting")).to_have_count(8)
    press("Control+z")
    assert abs(loc.bounding_box()["y"]-b["y"])<2
    expect(ui(".cue.waiting")).to_have_count(8)

def timing():
    click("sideToggle")
    click("precision")
    handle=".lane.target .block.active"
    start=ui(".cue.active .tc-in").inner_text()
    end=ui(".cue.active .tc-out").inner_text()
    measure_drag(handle,16)
    assert ui(".cue.active .tc-in").inner_text()!=start
    assert ui(".cue.active .tc-out").inner_text()!=end
    expect(ui("#activeTools .duration")).to_have_text("2.26 s")
    press("Control+z")
    expect(ui(".cue.active .tc-in")).to_have_text(start)
    expect(ui(".cue.active .tc-out")).to_have_text(end)
    b=ui(handle).bounding_box()
    x,y=b['x']+b['width']/2,b['y']+b['height']/2
    page.mouse.move(x,y)
    page.mouse.down()
    page.mouse.move(x+20,y,steps=10)
    press("Escape")
    page.mouse.up()
    expect(ui(".cue.active .tc-in")).to_have_text(start)
    ui(handle).dblclick()
    expect(ui("#ed-source")).to_be_visible()
    press("Escape")
    ui(handle).click(button="right")
    expect(ui("#popover [data-act=timing]")).to_be_visible()
    click("lock","#popover")
    measure_drag(handle,16)
    expect(ui(".cue.active .tc-in")).to_have_text(start)
    ui(".cue.active").click(button="right")
    click("lock","#popover")
    measure_drag("#filmSelection [data-edge=to]",-14)
    assert ui(".cue.active .tc-out").inner_text()!=end
    expect(ui("#guides")).to_be_hidden()
    press("g")
    expect(ui("#guides")).to_be_visible()
    press("g")
    expect(ui("#guides")).to_be_hidden()
    press("Control+b")
    expect(ui("#guides")).to_be_visible()

def creation():
    click("newMenu")
    click("newText","#popover")
    ui("#newName").fill("试拍 · 第一天")
    ui("#newText").fill("第一行\n第二行\n\n第三行")
    expect(ui("#pasteInfo")).to_contain_text("3 句")
    press("Control+Enter")
    expect(ui(".cue")).to_have_count(3)
    expect(ui("#overlayText")).to_have_text("第一行")
    expect(ui("#fileName")).to_have_text("试拍 · 第一天")
    expect(ui("#totalTime")).to_have_text("00:09.00")
    click("export")
    _,srt=download()
    assert "00:00:03,000 --> 00:00:06,000\n第二行" in srt
    press("Control+n")
    ui("#newText").fill("1\n00:00:03,200 --> 00:00:05,600\n你好，影棚。\nHello, studio.")
    press("Control+Enter")
    expect(ui(".cue")).to_have_count(1)
    expect(ui("#overlayText")).to_contain_text("Hello, studio.")
    expect(ui("#totalTime")).to_have_text("00:05.60")
    press("Control+n")
    press("Enter")
    ui("#ed-source").fill("New first line.")
    press("Control+Enter")
    expect(ui(".cue")).to_have_count(1)
    expect(ui("#overlayText")).to_have_text("New first line.")
    page.reload()
    expect(ui("#overlayText")).to_have_text("New first line.")
    click("projects",".appbar")
    ui('.project-action').filter(has_text="试拍 · 第一天").click()
    expect(ui(".cue")).to_have_count(3)
    expect(ui("#overlayText")).to_have_text("第一行")

def longscript():
    press("Control+n")
    ui("#newText").fill("\n".join(f"字幕第 {i+1:04} 条" for i in range(1350)))
    press("Control+Enter")
    expect(ui(".cue")).to_have_count(1350)
    expect(ui("#totalTime")).to_have_text("01:07:30.00")
    press("Control+k")
    ui("#commandInput").fill("01:00:06")
    press("Enter")
    expect(ui(".cue.active")).to_contain_text("1203")
    expect(ui("#overlayText")).to_contain_text("1203")
    expect(ui(".cue.active")).to_be_in_viewport()
    click("precision")
    expect(ui(".cue.active .tc-in")).to_have_text("01:00:06.000")
    expect(ui(".cue.active")).to_be_in_viewport()
    click("export")
    name,txt=download()
    assert txt.count(" --> ")==1350 and "01:00:06,000 --> 01:00:09,000" in txt
    assert ui(".cue.active").bounding_box()["height"]<=60
    assert ui(".target .block.active").bounding_box()["height"]<=30
    assert ui(".source .block.active").bounding_box()["y"]>ui(".target .block.active").bounding_box()["y"]+18
    page.wait_for_timeout(2600)
    screenshot("long-script")

def run(case,browser):
    global ui,page
    ctx=browser.new_context(viewport=dict(width=1440,height=900),locale="zh-CN",accept_downloads=True,offline=True)
    page=ctx.new_page()
    page.set_default_timeout(4900)
    page.on("pageerror",lambda e: errors.append(str(e)[:350]))
    page.on("request",lambda req:network.append(req.url[:120]) if req.url.startswith(("http:","https:")) else None)
    page.on("console",lambda msg:errors.append(msg.text[:220]) if msg.type in ("warning","error") else None)
    ui=page.locator
    page.goto(APP.as_uri())
    page.wait_for_timeout(400)
    try:
        case()
        assert not errors,errors
        assert not network,network
        print("PASS",case.__name__,flush=True)
    except Exception:
        print("FAIL",case.__name__,errors,flush=True)
        page.screenshot(path=PROOF/("fail-"+case.__name__+".png"))
        raise
    finally:
        ctx.close()

if __name__=="__main__":
    with sync_playwright() as pw:
        browser=pw.chromium.launch(channel="chrome",headless=True)
        print("Offline Chrome",browser.version,APP.name,flush=True)
        for case in (playback,scrolling,editing,delivery,files,responsive,desktop,timing,creation,longscript,during_draft,demo):
            if len(sys.argv)<3 or case.__name__ in sys.argv[2:]:
                run(case,browser)
        browser.close()
