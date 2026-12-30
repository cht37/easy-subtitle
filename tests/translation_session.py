"""Exercise the translation dialog and editable project without any pretrained weights.

Run against npm run dev. Only this temporary browser context uses a test double
for the model IPC calls. Progress, stopping, script conversion, version checks,
persistence and undo all run in the actual editor. No server receives any text.
"""

import sys
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

ORIGIN = "http://127.0.0.1:1420"
SRT = Path(__file__).parent / "fixtures" / "color.ja.srt"
sys.stdout.reconfigure(encoding="utf8")

MOCK = """
async () => {
    const {api} = await import("/api.ts")
    const {get,set,dialog,commit} = await import("/studio.ts")
    const check = (condition) => { if (!condition) throw Error("unexpected test IPC") }
    const calls = []
    let installed = false, interrupt, queued
    api.models = async group => {
        check(group==="translation")
        return {directory:"test-only", missingBytes: installed ? 0 : 1024}
    }
    api.download = async (send, group) => {
        check(group==="translation")
        calls.push("download")
        send([512,1024])
        if (calls.length===1) return await new Promise(resolve => {
            interrupt = (id) => { check(id==="models"); resolve(false) }
        })
        installed = true
        return true
    }
    api.translate = async (project, jobId, request, send) => {
        check(installed && project.info.revision===get().project.info.revision)
        calls.push("translate")
        const candidates = project.cues.filter(c=>!c.locked && (request.onlyId ? c.id===request.onlyId : !c.translation))
        const first = candidates[0]
        const line = "画面变化了。"
        send({done:1,total:candidates.length,source:first.text,translation:line})
        return await new Promise(resolve=>{
            const finish = stopped=> resolve({stopped,error:null,skipped:0,translations:
                Object.fromEntries((stopped ? candidates.slice(0,1) : candidates).map(c=>[c.id,line]))})
            queued=()=>finish(false)
            interrupt=(id)=>{check(id===jobId);finish(true)}
        })
    }
    api.stop = async id=>{calls.push("stop"); interrupt(id);return true}
    window.sessionTest = {
        calls, finish:()=>queued(), snapshot:()=>get().project,
        launch:(single=false)=>{
            const p=get().project
            set({translationRequest:{target:"hk", onlyId:single?p.cues[0].id:undefined}})
            dialog("translate")
        },
        edit:async ()=>{
            const old=get().project.cues[0]
            await commit({before:[old],after:[{...old,translation:"手动校对"}]})
        }
    }
}
"""


def run(page):
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.on(
        "request",
        lambda req: (
            errors.append("unexpected remote request")
            if urlparse(req.url).hostname not in ("127.0.0.1", None)
            else None
        ),
    )
    page.goto(ORIGIN)
    ui = page.locator
    press = page.keyboard.press
    ui("#web-files").set_input_files(SRT)
    expect(ui(".cue-main").first).to_contain_text("家に帰ると")
    page.get_by_role("button", name="翻译", exact=True).click()
    ui(".mt-direction select").select_option("hk")
    page.evaluate(MOCK)
    initial = page.evaluate("sessionTest.snapshot()")
    page.evaluate("sessionTest.launch()")
    expect(ui(".mt-task")).to_contain_text("日语 → 繁体中文（香港）")
    ui(".mt-task .solid").click()
    expect(ui(".mt-task progress")).to_have_attribute("value", "512")
    press("Escape")
    expect(ui(".mt-task")).to_be_visible()
    ui(".mt-task .outline").click()
    expect(ui(".mt-task .solid")).to_be_visible()
    assert page.evaluate("sessionTest.calls") == ["download", "stop"]
    assert page.evaluate("sessionTest.snapshot()") == initial
    ui(".mt-task .solid").click()
    expect(ui(".mt-task")).to_contain_text("1 / 11 句")
    press("Escape")
    expect(ui(".mt-task")).to_be_visible()
    ui(".mt-task .outline").click()
    expect(ui(".mt-heading b")).to_have_text("1 / 11 句")
    expect(ui(".mt-panel .translated")).to_have_text("畫面變化了。")
    assert page.evaluate("sessionTest.calls") == ["download", "stop", "download", "translate", "stop"]
    page.evaluate("sessionTest.launch()")
    expect(ui(".mt-task")).to_contain_text("1 / 10 句")
    page.evaluate("sessionTest.finish()")
    expect(ui(".mt-heading b")).to_have_text("11 / 11 句")
    final = page.evaluate("sessionTest.snapshot()")
    for old, new in zip(initial["cues"], final["cues"], strict=True):
        assert new["translation"] == "畫面變化了。"
        assert all(old[k] == new[k] for k in ("text", "startMs", "endMs", "id", "sourceIds", "locked"))
    press("Control+z")
    expect(ui(".mt-heading b")).to_have_text("1 / 11 句")
    press("Control+y")
    expect(ui(".mt-heading b")).to_have_text("11 / 11 句")
    page.evaluate("sessionTest.launch(true)")
    expect(ui(".mt-task")).to_contain_text("替换本句已有译文")
    ui(".mt-task .solid").click()
    expect(ui(".mt-task progress")).to_be_visible()
    page.evaluate("sessionTest.edit()")
    page.evaluate("sessionTest.finish()")
    expect(ui(".form-error")).to_contain_text("文稿已变更")
    press("Escape")
    expect(ui(".mt-panel .translated")).to_have_text("手动校对")
    assert not errors, errors
    print("PASS test-only IPC, cancel/resume, Chinese conversion, full undo, stale result rejection")


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True, args=["--mute-audio"])
        run(browser.new_page(viewport=dict(width=960, height=600)))
        browser.close()
