'use strict';
const studio=$('#studio');
const nativeShell=window.chrome?.webview;
function revealPanel(){
  if(studio.classList.contains('collapsed'))toggleSide();
}
function toggleSide(){
  const hide=studio.classList.toggle('collapsed');
  syncPanelButton();
  requestAnimationFrame(()=>{fitFrame();focusRow(true);});
}
function syncPanelButton(){
  syncGuides();
  const active=!studio.classList.contains('collapsed')&&state.tab==='captions';
  const btn=$('#sideToggle');
  btn.dataset.tip=(active?'收起':'展开')+'文稿  Ctrl B';
  btn.setAttribute('aria-label',btn.dataset.tip);
  btn.setAttribute('aria-pressed',active);
  for(const t of $$('#rail button'))t.toggleAttribute('aria-current',!studio.classList.contains('collapsed')&&state.tab===t.dataset.act);
}
function panelLayout(){
  const fine=state.prefs.precision;
  studio.classList.toggle('fine',!!fine);
  studio.classList.toggle('roomy',!!state.prefs.roomy);
  const d=state.prefs.dimensions?.[fine?'fine':'read'];
  for(const key of ['side','timeline']){
    if(d?.[key])studio.style.setProperty('--'+key,d[key]+'px');
    else studio.style.removeProperty('--'+key);
  }
}
function rememberSize(side,value){
  const mode=state.prefs.precision?'fine':'read';
  const dims=state.prefs.dimensions??={};
  const spec=dims[mode]??={};
  spec[side?'side':'timeline']=Math.round(value);
  scheduleSave();
}
function updateStatusBar(){
  const c=current(),index=indexOfCue(c);
  $('#projectKind').textContent=isSample()?'样片':state.p.kind==='audio'?'音频':hasMedia()?'视频':'字幕';
  $('#projectName').dataset.tip=state.p.name+' · '+(media.videoWidth&&hasMedia()?media.videoWidth+' × '+media.videoHeight+' · ':'')+rows().length+' 句';
  const lock=$('#lockButton');
  lock.innerHTML=icon(c?.locked?'lock':'lock-open',16);lock.setAttribute('aria-pressed',!!c?.locked);
  lock.dataset.tip=c?.locked?'解锁本句':'锁定本句';lock.setAttribute('aria-label',lock.dataset.tip);
  lock.disabled=!c||c.pending;
  const group=$('#activeTools');
  group.hidden=!c||c.pending||state.tab==='projects';
  group.innerHTML=!c||c.pending?'':`<button class="text-btn" data-act="timing" data-tip="调整入点和出点" ${c.locked?'disabled':''}><span>${stamp(c.from,true)}</span>${icon('arrow-right',13)}<span>${stamp(c.to,true)}</span></button>
    <span class="duration">${(c.to-c.from).toFixed(2)} s</span>
    <span class="flex"></span>${tool('headphones','listen','回听当前句  R','',16)}${tool('pencil','edit','编辑当前句  Enter',c.locked?'disabled':'',15)}${tool('ellipsis','cueMenu','本句更多操作','',16)}`;
  const mode=$('#precision');
  if(mode){
    mode.setAttribute('aria-pressed',!!state.prefs.precision);
    mode.dataset.tip=state.prefs.precision?'收起完整时间码':'展开完整时间码';
  }
}
function setLayout(fine,reset=false){
  state.prefs.precision=!!fine;
  if(reset){state.prefs.dimensions={};state.prefs.roomy=false;}
  state.prefs.dualTracks=!!fine;
  studio.classList.remove('focused');
  if(!reset)revealPanel();else studio.classList.add("collapsed");
  panelLayout();refresh();persist();
  requestAnimationFrame(()=>{ensurePlayhead(true);focusRow(true);});
}
function workspaceMenu(el){
  const p=state.prefs;
  openPop(el,menuItem('viewer','画面剪辑','monitor-play','',studio.classList.contains('collapsed'))+menuItem('readLayout','双语文稿','subline','',!p.precision&&!studio.classList.contains('collapsed'))+
    menuItem('fineLayout','精调时间码','ruler','',p.precision&&!studio.classList.contains('collapsed'))+'<hr>'+

    menuItem('focus','显示时间线','panel-bottom','',!studio.classList.contains('focused'))+
    menuItem('tracksMode','双语分轨','parallel','',p.dualTracks)+
    menuItem('density','紧凑行距','list','',!p.roomy)+
    menuItem('theme','浅色外观','sun','',p.theme==='light')+'<hr>'+
    menuItem('resetLayout','恢复默认布局','rotate-ccw'));
}
const commands=[
 ['import','导入素材','folder-open','Ctrl O'],['newText','新建空白文稿或粘贴字幕','file-text','Ctrl N'],['projects','我的项目','folder'],['demo','样片 · 从头体验自动出稿','circle-play'],
 ['search','查找和替换字幕','replace','Ctrl F'],['goto','跳转到时间','clock','Ctrl G'],['captions','字幕文稿','subline'],
 ['review','校对字幕','list-checks'],['translation','翻译','languages'],['style','字幕样式','palette'],
 ['export','导出字幕','arrow-up-from-line','Ctrl E'],['readLayout','切换到读稿布局','text'],['fineLayout','精调时间码','ruler'],
 ['add','添加字幕','square-plus','N'],['edit','编辑当前字幕','pencil','Enter'],['split','拆分本句','scissors','S'],['merge','合并下一句','combine','M'],
 ['listen','回听本句','headphones','R'],['loop','循环播放本句','repeat-1','L'],['lock','锁定 / 解锁本句','lock'],
 ['snap','切换时间线吸附','magnet'],['timing','调整入点和出点','clock'],['offset','批量调整时间','timer'],
 ['undo','撤销','undo-2','Ctrl Z'],['redo','重做','redo-2','Ctrl Y'],['attachMedia','关联视频或音频','clapperboard'],
 ['attachCaptions','导入已有字幕','file-text'],['attachTranslation','补入译文','languages'],
 ['fullscreen','全屏预览','maximize','F'],['sideToggle','展开 / 收起侧栏','panel-right-open','Ctrl B'],
 ['focus','展开 / 收起时间线','panel-bottom','T'],['tracksMode','合并 / 分开双语轨道','parallel'],
 ['density','切换文稿行距','list'],['theme','切换深色 / 浅色外观','sun'],['resetLayout','恢复默认布局','rotate-ccw'],
 ['settings','偏好设置','settings-2'],['shortcuts','键盘快捷键','keyboard','?'],['guide','工作流指南','circle-help']
];
function commandDialog(){
  showModal('搜索命令或字幕',`<div id="commandQuery">${icon('search',18)}<input type="text" role="combobox" aria-controls="commandList" aria-expanded="true" autocomplete="off" data-focused id="commandInput" placeholder="搜索命令、字幕内容或时间码" aria-label="搜索命令或字幕"><kbd>Esc</kbd></div>
  <div id="commandList" role="listbox"></div>`,'',null,'palette');
  const field=$('#commandInput'),list=$('#commandList');
  let options=[],pos=0;
  function highlightItem(k,scroll=true){
    if(!options.length)return;
    pos=(k+options.length)%options.length;
    for(const [i,n] of Array.from(list.children).entries())n.setAttribute('aria-selected',i===pos);
    field.setAttribute('aria-activedescendant','option-'+pos);
    if(scroll)list.children[pos].scrollIntoView({block:'nearest'});
  }
  function run(){
    const item=options[pos];if(!item)return;
    const [act,,,,cue,time]=item;
    closeModal();
    if(act==='goToCue'||act==='seekTime'){
      state.filter='all';state.query='';state.search=false;switchTab('captions');
      if(cue)goCue(cue);else seek(time);
      focusRow(true);return;
    }
    handleAction(act);
  }
  function results(){
    const query=field.value.trim().toLowerCase(),t=readTime(query);
    options=commands.filter(row=>!query||row.slice(0,2).join(' ').toLowerCase().includes(query));
    if(query){
      const hits=rows().filter(c=>!c.pending&&(c.source.toLowerCase().includes(query)||c.target.toLowerCase().includes(query))).slice(0,80);
      options.push(...hits.map(c=>['goToCue',c.target.toLowerCase().includes(query)?c.target:c.source,'subline',stamp(c.from,true),c]));
      if(Number.isFinite(t)&&t<=fullDuration())options.unshift(['seekTime','跳转到 '+stamp(t,true),'clock','',null,t]);
    }
    list.innerHTML=options.map(([,name,key,hint,c],i)=>`<button type="button" tabindex="-1" id="option-${i}" role="option" data-result="${i}">${icon(key,16)}<span>${c?highlight(name,query):esc(name)}</span><small>${esc(hint)}</small></button>`).join('')||'<p>没有找到匹配的命令或字幕</p>';
    field.removeAttribute('aria-activedescendant');
    list.scrollTop=0;highlightItem(0);
  }
  field.oninput=results;
  field.onkeydown=e=>{
    if(e.isComposing||e.keyCode===229)return;
    if(!['ArrowDown','ArrowUp','Enter','Tab'].includes(e.key))return;
    e.stopPropagation();e.preventDefault();
    if(e.key==='Enter')run();
    else highlightItem(pos+((e.key==='ArrowUp'||e.shiftKey)?-1:1));
  };
  list.onpointermove=e=>{const n=e.target.closest('[data-result]');if(n)highlightItem(+n.dataset.result,false);};
  list.onmousedown=e=>e.preventDefault();
  list.onclick=e=>{const n=e.target.closest('[data-result]');if(n){pos=+n.dataset.result;run();}};
  results();
}

function modeMenu(el){
  openPop(el,menuItem('modeChoice','选择与移动','cursor','select',state.prefs.mode==='select')+
    menuItem('modeChoice','编辑画面文字','text-cursor-input','text',state.prefs.mode==='text')+
    menuItem('modeChoice','按点击位置拆分','scissors','razor',state.prefs.mode==='razor'));
}
function guidesOn(){
  return !!state.prefs[studio.classList.contains('collapsed')?'guides':'panelGuides'];
}
function syncGuides(){
  const yes=guidesOn();
  $('#guides').hidden=!yes;
  $('#gridButton').setAttribute('aria-pressed',yes);
}
function setGuides(yes){
  state.prefs[studio.classList.contains('collapsed')?'guides':'panelGuides']=yes;
  updateModes();
}
function gridMenu(el){
  const p={grid:state.prefs.grid,guides:guidesOn()};
  openPop(el,menuItem('gridChoice','三分线','grid','thirds',p.guides&&p.grid==='thirds')+
    menuItem('gridChoice','字幕安全区','square-dashed-bottom','safe',p.guides&&p.grid==='safe')+
    menuItem('gridChoice','中心线','crosshair','cross',p.guides&&p.grid==='cross')+'<hr>'+
    menuItem('gridChoice','隐藏辅助线','eye-off','off',!p.guides));
}
function updateModes(){
  const p=state.prefs;
  $('#mode').innerHTML=icon(p.mode==='text'?'text-cursor-input':p.mode==='razor'?'scissors':'cursor',17)+icon('chevron-down',11);
  studio.dataset.mode=p.mode;
  syncGuides();
  const grid=$('#guides');
  grid.className=p.grid;
  grid.innerHTML=p.grid==='safe'?'<span></span>':Array.from({length:p.grid==='thirds'?4:2},(_,i)=>'<i></i>').join('');
  persist();
}
function positionGuide(pos){
  const rail=$('#positionRail');
  rail.style.setProperty('--pos',pos+'%');
  rail.setAttribute('aria-valuenow',Math.round(pos));
  rail.setAttribute('aria-valuetext','距画面底部 '+Math.round(pos)+'%');
}
function positionNow(c){return c?.position??state.p.style.position;}
function storePosition(c,pos){
  if(!c||!editable(c)||positionNow(c)===pos)return;
  commit('移动字幕',()=>{if(pos===state.p.style.position)delete c.position;else c.position=pos;});
}
function frameEdit(span){
  const c=lookupCue(span),key=span.dataset.line;
  if(state.typingOnFrame||!key||!editable(c))return;
  pausePlayback();selectCue(c,true);hideTip();state.typingOnFrame=true;
  const old=c[key],tip=span.dataset.tip;
  delete span.dataset.tip;
  span.setAttribute('contenteditable','plaintext-only');
  span.spellcheck=false;span.focus({preventScroll:true});
  const range=document.createRange(),sel=getSelection();
  range.selectNodeContents(span);sel.removeAllRanges();sel.addRange(range);
  function finish(save){
    if(!state.typingOnFrame)return;
    state.typingOnFrame=false;
    const val=span.innerText.trim();
    span.removeAttribute('contenteditable');span.dataset.tip=tip;
    if(save&&old!==val&&(val||c[key==='source'?'target':'source'])){
      commit('编辑画面字幕',()=>updateText(c,key==='source'?val:c.source,key==='target'?val:c.target));
    }else{
      if(save&&!val)toast('请至少保留一行文字','info');
      refresh();
    }
    state.refreshDue=false;
    focusRow();
  }
  span.addEventListener('input',()=>{
    const copy=$('.cue.active .cue-copy');if(!copy)return;
    const t=key==='target'||!c.target?$('.cue-main',copy):$('.cue-minor',copy);
    if(t)t.textContent=span.innerText;
  });
  span.addEventListener('blur',()=>finish(true),{once:true});
  span.addEventListener('keydown',e=>{
    e.stopPropagation();
    if(e.isComposing||e.keyCode===229)return;
    if(e.key==='Escape'||e.key==='Enter'&&!e.shiftKey){e.preventDefault();finish(e.key==='Enter');}
  });
}
function enableFrameEditing(){
  const over=$('#overlayText'),rail=$('#positionRail'),flash=$('#flash');
  rail.innerHTML=Array.from({length:7},(_,i)=>'<i><span>'+(45-i*15)+'</span></i>').join('')+'<b></b>';
  rail.addEventListener('keydown',e=>{
    if(!['ArrowUp','ArrowDown'].includes(e.key))return;
    e.preventDefault();e.stopPropagation();
    const c=atTime(state.p.at);if(!c)return;
    storePosition(c,clamp(positionNow(c)+(e.key==='ArrowUp'?1:-1),2,80));
  });
  let moved=false;
  function begin(e){
    const railTarget=e.currentTarget===rail;
    const hit=railTarget?rail:e.target.closest('[data-line]');
    if(e.button!==0||!hit||hit.isContentEditable||state.typingOnFrame)return;
    const c=atTime(state.p.at);
    if(!c||c.pending||state.p.style.layout==='off'){
      if(railTarget)toast('请先定位到带字幕的画面','info');
      return;
    }
    if(c.locked){if(railTarget)editable(c);return;}
    pausePlayback();selectCue(c);moved=false;
    const y=e.clientY,box=screenFrame.getBoundingClientRect(),start=positionNow(c);
    let pos=start;
    hit.setPointerCapture(e.pointerId);state.positioning=true;
    function move(ev){
      if(!railTarget&&!moved&&Math.abs(ev.clientY-y)<4)return;
      moved=true;hideTip();
      const percent=railTarget?(box.bottom-ev.clientY)/box.height*100:start+(y-ev.clientY)*100/box.height;
      const limit=Math.min(80,Math.max(2,98-over.offsetHeight/box.height*100));
      pos=clamp(Math.round(percent),2,Math.floor(limit));
      over.style.bottom=pos+'%';positionGuide(pos);
      flash.textContent='第 '+(indexOfCue(c)+1)+' 句 · 距底部 '+pos+'%';flash.hidden=false;
      studio.classList.add('moving-text');
    }
    function done(ev){
      hit.onpointermove=hit.onpointerup=hit.onpointercancel=hit.onlostpointercapture=null;
      studio.classList.remove('moving-text');
      state.positioning=false;
      window.removeEventListener('blur',done);
      if(!moved){if(state.refreshDue)refresh();return;}
      flash.hidden=true;
      if(ev.type==='pointerup'&&pos!==start)storePosition(c,pos);
      else drawProjection();
      if(state.refreshDue){state.refreshDue=false;refresh();}
    }
    window.addEventListener('blur',done,{once:true});
    if(railTarget)move(e);
    hit.onpointermove=move;hit.onpointerup=hit.onpointercancel=hit.onlostpointercapture=done;
  }
  over.addEventListener('pointerdown',begin);rail.addEventListener('pointerdown',begin);
  over.addEventListener('dblclick',e=>{
    const span=e.target.closest('[data-line]');if(span&&!moved&&!span.isContentEditable){e.preventDefault();frameEdit(span);}
  });
  over.addEventListener('click',e=>{
    const span=e.target.closest('[data-line]');if(!span||span.isContentEditable||moved)return;
    if(state.prefs.mode==='text')frameEdit(span);
    else if(state.prefs.mode==='razor')splitCue(atTime(state.p.at));
  });
  over.addEventListener('contextmenu',e=>{
    const span=e.target.closest('[data-line]');
    if(span&&!span.isContentEditable){e.preventDefault();cueMenu(span,lookupCue(span));}
  });
}
function desktopReady(){
  panelLayout();updateModes();syncPanelButton();enableFrameEditing();
  if(nativeShell){
    $('#windowControls').hidden=false;studio.classList.add('native');
    nativeShell.addEventListener('message',e=>{
      if(e.data==='saving')persist();
      if(['maximized','restored'].includes(e.data)){
        const b=$('[data-act=winMax]'),max=e.data==='maximized';
        b.innerHTML=icon(max?'copy':'square',13);b.setAttribute('aria-label',max?'向下还原':'最大化');
      }
      if(e.data==='exported')toast('字幕文件已导出','check');
      if(e.data==='exportFailed')toast('未能写入，请重新选择保存位置','circle-alert');
    });
  }
}
