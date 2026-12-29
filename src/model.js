'use strict';

const $ = (q, root=document) => root.querySelector(q);
const $$ = (q, root=document) => Array.from(root.querySelectorAll(q));
const clamp = (x,lo,hi) => Math.max(lo,Math.min(hi,x));
const clone = data => JSON.parse(JSON.stringify(data));
const escapeHTML = value => String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const esc=escapeHTML;
const uid = () => globalThis.crypto?.randomUUID?.() || 'id'+Date.now()+'-'+Math.random().toString(36).slice(2);
const pad = (n,len=2) => String(n).padStart(len,'0');
const round = n => Math.round(n*1000)/1000;

function stamp(t, short=false, decimals=3, separator='.') {
  const div = Math.pow(10,decimals);
  const total=Math.round(Math.max(0,Number(t)||0)*div);
  const seconds=Math.floor(total/div);
  const h=Math.floor(seconds/3600);
  const clock=(h||!short?pad(h)+':':'')+pad(Math.floor(seconds/60)%60)+':'+pad(seconds%60);
  return clock+(decimals?separator+pad(total%div,decimals):'');
}
function readTime(str) {
  const s=String(str).trim().replace(',','.');
  if(!/^(?:(?:\d+:)?\d{1,2}:)?\d+(?:\.\d{1,3})?$/.test(s))return NaN;
  const nums=s.split(':').map(Number);
  if(nums.slice(1).some(n=>n>=60))return NaN;
  return round(nums.reduce((a,b)=>a*60+b,0));
}
function icon(key, size=18) {
  if(!icons[key]) console.warn('Missing icon',key);
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class="ico i-${key}">${icons[key]||''}</svg>`;
}
function tool(key,act,label,extra='',size=18) {
  return `<button type="button" class="icon-btn" aria-label="${esc(label)}" data-tip="${esc(label)}" data-act="${act}" ${extra}>${icon(key,size)}</button>`;
}
function button(act,label,key='',style='secondary',extra='') {
  return `<button type="button" class="btn ${style}" data-act="${act}" ${extra}>${key?icon(key,16):''}${esc(label)}</button>`;
}
function menuItem(act,label,key,value,selected=false,extra='') {
  return `<button class="menu-option ${selected?'chosen':''}" data-act="${act}" data-val="${esc(value??'')}" ${extra}>${key?icon(key,16):''}<span>${esc(label)}</span>${selected?icon('check',16):''}</button>`;
}
const original=[
  [0.32,2.90,"We left the village before sunrise.","日出前，我们离开了村庄。"],
  [3.28,6.40,"The road followed the southern coast of Iceland.","公路沿着冰岛南海岸延伸。"],
  [6.82,9.84,"Out here, the wind was our only guide.","在这里，风是我们唯一的向导。"],
  [10.16,12.95,"We heard the ocean before we saw it.","还没看见海，就先听见了海浪声。"],
  [13.38,16.65,"Far below us, the sand was almost black.","脚下的沙滩，几乎是黑色的。"],
  [17.02,20.65,"Each wave left a thin white line on the shore.","每道浪都在岸边留下一条白线。"],
  [20.98,23.37,"For a moment, the rain stopped.","雨停了一会儿。"],
  [23.85,26.99,"Light spilled over the edge of the cliffs.","阳光从悬崖边缘倾泻而下。"],
  [27.35,30.63,"I reached for my camera, then changed my mind.","我伸手去拿相机，又改变了主意。"],
  [31.1,33.99,"Some things are better remembered.","有些画面，留在记忆里更好。"],
  [34.48,37.57,"We stood there until the light was gone.","我们站在那里，直到最后一缕光消失。"]
];
const defaults={font:32,color:'#ffffff',position:7,shadow:2,background:0,bold:true,face:'sans',layout:'dual',ratio:'auto'};
const settingsDefault={follow:true,autoplay:false,snap:true,rate:1,volume:0.8,loop:false,zoom:1.96,theme:'dark',dualTracks:false,roomy:false,precision:false,grid:'thirds',guides:true,mode:'select'};
const views={dual:'双语 · 译文在上',reverse:'双语 · 原文在上',source:'仅原文',target:'仅译文',off:'隐藏字幕'};
const projectKey='ez-subtitle.studio.4';
function cue(from,to,source='',target='') {
  return {id:uid(),from:round(from),to:round(to),source,target,issue:null,locked:false,done:false};
}
function sampleCues(progressive=false,reel='color') {
  const book=reel==='color'?colorOriginal:original;
  return book.map(([a,b,en,zh],i)=>{
    const c={...cue(a,b,en,zh),ref:i,pending:progressive&&i>0};
    if(i===1){ c.target="公路沿着冰岛南岸延伸。";c.issue={type:'术语',hit:'冰岛南岸',proposal:zh,reason:'项目术语表将 “southern coast of Iceland” 译为「冰岛南海岸」。'}; }
    if(i===5){ c.target="每一道拍打岸边的海浪都在沙滩上留下了一条细细的白线。";c.issue={type:'行长',hit:'每一道拍打岸边的海浪',proposal:zh,reason:'这一句有 26 个字，缩短后更容易在画面中读完。'}; }
    if(i===8){ c.target="";c.issue={type:'缺译',hit:'',proposal:zh,reason:'此句尚无中文字幕。只补译这一句，其他内容保持不变。'}; }
    if(reel==='color'){
      if(i===1){c.target='我们把橙色背景纸钉在工作室的墙上。';c.issue={type:'术语',hit:'工作室',proposal:zh,reason:'这里的 studio 指拍摄场地，译成「影棚」更准确。'};}
      if(i===5){c.target='接着，那道影子便开始慢慢地掠过她的脸庞。';c.issue={type:'行长',hit:'便开始慢慢地',proposal:zh,reason:'这句在画面上停留不到四秒，可以精简重复的词。'};}
    }
    return c;
  });
}
function project(name,kind,rows,duration) {
  return {id:uid(),name,kind,rows,duration:round(duration),at:0,style:clone(defaults),pausedJob:false,updated:Date.now()};
}
function example(progressive=false,reel='color') {
  const name=reel==='color'?'光影练习':'冰岛南岸';
  const p=project(name+(progressive?' · 出稿演示':reel==='color'?' · 风的形状':' · 旅行手记'),'sample',sampleCues(progressive,reel),38);
  p.at=progressive?0.32:8.12;
  p.reel=reel;
  p.mediaName=name+'.mp4';
  p.wantTranslation=true;
  p.isReplay=progressive;
  return p;
}
function problem(c,p=state.p) {
  if(!c||c.pending)return null;
  const i=p.rows.indexOf(c),prev=p.rows[i-1];
  if(c.from>=c.to||c.from<0)return {type:'时间',reason:'检查起止时间，结束时间应晚于开始时间。'};
  if(prev&&c.from<prev.to)return {type:'重叠',reason:'本句与上一句重叠 '+Math.round((prev.to-c.from)*1000)+' 毫秒，请调整边界。'};
  if(!c.source.trim()&&!c.target.trim())return {type:'空白',reason:'这条字幕没有文字，可补充内容或删除。'};
  if(c.done)return null;
  if(c.issue)return c.issue;
  if(c.stale)return {type:'待复核',reason:'原文已修改，请核对现有译文是否仍然准确。'};
  if(c.to-c.from<.65)return {type:'时长',reason:'显示时间不到 0.65 秒，建议回听并调整。'};
  if(Math.max(c.target.length,c.source.length)>70||c.target.length>24)return {type:'行长',reason:'字幕较长，建议回听并在语义停顿处拆分。'};
  if(c.source.trim()&&!c.target.trim()&&p.wantTranslation)return {type:'缺译',reason:'缺少译文，可手动录入或匹配翻译表。'};
  return null;
}
function splitLines(source) {
  const lines=source.trim().split(/\r?\n/);
  if(lines.length>=2){
    const cjk=s=>/[\u3400-\u9fff]/.test(s);
    if(cjk(lines[0])&&!cjk(lines[1])&&/[a-z]/i.test(lines[1]))return [lines.slice(1).join('\n'),lines[0]];
    if(!cjk(lines[0])&&cjk(lines[1])&&/[a-z]/i.test(lines[0]))return [lines[0],lines.slice(1).join('\n')];
  }
  return [source.trim(),''];
}
function parseFile(raw,name){
  const rows=[];
  const txt=raw.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
  const add=(a,b,s)=>{
    if(!Number.isFinite(a)||!Number.isFinite(b)||a>=b||!s.trim())return;
    const [orig,trans]=splitLines(s);
    rows.push(cue(a,b,orig,trans));
  };
  if(/\.(ass|ssa)$/i.test(name)){
    for(const line of txt.split('\n')){
      if(!/^Dialogue:/i.test(line))continue;
      const f=line.split(',');
      add(readTime(f[1]),readTime(f[2]),f.slice(9).join(',').replace(/\{[^}]*\}/g,'').replace(/\\N/gi,'\n'));
    }
  }else{
    for(const block of txt.split(/\n[ \t]*\n+/)){
      const lines=block.split('\n'),idx=lines.findIndex(l=>l.includes('-->'));
      if(idx<0)continue;
      const pair=lines[idx].trim().split(/\s*-->\s*/);
      const text=lines.slice(idx+1).join('\n').replace(/<[^>]*>/g,'').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&');
      add(readTime(pair[0]),readTime(pair[1].split(/\s/)[0]),text);
    }
  }
  if(!rows.length)throw new Error("没有找到带有效时间码的字幕。请检查文件内容和编码。");
  return rows.sort((a,b)=>a.from-b.from);
}
function linesFor(c,layout) {
  if(!c||c.pending||layout==='off')return [];
  const src=c.source.trim(),zh=c.target.trim();
  if(layout==='target')return [zh].filter(Boolean);
  if(layout==='source')return [src].filter(Boolean);
  return (layout==='reverse'?[src,zh]:[zh,src]).filter(Boolean);
}
function encodeRows(rows,format,layout,style=defaults,offset=0) {
  const valid=rows.filter(c=>!c.pending&&linesFor(c,layout).length);
  const assTime=v=>stamp(v,false,2).replace(/^0(?=\d:)/,'');
  const time=v=>stamp(v-offset,false,3,format==='srt'?',':'.');
  let head='';
  if(format==='vtt')head='WEBVTT\n\n';
  if(format==='ass'){
    const color=style.color.slice(1).match(/../g).reverse().join('').toUpperCase();
    const font=style.face==='serif'?'SimSun':'Microsoft YaHei';
    head=`[Script Info]
ScriptType: v4.00+
PlayResX: 1280
PlayResY: 720
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: EZ,${font},${Math.round(style.font*1.25)},&H00${color},&H00FFFFFF,&H00000000,&H80000000,${style.bold?-1:0},0,0,0,100,100,0,0,${style.background?3:1},${style.shadow},0,2,40,40,${Math.round(style.position*7.2)},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
  }
  return head+valid.map((c,i)=>{
    let text=linesFor(c,layout).join('\n');
    if(format==='txt')return text;
    if(format==='ass')return `Dialogue: 0,${assTime(c.from-offset)},${assTime(c.to-offset)},EZ,,0,0,${c.position?Math.round(c.position*7.2):0},,${text.replace(/[{}]/g,'').replace(/\n/g,'\\N')}`;
    if(format==='vtt')text=text.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
    return `${i+1}\n${time(c.from)} --> ${time(c.to)}\n${text.replace(/-->/g,'→')}`;
  }).join(format==='ass'?'\n':'\n\n')+'\n';
}
