'use strict';
let tipTimer,previousAnchor;
function hideTip(){
  clearTimeout(tipTimer);$('#tip').hidden=true;
}
function placeBox(node,anchor,center=false){
  const pos=anchor.getBoundingClientRect(),w=node.offsetWidth,h=node.offsetHeight;
  const below=pos.bottom+8+h<=innerHeight-8||pos.top<h+10;
  const x=clamp(center?pos.left+(pos.width-w)/2:pos.right-w,8,innerWidth-8-w);
  const y=clamp(below?pos.bottom+7:pos.top-8-h,8,innerHeight-8-h);
  node.style.left=x+'px';node.style.top=y+'px';
}
function openPop(anchor,items){
  hideTip();
  if(!pop.hidden&&previousAnchor===anchor){closePop();return;}
  closePop();previousAnchor=anchor;anchor.setAttribute('aria-expanded','true');
  pop.innerHTML=items;pop.hidden=false;placeBox(pop,anchor);
}
function closePop(focus=false){
  if(previousAnchor){
    previousAnchor.setAttribute('aria-expanded','false');
    if(focus)previousAnchor.focus({preventScroll:true});
  }
  previousAnchor=null;pop.hidden=true;pop.replaceChildren();hideTip();
}
function showModal(title,body,action='',save=null,kind=''){
  closePop();pausePlayback();hideTip();
  state.dialog={save,kind};
  modal.className=kind;
  const cancel=action&&!action.includes('data-act="close"')?button('close','取消','','secondary'):'';
  modal.innerHTML=`<div class="modal-head"><h2 id="dialogTitle">${esc(title)}</h2><span class="flex"></span>${tool('x','close','关闭窗口')}</div>
    <div class="modal-body">${body}<div id="formError" role="alert" hidden></div></div>
    ${action?'<div class="modal-foot">'+cancel+action+'</div>':''}`;
  if(!modal.open)modal.showModal();
  modal.scrollTop=0;
  const focus=$('[data-focused]',modal);
  if(focus){focus.focus();focus.select?.();}
}
function formError(msg){
  const node=$('#formError');
  if(node){node.hidden=false;node.textContent=msg;node.scrollIntoView({block:'nearest'});}
}
function closeModal(){
  if(!modal.open)return;
  const wasEditing=state.dialog?.kind==='edit';
  modal.close();modal.replaceChildren();
  state.dialog=null;state.exportData=null;state.onReplace=null;
  if(wasEditing)drawProjection();
  if(state.refreshDue){state.refreshDue=false;refresh();}
}
function confirmDialog(title,body,label,callback,destructive=false){
  showModal(title,body,button('save',label,'',destructive?'danger':'primary'),()=>{closeModal();callback();});
}
function shortcutDialog(){
  const groups=[
    ['播放和定位',[['播放 / 暂停','Space'],['回听本句','R'],['前后微调 0.1 秒',',','.'],['上一句 / 下一句','↑','↓'],['前后跳转 2 秒','←','→'],['循环当前句','L'],['全屏预览','F'],['收起 / 展开时间线','T']]],
    ['编辑文稿',[['编辑当前句','Enter'],['添加字幕','N'],['拆分 / 合并下一句','S','M'],['删除字幕','Delete'],['查找和替换','Ctrl','F']]],
    ['工作区',[['搜索命令、字幕或时间','Ctrl','K'],['展开 / 收起侧栏','Ctrl','B'],['开关辅助线','G'],['缩放时间线','Ctrl','滚轮']]],
    ['项目操作',[['新建文稿','Ctrl','N'],['导入素材','Ctrl','O'],['保存到本机','Ctrl','S'],['导出字幕','Ctrl','E'],['撤销 / 重做','Ctrl','Z / Y'],['显示快捷键','?']]]
  ];
  showModal('键盘快捷键',groups.map(([name,list])=>`<div class="key-group"><h3>${name}</h3>${list.map(([label,...keys])=>`<div>${label}<span class="flex"></span>${keys.map(s=>'<kbd>'+s+'</kbd>').join('')}</div>`).join('')}</div>`).join('')+'<p class="hint">双击字幕文字可直接修改。编辑时按 Enter 确认，Shift + Enter 换行，Esc 取消。</p>','',null,'shortcuts');
}
function guideDialog(){
  const steps=[
    ['folder-open','导入，或用样片从头出稿','同时选中视频和同名字幕，就能沿用已有时间轴。用样片可试暂停、跳转和优先识别。'],
    ['captions','边看边改','点一句定位，点耳机只听这句。双击画面或文稿里的字幕改字。上下拖动画面中的字幕调位置。'],
    ['list-checks','优先处理待校对项','逐个检查术语、长句和缺译。可以采纳、手改或保留原稿。锁定后会跳过批量修改。'],
    ['audio-waveform','对着声音调时间','拖中间整体移位，拖两端修剪时长。按住 Alt 暂停吸附，Esc 取消拖动，S 在播放处拆分。'],
    ['palette','预览并带走字幕','在样式面板切换排版。随时导出单语、双语或指定片段，缺失项会在下载前提示。']
  ];
  showModal('工作流指南',steps.map(([sym,name,info])=>`<div class="howto">${icon(sym,20)}<div><strong>${name}</strong><p>${info}</p></div></div>`).join('')+'<p class="hint">这是离线交互原型，自动识别和机器翻译使用样片预置数据。文稿与偏好自动保存在本机。</p>',button('shortcuts','快捷键','keyboard','ghost')+button('close','返回编辑','','secondary')+button('demo','从头体验','circle-play','primary'),null,'guide');
}
function settingsDialog(){
  const choices=[
    ['follow','文稿跟随播放','手动滚动后暂停跟随，点「回到当前字幕」恢复。'],
    ['autoplay','单击字幕时回听','选中文稿中的一句后，自动播完这一句。'],
    ['snap','时间线吸附','拖动边界时对齐相邻字幕或 0.1 秒刻度。']
  ];
  showModal('偏好设置',choices.map(([key,name,sub])=>`<label class="pref"><span><strong>${name}</strong><small>${sub}</small></span><input type="checkbox" class="toggle" data-pref="${key}" ${state.prefs[key]?'checked':''}></label>`).join('')+`<div class="info-box">${icon('hard-drive',18)}<span><strong>项目保存在当前浏览器</strong><small>刷新后会恢复文稿、样式和进度。本地媒体需要重新关联，清除浏览器数据会移除项目。请及时导出。</small></span></div>`,button('save','保存设置','check','primary'),()=>{
    const wasFollowing=state.prefs.follow;
    for(const n of $$('[data-pref]'))state.prefs[n.dataset.pref]=n.checked;
    if(!wasFollowing&&state.prefs.follow){transcriptScroll.resume($('#rowList'));focusRow();}
    closeModal();updateToolStates();if(persist())toast('偏好设置已保存');
  });
}
function projectMenu(el,p){
  const extra='data-id="'+p.id+'"';
  openPop(el,menuItem('projects','我的项目','folder-open')+'<hr>'+
    menuItem('rename','重命名','pencil','',false,extra)+menuItem('duplicate','创建副本','copy','',false,extra)+
    (p.kind==='sample'?menuItem('fresh','打开原始样片','clapperboard','',false,extra):'')+
    '<hr>'+menuItem('removeProject','移除项目','trash-2','',false,extra+' data-danger="true"'));
}
function renameProject(p){
  showModal('重命名项目',`<label>项目名称<input data-focused id="renameInput" maxlength="100" value="${esc(p.name)}"></label>`,button('save','保存','','primary'),()=>{
    const name=$('#renameInput').value.trim();if(!name)return formError('请输入项目名称');
    p.name=name;p.updated=Date.now();closeModal();refresh();persist();
  });
}
function duplicateProject(p){
  const dupe=clone(p);dupe.id=uid();dupe.name+=' 副本';dupe.updated=Date.now();
  if(sources.has(p.id))sources.set(dupe.id,sources.get(p.id));
  if(peaksMap.has(p.id))peaksMap.set(dupe.id,peaksMap.get(p.id));
  activate(dupe);toast('已打开项目副本');
}
function removeProject(p){
  confirmDialog('移除项目','<p>将从本机工作区移除「'+esc(p.name)+'」和其中的修改。原文件会保留，此操作无法撤销。</p>','移除',()=>{
    const old=sources.get(p.id);
    state.projects=state.projects.filter(proj=>proj!==p);
    sources.delete(p.id);peaksMap.delete(p.id);historyMap.delete(p.id);
    if(old&&![...sources.values()].includes(old))URL.revokeObjectURL(old);
    if(!state.projects.length)state.projects=[example()];
    if(p===state.p)activate(state.projects[0],'projects');
    else {persist();renderPanel();}
    toast('已移除项目');
  },true);
}
