"""Build the flat standalone brand files and the Windows multi-size ICO from one vector master."""
from pathlib import Path
from struct import pack
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
brand = root/'design'/'brand'
brand.mkdir(parents=True,exist_ok=True)
mark = (root/'assets/mark.svg').read_text(encoding='utf-8').strip()
for file in ['mark.svg','favicon.svg']:
    (brand/file).write_bytes((root/'assets'/file).read_bytes())
inline = (root/'index.html').read_text(encoding='utf-8')
assert mark.split('>',1)[1].split('</svg>')[0] in inline, "Update #options to match the master"
sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256, 512, 1024]
inks = {'coral':'#fe5553', 'ink':'#262326', 'ivory':'#f6f3ee'}
with sync_playwright() as runner:
    browser = runner.chromium.launch(channel='chrome', headless=True)
    page = browser.new_page()
    frames = []
    for name, ink in inks.items():
        svg = mark.replace('currentColor',ink)
        (brand/('mark-'+name+'.svg')).write_text(svg+'\n',encoding='utf-8')
        page.set_content('<style>body{margin:0}svg{display:block;width:100vw;height:100vh}</style>'+svg)
        for n in (sizes if name=='coral' else [1024]):
            page.set_viewport_size({'width':n,'height':n})
            frame = page.screenshot(omit_background=True)
            if name=='coral' and n<=256: frames.append(frame)
            if n in (16,24,32,64,128,256,512,1024):
                (brand/('mark-'+name+'-'+str(n)+'.png')).write_bytes(frame)
    browser.close()
directory = pack('<HHH', 0, 1, len(frames))
offset = len(directory) + 16 * len(frames)
for size,frame in zip(sizes,frames):
    directory += pack('<4BHHII', size % 256, size % 256, 0, 0, 1, 32, len(frame), offset)
    offset += len(frame)
ico=directory+b''.join(frames)
(root/'desktop/icon.ico').write_bytes(ico)
(brand/'EZ-Subtitle.ico').write_bytes(ico)
print('Brand assets and '+str(len(frames))+' Windows icon sizes written.')
