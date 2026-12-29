"""Record a guided tour using the working offline prototype and its own audio track."""
from playwright.sync_api import sync_playwright
from pathlib import Path
from time import time
from base64 import b64decode
import subprocess
import sys
import json

sys.stdout.reconfigure(encoding='utf-8')
ROOT=Path(__file__).resolve().parents[1]
folder=ROOT/'.work'
folder.mkdir(exist_ok=True)
frames={}
guide=[]
fps=30
head=0
def advance(t):
    page.wait_for_timeout(int(t*1000))
def step(n,name,hint):
    page.evaluate("step",[n,name,hint])
    guide.append((round(time()-head,2),n,name,hint))
    print(*guide[-1],flush=True)
def time_at(requested):
    return max(0,requested-(time()-head))
def hover(loc,seconds=.55,ratio=.50):
    b=ui(loc).first.bounding_box()
    assert b,loc
    x,y=b['x']+b['width']*ratio,b['y']+b['height']/2
    page.evaluate("move",[x,y,int(seconds*1000)])
    advance(seconds+.045)
    return x,y
def point(loc,seconds=.55,ratio=.5,double=False):
    hover(loc,seconds,ratio)
    page.evaluate("pulse()")
    if double:ui(loc).first.dblclick()
    else:ui(loc).first.click()
def chapter():
    global head
    head=time()
    advance(1.10)
    point('#importButton',.63)
    advance(1.0)
    point('#modal .demo-row',.65)
    first=time()
    step(1,'边出稿，边预览','片头已经可以播放，剩下的字幕会陆续出现。')
    advance(2.00)
    hover('#togglePlay',.52)
    advance(max(0,first+2.83-time()))
    page.evaluate("pulse()")
    ui('#togglePlay').click()
    advance(.62)
    step(2,'跳到第 8 句','点击待识别的句子，先处理最需要的片段。')
    page.evaluate("move",[249,562,590])
    advance(.61)
    ui('#rowList').evaluate("e=>e.scrollBy({top:340,behavior:'smooth'})")
    advance(.67)
    point('.cue:nth-child(8) .pending-sentence',.56)
    ui('.cue:nth-child(8) .cue-main').wait_for()
    advance(.50)
    step(2,'回听这一句','点耳机，播到这一句结束就会停下。')
    point('#activeTools [data-act=listen]',.47)
    advance(.32)
    page.evaluate("move",[1084,455,530])
    advance(2.96)
    step(3,'在文稿里直接改字','双击左侧译文，右边的画面会同步更新。')
    point('.cue.active .cue-main',.58,.32,True)
    ui('.inline-editor').wait_for()
    advance(.42)
    for c in "窗户还留着一条缝。":
        page.keyboard.insert_text(c)
        advance(.125)
    advance(.35)
    page.keyboard.press('Enter')
    advance(.70)
    step(3,'在画面里调位置','上下拖动字幕，只移动这一句。')
    x,y=hover('#overlayText [data-line=target]',.60,.32)
    page.mouse.move(x,y)
    page.evaluate("pulse()")
    page.mouse.down()
    page.evaluate("move",[x,y-46,620])
    for j in range(1,24):
        page.mouse.move(x,y-2*j)
        advance(.018)
    page.mouse.up()
    advance(.75)
    assert not ui('.moving-text').count()
    assert fr.evaluate('!!current().position')
    step(3,'对照波形调时间','拖动字幕块的边界，原文和译文一起调整。')
    x,y=hover('#filmSelection [data-edge=to]',.81)
    page.mouse.move(x,y)
    page.evaluate("pulse()")
    page.mouse.down()
    page.evaluate("move",[x-14,y,650])
    for j in range(1,15):
        page.mouse.move(x-j,y)
        advance(.033)
    page.mouse.up()
    advance(1.05)
    step(4,'集中校对','对照拍摄场景，把「工作室」改成「影棚」。')
    ui('.cue:nth-child(6) .cue-main').wait_for(timeout=5000)
    point('#rail [data-act=review]',.83)
    advance(1.9)
    point('.issue.chosen [data-act=accept]',.70)
    step(4,'缩短长句','采纳更短的译文，也可以手动修改或保留原稿。')
    advance(2.2)
    point('.issue.chosen [data-act=accept]',.50)
    advance(.82)
    step(5,'只补缺少的译文','已经改过的内容保持不变。样片使用预置译文。')
    point('#rail [data-act=translation]',.77)
    ui('[data-act=translateMissing]:enabled').wait_for(timeout=6000)
    advance(.90)
    point('[data-act=translateMissing]',.67)
    advance(1.14)
    ui('#processing').wait_for(state='hidden',timeout=7000)
    assert "11 / 11" in ui('.count-right').inner_text()
    step(5,'试试不同的样式','切换配色和画幅，直接看字幕在画面里的位置。')
    point('#rail [data-act=style]',.63)
    advance(.63)
    point('.preset[data-val="1"]',.74)
    advance(.95)
    point('.seg-control [data-val="vertical"]',.51)
    advance(1.23)
    point('.seg-control [data-val="auto"]',.46)
    advance(.76)
    step(6,'预览文件，再导出','可以单独导出原文、译文或指定几句。这里选择整份双语字幕。')
    point('#exportButton',.7)
    advance(1.38)
    point('#modal [data-val=vtt]',.60)
    advance(.86)
    point('#modal [data-val=srt]',.41)
    advance(.78)
    with page.expect_download() as event:
        point('#modal [data-act=download]',.71)
    assert not event.value.failure()
    actual=event.value.path().read_text(encoding='utf-8')
    assert "窗户还留着一条缝。" in actual and "一点微风" in actual and actual.count(" --> ")==11
    advance(.66)
    point('#sideToggle',.72)
    advance(.32)
    point('.cue:nth-child(8) .cue-main',.7,.25)
    step(6,'完成双语字幕','第 8 句的手动修改还在，随时可以继续编辑。')
    page.evaluate("move",[1256,666,690])
    advance(2.60)
def store(evt):
    stamp=evt['metadata']['timestamp']
    if head:
        frame=max(0,round((stamp-head)*fps))
        if frame not in frames:
            frames[frame]=b64decode(evt['data'])
    cdp.send('Page.screencastFrameAck',dict(sessionId=evt['sessionId']))

with sync_playwright() as pw:
    browser=pw.chromium.launch(channel="chrome",headless=True)
    ctx=browser.new_context(viewport=dict(width=1440,height=964),locale="zh-CN",offline=True,accept_downloads=True)
    page=ctx.new_page()
    page.set_default_timeout(3800)
    page.on("pageerror",lambda exc:print(str(exc)[:200]))
    page.goto((ROOT/"tools/guide.html").as_uri())
    fr=page.frames[1]
    ui=fr.locator
    ui('#media').wait_for()
    ui('#overlayText').wait_for()
    ui('#media').evaluate("""v=>{window.auditPlayback=[]; for(const name of ['playing','pause'])v.addEventListener(name,()=>{window.auditPlayback.push([name,Date.now()/1000,v.currentTime])})}""")
    advance(.54)
    cdp=ctx.new_cdp_session(page)
    cdp.on("Page.screencastFrame",store)
    cdp.send("Page.startScreencast",dict(format="jpeg",quality=95,maxWidth=1440,maxHeight=964))
    try:
        chapter()
    except Exception:
        page.screenshot(path=folder/"fail-guide.png")
        print("Panel",ui('#panel').inner_text()[:220])
        raise
    duration=time()-head
    cdp.send("Page.stopScreencast")
    events=fr.evaluate('window.auditPlayback')
    ctx.close()
    browser.close()
print("Timestamps",[(e,round(t-head,3),s) for e,t,s in events],flush=True)
points=[]
for k in range(0,len(events),2):
    if events[k][0]=='playing' and events[k+1][0]=='pause':
        start=events[k][2]
        stop=min(events[k+1][2],3.23) if k==0 else events[k+1][2]
        points.append((start,stop,round((events[k][1]-head)*1000)))
assert len(points)==2,points
(folder/"chapters.json").write_text(json.dumps({"sections":guide,"sound":points},ensure_ascii=False,indent=2),encoding='utf-8')
print("Rendering",round(duration,2),len(frames),flush=True)
audio=""
for i,(lo,hi,delay) in enumerate(points):
    audio+=f"[1:a]atrim=start={lo}:end={hi},asetpts=PTS-STARTPTS,afade=t=in:d=0.008,afade=t=out:st={hi-lo-.035:.4f}:d=.030,adelay={delay}:all=1[a{i}];".replace("d=.030","d=0.030")
audio+=f"[a0][a1]amix=inputs=2:normalize=0,apad=whole_dur={duration:.2f},asetpts=N/SR/TB[sound]"
cmd=["ffmpeg","-v","error","-y","-framerate",str(fps),"-f","image2pipe","-c:v","mjpeg","-i","-","-map","0:v","-c:v","libx264","-preset","fast","-crf","16","-pix_fmt","yuv420p",str(folder/"tour-raw.mp4")]
enc=subprocess.Popen(cmd,stdin=subprocess.PIPE)
frame=frames[min(frames)]
for j in range(round(duration*fps)):
    frame=frames.get(j,frame)
    enc.stdin.write(frame)
enc.stdin.close()
assert enc.wait()==0
subprocess.run(["ffmpeg","-v","error","-y","-i",str(folder/"tour-raw.mp4"),"-i",str(ROOT/"assets/color.mp4"),"-filter_complex",audio,"-map","0:v","-map","[sound]","-c:v","copy","-movflags","+faststart","-c:a","aac","-b:a","128k","-shortest",str(ROOT/"docs/ez-subtitle-tour.mp4")],check=True)
print("Recording complete.")
