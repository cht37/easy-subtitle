"""Create local handoff archives without test fixtures or machine-specific metadata."""
from pathlib import Path
import zipfile, sys

root=Path(__file__).resolve().parents[1]
design=root/'design'
brand=design/'brand'
sys.stdout.reconfigure(encoding='utf-8')

def package(name,items,note):
    path=root/('EZ-Subtitle-'+name+'.zip')
    with zipfile.ZipFile(path,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=6) as z:
        z.writestr('README.txt',note.encode('utf-8-sig'))
        for src,target in sorted(items): z.write(src,target)
    with zipfile.ZipFile(path) as z:
        assert not z.testzip()
        assert len(set(z.namelist()))==len(z.namelist())
    print(path.name,path.stat().st_size)

logo=[(f,f.name) for f in brand.iterdir() if f.suffix in ('.svg','.ico','.png')]
package('Logo',logo,'''EZ Subtitle
mark-coral.svg 是珊瑚红主标。mark-ink.svg 用于浅底，mark-ivory.svg 用于深底。
三个版本均不包含字母。PNG 为透明底。EZ-Subtitle.ico 内含 16 至 256 像素的 10 个尺寸。
mark.svg 使用 currentColor，可内联到页面中随文字颜色变化。favicon.svg 可直接用于浏览器。
''')
files=[(f,f.relative_to(root).as_posix()) for f in design.rglob('*') if f.is_file() and f.suffix in ('.html','.css','.js','.svg','.png','.pdf','.ico','.md')]
for f in sorted((root/'assets').iterdir()):
    if f.name in ('type.css','color.jpg','LUCIDE-LICENSE.txt') or f.name.endswith(('.woff2','-OFL.txt')):
        files.append((f,'assets/'+f.name))
files.append((root/'EZ-Subtitle-PC.html','index.html'))
files.append((root/'docs/ez-subtitle-tour.mp4','ez-subtitle-tour.mp4'))
package('Design',files,'''EZ Subtitle  /  桌面设计稿
解压整个文件夹后打开 design/index.html，使用左右方向键翻页。也可直接打开 design/EZ-Subtitle-Design.pdf。
design/brand/ 为独立标志和 Windows 图标，design/source/ 为 10 个可编辑 SVG 文件。
design/screens/ 包含对应的 PNG。assets/ 提供页面字体与第三方许可。
双击根目录的 index.html 体验离线原型，或播放 ez-subtitle-tour.mp4 观看演示。
样片自动识别和翻译使用预置内容。外部素材支持本地播放、手工编辑和字幕文件导出。
''')
