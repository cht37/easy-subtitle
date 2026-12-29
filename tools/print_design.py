"""Export and inspect the editable local design book. Uses local font files and product captures."""
from pathlib import Path
import shutil, subprocess, sys, re
from playwright.sync_api import sync_playwright
from pypdf import PdfReader
from xml.etree import ElementTree as ET

sys.stdout.reconfigure(encoding='utf-8')
base=Path(__file__).resolve().parents[1]
design=base/'design'
out=base/'.work'/'design'
out.mkdir(parents=True,exist_ok=True)
file=design/'EZ-Subtitle-Design.pdf'
errors=[]
with sync_playwright() as pw:
    browser=pw.chromium.launch(channel='chrome',headless=True)
    page=browser.new_page(viewport={'width':1440,'height':900},locale='zh-CN',offline=True,device_scale_factor=1)
    page.on('pageerror',lambda exc:errors.append(str(exc)[:160]))
    page.on('requestfailed',lambda r:errors.append(r.url[:120]))
    page.goto((design/'index.html').as_uri())
    page.evaluate("document.fonts.ready")
    assert page.locator('.page').count()==14
    for i in range(1,15):
        page.wait_for_timeout(50)
        p=page.locator('.page.current')
        assert p.get_attribute("id")==str(i).zfill(2)
        assert p.evaluate("e=>e.scrollWidth<=e.clientWidth+1 && e.scrollHeight<=e.clientHeight+1"),i
        assert page.evaluate("document.querySelector('#stage').scrollWidth <= innerWidth+1"),i
        for link in page.locator('a:visible').all():
            href=link.get_attribute('href')
            if href.endswith('.svg') or href.endswith('.html'):
                assert (design/href).is_file(),href
        if i<14: page.keyboard.press('ArrowRight')
    page.keyboard.press('Home')
    page.locator('#scale').click()
    assert page.locator('.cover').bounding_box()['width']==1600
    page.locator('#scale').click()
    page.locator('#jump').select_option("07")
    assert page.locator('.page.current').get_attribute("id")=='07'
    for w,h in [(960,600),(1024,650),(1280,720),(1920,1080)]:
        page.set_viewport_size({'width':w,'height':h})
        page.wait_for_timeout(90)
        assert page.evaluate("document.querySelector('nav').getBoundingClientRect().right<=document.querySelector('.right').getBoundingClientRect().left")
        assert page.evaluate("document.querySelector('.page.current').getBoundingClientRect().bottom<=innerHeight")
    page.set_viewport_size({'width':1440,'height':900})
    page.emulate_media(media='print')
    page.evaluate("document.fonts.ready")
    for el in page.locator('.workspace').all():
        big=out/(el.get_attribute('src').split('/')[-1][:-4]+'.jpg')
        if big.exists():
            el.evaluate("(e, url)=>{e.src=url;return e.decode()}",big.as_uri())
    page.evaluate("Promise.all([...document.images].map(i=>i.decode()))")
    page.evaluate("document.fonts.ready")
    for i in (1,2,3,4,7,14):
        el=page.locator('.page').nth(i-1)
        assert el.bounding_box()['width']==1600 and el.bounding_box()['height']==1050
        el.screenshot(path=out/f'page-{i:02}.png')
    page.pdf(path=file,prefer_css_page_size=True,print_background=True,outline=True,tagged=True)
    browser.close()
assert not errors,errors
doc=PdfReader(file)
assert len(doc.pages)==14, len(doc.pages)
words=['桌面字幕工作台','图形标志','颜色与字号','画面剪辑','导入素材','逐段出稿','双语文稿','精调时间码','逐句校对','补齐译文','字幕样式','命令与定位','导出字幕','桌面布局与快捷键']
for n,p in enumerate(doc.pages):
    text=re.sub(r'\s+','',p.extract_text())
    assert words[n] in text,(n+1,text[:140])
    assert abs(float(p.mediabox.width)-1200)<1
    assert abs(float(p.mediabox.height)-787.5)<1
print('PASS 14 pages with readable Chinese headings and correct dimensions')
paths=list(sorted((design/'source').glob('*.svg')))
assert len(paths)==10
for path in paths:
    doc=ET.parse(path)
    tags=[e.tag.split('}')[-1] for e in doc.iter()]
    ids=[e.get('id') for e in doc.iter() if e.get('id')]
    assert len(ids)==len(set(ids)),path.name
    assert tags.count('text')>=35 and tags.count('path')>=25 and tags.count('rect')>=80
    assert not {'script','foreignObject'}.intersection(tags)
    print(path.name,'editable text',tags.count('text'),'paths',tags.count('path'))
for n,name in [(1,'cover'),(2,'logo'),(3,'type'),(14,'spec')]:
    shutil.copyfile(out/f'page-{n:02}.png',design/'screens'/f'{n:02}-{name}.png')
for name,stem in [('04-studio','preview'),('07-transcript','transcript')]:
    shutil.copyfile(design/'screens'/(name+'.png'),base/'docs'/('ez-subtitle-'+stem+'.png'))
if shutil.which('pdftoppm'):
    subprocess.run(['pdftoppm','-scale-to','780','-png',str(file),str(out/'proof')],check=True)
print(file, file.stat().st_size)
