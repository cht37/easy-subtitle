"""Capture the shipped Windows workspaces at 1440 x 900, with no network or user profile."""
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
import argparse, sys

sys.stdout.reconfigure(encoding="utf-8")
root = Path(__file__).resolve().parents[1]
dest = root/'design'
screens = dest/'screens'
vector = dest/'source'
work = root/'.work'/'design'
for folder in (work,screens,vector): folder.mkdir(parents=True,exist_ok=True)
args=argparse.ArgumentParser()
args.add_argument('--svg',action='store_true',help="Also build layered SVG documents.")
options=args.parse_args()
problems=[]

def show(key):
    pg.mouse.move(2,2)
    pg.evaluate("document.querySelector('#studio button:focus')?.blur()")
    pg.wait_for_function("!document.querySelector('video').seeking && document.querySelector('video').readyState>=2")
    pg.evaluate('document.fonts.ready')
    pg.wait_for_timeout(280)
    pg.screenshot(path=screens/(key+'.png'),scale="css",animations="disabled")
    pg.screenshot(path=work/(key+'.jpg'),quality=97,type="jpeg",animations="disabled")
    if options.svg:
        js=(root/'tools'/'editable.js').read_text(encoding='utf-8')
        svg=pg.evaluate(js,key)
        (vector/(key+'.svg')).write_text(svg.replace('</g>', '</g>\n'),encoding='utf-8')
    print(key,flush=True)

def click(selector):
    pg.locator(selector).first.click()

def rail(action):
    click('#rail [data-act='+action+']')

def cue(n):
    click('.cue:nth-child('+str(n)+') .cue-copy')

def start():
    ctx=browser.new_context(viewport={'width':1440,'height':900},locale='zh-CN',offline=True,
                            device_scale_factor=2,accept_downloads=True,reduced_motion='reduce')
    page=ctx.new_page()
    page.set_default_timeout(5500)
    page.on("pageerror",lambda e:problems.append(str(e)[:200]))
    # Show the same window controls as the Windows build on this isolated capture page.
    page.add_init_script("window.chrome.webview={addEventListener(){},postMessage(){}}")
    page.goto((root/'EZ-Subtitle-PC.html').as_uri())
    page.wait_for_function("document.querySelector('#media').readyState>=2 && document.querySelector('#studio.native')")
    return page

with sync_playwright() as runner:
    browser=runner.chromium.launch(channel="chrome",headless=True)
    pg=start()
    show('04-studio')
    click('#importButton')
    show('05-import')
    click('#modal .demo-row')
    pg.wait_for_function("!document.querySelector('video').paused")
    pg.wait_for_timeout(530)
    click('#togglePlay')
    pg.locator('.cue:nth-child(3) .cue-main').wait_for()
    click('.cue:nth-child(5) .pending-sentence')
    pg.locator('.cue:nth-child(5) .cue-main').wait_for()
    show('06-draft')
    pg.context.close()
    pg=start()
    click('#sideToggle')
    show('07-transcript')
    click('#precision')
    cue(6)
    pg.keyboard.press('Control+g')
    pg.locator('#jumpTo').fill('17.72')
    pg.keyboard.press('Enter')
    show('08-timing')
    click('#precision')
    cue(2)
    rail("review")
    show('09-review')
    click('.issue.chosen [data-act=accept]')
    click('.issue.chosen [data-act=accept]')
    rail('translation')
    pg.wait_for_timeout(2700)
    show('10-translation')
    click('[data-act=translateMissing]')
    expect(pg.locator('.count-right')).to_have_text("11 / 11 句")
    click('#sideToggle')
    cue(6)
    rail('style')
    click('.preset[data-val="1"]')
    click('.seg-control [data-val=square]')
    pg.wait_for_timeout(2700)
    show('11-style')
    click('.seg-control [data-val=auto]')
    click('[data-act=resetStyle]')
    click('#sideToggle')
    cue(3)
    pg.keyboard.press('Control+k')
    pg.locator('#commandInput').fill("字幕")
    show('12-search')
    pg.keyboard.press('Escape')
    click('#exportButton')
    expect(pg.locator('#exportCount')).to_contain_text('11')
    show('13-export')
    with pg.expect_download() as info:
        click('#modal [data-act=download]')
    data=info.value.path().read_text(encoding='utf-8')
    assert data.count(' --> ')==11 and '一点微风' in data and '钉在影棚' in data
    (root/'assets'/'color.srt').write_text(data,encoding='utf-8')
    pg.context.close()
    browser.close()
assert not problems,problems
