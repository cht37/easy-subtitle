/** Create a portable offline HTML copy without a bundler or a server. */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const text = path => readFileSync(resolve(root, path), 'utf8');
const url = (file, type) => 'data:' + type + ';base64,' + readFileSync(resolve(root, file)).toString('base64');
const video = url('assets/iceland.mp4', 'video/mp4');
const reel = url('assets/color.mp4', 'video/mp4');
const warmPoster = url('assets/color.jpg', 'image/jpeg');
const frames = url('assets/frames.webp', 'image/webp');
const warmFrames = url('assets/color-frames.webp', 'image/webp');
const poster = url('assets/poster.jpg', 'image/jpeg');
const fonts=['geist','geist-mono','noto-sans-sc'];
const licenses = ['assets/LUCIDE-LICENSE.txt',...fonts.map(face=>'assets/'+face+'-OFL.txt')].map(text).join('\n\n');
let html = text('index.html')
  .replace('src="assets/color.mp4"', ()=>'src="'+reel+'"')
  .replace('poster="assets/color.jpg"', ()=>'poster="'+warmPoster+'"')
  .replace('data-ice-src="assets/iceland.mp4"', ()=>'data-ice-src="'+video+'"')
  .replace('poster="assets/poster.jpg"', ()=>'poster="'+poster+'"')
  .replace('content="assets/frames.webp"', ()=>'content="'+frames+'"')
  .replace('content="assets/color-frames.webp"', ()=>'content="'+warmFrames+'"')
  .replace('href="assets/favicon.svg"', ()=>'href="'+url('assets/favicon.svg','image/svg+xml')+'"')
  .replace(/<link rel="stylesheet" href="([^"]+)">/g, (_, file) =>
    '<style>\n' + text(file).replaceAll('../assets/poster.jpg', () => poster)
      .replaceAll('../assets/color.jpg', () => warmPoster)
      .replaceAll('../assets/frames.webp', () => frames)
      .replaceAll('../assets/color-frames.webp', () => warmFrames)
      .replace(/url\("([\w-]+\.woff2)"\)/g,(_,font)=>'url("'+url('assets/'+font,'font/woff2')+'")')+'\n</style>')
  .replace(/<script src="([^"]+)"><\/script>/g, (_, file) =>
    '<script>\n' + text(file).replace(/<\/script/gi,'<\\/script') + '\n</script>')
  .replace('</body>', () => '<!--\n'+ licenses.replaceAll('-->', '-- >') + '\n-->\n</body>');
if (/<script src=|<link rel="stylesheet"|(?:src|poster|href|content)="assets\/|url\("\.\.\/assets\//.test(html)) {
  throw new Error('A runtime dependency remains.');
}
for (const file of ['EZ-Subtitle-PC.html','EZ-Subtitle.html']) writeFileSync(resolve(root,file), html, 'utf8');
console.log('EZ-Subtitle-PC.html  ' + (Buffer.byteLength(html)/1024/1024).toFixed(2) + ' MiB');
