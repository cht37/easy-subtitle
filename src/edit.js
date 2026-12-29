'use strict';

function editable(c){
  if(!c){toast('请先选择一条字幕','info');return false;}
  if(c.pending){priority(c);toast('片段还在出稿，已优先安排','audio-lines');return false;}
  if(c.locked){toast('这句已锁定，解锁后即可修改','lock');return false;}
  return true;
}
function updateText(c,source,target){
  const changed=c.source!==source;
  if(!changed&&target===c.target)return;
  c.stale=changed&&!!target&&c.target===target;
  c.source=source;c.target=target;c.issue=null;c.done=false;
  if(target&&state.p.style.layout==='source'&&!state.p.wantTranslation)state.p.style.layout='dual';
  if(target)state.p.wantTranslation=true;
}
function inlineEdit(c,el){
  if(!editable(c))return;
  pausePlayback();
  if(atTime(state.p.at)!==c)goCue(c);
  const key=el.matches('.cue-minor')||!c.target?'source':'target';
  const box=document.createElement('textarea');
  box.className='inline-editor';box.rows=1;box.value=c[key];
  box.setAttribute('aria-label',key==='source'?'修改原文':'修改译文');
  el.replaceChildren(box);el.classList.add('inline-active');
  const saved=c[key];
  let finished=false;
  function finish(save){
    if(finished)return;
    finished=true;
    const next=box.value.trim();c[key]=saved;
    if(save&&next!==saved&&!!(next||(key==='source'?c.target:c.source))){
      commit('编辑字幕',()=>updateText(c,key==='source'?next:c.source,key==='target'?next:c.target));
    }else{
      if(save&&!next)toast('两行不能同时留空，可使用删除字幕','info');
      refresh();
    }
    state.refreshDue=false;focusRow();
  }
  const size=()=>{box.style.height='auto';box.style.height=Math.min(150,box.scrollHeight+2)+'px';};
  size();box.focus({preventScroll:true});box.select();
  box.addEventListener('input',()=>{
    size();
    c[key]=box.value;drawProjection();c[key]=saved;
  });
  box.addEventListener('blur',()=>finish(true),{once:true});
  box.addEventListener('click',e=>e.stopPropagation());
  box.addEventListener('keydown',e=>{
    if(e.isComposing||e.keyCode===229)return;
    e.stopPropagation();
    if(e.key==='Escape'||e.key==='Enter'&&!e.shiftKey){e.preventDefault();finish(e.key==='Enter');}
  });
}
function insertionSlot(){
  const t=state.p.at,d=fullDuration(),gaps=[];
  let start=0;
  const add=(lo,hi)=>{
    if(hi-lo<.12)return;
    const a=clamp(t,lo,Math.max(lo,hi-.25)),b=Math.min(a+2.5,hi);
    gaps.push({from:round(a),to:round(b),distance:lo<=t&&t<hi?0:lo>=t?lo-t:(t-hi)+1});
  };
  for(const r of rows()){add(start,r.from);start=Math.max(start,r.to);}
  add(start,d);
  if(!gaps.length&&state.p.kind==='text')return {from:d+.05,to:d+2.55};
  return gaps.sort((a,b)=>a.distance-b.distance)[0];
}
function editDialog(c,mode='edit'){
  const adding=mode==='add',timing=mode==='timing';
  let hint='';
  if(adding){
    const slot=insertionSlot();
    if(!slot)return toast('没有空白间隔，可先拆分字幕或缩短相邻句','info');
    c=cue(slot.from,slot.to);
    if(Math.abs(slot.from-state.p.at)>.01)hint='当前位置已有字幕，已选取附近的一段空白。';
    if(c.to-c.from<.65)hint+=' 此处不足 0.65 秒，可以调整相邻字幕后再添加。';
    seek(c.from,false);
  }else{
    if(!editable(c))return;
    if(current()!==c||atTime(state.p.at)!==c)goCue(c);
  }
  const input=(prop,label)=>`<label>${label}<input class="time-field" type="text" autocomplete="off" id="ed-${prop}" value="${stamp(c[prop],true)}" ${timing&&prop==='from'?'data-focused':''}></label>`;
  const title=adding?'新增字幕':(timing?'调整时间':'编辑字幕')+' · 第 '+(indexOfCue(c)+1)+' 句';
  showModal(title,`<div class="pair">${input('from','开始时间')}${input('to','结束时间')}</div>
     <div class="mini-detail"><span id="durationHint">时长 ${round(c.to-c.from)} 秒</span><span class="flex"></span>时间精度 0.001 秒</div>
     ${hint?'<p class="hint">'+hint+'</p>':''}
     <label>原文<textarea id="ed-source" rows="2" ${!timing&&(adding||!c.target)?'data-focused':''} placeholder="输入原文">${esc(c.source)}</textarea></label>
     <label>译文<textarea id="ed-target" rows="2" ${!timing&&!adding&&c.target?'data-focused':''} placeholder="选填">${esc(c.target)}</textarea></label>
     <p class="hint">Ctrl + Enter 保存，Esc 取消。</p>`,button('save',adding?'添加字幕':'保存修改','check','primary'),()=>{
    const from=readTime($('#ed-from').value),to=readTime($('#ed-to').value);
    const source=$('#ed-source').value.trim(),target=$('#ed-target').value.trim();
    if(!source&&!target)return formError('至少填写一行字幕。');
    if(!Number.isFinite(from)||!Number.isFinite(to)||to<=from||from<0)return formError('请检查时间，例如 00:06.820。结束时间应晚于开始时间。');
    if(to>Math.max(state.p.duration,adding?0:c.to)+.002&&hasMedia())return formError('结束时间超过媒体时长。');
    if((adding||from!==c.from||to!==c.to)&&rows().some(r=>r!==c&&r.from<to&&r.to>from))return formError('时间与其他字幕重叠，请调整入点或出点。');
    closeModal();
    commit(adding?'添加字幕':timing?'调整时间':'编辑字幕',()=>{
      c.from=from;c.to=to;updateText(c,source,target);
      if(adding){rows().push(c);state.filter='all';state.query='';state.tab='captions';}
      rows().sort((a,b)=>a.from-b.from);state.selected=c.id;
      if(state.p.kind==='text')state.p.duration=captionLength(rows());
    });
    seek(from+.005,false);focusRow(true);toast(adding?'已添加字幕':'已保存修改');
  },'edit');
  $$('.time-field').forEach(n=>n.oninput=()=>{
    const d=readTime($('#ed-to').value)-readTime($('#ed-from').value);
    $('#durationHint').textContent=d>0?'时长 '+round(d)+' 秒':'请检查起止时间';
  });
  if(!adding)for(const item of $$('#modal textarea'))item.oninput=()=>{
    const a=c.source,b=c.target;
    c.source=$('#ed-source').value;c.target=$('#ed-target').value;
    drawProjection();c.source=a;c.target=b;
  };
}
function splitPhrase(text,ratio){
  const chars=Array.from(text);
  if(chars.length<2)return [text,''];
  const ideal=chars.length*ratio;
  const gaps=[];
  for(let i=1;i<chars.length;i++)if(/\s/.test(chars[i])||/[,，。；？！.!?]/.test(chars[i-1]))gaps.push(i);
  let edge=clamp(Math.round(ideal),1,chars.length-1);
  if(gaps.length)edge=gaps.sort((a,b)=>Math.abs(a-ideal)-Math.abs(b-ideal))[0];
  return [chars.slice(0,edge).join('').trim(),chars.slice(edge).join('').trim()];
}
function splitCue(c){
  if(!editable(c))return;
  const d=c.to-c.from;
  if(d<.28)return toast('片段太短，无法继续拆分','info');
  const at=state.p.at;
  const mid=round(at-c.from>=.12&&c.to-at>=.12?at:(c.from+c.to)/2);
  const ratio=(mid-c.from)/d;
  const [a,b]=splitPhrase(c.source,ratio),[x,y]=splitPhrase(c.target,ratio);
  if(!(a||x)||!(b||y))return toast('文字太少，无法继续拆分','info');
  pausePlayback();
  commit('拆分字幕',()=>{
    const second=cue(mid,c.to,b,y);
    Object.assign(c,{to:mid,source:a,target:x,issue:null,done:false,stale:false});
    delete c.ref;
    rows().splice(indexOfCue(c)+1,0,second);state.selected=second.id;
  });
  seek(mid+.005,false);focusRow(true);
  toast('已在 '+stamp(mid,true)+' 拆分，可撤销');
}
function joinPhrase(a,b){
  return [a,b].filter(Boolean).join(/[\w.,?!;:"']$/.test(a)&&/^[a-zA-Z0-9]/.test(b)?' ':'');
}
function mergeCue(c){
  if(!editable(c))return;
  const i=indexOfCue(c),next=rows()[i+1];
  if(!next||next.locked||next.pending)return toast('下一句不存在、已锁定或尚未出稿','info');
  pausePlayback();
  commit('合并字幕',()=>{
    Object.assign(c,{to:next.to,source:joinPhrase(c.source,next.source),target:joinPhrase(c.target,next.target),issue:null,done:false,stale:!!c.target!==!!next.target});
    delete c.ref;rows().splice(i+1,1);state.selected=c.id;
  });
  seek(c.from+.006,false);focusRow(true);toast('已合并相邻两句');
}
function removeCue(c){
  if(!editable(c))return;
  const i=indexOfCue(c);
  confirmDialog('删除第 '+(i+1)+' 句',`<p>${esc(c.target||c.source)}</p><p class="hint">将一并删除本句的原文和译文，可通过撤销恢复。</p>`,'删除字幕',()=>{
    commit('删除字幕',()=>{rows().splice(i,1);state.selected=(rows()[i]||rows()[i-1])?.id;});
    if(current())goCue(current());
    toast('已删除 1 句，按 Ctrl + Z 撤销');
  },true);
}
function lockCue(c){
  if(!c||c.pending)return;
  commit(c.locked?'解锁字幕':'锁定字幕',()=>{c.locked=!c.locked;});
  toast(c.locked?'本句已锁定，将跳过批量修改':'已解除锁定',c.locked?'lock':'lock-open');
}

function jumpDialog(){
  showModal('跳转到时间',`<label>时间码或秒数<input id="jumpTo" data-focused class="time-field" value="${stamp(state.p.at,true)}"></label><p class="hint">总时长 ${stamp(fullDuration(),true)}，可输入 00:12.500 或 12.5。</p>`,button('save','跳转','arrow-right','primary'),()=>{
    const t=readTime($('#jumpTo').value);
    if(!Number.isFinite(t)||t>fullDuration())return formError('请输入媒体范围内的时间。');
    closeModal();seek(t);focusRow(true);
  });
}
function offsetDialog(){
  if(!visibleRows().length)return toast('请先添加字幕','info');
  showModal('批量调整时间',`<div class="pair"><label>方向<select id="moveDir"><option value="1">延后</option><option value="-1">提前</option></select></label>
    <label>毫秒<input id="moveMs" type="number" min="1" step="1" value="100" data-focused></label></div>
    <label>范围<select id="moveRange"><option value="all">全部已出稿字幕</option><option value="after">从当前句到末尾</option><option value="one">仅当前句</option></select></label>
    <p class="hint">不改变每句时长，跳过锁定句。如果调整后有重叠或超出范围，会保留原时间。</p>`,button('save','应用','check','primary'),()=>{
    const first=indexOfCue(current()),range=$('#moveRange').value,ms=Number($('#moveMs').value);
    if(!Number.isInteger(ms)||ms<=0)return formError('请输入大于 0 的整数毫秒。');
    const delta=ms/1000*Number($('#moveDir').value);
    const edits=rows().filter((c,i)=>!c.pending&&!c.locked&&(range==='all'||(range==='after'?i>=first:i===first)));
    if(!edits.length)return formError('没有可以调整的字幕，请检查锁定状态。');
    const ids=new Set(edits.map(c=>c.id));let end=0;
    for(const c of rows()){
      const shift=ids.has(c.id)?delta:0;
      if(round(c.from+shift)<0||hasMedia()&&round(c.to+shift)>state.p.duration+.001)return formError('超出时间范围，请缩小偏移量。');
      if(round(c.from+shift)<end)return formError('调整后字幕之间存在重叠，请检查相邻句。');
      end=round(c.to+shift);
    }
    closeModal();commit('批量调整时间',()=>{
      for(const c of edits){c.from=round(c.from+delta);c.to=round(c.to+delta);}
      if(state.p.kind==='text')state.p.duration=captionLength(rows());
    });
    if(current())goCue(current());toast('已调整 '+edits.length+' 句');
  });
}
function translateSample(c){
  const match=r=>captionBook()[r.ref]?.[2]===r.source;
  if(c){
    if(!editable(c))return;
    if(!match(c))return toast('原文已修改，样片译文不再匹配，请手动编辑','info');
    const text=captionBook()[c.ref][3];
    if(text===c.target)return toast('现有译文与样片建议一致');
    confirmDialog('重新翻译本句',`<p>${esc(c.source)}</p><div class="suggestion"><small>样片预置译文</small>${esc(text)}</div><p class="hint">采用后会替换本句译文，其他句子不变。</p>`,'采用译文',()=>{
      commit('重新翻译',()=>{updateText(c,c.source,text);state.p.style.layout='dual';});
      goCue(c);toast('已更新当前译文');
    });
  }else{
    const gaps=visibleRows().filter(r=>!r.locked&&!r.target.trim()&&match(r));
    if(!gaps.length)return toast('缺译句已锁定或原文已修改，请手动填写','info');
    commit('补译缺失句',()=>{
      for(const r of gaps)updateText(r,r.source,captionBook()[r.ref][3]);
      state.p.style.layout='dual';
    });
    goCue(gaps[0]);toast('已补齐 '+gaps.length+' 句译文');
  }
}
