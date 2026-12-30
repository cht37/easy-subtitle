'use strict';

const toggled=()=>state.playing?pausePlayback():startPlayback();
const actionable='[data-act]';
const panelActions=sections.map(([id])=>id);
const menuActions=['speedMenu','viewMenu','projectMenu','cueMenu','panelMenu','optionsMenu','filterMenu','ratioMenu','workspace','gridMenu','modeMenu','newMenu'];
const lookupCue=el=>el?.dataset.id?rows().find(c=>c.id===el.dataset.id):current();
function volumeLevel(n){
  state.prefs.volume=clamp(n,0,1);media.volume=state.prefs.volume;
  media.muted=!media.volume;
  if(!media.muted)state.beforeMute=media.volume;
  $('#volume').value=Math.round(media.volume*100);
  $('#volume').style.setProperty('--pct',$('#volume').value+'%');
  $('#mute').innerHTML=icon(media.muted?'volume-x':media.volume<.5?'volume-1':'volume-2');
  $('#mute').setAttribute('aria-label',media.muted?'恢复声音':'静音');
  labelsForTracks();
  scheduleSave();
}
function fullscreen(on){
  state.full=on;$('#studio').classList.toggle('expanded',on);
  const label=on?'退出全屏':'全屏预览';
  $('#fullscreen').innerHTML=icon(on?'minimize':'maximize');
  $('#fullscreen').setAttribute('aria-label',label);$('#fullscreen').dataset.tip=label+'  F';
  if(on)document.documentElement.requestFullscreen?.().catch(()=>{});
  else if(document.fullscreenElement)document.exitFullscreen().catch(()=>{});
  requestAnimationFrame(fitFrame);
}
function togglePref(key){
  const value=!state.prefs[key];state.prefs[key]=value;
  if(key==='loop'){
    if(state.playing){
      if(value&&current()&&atTime(state.p.at)!==current())seek(current().from,false);
      state.endAt=value?current()?.to:0;
    }
    toast(value?'已开启单句循环':'已关闭单句循环','repeat-1');
  }
  if(key==='snap')toast(value?'已启用边界吸附':'已关闭边界吸附','magnet');
  updateToolStates();scheduleSave();
}
function cueMenu(el,c){
  if(!c)return;
  const extra='data-id="'+c.id+'"';
  const item=(a,label,key)=>menuItem(a,label,key,'',false,extra);
  openPop(el,item('listen','回听本句','headphones')+
    (c.locked?'':item('edit','编辑字幕','pencil')+item('timing','调整时间','clock'))+
    (!c.locked&&c.position?item('resetPosition','还原本句位置','rotate-ccw'):'')+
    item('lock',c.locked?'解除锁定':'锁定本句',c.locked?'lock-open':'lock')+
    (c.locked?'':'<hr>'+item('split','拆分本句','scissors')+item('merge','合并下一句','combine')+menuItem('delete','删除字幕','trash-2','',false,extra+' data-danger="true"')));
}
function listMenu(el){
  openPop(el,menuItem('attachCaptions','导入字幕','file-text')+menuItem('attachTranslation','补入译文','languages')+'<hr>'+
    menuItem('offset','批量调整时间','clock')+menuItem('unlockAll','解锁所有字幕','lock-open')+
    '<hr>'+menuItem('guide','工作流指南','circle-help'));
}
function preset(num){
  const spec=[
    {color:'#ffffff',background:0,shadow:2,face:'sans',bold:true},
    {color:'#ffe08a',background:0,shadow:2,face:'serif',bold:true},
    {color:'#ffffff',background:68,shadow:0,face:'sans',bold:false}
  ][num];
  applyStyle(spec);
}
function handleAction(act,el){
  const val=el?.dataset.val,c=lookupCue(el),p=state.projects.find(r=>r.id===el?.dataset.id)||state.p;
  if(!menuActions.includes(act))closePop();
  if(panelActions.includes(act)){
    if(el?.closest('#rail')&&state.tab===act&&!studio.classList.contains('collapsed'))return toggleSide();
    if(act==='review')showReview(issues().includes(current())?current():issues()[0]);
    else switchTab(act);
    return;
  }
  switch(act){
    case 'winMin':case 'winMax':case 'winClose':if(act==='winClose')persist();nativeShell?.postMessage(act);break;
    case 'command':return commandDialog();
    case 'modeMenu':return modeMenu(el);
    case 'modeChoice':state.prefs.mode=val||'select';return updateModes();
    case 'gridMenu':return gridMenu(el);
    case 'grid':return setGuides(!guidesOn());
    case 'gridChoice':if(val!=='off')state.prefs.grid=val;return setGuides(val!=='off');
    case 'workspace':return workspaceMenu(el);
    case 'viewer':if(!studio.classList.contains('collapsed'))toggleSide();if(studio.classList.contains('focused'))focusMode();break;
    case 'precision':return setLayout(!state.prefs.precision);
    case 'fineLayout':case 'readLayout':state.tab='captions';return setLayout(act==='fineLayout');
    case 'resetLayout':return setLayout(false,true);
    case 'density':state.prefs.roomy=!state.prefs.roomy;panelLayout();persist();focusRow();break;
    case 'stepBack':case 'stepForward':pausePlayback();return seek(state.p.at+(act==='stepBack'?-.1:.1));
    case 'hidePane':return toggleSide();
    case 'sideToggle':if(!el)return toggleSide();if(state.tab!=='captions')return switchTab('captions');return toggleSide();
    case 'resetPosition':if(c&&editable(c))commit('还原位置',()=>delete c.position);break;
    case 'theme':
      state.prefs.theme=state.prefs.theme==='dark'?'light':'dark';setAppearance();persist();break;
    case 'filterMenu':return filterMenu(el);
    case 'optionsMenu':return workflowMenu(el);
    case 'ratioMenu':return ratioMenu(el);
    case 'ratio':return applyStyle({ratio:val});
    case 'focus':return focusMode();
    case 'tracksMode':
      state.prefs.dualTracks=!state.prefs.dualTracks;renderTimeline();persist();break;
    case 'togglePlay':return toggled();
    case 'prevCue':return stepCue(-1);
    case 'nextCue':return stepCue(1);
    case 'goto':return jumpDialog();
    case 'mute':return volumeLevel(media.muted?state.beforeMute||.8:0);
    case 'speedMenu':return openPop(el,[.5,.75,1,1.25,1.5,1.75,2].map(rate=>menuItem('speed',rate===1?'1.0×  正常':rate+'×','',rate,rate===state.prefs.rate)).join(''));
    case 'speed':
      state.prefs.rate=media.playbackRate=Number(val);
      $('#speed').textContent=(val==='1'?'1.0':val)+'×';scheduleSave();break;
    case 'viewMenu':return openPop(el,Object.entries(views).map(([key,name])=>menuItem('view',name,'',key,key===state.p.style.layout)).join(''));
    case 'view':return applyStyle({layout:val});
    case 'fullscreen':return fullscreen(!state.full);
    case 'pauseJob':
      state.p.pausedJob=!state.p.pausedJob;resumeJob();scheduleSave();
      toast(state.p.pausedJob?'出稿已暂停，仍可编辑和导出':'已从上次进度继续','audio-lines');break;
    case 'projectMenu':return projectMenu(el,p);
    case 'rename':return renameProject(p);
    case 'duplicate':return duplicateProject(p);
    case 'openProject':return activate(p);
    case 'removeProject':return removeProject(p);
    case 'shortcuts':return shortcutDialog();
    case 'guide':return guideDialog();
    case 'settings':return settingsDialog();
    case 'newMenu':return newProjectMenu(el);
    case 'newText':return textProjectDialog();
    case 'import':return importDialog();
    case 'pick':return pickFiles();
    case 'demo':
    case 'fresh':{
      closeModal();const demo=act==='demo';activate(example(demo,p.reel||'color'));
      if(demo){toast('点击任一待识别片段，即可优先出稿','mouse-pointer-click',3800);startPlayback();}
      break;
    }
    case 'attachMedia':return pickFiles('media');
    case 'attachCaptions':return pickFiles('captions');
    case 'attachTranslation':return pickFiles('translation');
    case 'translateMissing':return translateSample();
    case 'retranslate':return translateSample(c);
    case 'export':return exportDialog();
    case 'format':
      for(const n of $$('.format-buttons button'))n.setAttribute('aria-pressed',n===el);
      return updateExport();
    case 'download':return downloadCaptions();
    case 'close':return closeModal();
    case 'save':return state.dialog?.save?.();
    case 'confirmReplace':return state.onReplace?.();
    case 'undo':
    case 'redo':pausePlayback();return restoreHistory(act);
    case 'merge':return mergeCue(c);
    case 'split':return splitCue(c);
    case 'delete':return removeCue(c);
    case 'timing':
    case 'add':
    case 'edit':return editDialog(c,act);
    case 'lock':return lockCue(c);
    case 'unlockAll':{
      const locked=rows().filter(c=>c.locked);
      if(!locked.length)return toast('没有已锁定的字幕','info');
      return confirmDialog('解锁所有字幕','<p>解锁后，'+locked.length+' 句字幕将可以编辑和批量修改。</p>','全部解锁',()=>commit('解锁所有字幕',()=>locked.forEach(c=>c.locked=false)));
    }
    case 'offset':return offsetDialog();
    case 'loop':
    case 'snap':return togglePref(act);
    case 'zoomOut':return setZoom(state.prefs.zoom/1.3);
    case 'zoomIn':return setZoom(state.prefs.zoom*1.3);
    case 'fit':return setZoom(1);
    case 'cueMenu':return cueMenu(el,c);
    case 'panelMenu':return listMenu(el);
    case 'jump':return playOrSelect(c,state.prefs.autoplay&&!c?.pending);
    case 'listen':return playOrSelect(c,true);
    case 'locate':
    case 'locatePlayhead':
      if(act==='locate'){
        transcriptScroll.resume($('#rowList'));
        if(!$('#rowList .cue.active')){state.filter='all';state.query='';renderPanel(true);}
        focusRow(true);
      }
      timelineScroll.resume(scrollArea);ensurePlayhead(true);movePlayhead();break;
    case 'filter':state.filter=val;renderPanel(true);break;
    case 'resetFilter':state.filter='all';state.query='';renderPanel(true);focusRow(true);break;
    case 'search':return findCommand();
    case 'replaceAll':return replaceAll();
    case 'reviewItem':
    case 'reviewJump':return showReview(c);
    case 'ignore':
    case 'accept':return resolveIssue(c,act==='accept');
    case 'resetStyle':return commit('还原样式',()=>{state.p.style=clone(defaults);rows().forEach(c=>{if(!c.locked)delete c.position;});});
    case 'styleChoice':return applyStyle({[el.dataset.key]:val});
    case 'bold':return applyStyle({bold:!state.p.style.bold});
    case 'preset':return preset(Number(val));
    default:console.warn('No action',act);
  }
}

function onKey(e){
  if(e.isComposing||e.keyCode===229)return;
  const key=e.key.toLowerCase(),ctrl=e.ctrlKey||e.metaKey;
  if(drag){if(key==='escape'){e.preventDefault();cancelStripDrag();}return;}
  if(modal.open){
    if(key==='escape'){e.preventDefault();closeModal();}
    if(key==='enter'&&(ctrl||e.target.matches('input:not([type=checkbox])'))&&state.dialog?.save){
      e.preventDefault();state.dialog.save();
    }
    return;
  }
  if(!pop.hidden){
    if(key==='escape'){e.preventDefault();closePop(true);return;}
    if(['arrowup','arrowdown'].includes(key)){
      const list=$$('button',pop),i=list.indexOf(document.activeElement);
      e.preventDefault();list[(i+(key==='arrowup'?-1:1)+list.length)%list.length].focus();return;
    }
    if(key==='tab')closePop();
    else return;
  }
  if(e.target.matches('input,select,textarea,[contenteditable]')){
    if(key==='escape'&&state.search){e.preventDefault();findCommand();}
    if(key==='enter'&&e.target.id==='query'&&!e.shiftKey){
      e.preventDefault();const c=visibleCues()[0]?.c;if(c)goCue(c);
    }
    return;
  }
  if(key==='escape'){
    if(state.full)fullscreen(false);
    else if(state.search)findCommand();
    return;
  }
  if(e.altKey)return;
  if(state.keyboardTab&&e.target.matches('[role=button]')&&['enter',' '].includes(key)){e.preventDefault();e.target.click();return;}
  if(!ctrl&&key==='enter'&&e.target.matches('button:focus-visible'))return;
  if(!ctrl&&key===' '&&e.target.matches('button:focus-visible')&&state.keyboardTab)return;
  if(!ctrl&&(key==='arrowright'||key==='arrowleft')){
    e.preventDefault();state.endAt=0;seek(state.p.at+(key==='arrowright'?2:-2));return;
  }
  if(ctrl&&key==='s'){e.preventDefault();if(persist())toast('项目已保存在本机','hard-drive');return;}
  const command=ctrl?{n:'newText',o:'import',k:'command',p:e.shiftKey?'command':undefined,g:'goto',b:'sideToggle',j:'focus',f:'search',e:'export',z:e.shiftKey?'redo':'undo',y:'redo'}[key]:
    {' ':'togglePlay',g:'grid',v:'modeChoice',r:'listen',',':'stepBack','.':'stepForward',arrowup:'prevCue',arrowdown:'nextCue',f:'fullscreen',t:'focus',l:'loop',n:'add',s:'split',m:'merge',delete:'delete',enter:'edit','?':'shortcuts'}[key];
  if(command){
    e.preventDefault();
    if(e.repeat&&!['prevCue','nextCue','undo','redo'].includes(command))return;
    if(state.full&&!['togglePlay','prevCue','nextCue','loop','fullscreen','shortcuts'].includes(command))fullscreen(false);
    handleAction(command);
    return;
  }
  if(key==='tab')state.keyboardTab=true;
}
function events(){
  document.addEventListener('pointerdown',e=>{
    state.keyboardTab=false;hideTip();
    if(!pop.hidden&&!pop.contains(e.target)&&!previousAnchor?.contains(e.target))closePop();
  });
  document.addEventListener('pointerover',e=>{
    const n=e.target.closest('[data-tip]');
    if(!n||n.disabled||modal.open||!pop.hidden||e.pointerType==='touch'||drag)return;
    hideTip();
    tipTimer=setTimeout(()=>{
      if(!n.isConnected||!n.matches(':hover'))return;
      const tip=$('#tip');tip.textContent=n.dataset.tip;tip.hidden=false;placeBox(tip,n,true);
    },480);
  });
  document.addEventListener('pointerout',e=>{if(e.target.closest('[data-tip]'))hideTip();});
  document.addEventListener('click',e=>{
    const n=e.target.closest(actionable);
    if(n?.matches('a'))e.preventDefault();
    if(n&&!n.disabled){handleAction(n.dataset.act,n);return;}
    const wrap=e.target.closest('.cue');
    if(wrap&&!e.target.closest('textarea,button,input'))goCue(rows().find(c=>c.id===wrap.dataset.cue));
    if(e.target===modal){
      const rect=modal.getBoundingClientRect();
      if(e.clientX<rect.left||e.clientX>rect.right||e.clientY<rect.top||e.clientY>rect.bottom)closeModal();
    }
  });
  panel.addEventListener('contextmenu',e=>{
    const item=e.target.closest('.cue');if(!item||e.target.closest('textarea,input,[contenteditable]'))return;
    e.preventDefault();
    const c=rows().find(row=>row.id===item.dataset.cue);if(!c||c.pending)return;
    if(c!==current())goCue(c);
    cueMenu($('[data-act=cueMenu]',item)||item,c);
  });
  document.addEventListener('dblclick',e=>{
    const label=e.target.closest('.cue-main,.cue-minor');
    if(label&&!e.target.closest('textarea')){e.preventDefault();inlineEdit(lookupCue(label.closest('.cue-copy')),label);}
    const block=e.target.closest('.block');
    if(block)editDialog(rows().find(c=>c.id===block.dataset.cue));
  });
  document.addEventListener('keydown',onKey);
  modal.addEventListener('cancel',e=>{e.preventDefault();closeModal();});
  document.addEventListener('fullscreenchange',()=>{if(!document.fullscreenElement&&state.full)fullscreen(false);});
  panel.addEventListener('input',e=>{
    const node=e.target;
    if(node.id==='query'){state.query=node.value;rowList();transcriptScroll.move($('#rowList'),0);}
    if(node.id==='replace')state.replacement=node.value;
    if(node.dataset.style){
      if(!node.dataset.started){checkpoint('更改字幕样式');node.dataset.started='1';}
      const value=node.type==='range'?Number(node.value):node.value;
      state.p.style[node.dataset.style]=value;
      if(node.dataset.style==='position')rows().forEach(c=>{if(!c.locked)delete c.position;});
      if(node.type==='range'){
        node.previousElementSibling.textContent=value+node.dataset.unit;
        node.style.setProperty('--pct',(value-node.min)/(node.max-node.min)*100+'%');
      }
      drawProjection();scheduleSave();updateToolStates();
    }
  });
  panel.addEventListener('change',e=>{
    const node=e.target;
    if(node.dataset.styleChoice)applyStyle({[node.dataset.styleChoice]:node.value});
    if(node.dataset.style){
      delete node.dataset.started;
      if(node.type==='color'||node.dataset.style==='background')renderPanel();
    }
  });
  $('#volume').addEventListener('input',e=>volumeLevel(Number(e.target.value)/100));
  window.addEventListener('pagehide',()=>{pausePlayback();persist();});
  window.addEventListener('resize',()=>{closePop();});
  const resize=new ResizeObserver(entries=>{
    if(entries.some(e=>e.target.id==='screen'))fitFrame();
    if(entries.some(e=>e.target.id==='timelineBody')){renderTimeline();ensurePlayhead();}
  });
  resize.observe($('#screen'));resize.observe(tlBody);resize.observe(panel);
}
for(const node of $$('i[data-icon]'))node.outerHTML=icon(node.dataset.icon,node.dataset.icon==='keyboard'?21:node.dataset.icon==='chevron-down'?15:18);
activate(loadProjects());
setAppearance();
$('#volume').style.setProperty('--pct',$('#volume').value+'%');
enableTimeline();enableImports();events();desktopReady();
