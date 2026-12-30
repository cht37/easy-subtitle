'use strict';
const sections=[
  ['projects','folder-open','项目'],['captions','captions','字幕'],['review','list-checks','校对'],
  ['translation','languages','翻译'],['style','palette','样式']
];
function renderRail(){
  const n=issues().length;
  $('#rail').innerHTML=sections.slice(2).map(([id,img,label])=>`<button data-act="${id}" class="rail-btn" aria-label="${label}" ${state.tab===id?'aria-current="page"':''}>${icon(id==='captions'?'subline':id==='review'?'list-checks':img,17)}<span>${label}</span>${id==='review'&&n?'<b>'+n+'</b>':''}</button>`).join('');
  syncPanelButton();
}
function switchTab(id){
  revealPanel();state.tab=id;closePop();
  renderRail();renderPanel(true);updateStatusBar();
  if(id==='captions')focusRow(true);
}
function heading(label,details='',tools=''){
  return `<div class="panel-heading"><h2>${label}</h2>${details?'<span class="heading-number">'+details+'</span>':''}<div class="flex"></div>${tools}</div>`;
}
function visibleCues(){
  const q=state.query.toLowerCase();
  return rows().map((c,i)=>({c,i})).filter(({c})=>
    (!q||[c.source,c.target].some(t=>t.toLowerCase().includes(q))&&!c.pending)
    &&(state.filter==='all'||(state.filter==='review'?!!problem(c):c.locked)));
}
function emptyBlock(key,title,desc,cta=''){
  return `<div class="empty"><span class="empty-icon">${icon(key,30)}</span><strong>${esc(title)}</strong><p>${esc(desc)}</p>${cta}</div>`;
}
function highlight(text,hit){
  if(!hit)return esc(text);
  const idx=text.toLowerCase().indexOf(hit.toLowerCase());
  if(idx===-1)return esc(text);
  return esc(text.slice(0,idx))+'<mark>'+esc(text.slice(idx,idx+hit.length))+'</mark>'+esc(text.slice(idx+hit.length));
}
function rowHTML(c,i){
  const active=state.selected===c.id,err=problem(c);
  const top=c.target||c.source,second=c.target?c.source:'';
  const attrs='data-id="'+c.id+'"',number=pad(i+1);
  const title=err?'待校对 · '+err.type:'';
  const status=c.locked?tool('lock','lock','解除锁定',attrs,13):err?
    `<button class="issue-shortcut" data-act="reviewItem" data-tip="${title}" aria-label="${title}" ${attrs}>${icon('circle-alert',14)}</button>`:c.done?icon('check',14):'';
  const timing=`<button class="time-stub row-time" data-act="${c.pending?'jump':'timing'}" ${attrs} data-tip="调整第 ${i+1} 句的入点和出点" aria-label="第 ${i+1} 句 · ${stamp(c.from,true)} 至 ${stamp(c.to,true)}"><span class="tc-in">${stamp(c.from,true)}</span><span class="tc-out">${stamp(c.to,true)}</span><span class="tc-short">${stamp(Math.floor(c.from),true,0)}</span></button>`;
  const copy=c.pending?'<button class="pending-sentence" data-act="jump" '+attrs+'>'+icon('audio-lines',16)+' 待识别，点击优先处理</button>':
    `<div class="cue-copy" data-act="jump" ${attrs} role="button" tabindex="0" title="单击定位 · 双击修改文字">
       <div class="cue-main">${highlight(top,state.query||err?.hit)||'<span class="faint">双击添加文字</span>'}</div>
       ${second?'<div class="cue-minor">'+highlight(second,state.query)+'</div>':err?.type==='缺译'?'<div class="missing">待补译</div>':''}
     </div>`;
  return `<article class="cue${active?' active':''}${c.pending?' waiting':''}" data-cue="${c.id}" aria-label="第 ${i+1} 句">
     <div class="cue-index"><button class="mini-frame" data-act="jump" ${attrs} aria-label="定位到第 ${i+1} 句" style="${thumbStyle(c)}"><span class="cue-no">${number}</span></button><div class="row-state">${status}</div></div>
     ${timing}<div class="cue-body">${copy}</div>
     ${c.pending?'':`<div class="cue-actions">${tool('headphones','listen','回听本句',attrs,16)}${tool('ellipsis','cueMenu','更多操作',attrs,16)}</div>`}
   </article>`;
}
function rowList(){
  const list=$('#rowList');if(!list)return;
  list.classList.toggle('numbered',!hasMedia()||state.p.kind==='audio');
  list.classList.toggle('hours',fullDuration()>=3600);list.classList.toggle('long',rows().length>99);
  const data=visibleCues(),cur=state.selected;
  const noData=!rows().length;
  const msg=noData?emptyBlock('captions','还没有字幕','导入已有字幕，或在播放位置添加第一句。',button('attachCaptions','导入字幕','file-text')+button('add','添加第一句','plus','primary')):
    state.query?emptyBlock('search','没有找到匹配的字幕','换个关键词，或清除筛选条件。',button('resetFilter','清除筛选')):
      state.filter==='review'?emptyBlock('circle-check','没有待校对项','可以继续查看全部字幕，或直接导出。',button('resetFilter','查看全部')):
      emptyBlock('lock','还没有锁定的字幕','在字幕的「更多操作」中可以锁定已确认的句子。');
  list.innerHTML=data.length?data.map(({c,i})=>rowHTML(c,i)).join(''):msg;
  if($('#resultCount'))$('#resultCount').textContent=data.length+' 条';
  list.onscroll=()=>{transcriptScroll.observe(list);hideTip();if(!isSample())drawFilm();};
  if(!isSample())drawFilm();
}
function captionPanel(){
  const count=state.filter==='all'?rows().length:state.filter==='review'?issues().length:rows().filter(c=>c.locked).length;
  const name=state.filter==='all'?'全部字幕':state.filter==='review'?'待校对':'已锁定';
  const start=`<div class="panel-heading cap-heading"><div class="filters">
      <button class="filter-title" data-act="filterMenu">${name}<span>${count}</span>${icon('chevron-down',15)}</button>
    </div><div class="flex"></div>${tool('timer','precision','展开完整时间码','id="precision"',16)}${tool('locate-fixed','locate','回到当前字幕', '',16)}${tool('search','search','查找和替换  Ctrl F', '',17)}${tool('plus','add','新增字幕  N', '',18)}${tool('ellipsis','panelMenu','文稿选项')}${tool('x','hidePane','收起文稿  Ctrl B','',16)}</div>`;
  const find=state.search?`<div class="search-area">
    <div class="field-icon">${icon('search',16)}<input id="query" value="${esc(state.query)}" placeholder="查找原文或译文" autocomplete="off" aria-label="查找原文或译文"><span id="resultCount"></span>${tool('x','search','关闭查找','',15)}</div>
    <div class="replace-row"><input id="replace" value="${esc(state.replacement||'')}" placeholder="替换为" aria-label="替换为">${button('replaceAll','全部替换','','compact')}</div>
  </div>`:'';
  return start+find+`<div id="rowList" class="scroll"></div>`;
}
function focusRow(force=false){
  const list=$('#rowList'),item=$('#rowList .cue.active');
  if(!list||!item||!force&&transcriptScroll.manual)return;
  const y=item.getBoundingClientRect().top-list.getBoundingClientRect().top;
  if(y<0||y+item.offsetHeight>list.clientHeight+1)transcriptScroll.move(list,list.scrollTop+y-Math.max(0,(list.clientHeight-item.offsetHeight)*.39));
}
function renderPanel(reset=false){
  const old=reset?0:($('.scroll',panel)?.scrollTop||0);
  const views={captions:captionPanel,projects:projectPanel,review:reviewPanel,translation:translationPanel,style:stylePanel};
  panel.innerHTML=views[state.tab]();
  if(state.tab==='captions')rowList();
  const list=$('.scroll',panel);
  if(state.tab==='captions'){
    if(reset)transcriptScroll.resume(list);
    transcriptScroll.move(list,old);
  }else if(list)list.scrollTop=old;
}
function projectPanel(){
  const items=state.projects.slice().sort((a,b)=>b.updated-a.updated).map(p=>{
    const active=p.id===state.p.id,ready=p.rows.filter(c=>!c.pending).length;
    const info=p.kind==='sample'?p.isReplay?'出稿演示':'示例项目':sources.has(p.id)?'本地媒体':p.mediaName?'待关联文件':'字幕文件';
    return `<div class="project-row ${active?'selected':''}">
      <button class="project-action" data-act="openProject" data-id="${p.id}">
        <span class="thumb ${p.kind==='sample'?'picture '+(p.reel==='color'?'warm':'ice'):''}">${p.kind==='sample'?'':icon(p.kind==='audio'?'audio-lines':p.kind==='video'?'file-video-2':'file-text',22)}</span>
        <span class="flex"><strong>${esc(p.name)}</strong><small>${info} · ${stamp(p.duration,true,0)} · ${ready===p.rows.length?ready:ready+'/'+p.rows.length} 句</small></span>
      </button>${tool('ellipsis','projectMenu','项目选项','data-id="'+p.id+'"')}</div>`;
  }).join('');
  return heading('我的项目',state.projects.length,button('import','导入','plus','compact'))+
    `<div class="scroll padded"><div class="project-list">${items}</div>
      <div class="group"><h3>体验完整流程</h3><p>用 38 秒的内置样片模拟逐段出稿，原项目中的修改会保留。</p>${button('demo','从头体验自动出稿','circle-play','secondary')}</div>
      <div class="group"><h3>本地文件</h3><p>字幕稿会保存在本机。重新打开本地视频项目时，需再次选择媒体文件。</p>${button('attachMedia','关联视频或音频','folder-open','ghost')}${button('attachCaptions','导入字幕','file-text','ghost')}</div>
    </div>`;
}
function reviewPanel(){
  const list=issues();
  const header=heading('字幕校对',list.length+' 项',button('captions','返回文稿','captions','compact'));
  if(!list.length)return header+emptyBlock('circle-check',pendingCount()?'当前片段已检查':'没有待校对项',pendingCount()?'出稿后会继续检查新片段。':'可以回听全文，或预览导出内容。',button('export','导出字幕','arrow-up-from-line','primary'));
  const selected=list.includes(current())?current():list[0];
  return header+`<div class="scroll padded review-content">${list.map(c=>{
    const e=problem(c),i=indexOfCue(c),active=selected===c;
    return `<section class="issue ${active?'chosen':''}">
       <button class="issue-label" data-act="reviewJump" data-id="${c.id}"><span class="issue-tag">${icon('circle-alert',15)} ${e.type}</span>${stamp(c.from,true,2)}<span class="flex"></span>第 ${i+1} 句 ${icon(active?'chevron-up':'chevron-down',15)}</button>
       <div class="review-text">${highlight(c.target||c.source,e.hit)}</div>
       ${active?`<div class="issue-detail"><p>${esc(e.reason)}</p>
         ${e.proposal?'<div class="suggestion"><small>建议译文</small>'+esc(e.proposal)+'</div>':''}
         <div class="actions-line">${tool('headphones','listen','回听本句','data-id="'+c.id+'"')}
         ${tool('pencil','edit','手动编辑','data-id="'+c.id+'"')}
         <span class="flex"></span>
         ${c.locked?button('lock','解除锁定','lock-open','compact','data-id="'+c.id+'"'):`${['空白','时间','重叠'].includes(e.type)?'':button('ignore','保留原稿','','ghost','data-id="'+c.id+'"')}${button(e.proposal?'accept':e.type==='空白'||e.type==='待复核'||e.type==='缺译'?'edit':'timing',e.proposal?(e.type==='缺译'?'补译这句':'采纳'):'调整',e.proposal?'check':'pencil','primary compact','data-id="'+c.id+'"')}`}
         </div></div>`:''}</section>`;
  }).join('')}<p class="hint">校对建议只针对当前片段。已锁定的字幕不会自动改动。</p></div>`;
}
function translationPanel(){
  const missing=visibleRows().filter(c=>!c.target.trim()&&c.source.trim());
  const has=visibleRows().filter(c=>!!c.target.trim());
  const c=current()||visibleRows()[0];
  return heading('翻译',null,tool('captions','captions','返回字幕文稿'))+`<div class="scroll padded">
    <div class="group first"><h3>译文进度 <span class="count-right">${has.length} / ${visibleRows().length} 句</span></h3>
    <progress max="${visibleRows().length||1}" value="${has.length}"></progress>
    <p>${usesSampleText()?'英语 → 简体中文 · 使用样片预置译文':'导入与原文时间对应的字幕文件作为译文，或逐句填写。'}</p>
    <div class="actions-line">${usesSampleText()?button('translateMissing',missing.length?'补译缺失的 '+missing.length+' 句':'译文已齐全','languages','primary compact',missing.length?'':'disabled'):''}
    ${button('attachTranslation','导入译文','file-up','compact')}</div></div>
    ${c&&!c.pending?`<div class="group">
      <div class="actions-line"><h3>当前第 ${indexOfCue(c)+1} 句</h3><span class="flex"></span>${tool('chevron-left','prevCue','上一句')}${tool('headphones','listen','回听本句','data-id="'+c.id+'"')}${tool('chevron-right','nextCue','下一句')}</div>
      <small>原文</small><div class="review-text">${esc(c.source)}</div>
      <small>译文</small><div class="review-text">${esc(c.target||'尚未翻译')}</div>
      <div class="actions-line">${button('edit','编辑此句','pencil','compact','data-id="'+c.id+'"')}
      ${isSample()&&captionBook()[c.ref]?button('retranslate','重新翻译','refresh-cw','compact','data-id="'+c.id+'" '+(c.locked?'disabled':'')):''}</div></div>`:''}
    ${missing.length?`<div class="group"><h3>待补译</h3>${missing.map(r=>`<button class="jump-result" data-act="jump" data-id="${r.id}"><small>${stamp(r.from,true,1)}</small>${esc(r.source)}</button>`).join('')}</div>`:''}
    <div class="group"><h3>术语与用词</h3><p>批量更正当前文稿中的人名、地名或专有名词。</p>${button('search','查找和替换','replace-all','compact')}</div>
  </div>`;
}

function stylePanel(){
  const s=state.p.style;
  const pick=(key,choices)=>`<div class="seg-control">${Object.entries(choices).map(([id,label])=>`<button data-act="styleChoice" data-key="${key}" data-val="${id}" aria-pressed="${s[key]===id}">${label}</button>`).join('')}</div>`;
  const slider=(key,name,lo,hi,unit)=>`<label class="range-field">${name}<span class="flex"></span><output>${s[key]}${unit}</output><input type="range" class="slider" data-style="${key}" min="${lo}" max="${hi}" value="${s[key]}" style="--pct:${100*(s[key]-lo)/(hi-lo)}%" data-unit="${unit}"></label>`;
  return heading('字幕样式',null,button('resetStyle','恢复默认','rotate-ccw','compact'))+
  `<div class="scroll padded"><div class="group first"><h3>显示方式</h3>
    <select id="layout" data-style-choice="layout">${Object.entries(views).map(([key,name])=>'<option value="'+key+'" '+(s.layout===key?'selected':'')+'>'+name+'</option>').join('')}</select>
    <h3>画幅预览</h3>${pick('ratio',{auto:'原始',wide:'16:9',vertical:'9:16',square:'1:1'})}</div>
    <div class="group"><h3>预设样式</h3>
      <div class="presets">${['经典白字','电影黄','深色底'].map((name,i)=>`<button class="preset" data-act="preset" data-val="${i}" aria-label="${name}" aria-pressed="${i===2?s.background>=50:i===1?s.color==='#ffe08a'&&s.background<50:s.color==='#ffffff'&&s.background<50}"><div class="picture preset-${i}"><span>海岸</span></div>${name}</button>`).join('')}</div>
    </div>
    <div class="group"><h3>字体</h3><div class="actions-line">${pick('face',{sans:'黑体',serif:'宋体'})}<button class="icon-btn" data-act="bold" aria-label="加粗" aria-pressed="${s.bold}">${icon('bold',16)}</button><label class="color-field" title="文字颜色"><input type="color" data-style="color" value="${s.color}" aria-label="文字颜色"><span>颜色</span></label></div>
     ${slider('font','字号',20,52,' px')}${slider('position','底部间距',2,40,'%')}${slider('shadow','描边',0,5,' px')}${slider('background','背景不透明度',0,90,'%')}</div>
     <p class="hint">画幅只影响预览。ASS 文件保留基础样式，SRT 和 VTT 保留字幕文字与时间。</p></div>`;
}
function applyStyle(patch){
  commit('修改样式',()=>Object.assign(state.p.style,patch));
  drawProjection();requestAnimationFrame(fitFrame);
}
function showReview(c){
  if(c){goCue(c);state.selected=c.id;}
  switchTab('review');
  const item=$('.issue.chosen');
  if(item)item.scrollIntoView({block:'nearest'});
}
function resolveIssue(c,accept){
  if(!c||c.locked)return;
  const e=problem(c);
  if(!e)return;
  const idx=indexOfCue(c);
  commit(accept?'采纳建议':'保留原稿',()=>{
    if(accept&&e.proposal)c.target=e.proposal;
    c.issue=null;c.done=true;c.stale=false;
  });
  toast(accept?'已更新第 '+(idx+1)+' 句':'已保留原稿');
  const next=issues().find(r=>indexOfCue(r)>idx)||issues()[0];
  if(next&&state.tab==='review')showReview(next);
  else if(state.tab==='captions')focusRow();
}
function playOrSelect(c,play){
  if(!c)return;
  goCue(c,play);
  if(state.tab==='translation')renderPanel();
}
function findCommand(){
  state.search=state.tab!=='captions'||!state.search;
  if(!state.search)state.query='';
  switchTab('captions');
  if(state.search)$('#query').focus();
}
function replaceAll(){
  const search=state.query,replace=state.replacement||'';
  if(!search.trim())return toast('先输入要查找的文字','info');
  if(!replace.trim())return toast('请输入替换后的文字','info');
  const exp=new RegExp(search.replace(/[.*+?^$()|[\]\\]/g,'\\$&'),'gi');
  const matches=visibleCues().map(e=>e.c).filter(c=>!c.locked&&!c.pending);
  if(!matches.length)return toast('没有可修改的匹配项，锁定句会被跳过','info');
  showModal('替换匹配文字',`<p>将 ${matches.length} 条字幕中的「${esc(search)}」替换为「${esc(replace)}」。已锁定的字幕会保留。</p>`,button('confirmReplace','替换 '+matches.length+' 句','replace-all','primary'),()=>{});
  state.onReplace=()=>{
    commit('批量替换',()=>{
      matches.forEach(c=>{
        const a=c.source;c.source=a.replace(exp,()=>replace);c.target=c.target.replace(exp,()=>replace);
        c.done=false;c.issue=null;c.stale=!!c.target&&a!==c.source;
      });
    });closeModal();state.query=replace;renderPanel();toast('已更新 '+matches.length+' 条字幕');
  };
}
