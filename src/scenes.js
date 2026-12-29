'use strict';

/* The offline sample has five distinct shots, captured from the bundled media. */
const contactSheet=new Image(),colorSheet=new Image();
colorSheet.src=$('#colorFilm').content;colorSheet.onload=()=>{if(state.p)drawFilm();};
const cutList=[[0,0],[3.2,1],[6.68,2],[13.24,3],[20.8,2],[27.28,4]];
let filmRequest=0,probe=null,hoverTime=0,waitingHover=false;
const thumbBox=$('#hoverShot');
contactSheet.src=$('#filmSource').content;
contactSheet.onload=()=>{if(state.p)drawFilm();};
function releaseFilm(){
  hideScrub();
  if(!probe)return;
  const old=probe;probe=null;
  old.reader.onloadeddata=null;old.reader.onseeked=null;old.reader.onerror=null;
  old.reader.removeAttribute('src');old.reader.load();
}
function makeProbe(){
  const url=videoSource(),reader=document.createElement('video');
  const bucket={url,reader,cache:new Map(),queue:[],busy:null,failed:false};
  reader.muted=true;reader.playsInline=true;reader.preload='metadata';
  reader.onloadeddata=()=>readNextFrame(bucket);
  reader.onerror=()=>{bucket.failed=true;bucket.queue=[];};
  reader.onseeked=()=>{
    if(probe!==bucket||bucket.busy==null)return;
    const canvas=document.createElement('canvas');canvas.width=320;canvas.height=180;
    const ctx=canvas.getContext('2d');
    try{
      const r=Math.max(320/reader.videoWidth,180/reader.videoHeight);
      const w=reader.videoWidth*r,h=reader.videoHeight*r;
      ctx.drawImage(reader,(320-w)/2,(180-h)/2,w,h);
      bucket.cache.set(bucket.busy,canvas);
      if(bucket.cache.size>115)bucket.cache.delete(bucket.cache.keys().next().value);
    }catch{bucket.failed=true;}
    bucket.busy=null;
    drawFilm();
    if(waitingHover)paintHover();
    readNextFrame(bucket);
  };
  reader.src=url;
  return bucket;
}
function readNextFrame(bucket){
  if(probe!==bucket||bucket.failed||bucket.busy!=null||!bucket.queue.length||bucket.reader.readyState<1)return;
  bucket.busy=bucket.queue.shift();
  try{bucket.reader.currentTime=Math.max(.001,Math.min(bucket.reader.duration-.003,bucket.busy));}
  catch{bucket.failed=true;bucket.busy=null;}
}
function requestFrame(t,high=false){
  if(!probe||probe.url!==videoSource()){
    releaseFilm();probe=makeProbe();
  }
  const key=Math.max(0,Math.round(t*(high?5:2))/(high?5:2));
  const thumb=probe.cache.get(key);
  if(thumb)return thumb;
  if(key!==probe.busy&&!probe.queue.includes(key)&&!probe.failed){
    if(high)probe.queue.unshift(key);else probe.queue.push(key);
    readNextFrame(probe);
  }
  return null;
}
function paintShot(ctx,t,x,y,w,h,high=false){
  if(!hasMedia()||state.p.kind==='audio'||t>state.p.duration)return false;
  let src,offset=0;
  if(isSample()){
    src=colorReel()?colorSheet:contactSheet;
    if(!src.complete||!src.naturalWidth)return false;
    offset=shotIndex(t)*320;
  }else src=requestFrame(t,high);
  if(!src)return false;
  const r=Math.min(320/w,180/h);
  ctx.drawImage(src,offset+(320-w*r)/2,(180-h*r)/2,w*r,h*r,x,y,w,h);
  return true;
}
function shotIndex(t){
  let shot=0;
  for(const [at,idx] of (colorReel()?colorCuts:cutList))if(at<=t)shot=idx;
  return shot;
}
function thumbStyle(c){
  if(!hasMedia()||state.p.kind==='audio')return '';
  if(isSample())return 'background-position:'+shotIndex((c.from+c.to)/2)*25+'% 50%';
  return '';
}
function paintCueImages(){
  if(isSample()||!hasMedia()||state.p.kind==='audio'||studio.classList.contains('collapsed'))return;
  const list=$('#rowList');if(!list)return;
  const bounds=list.getBoundingClientRect();
  for(const el of $$('.mini-frame',list)){
    const box=el.getBoundingClientRect();
    if(box.bottom<bounds.top-70)continue;
    if(box.top>bounds.bottom+70)break;
    const c=lookupCue(el);if(!c)continue;
    if($('canvas',el))continue;
    const shot=requestFrame((c.from+c.to)/2);
    if(shot){
      const cv=document.createElement('canvas');cv.width=160;cv.height=90;cv.getContext('2d').drawImage(shot,0,0,160,90);
      el.prepend(cv);
    }
  }
}
function updateFilmSelection(){
  const node=$('#filmSelection'),c=current();
  node.hidden=!c;
  if(!c)return;
  const width=Math.max(2,(c.to-c.from)*pixels-1);
  node.dataset.cue=c.id;
  node.style.left=c.from*pixels+'px';node.style.width=width+'px';
  if(!drag?.edge)node.innerHTML=c.locked||c.pending?'':'<em data-edge="from"></em><em data-edge="to"></em>';
}
function drawFilm(){
  cancelAnimationFrame(filmRequest);
  filmRequest=requestAnimationFrame(()=>{
    paintCueImages();
    const film=$('#film'),cv=$('#filmCanvas'),w=scrollArea.clientWidth,h=film.clientHeight;
    if(!w||!h||!hasMedia()||state.p.kind==='audio')return;
    const d=Math.min(devicePixelRatio||1,2),offset=scrollArea.scrollLeft;
    cv.width=w*d;cv.height=h*d;cv.style.cssText=`width:${w}px;height:${h}px;left:${offset}px`;
    const ctx=cv.getContext('2d');ctx.scale(d,d);
    const drawClip=(left,right,active=false,loose=false)=>{
      const x0=left*pixels-offset+1,x1=right*pixels-offset-1;
      if(x1<0||x0>w||x1<=x0)return;
      const span=Math.max(1,x1-x0),inner=active?Math.min(8,span/5):2;
      const width=Math.max(1,span-2*inner),height=h-6;
      ctx.save();ctx.beginPath();ctx.roundRect(x0+inner,3,width,height,Math.min(7,width/2));ctx.clip();
      ctx.globalAlpha=active?1:loose?.45:.91;
      const tiles=clamp(Math.round(width/(height*1.65)),1,200000),tw=width/tiles;
      const start=clamp(Math.floor((-x0-inner)/tw),0,tiles-1);
      for(let i=start;i<tiles&&x0+i*tw<=w;i++){
        const x=x0+inner+i*tw,t=left+(i+.5)*(right-left)/tiles;
        if(!paintShot(ctx,t,x,3,tw+.5,height))continue;
        ctx.fillStyle='#19131340';ctx.fillRect(x,3,1,height);
      }
      ctx.restore();
    };
    let prev=0;
    const data=rows(),tail=state.p.duration;
    for(const c of data){
      if(c.from-prev>1.25)drawClip(prev,Math.min(c.from,tail),false,true);
      if(c.from*pixels-offset>w||c.from>=tail)return;
      drawClip(c.from,Math.min(state.p.duration,c.to),c.id===state.selected);
      prev=Math.max(prev,c.to);
    }
    if(tail-prev>1.25||!data.length)drawClip(prev,tail,false,!!data.length);
  });
}
function hideScrub(){
  $('#hoverLine').hidden=true;thumbBox.hidden=true;waitingHover=false;
}
function paintHover(){
  const cv=$('canvas',thumbBox);
  const drawn=paintShot(cv.getContext('2d'),hoverTime,0,0,320,180,true);
  cv.hidden=!drawn;
  $('span',thumbBox).textContent=stamp(hoverTime,true,2);
  const x=hoverTime*pixels+strip.getBoundingClientRect().left;
  thumbBox.style.left=clamp(x,88,innerWidth-88)+'px';
  thumbBox.style.bottom=(innerHeight-tlBody.getBoundingClientRect().top+7)+'px';
  thumbBox.hidden=false;
}
function scrubPreview(e){
  if(drag||e.pointerType==='touch'||!pop.hidden||!e.target.closest('#film,#ruler')){hideScrub();return;}
  const line=$('#hoverLine');hoverTime=segmentPosition(e);waitingHover=true;
  line.hidden=false;line.style.transform='translateX('+hoverTime*pixels+'px)';
  paintHover();
}

const aspectRatios={auto:'原始',wide:'16:9',vertical:'9:16',square:'1:1'};
function setAppearance(){
  const dark=state.prefs.theme==='dark';
  document.documentElement.dataset.theme=dark?'dark':'light';
  if(state.p)drawWave();
}
function layoutControl(){
  const focused=$('#studio').classList.contains('focused');
  $('#focusButton').innerHTML=icon(focused?'panel-top':'panel-bottom',17);
  $('#focusButton').dataset.tip=(focused?'展开':'隐藏')+'时间线  T';
  $('#focusButton').setAttribute('aria-label',$('#focusButton').dataset.tip);
  $('#ratioButton span').textContent=aspectRatios[state.p.style.ratio];
}
function focusMode(){
  $('#studio').classList.toggle('focused');
  layoutControl();hideScrub();
  requestAnimationFrame(()=>{fitFrame();renderTimeline();ensurePlayhead(true);focusRow(true);});
}
function workflowMenu(el){
  openPop(el,'<div class="menu-caption">EZ Subtitle</div>'+menuItem('command','搜索命令或字幕','search')+menuItem('projects','我的项目','folder')+menuItem('demo','从头体验','circle-play')+
   '<hr>'+menuItem('search','查找和替换','replace')+menuItem('offset','批量调整时间','clock')+menuItem('attachCaptions','导入字幕','file-text')+
   '<hr>'+menuItem('settings','偏好设置','settings-2')+menuItem('shortcuts','键盘快捷键','keyboard')+menuItem('guide','工作流指南','circle-help'));
}
function filterMenu(el){
  openPop(el,[['all','全部字幕',rows().length,'subline'],['review','待校对',issues().length,'list-checks'],['locked','已锁定',rows().filter(c=>c.locked).length,'lock']].map(
    ([v,label,n,key])=>menuItem('filter',label+'  '+n,key,v,state.filter===v)).join(''));
}
function ratioMenu(el){
  openPop(el,Object.entries(aspectRatios).map(([key,name],idx)=>menuItem('ratio',name,['scan','rectangle-horizontal','rectangle-vertical','square'][idx],key,state.p.style.ratio===key)).join(''));
}
