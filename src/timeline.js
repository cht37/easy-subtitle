'use strict';
const scrollArea=$('#scrollArea'),strip=$('#strip'),ruler=$('#ruler'),tlBody=$('#timelineBody');
let pixels=1,stripWidth=1,waveRAF=0,drag=null;
function timelineHeader(){
  $('#timelineTools').innerHTML=`<div class="history-tools">${tool('undo-2','undo','撤销  Ctrl Z')}${tool('redo-2','redo','重做  Ctrl Y')}${tool('trash-2','delete','删除本句  Delete')}</div>
    <div class="bar-sep"></div>${tool('magnet','snap','吸附到边界')}${tool('repeat-1','loop','循环本句  L')}${tool('clock','offset','批量调整时间')}
    ${tool('headphones','listen','回听本句  R')}${tool('pencil','edit','编辑本句  Enter')}`;
  const group=document.createElement('div');
  group.id='zoomTools';group.className='zoom-controls';
  group.innerHTML=`${tool('minus','zoomOut','缩小时间线','',14)}<input type="range" min="0" max="100" value="0" step="1" class="slider" id="zoomSlider" aria-label="缩放时间线">${tool('plus','zoomIn','放大时间线','',14)}${tool('scan','fit','适配全部字幕','',15)}`;
  $('#timelineTools').append(group);
}
function labelsForTracks(){
  const separate=state.prefs.dualTracks;
  const time=$('#timeline');
  time.classList.toggle('parallel',separate);
  const name=separate?'合并显示双语轨道':'分开显示原文和译文';
  const film=hasMedia()&&state.p.kind!=='audio';
  time.classList.toggle('no-film',!film);
  $('#tracks').innerHTML=`<button class="track-ruler" aria-pressed="${!!separate}" data-act="tracksMode" aria-label="${name}" data-tip="${name}">${icon('list-video',16)}</button>
    <button data-act="viewMenu" data-tip="选择画面字幕" aria-label="选择画面字幕">${icon('subline',17)}<span>${separate?'译文':'字幕'}</span></button>
    ${separate?`<div>${icon('text',16)}<span>原文</span></div>`:''}
    ${film?`<div>${icon('strip',16)}<span>画面</span></div>`:''}
    <button data-act="mute" data-tip="切换静音" aria-label="切换静音">${icon(media.muted?'volume-x':'audio-lines',17)}<span>音频</span></button>`;
}
function initialZoom(){
  const seconds=fullDuration();
  return isSample()?settingsDefault.zoom:Math.max(1,seconds/24);
}
function maxZoom(){return Math.max(4,fullDuration()*230/Math.max(scrollArea.clientWidth,200));}
function updateToolStates(){
  updateStatusBar();
  const h=historyFor(),c=current(),i=indexOfCue(c);
  const map={undo:!h.undo.length,redo:!h.redo.length,merge:!c||c.locked||c.pending||!rows()[i+1]||rows()[i+1].pending||rows()[i+1].locked,split:!c||c.locked||c.pending||c.to-c.from<.28,delete:!c||c.pending||c.locked,offset:!rows().length,zoomOut:state.prefs.zoom<=1.001,zoomIn:state.prefs.zoom>=maxZoom()-.001};
  map.listen=!c||c.pending;map.edit=map.timing=!c||c.pending||c.locked;
  for(const [a,off] of Object.entries(map))for(const n of $$(':is(#timelineTools,#editBar,#zoomTools) [data-act="'+a+'"]'))n.disabled=!!off;
  for(const a of ['snap','loop']){
    const n=$('#timelineTools [data-act="'+a+'"]');n.setAttribute('aria-pressed',state.prefs[a]?'true':'false');
  }
  const slider=$('#zoomSlider');
  slider.value=Math.log(state.prefs.zoom)/Math.log(maxZoom())*100;
  slider.style.setProperty('--pct',slider.value+'%');
}
function renderTimeline(){
  if(!state.p)return;
  const d=fullDuration();
  if(!$('#zoomSlider'))timelineHeader();
  labelsForTracks();
  const w=scrollArea.clientWidth||800;
  state.prefs.zoom=clamp(state.prefs.zoom,1,maxZoom());
  stripWidth=Math.min(6000000,Math.floor(w*state.prefs.zoom));
  pixels=stripWidth/d;strip.style.width=stripWidth+'px';
  const ticks=[.1,.2,.5,1,2,5,10,15,30,60,120,300,600,1200,1800,3600,7200,14400,28800];
  const step=ticks.find(t=>pixels*t>=72)||Math.ceil(d/5);
  let html='';
  for(let i=0;i<d&&i/step<16000;i+=step){
    const pct=round(i*pixels);
    if(pct>stripWidth-30)break;
    html+=`<span style="left:${pct}px">${stamp(i,true,step<1?1:0)}</span>`;
  }
  ruler.style.setProperty('--tick',pixels*step/(step===1||step===5?5:10)+'px');
  ruler.innerHTML=html;
  const data=rows();
  const tracks=(state.prefs.dualTracks?['target','source']:['target']).map((part,index)=>{
    const blocks=data.map((c,i)=>{
      const issue=problem(c);
      const content=state.prefs.dualTracks?c[part]:(state.p.style.layout==='source'?c.source||c.target:c.target||c.source);
      const word=c.pending?'待识别':content||(part==='target'?'尚无译文':'空白字幕');
      return `<div data-cue="${c.id}" class="block${c.id===state.selected?' active':''}${c.pending?' pending':''}${!content?' no-text':''}${c.locked?' locked':''}" style="left:${c.from*pixels}px;width:${Math.max(1,(c.to-c.from)*pixels-2)}px" title="${esc(word)}${c.pending||c.locked?'':' · 拖动移位，双击编辑'}">
        <span class="segment-text">${!index&&issue?'<b></b>':''}${esc(word)}</span>${!c.locked&&!c.pending?'<em data-edge="from"></em><em data-edge="to"></em>':''}</div>`;
    }).join('');
    return `<div class="lane ${part}">${blocks}</div>`;
  });
  $('#segments').innerHTML=tracks.join('');
  updateToolStates();movePlayhead();drawWave();drawFilm();updateFilmSelection();showJob();
}
function drawWave(){
  cancelAnimationFrame(waveRAF);waveRAF=requestAnimationFrame(()=>{
    const cv=$('#waveCanvas'),zone=$('#wave'),width=scrollArea.clientWidth,height=zone.clientHeight;
    if(!width||!height)return;
    const density=Math.min(devicePixelRatio||1,2),ofs=scrollArea.scrollLeft;
    cv.width=width*density;cv.height=height*density;cv.style.width=width+'px';cv.style.height=height+'px';cv.style.left=ofs+'px';
    const ctx=cv.getContext('2d');ctx.scale(density,density);
    const pk=state.peaks;
    if(!pk?.length){
      ctx.fillStyle='#879099';ctx.font='12px system-ui';ctx.fillText(hasMedia()?'波形预览不可用，仍可回听调时':'关联音视频后显示波形',12,height/2+4);return;
    }
    const scale=(pk.length/(pixels*(state.p.duration||fullDuration()))),spacing=2.15;
    const w=Math.min(width,(state.p.duration||fullDuration())*pixels-ofs);
    ctx.fillStyle=getComputedStyle(zone).getPropertyValue('--wave-ink').trim();
    for(let x=-(ofs%spacing);x<w;x+=spacing){
      const from=Math.floor((x+ofs)*scale),to=Math.min(pk.length,Math.max(from+1,Math.ceil((x+ofs+spacing)*scale)));
      let peak=0;
      for(let i=from;i<to;i++)peak=Math.max(peak,pk[i]||0);
      const h=Math.max(1.1,(height-7)*peak/255);
      ctx.fillRect(x,(height-h)/2,1.35,h);
    }
  });
}
function movePlayhead(){
  const playhead=$('#playhead'),x=clamp(state.p.at*pixels,0,stripWidth-1);
  $('#locatePlayhead').hidden=!timelineScroll.manual;
  playhead.style.transform='translateX('+x+'px)';
  const tag=$('span',playhead);
  tag.textContent=stamp(state.p.at,true,2);
  const mid=x-scrollArea.scrollLeft;
  tag.hidden=mid<0||mid>=scrollArea.clientWidth;
  tag.style.left=clamp(mid,38,scrollArea.clientWidth-38)-mid+'px';
}
function ensurePlayhead(center=false){
  if(drag||!pixels||timelineScroll.manual)return;
  const left=scrollArea.scrollLeft,x=state.p.at*pixels,w=scrollArea.clientWidth;
  if(center||x<left||x>left+w-8)timelineScroll.move(scrollArea,clamp(x-w*(center?.44:.18),0,Math.max(0,stripWidth-w)));
}
function setZoom(z){
  const w=scrollArea.clientWidth;
  const anchor=timelineScroll.manual?(scrollArea.scrollLeft+w/2)/pixels:state.p.at;
  const before=clamp(anchor*pixels-scrollArea.scrollLeft,0,w);
  state.prefs.zoom=clamp(z,1,maxZoom());state.p.zoom=state.prefs.zoom;renderTimeline();
  timelineScroll.move(scrollArea,anchor*pixels-before);
  if(state.prefs.zoom===1)timelineScroll.resume(scrollArea);
  ensurePlayhead();movePlayhead();scheduleSave();
}
function segmentPosition(e){return round(clamp((e.clientX-strip.getBoundingClientRect().left)/pixels,0,fullDuration()));}
function onStripDown(e){
  if(e.button!==0)return;
  hideTip();hideScrub();
  const block=e.target.closest('.block,#filmSelection'),edge=e.target.dataset.edge;
  // A touch may be a pan. Wait for a tap before pausing and seeking.
  if(e.pointerType!=='touch'||edge||state.prefs.mode==='razor')pausePlayback();
  const c=block&&rows().find(r=>r.id===block.dataset.cue);
  const t=segmentPosition(e);
  if(!edge&&state.prefs.mode==='razor'&&atTime(t)){
    const pick=atTime(t);seek(t);return splitCue(pick);
  }
  if(c&&!c.pending&&!c.locked&&(edge||e.pointerType!=='touch')){
    e.preventDefault();selectCue(c);
    drag={edge,shift:!edge,id:c.id,from:c.from,to:c.to,startX:e.clientX,startAt:state.p.at};
    if(!edge)seek(t,false);
  }else{
    drag={scrub:true,id:c?.id,original:scrollArea.scrollLeft,x:e.clientX,wasTouch:e.pointerType==='touch'};
    if(!drag.wasTouch){seek(t,true,false,false);if(c)selectCue(c);}
  }
  (block?.classList.contains('block')?block:strip).setPointerCapture(e.pointerId);
}
function onStripMove(e){
  if(!drag)return;
  if(drag.scrub){
    if(drag.wasTouch){
      if(Math.abs(e.clientX-drag.x)>6)drag.moved=true;
      if(drag.moved)scrollArea.scrollLeft=drag.original+drag.x-e.clientX;
    }else seek(segmentPosition(e),true,false,false);
    return;
  }
  const c=rows().find(r=>r.id===drag.id);if(!c)return;
  const dx=e.clientX-drag.startX;
  if(!drag.moved&&Math.abs(dx)<(drag.shift?4:1))return;
  drag.moved=true;
  const i=indexOfCue(c),earliest=rows()[i-1]?.to??0,latest=rows()[i+1]?.from??state.p.duration;
  const isFrom=drag.edge==='from';
  // Work in deltas so the same snapping rules preserve duration when moving a whole line.
  const lo=drag.shift||isFrom?earliest-drag.from:drag.from+.1-drag.to;
  const hi=drag.shift||!isFrom?latest-drag.to:drag.to-.1-drag.from;
  if(hi<lo)return;
  let dt=clamp(dx/pixels,lo,hi);
  if(state.prefs.snap&&!e.altKey){
    const anchor=drag.shift||isFrom?drag.from:drag.to;
    const options=[lo,hi,Math.round((anchor+dt)*10)/10-anchor];
    dt=options.find(x=>x>=lo&&x<=hi&&Math.abs(x-dt)<Math.min(.16,5/pixels))??dt;
  }
  c.from=round(drag.from+(drag.shift||isFrom?dt:0));
  c.to=round(drag.to+(drag.shift||!isFrom?dt:0));
  strip.classList.toggle('shifting',drag.shift);
  for(const el of $$('.block[data-cue="'+c.id+'"]')){
    el.style.left=c.from*pixels+'px';el.style.width=Math.max(1,(c.to-c.from)*pixels-2)+'px';
  }
  updateFilmSelection();drawFilm();
  $('#flash').hidden=false;
  $('#flash').textContent=drag.shift?stamp(c.from,true)+' – '+stamp(c.to,true):(isFrom?'入点 ':'出点 ')+stamp(c[drag.edge],true);
  seek(drag.shift?clamp(segmentPosition(e),c.from,c.to-.001):isFrom?c.from:c.to-.01,false);
  drawProjection();
}
function endDrag(){
  const d=drag;drag=null;$('#flash').hidden=true;
  strip.classList.remove('shifting');
  return d;
}
function cancelStripDrag(){
  if(!drag)return;
  const d=endDrag(),c=rows().find(row=>row.id===d.id);
  if(!d.scrub&&c){
    c.from=d.from;c.to=d.to;
    seek(d.startAt,false);
  }
  refresh();
}
function onStripEnd(e){
  if(!drag)return;
  const d=endDrag();
  if(d.scrub||(d.shift&&!d.moved)){
    if(state.refreshDue)refresh();
    if(d.moved)return;
    if(d.wasTouch)pausePlayback();
    seek(segmentPosition(e),true,true);
    const c=atTime(state.p.at);
    if(c){selectCue(c);focusRow(true);}
    return;
  }
  const c=rows().find(row=>row.id===d.id);
  if(c&&(c.from!==d.from||c.to!==d.to)){
    const {from,to}=c;
    c.from=d.from;c.to=d.to;
    commit(d.shift?'移动字幕时间':'调整时间',()=>{c.from=from;c.to=to;});
  }else if(d.moved||state.refreshDue)refresh();
  focusRow(true);
}
function enableTimeline(){
  strip.addEventListener('pointerdown',onStripDown);
  strip.addEventListener('pointermove',onStripMove);
  strip.addEventListener('pointerup',onStripEnd);
  strip.addEventListener('pointercancel',cancelStripDrag);
  window.addEventListener('blur',cancelStripDrag);
  strip.addEventListener('contextmenu',e=>{
    const c=atTime(segmentPosition(e));
    if(!c||c.pending)return;
    e.preventDefault();hideScrub();pausePlayback();selectCue(c);seek(segmentPosition(e),false);
    const anchor=$('.block.active')||strip;
    cueMenu(anchor,c);
    pop.style.left=clamp(e.clientX,8,innerWidth-pop.offsetWidth-8)+'px';
    pop.style.top=clamp(e.clientY-pop.offsetHeight-5,8,innerHeight-pop.offsetHeight-8)+'px';
  });
  scrollArea.addEventListener('scroll',()=>{timelineScroll.observe(scrollArea);drawWave();drawFilm();movePlayhead();hideScrub();},{passive:true});
  strip.addEventListener('pointermove',scrubPreview);strip.addEventListener('pointerleave',hideScrub);
  scrollArea.addEventListener('wheel',e=>{
    if(e.ctrlKey||e.metaKey){e.preventDefault();setZoom(state.prefs.zoom*(e.deltaY>0?.85:1.18));}
    else if(Math.abs(e.deltaY)>Math.abs(e.deltaX)&&scrollArea.scrollWidth>scrollArea.clientWidth){e.preventDefault();scrollArea.scrollLeft+=e.deltaY;}
  },{passive:false});
  $('#zoomSlider')?.addEventListener('input',e=>setZoom(Math.pow(maxZoom(),e.target.value/100)));
  for(const side of [true,false]){
    const grip=$(side?'#resizeSide':'#resizeTime');
    grip.onpointerdown=e=>{
      if(e.button!==0)return;e.preventDefault();
      const dim=(side?$('#inspector'):$('#timeline')).getBoundingClientRect();
      const onMove=ev=>{
        const value=side?clamp(dim.width+ev.clientX-e.clientX,355,Math.min(1060,innerWidth*.53)):clamp(dim.height+e.clientY-ev.clientY,165,innerHeight*.46);
        $('#studio').style.setProperty(side?'--side':'--timeline',value+'px');rememberSize(side,value);
      };
      grip.classList.add('moving');grip.setPointerCapture(e.pointerId);
      grip.onpointermove=onMove;
      grip.onlostpointercapture=()=>{grip.onpointermove=null;grip.classList.remove('moving');};
    };
  }
}
