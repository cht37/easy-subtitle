'use strict';

const media=$('#media'), screenFrame=$('#frame'), panel=$('#panel'), modal=$('#modal'), pop=$('#popover');
const sampleSrc=media.getAttribute('src'),samplePoster=media.getAttribute('poster');
const sources=new Map(), historyMap=new Map(), peaksMap=new Map();
const state={p:null,projects:[],prefs:clone(settingsDefault),tab:'captions',filter:'all',query:'',search:false,
  playing:false,selected:null,endAt:0,jobPriority:null,dialog:null,full:false,peaks:null,focus:null};
let saveTimer, statusTimer, toastTimer, cleanTimer, mediaSerial=0, jobTimer, frameTimer;
let lastUpdate=performance.now(), lastStored=0;
const isSample=()=>state.p.kind==='sample';
const usesSampleText=()=>isSample()&&rows().some(c=>Number.isInteger(c.ref));
const hasMedia=()=>isSample()||sources.has(state.p.id);
const colorReel=()=>isSample()&&state.p.reel==='color';
const captionBook=()=>colorReel()?colorOriginal:original;
const videoSource=()=>isSample()?(colorReel()?sampleSrc:media.dataset.iceSrc):sources.get(state.p.id);
const rows=()=>state.p.rows;
const current=()=>rows().find(c=>c.id===state.selected);
const indexOfCue=c=>rows().indexOf(c);
const atTime=t=>rows().find(c=>c.from<=t&&t<c.to);
const visibleRows=()=>rows().filter(c=>!c.pending);
const pendingCount=()=>rows().filter(c=>c.pending).length;
const issues=()=>rows().filter(c=>problem(c));
const fullDuration=()=>Math.max(.5,state.p.duration,state.maxCueEnd||0);
const clockDuration=()=>hasMedia()&&Number.isFinite(media.duration)?media.duration:fullDuration();

// Scroll events also fire for our own moves. Remember the browser's actual
// (rounded or clamped) position so only a user scroll suspends that view.
function playbackScroll(axis){
  let expected=0;
  return {
    manual:false,
    observe(el){
      const actual=el[axis];
      if(this.manual||actual===expected)return;
      // Resizing can shorten a scroll range and push the view back to its end.
      const end=axis==='scrollLeft'?el.scrollWidth-el.clientWidth:el.scrollHeight-el.clientHeight;
      if(expected>end&&Math.abs(actual-end)<1)expected=actual;
      else this.manual=true;
    },
    move(el,value){el[axis]=value;expected=el[axis];},
    resume(el){expected=el?.[axis]??0;this.manual=false;}
  };
}
const timelineScroll=playbackScroll('scrollLeft'),transcriptScroll=playbackScroll('scrollTop');
function resumeFollow(){
  timelineScroll.resume(scrollArea);
  transcriptScroll.resume($('#rowList'));
}

function toast(message,kind='check',life=2600){
  const t=$('#toasts');
  clearTimeout(toastTimer);
  t.innerHTML=icon(kind,17)+'<span>'+esc(message)+'</span>';
  t.className='visible';
  toastTimer=setTimeout(()=>t.className='',life);
}
function status(s,key='hard-drive'){
  $('#saveState').innerHTML=icon(key,15)+esc(s);
}
function persist(){
  clearTimeout(saveTimer);
  if(drag?.edge||drag?.shift)return false;
  try{
    localStorage.setItem(projectKey,JSON.stringify({active:state.p.id,projects:state.projects,prefs:state.prefs}));
    status('已保存','check');
    return true;
  }catch(e){
    status('未能保存','circle-alert');
    if(!state.saveWarn){state.saveWarn=true;toast('本机存储不可用或已满，请及时导出字幕。','triangle-alert',5500);}
    return false;
  }
}
function scheduleSave(){
  state.p.updated=Date.now();clearTimeout(saveTimer);
  status('保存中','hard-drive');
  saveTimer=setTimeout(persist,450);
}
function loadProjects(){
  let saved;
  try{saved=JSON.parse(localStorage.getItem(projectKey)||'null');}catch{}
  if(saved?.projects?.length&&saved.projects.every(p=>Array.isArray(p.rows)&&p.id&&p.style)){
    state.projects=saved.projects;
    state.prefs={...settingsDefault,...saved.prefs};
    return state.projects.find(p=>p.id===saved.active)||state.projects[0];
  }
  state.projects=[example(),example(false,'ice')];
  return state.projects[0];
}
function historyFor(){
  if(!historyMap.has(state.p.id))historyMap.set(state.p.id,{undo:[],redo:[]});
  return historyMap.get(state.p.id);
}
function checkpoint(label){
  const h=historyFor();
  h.undo.push({label,data:clone(state.p),id:state.selected});
  if(h.undo.length>Math.max(2,Math.min(55,Math.floor(25000/(rows().length||1)))))h.undo.shift();
  h.redo.length=0;
}
function restoreHistory(dir){
  const list=historyFor(),record=list[dir].pop();
  if(!record)return;
  list[dir==='undo'?'redo':'undo'].push({label:record.label,data:clone(state.p),id:state.selected});
  const still=state.p.at;
  const done=new Set(visibleRows().map(c=>c.id));
  const keep={pausedJob:state.p.pausedJob,at:still,zoom:state.p.zoom};
  delete state.p.wantTranslation;
  Object.assign(state.p,record.data,keep);
  for(const c of rows())if(done.has(c.id))c.pending=false;
  state.selected=record.id;
  if(!current())state.selected=atTime(still)?.id||rows()[0]?.id;
  if(current()&&!(still>=current().from&&still<current().to))seek(current().from+.005,false);
  refresh();scheduleSave();toast((dir==='undo'?'已撤销':'已重做')+record.label);
}
function commit(label,change){
  checkpoint(label);change();scheduleSave();refresh();
}
function activate(p,mode='captions'){
  pausePlayback();closePop();releaseFilm();clearTimeout(jobTimer);
  if(state.p)persist();
  if(!state.projects.includes(p))state.projects.unshift(p);
  state.p=p;state.tab=mode;state.filter='all';state.search=false;state.query='';state.replacement='';state.jobPriority=null;
  state.maxCueEnd=captionLength(rows());
  state.prefs.zoom=p.zoom??initialZoom();
  state.refreshDue=false;
  resumeFollow();state.selected=atTime(p.at)?.id||p.rows[0]?.id||null;
  state.peaks=isSample()?(colorReel()?colorPeaks:samplePeaks):peaksMap.get(p.id);
  p.updated=Date.now();
  const serial=++mediaSerial;
  media.hidden=!hasMedia()||p.kind==='audio';
  $('#backdrop').hidden=!media.hidden;
  media.poster=isSample()?(colorReel()?samplePoster:media.dataset.icePoster):'';
  studio.classList.toggle('sample',isSample());studio.classList.toggle('amber-reel',colorReel());
  if(!isSample()||mode!=='captions'||p.isReplay)revealPanel();
  media.onloadedmetadata=null;media.onerror=null;
  if(hasMedia()){
    media.onloadedmetadata=()=>{
      if(serial!==mediaSerial)return;
      if(Number.isFinite(media.duration)&&media.duration>0)p.duration=round(media.duration);
      if(!p.zoom)state.prefs.zoom=initialZoom();
      p.at=clamp(p.at,0,fullDuration());
      media.currentTime=clamp(p.at,0,p.duration);
      media.playbackRate=state.prefs.rate;
      fitFrame();renderTimeline();syncTime();ensurePlayhead(true);persist();
    };
    media.onerror=()=>{if(serial===mediaSerial){pausePlayback();showMediaError();}};
    if(media.getAttribute('src')!==videoSource())media.src=videoSource();
    else if(media.readyState>=1)media.onloadedmetadata();
  }else{media.removeAttribute('src');media.load();}
  media.volume=clamp(state.prefs.volume,0,1);
  media.muted=media.volume===0;
  renderBackdrop();refresh();syncTime();persist();
  timelineScroll.move(scrollArea,0);requestAnimationFrame(()=>{fitFrame();ensurePlayhead(true);focusRow(true);});
  if(pendingCount())resumeJob();
}
function renderBackdrop(){
  const p=state.p,has=hasMedia();
  let title=p.kind==='audio'?'音频预览':p.kind==='text'?'字幕预览':'重新关联媒体';
  if(!has&&p.mediaName)title='重新关联媒体';
  $('#backdrop').innerHTML=`<div>${icon(has?'audio-lines':p.mediaName?'file-video-2':'captions',36)}<strong>${title}</strong><small>${esc(p.mediaName||p.name)}</small>${has?'':button('attachMedia',p.mediaName?'选择原文件':'关联视频或音频','plus','secondary')}</div>`;
}
function showMediaError(){
  media.hidden=true;$('#backdrop').hidden=false;
  $('#backdrop').innerHTML=`<div>${icon('circle-alert',32)}<strong>当前无法播放此文件</strong><small>可继续编辑字幕，或选择 H.264 / AAC 格式的 MP4。</small>${button('attachMedia','重新选择','folder-open')}</div>`;
  toast('媒体解码失败，已保留字幕','triangle-alert');
}
function refresh(){
  state.refreshDue=false;
  state.maxCueEnd=captionLength(rows());
  $('#fileName').textContent=state.p.name;
  $('#fileName').title=state.p.name;
  document.title=state.p.name+' · EZ Subtitle';
  $('#speed').textContent=state.prefs.rate.toFixed(2).replace(/(\.\d)0$/,'$1')+'×';
  $('#volume').value=Math.round(state.prefs.volume*100);
  $('#mute').innerHTML=icon(media.muted||!state.prefs.volume?'volume-x':'volume-2',18);
  $('#viewButton').innerHTML=icon(state.p.style.layout==='off'?'captions-off':'captions',19);
  layoutControl();renderRail();renderPanel();renderTimeline();syncTime();fitFrame();drawProjection();
}
function fitFrame(){
  const screen=$('#screen');
  const r=state.p.style.ratio;
  const mediaRatio=(media.videoWidth&&media.videoHeight)?media.videoWidth/media.videoHeight:16/9;
  const ratio=r==='auto'?mediaRatio:r==='vertical'?9/16:r==='square'?1:16/9;
  const width=Math.max(1,Math.min(screen.clientWidth,screen.clientHeight*ratio));
  screenFrame.style.width=width+'px';screenFrame.style.height=width/ratio+'px';
  screenFrame.style.setProperty('--unit',Math.max(.36,Math.min(width/1024,width/ratio/550)));
}
let lastProjection=null;
function drawProjection(force=true){
  const c=atTime(state.p.at),s=state.p.style, overlay=$('#overlayText');
  const key=c?.id||'none';
  if(state.positioning||state.typingOnFrame||!force&&key===lastProjection)return;
  lastProjection=key;
  screenFrame.classList.toggle('blank',media.hidden);
  overlay.className=s.face;
  overlay.style.cssText=`--fontSize:${s.font}px;--subColor:${s.color};bottom:${c?.position??s.position}%;--fontWeight:${s.bold?650:450};--subShadow:${s.shadow}px;--subFill:${s.background/100};`;
  const texts=linesFor(c,s.layout);
  overlay.replaceChildren();
  texts.forEach((line,i)=>{
    const d=document.createElement('div'),span=document.createElement('span');
    if(i)d.className='second';
    span.textContent=line;
    const keys=(s.layout==='source'?['source']:s.layout==='target'?['target']:s.layout==='reverse'?['source','target']:['target','source']).filter(k=>c[k].trim());
    span.dataset.line=keys[i];span.dataset.id=c.id;
    span.setAttribute('aria-label',keys[i]==='target'?'画面译文':'画面原文');
    span.dataset.tip=c.locked?'本句已锁定':'双击修改文字 · 上下拖动调整位置';
    d.append(span);overlay.append(d);
  });
  $('#shade').hidden=!texts.length;
  positionGuide(c?.position??s.position);
}
function syncTime(){
  $('#currentTime').textContent=stamp(state.p.at,true,2);
  $('#totalTime').textContent=stamp(fullDuration(),true,2);
  drawProjection(false);movePlayhead();
}
function seek(t,select=true,focus=true,prioritize=true){
  if(!Number.isFinite(t))return;
  if(focus)resumeFollow();
  const max=fullDuration();
  state.p.at=clamp(round(t),0,max);
  if(hasMedia()&&media.readyState>=1){
    try{media.currentTime=Math.min(state.p.at,media.duration||max);}catch{}
  }
  if(select){
    const c=atTime(state.p.at);
    if(c)selectCue(c,focus);
    if(state.playing&&state.prefs.loop)state.endAt=c?.to||0;
    if(c?.pending&&prioritize)priority(c);
  }
  syncTime();ensurePlayhead();
  if(!state.playing){clearTimeout(cleanTimer);cleanTimer=setTimeout(persist,400);}
}
function selectCue(c,focus=true){
  if(!c)return;
  const changed=state.selected!==c.id;
  state.selected=c.id;
  if(changed){
    $$('.cue.active,.block.active').forEach(n=>n.classList.remove('active'));
    $$('[data-cue="'+c.id+'"]').forEach(n=>n.classList.add('active'));
    if(['review','translation'].includes(state.tab)&&!isTyping())renderPanel();
    if($('#timelineTools').children.length)updateToolStates();
    updateFilmSelection();
  }
  if(focus)focusRow();
}
function goCue(c,play=false){
  if(!c)return;
  pausePlayback();seek(c.from+.006,false);selectCue(c);
  if(c.pending)priority(c);
  if(play)startPlayback(true);
}
function stepCue(d){
  const index=indexOfCue(current());
  goCue(rows()[clamp(index+d,0,rows().length-1)],state.prefs.autoplay);
}
function playIndicator(){
  $('#togglePlay').innerHTML=icon(state.playing?'pause':'play',19);
  $('#togglePlay').setAttribute('aria-label',state.playing?'暂停':'播放');
}
function pausePlayback(){
  if(!state.p)return;
  state.playing=false;state.endAt=0;cancelAnimationFrame(frameTimer);
  $('#studio').classList.remove('playing');
  if(!media.paused)media.pause();
  playIndicator();
}
async function startPlayback(one=false){
  if(state.playing)pausePlayback();
  if(state.p.at>=clockDuration()-.005)seek(0);
  if((state.prefs.loop||one)&&current()){
    if(state.p.at<current().from||state.p.at>=current().to)seek(current().from,false);
    state.endAt=current().to;
  }
  const serial=mediaSerial;
  state.playing=true;lastUpdate=performance.now();playIndicator();
  $('#studio').classList.add('playing');
  if(hasMedia()){
    try{await media.play();}
    catch(e){if(serial===mediaSerial&&e.name!=='AbortError'){pausePlayback();toast('无法播放，请检查媒体文件。','triangle-alert');}return;}
  }
  if(serial===mediaSerial&&state.playing)frameTimer=requestAnimationFrame(tick);
}
function tick(now){
  if(!state.playing)return;
  let t=hasMedia()?media.currentTime:state.p.at+(now-lastUpdate)/1000*state.prefs.rate;
  lastUpdate=now;
  if(state.endAt&&t>=state.endAt){
    if(state.prefs.loop&&current()){seek(current().from,false,false);t=state.p.at;}
    else {const end=state.endAt;pausePlayback();seek(end-.015,false,false);return;}
  }
  if(t>=clockDuration()-.001||media.ended&&hasMedia()){pausePlayback();seek(clockDuration(),false,false);return;}
  state.p.at=t;const c=atTime(t);
  if(c&&c.id!==state.selected&&!isTyping()){selectCue(c,state.prefs.follow);if(c.pending)priority(c);}
  syncTime();ensurePlayhead();
  if(now-lastStored>3000){persist();lastStored=now;}
  frameTimer=requestAnimationFrame(tick);
}
function priority(c){
  if(!c?.pending)return;
  state.jobPriority=c.id;
  if(state.p.pausedJob){showJob();return;}
  clearTimeout(jobTimer);
  showJob();jobTimer=setTimeout(nextChunk,650);
}
function showJob(){
  const box=$('#processing'),n=pendingCount();
  $('#tryDemo').hidden=!!n||!isSample();
  box.hidden=!n;
  if(!n)return;
  const hold=state.p.pausedJob,priorityCue=state.p.rows.find(c=>c.id===state.jobPriority&&c.pending);
  const desc=hold?'已暂停':priorityCue?'优先处理 '+stamp(priorityCue.from,true,0):'模拟转录';
  box.innerHTML=`<span>${icon(hold?'circle-pause':'audio-lines',16)} ${desc} · ${rows().length-n}/${rows().length} 句</span>${tool(hold?'play':'pause','pauseJob',hold?'继续出稿':'暂停出稿','',14)}`;
}
function resumeJob(){
  clearTimeout(jobTimer);showJob();
  if(!state.p.pausedJob&&pendingCount())jobTimer=setTimeout(nextChunk, state.jobPriority?650:2900);
}
function nextChunk(){
  if(state.p.pausedJob)return;
  const c=rows().find(r=>r.pending&&r.id===state.jobPriority)||rows().find(r=>r.pending);
  if(!c)return;
  c.pending=false;state.jobPriority=null;
  if(!isTyping()&&!drag&&!state.positioning&&!state.typingOnFrame)refresh();
  else {state.refreshDue=true;if(!drag)renderTimeline();showJob();if(!drag&&!state.positioning&&!$('#rowList textarea'))drawProjection();}
  scheduleSave();
  if(!pendingCount())toast("样片已全部出稿，手动修改已保留");
  resumeJob();
}
function isTyping(){
  return !!document.activeElement?.matches('input:not([type=range]):not([type=checkbox]),textarea,[contenteditable]');
}
