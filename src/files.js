'use strict';

const fileInput=$('#fileInput');
const captionExt=/\.(srt|vtt|ass|ssa)$/i;
const audioExt=/\.(mp3|aac|wav|flac|m4a|ogg|opus|aiff)$/i;
const stem=name=>name.replace(/\.[^./]+$/,'');
const soundFile=file=>file.type.startsWith('audio/')||audioExt.test(file.name);
const medium=file=>soundFile(file)||file.type.startsWith('video/')||/\.(mp4|webm|mkv|mov|m4v|avi|ogv)$/i.test(file.name);
function newProjectMenu(el){
  openPop(el,menuItem('pick','从本地文件新建','folder-open')+
    menuItem('newText','空白或粘贴文稿','file-text')+
    '<hr>'+menuItem('demo','用样片体验出稿','circle-play'));
}
function textProjectDialog(){
  let name='未命名文稿',n=1;
  while(state.projects.some(p=>p.name===name))name='未命名文稿 '+(++n);
  showModal('新建文稿',`<label>项目名称<input id="newName" maxlength="100" value="${name}" autocomplete="off" data-focused></label>
    <label>粘贴文稿（可选）<textarea rows="6" id="newText" spellcheck="false" placeholder="每行一句，也可直接粘贴 SRT、VTT 或 ASS 字幕"></textarea></label>
    <p class="hint" id="pasteInfo" aria-live="polite"></p>`,button('save','创建文稿','plus','primary'),()=>{
    const name=$('#newName').value.trim();
    if(!name)return formError('请输入项目名称。');
    let data=[];
    try{data=fromText();}catch(error){return formError(error.message);}
    const p=project(name,'text',[],60);
    useCaptions(p,data);
    if(!data.length)p.style.layout='dual';
    closeModal();activate(p);
    if(!data.length)editDialog(null,'add');
  },'new-text');
  const field=$('#newText'),hint=$('#pasteInfo');
  const timed=t=>/^\s*Dialogue:/im.test(t)?'x.ass':/^\s*[\d:.,]+\s*-->/m.test(t)?'x.srt':'';
  const lines=t=>t.split(/\r\n?|\n/).map(s=>s.trim()).filter(Boolean);
  function fromText(){
    const t=field.value.trim(),kind=timed(t);
    if(kind)return parseFile(t,kind);
    return lines(t).map((line,i)=>cue(i*3,i*3+3,line));
  }
  const feedback=()=>{
    const input=field.value.trim(),kind=timed(input);
    hint.textContent=!input?'留空创建空白项目，随时可以关联视频或音频。':kind?'将沿用粘贴字幕的时间码。':lines(input).length+' 句 · 暂按每句 3 秒排布，可在时间线上调整。';
  };
  field.oninput=feedback;feedback();
}
function importDialog(){
  showModal('导入素材',`<button class="drop-zone" data-act="pick">
      ${icon('folder-open',32)}<strong>拖入文件，或点击选择</strong>
      <span>视频、音频、SRT、VTT 或 ASS 字幕</span>
      <span>同时导入同名媒体和字幕，可直接开始编辑</span>
    </button>
    <button class="demo-row" data-act="demo"><span class="picture ${isSample()&&!colorReel()?'ice':'warm'}">${icon('circle-play',28)}</span>
      <span class="flex"><strong>从头体验自动出稿</strong><small>${isSample()&&!colorReel()?'冰岛南岸':'光影练习'} · 38 秒 · 英语转中英双语</small></span>${icon('chevron-right',18)}</button>
    <p class="hint note-icon">${icon('hard-drive',16)}<span>文件留在本机。样片用预置内容模拟识别和翻译，本地素材可播放、配字幕和导出。</span></p>`,'');
}
function pickFiles(intent='normal'){
  if(intent==='translation'&&!visibleRows().length)return toast('请先导入原文字幕','info');
  state.importIntent=intent;
  fileInput.multiple=intent==='normal';
  const captions='.srt,.vtt,.ass,.ssa',av='audio/*,video/*,.mkv,.m4a,.webm,.flac';
  fileInput.accept=intent==='normal'?av+','+captions:intent==='media'?av:captions;
  fileInput.value='';fileInput.click();
}
async function readCaptionFile(file){
  const buf=await file.arrayBuffer();
  const a=new Uint8Array(buf,0,Math.min(buf.byteLength,2));
  let encoding=a[0]===255&&a[1]===254?'utf-16le':a[0]===254&&a[1]===255?'utf-16be':'utf-8';
  let raw;
  try{raw=new TextDecoder(encoding,{fatal:true}).decode(buf);}
  catch{raw=new TextDecoder('gb18030').decode(buf);}
  return parseFile(raw,file.name);
}
function connectMedia(p,file){
  const old=sources.get(p.id);
  const url=URL.createObjectURL(file);
  sources.set(p.id,url);
  if(old&&![...sources.values()].includes(old))URL.revokeObjectURL(old);
  p.mediaName=file.name;p.kind=soundFile(file)?'audio':'video';
  peaksMap.delete(p.id);
  readPeaks(p,file,url);
}
async function readPeaks(p,file,url){
  if(!globalThis.AudioContext||file.size>50*1024*1024)return;
  const audio=new AudioContext({sampleRate:16000});
  try{
    const buf=await audio.decodeAudioData(await file.arrayBuffer());
    const pcm=buf.getChannelData(0),block=Math.max(1,Math.floor(buf.sampleRate/90));
    const output=new Uint8Array(Math.ceil(pcm.length/block));
    for(let i=0;i<output.length;i++){
      let max=0;
      for(let s=i*block;s<Math.min(pcm.length,(i+1)*block);s++)max=Math.max(Math.abs(pcm[s]),max);
      output[i]=Math.round(Math.min(1,Math.pow(max,.62)*1.18)*255);
    }
    if(sources.get(p.id)!==url)return;
    peaksMap.set(p.id,output);
    if(p===state.p){state.peaks=output;drawWave();}
  }catch{/* 浏览器不支持解码时仍然可以对照视频编辑。 */}
  finally{audio.close().catch(()=>{});}
}
function captionLength(data){return data.reduce((hi,c)=>Math.max(hi,c.to),0);}
function useCaptions(p,data){
  p.rows=data;p.at=data.length?data[0].from+.006:0;
  p.wantTranslation=data.some(c=>c.target);
  p.style.layout=p.wantTranslation?'dual':'source';
  if(p.kind==='text')p.duration=captionLength(data)||60;
}
function linkTranslation(data,fileName){
  const unfilled=visibleRows().filter(c=>!c.locked&&!c.target.trim());
  const pool=new Set(data);
  const pairs=[];
  for(const c of unfilled){
    const other=data.find(t=>pool.has(t)&&Math.abs(t.from-c.from)<=.35&&Math.min(t.to,c.to)>Math.max(t.from,c.from));
    if(!other)continue;
    pool.delete(other);
    pairs.push([c,other.target||other.source]);
  }
  if(!pairs.length)return toast(unfilled.length?'没有找到开始时间相差 0.35 秒以内的缺译句':'没有可补译的空白句，已锁定的字幕会跳过','info',4800);
  const [a,b]=pairs[0];
  confirmDialog('匹配译文',`<p>从「${esc(fileName)}」匹配到 ${pairs.length} / ${unfilled.length} 条空白译文。仅补充起点相差不超过 0.35 秒且时间有重合的字幕，保留已有译文和已锁定句。</p>
    <div class="suggestion"><small>匹配示例 · ${stamp(a.from,true)}</small>${esc(a.source)}<div>${esc(b)}</div></div>`,'补译 '+pairs.length+' 句',()=>{
    commit('导入译文',()=>{
      pairs.forEach(([c,v])=>{c.target=v;c.issue=null;c.done=false;c.stale=false;});
      state.p.wantTranslation=true;state.p.style.layout='dual';
    });
    switchTab('translation');toast('已补齐 '+pairs.length+' 条译文');
  });
}

const formats={srt:'SRT',vtt:'WebVTT',ass:'ASS',txt:'TXT'};
const formatNotes={
  srt:'带时间码的通用字幕，适合常用播放器和剪辑软件。',
  vtt:'带时间码的网页字幕，使用 UTF-8 编码。',
  ass:'保留基础字体、颜色和位置。不同播放器的排版会有差异。',
  txt:'只导出文字，段落之间留一行空白。'
};
const exportViews={dual:'双语 · 译文在上',reverse:'双语 · 原文在上',source:'仅原文',target:'仅译文'};
function options(labels,selected){
  return Object.keys(labels).map(k=>`<option value="${k}" ${k===selected?'selected':''}>${esc(labels[k])}</option>`).join('');
}
function exportDialog(){
  if(!visibleRows().length)return toast('请先添加或导入字幕','info');
  const style=state.p.style,s=style.layout==='off'?'dual':style.layout;
  const layout=visibleRows().every(c=>!c.target)?'source':s;
  state.exportData=clone(rows());state.hasExportName=false;
  const index=Math.max(0,indexOfCue(current()));
  const first=index+1;
  showModal('导出字幕',`<div id="exportFields">
      <div class="format-buttons">${Object.entries(formats).map(([type,label])=>`<button data-act="format" data-val="${type}" aria-pressed="${type==='srt'}">${label}</button>`).join('')}</div>
      <p id="formatNote" class="hint"></p>
      <div class="pair">
        <label>字幕内容<select id="outLayout">${options(exportViews,layout)}</select></label>
        <label>导出范围<select id="outRange"><option value="all">全部已出稿字幕</option><option value="segment">指定片段</option></select></label>
      </div>
      <div class="out-bounds" hidden><div class="pair"><label>起始句<input id="outFrom" type="number" min="1" max="${rows().length}" value="${first}"></label>
      <label>结束句<input id="outTo" type="number" min="1" max="${rows().length}" value="${Math.min(first+2,rows().length)}"></label></div>
      <label class="check-line"><input type="checkbox" id="outShift">将片段起点归零</label></div>
      <div class="preview-title">文件预览<span class="flex"></span><small id="exportCount"></small></div>
      <pre id="exportPreview" tabindex="0"></pre>
      <div class="hint note-icon" id="exportWarn"></div>
      <label>文件名<span class="file-field"><input id="outName" maxlength="110" autocomplete="off" spellcheck="false"><span id="outExt"></span></span></label>
    </div>`,button('download',nativeShell?'另存为…':'下载字幕','download','primary'),downloadCaptions,'export');
  updateExport();
  $('#exportFields').addEventListener('input',e=>{
    if(e.target.id==='outName'){state.hasExportName=true;return;}
    updateExport();
  });
}
function exportParams(){
  const segment=$('#outRange').value==='segment';
  const from=segment?Number($('#outFrom').value):1,to=segment?Number($('#outTo').value):state.exportData.length;
  const valid=Number.isInteger(from)&&Number.isInteger(to)&&from>0&&from<=to&&to<=state.exportData.length;
  const data=valid?state.exportData.slice(from-1,to):[];
  const format=$('.format-buttons [aria-pressed=true]').dataset.val;
  const layout=$('#outLayout').value;
  const offset=segment&&$('#outShift').checked&&data.length?data[0].from:0;
  const prepared=data.filter(c=>!c.pending);
  const count=prepared.filter(c=>linesFor(c,layout).length).length;
  const oneLang=['target','source'].includes(layout);
  const partial=!oneLang&&prepared.filter(c=>linesFor(c,layout).length===1).length;
  const unready=data.length-prepared.length,skip=prepared.length-count;
  return {data,format,layout,offset,segment,from,to,count,valid,partial,unready,skip,draft:!!(partial||unready||skip)};
}
function updateExport(){
  const {data,format,layout,offset,segment,from,to,count,valid,partial,unready,skip,draft}=exportParams();
  $('.out-bounds').hidden=!segment;
  $('#formatNote').textContent=formatNotes[format];
  $('#outExt').textContent='.'+format;
  const lines=data.filter(c=>!c.pending&&linesFor(c,layout).length);
  $('#exportPreview').textContent=count?encodeRows(lines.slice(0,10),format,layout,state.p.style,offset).trim()+(count>10?'\n…':''):'暂无可以导出的内容';
  $('#exportCount').textContent=count+' 句 · UTF-8';
  const notes=[];
  if(!valid)notes.push('请输入有效的起始句与结束句');
  else{
    if(unready)notes.push(unready+' 句尚未出稿，将跳过');
    if(partial)notes.push(partial+' 句只有一种语言，将保留现有文字');
    if(skip)notes.push(skip+' 句没有对应文字，将跳过');
    if(!count)notes.push('请更换字幕内容或导出范围');
  }
  const warn=$('#exportWarn');
  warn.hidden=!notes.length;
  if(notes.length)warn.innerHTML=icon('circle-alert',15)+'<span>'+esc(notes.join('。'))+'。</span>';
  const fname=[state.p.name,segment?'第'+from+'-'+to+'句':'',layout==='source'?'原文':layout==='target'?'译文':'双语',draft?'草稿':''].filter(Boolean).join('_');
  if(!state.hasExportName)$('#outName').value=fname;
  $('#modal [data-act="download"]').disabled=!count||!valid;
}
function downloadCaptions(){
  const {data,format,layout,offset,count,valid}=exportParams();
  if(!count||!valid)return;
  const base=$('#outName').value.trim().replace(/[\\/:*?"<>|]/g,'_').replace(/\.(srt|vtt|txt|ass)$/i,'').replace(/[. ]+$/g,'');
  if(!base)return formError('请填写文件名');
  const content=encodeRows(data,format,layout,state.p.style,offset);
  const url=URL.createObjectURL(new Blob([content],{type:format==='vtt'?'text/vtt;charset=utf-8':'text/plain;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download=base+'.'+format;
  document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
  closeModal();if(!nativeShell)toast('已发送下载请求 · '+count+' 句 '+formats[format],'download');
}
function attachCaptions(data,fileName){
  if(!rows().length){
    commit('导入字幕',()=>{useCaptions(state.p,data);state.selected=data[0].id;});
    seek(data[0].from+.006);switchTab('captions');
  }else{
    const copy=project(stem(fileName),state.p.kind,[],state.p.duration);
    copy.mediaName=state.p.mediaName;
    if(isSample())copy.reel=state.p.reel;
    if(sources.has(state.p.id))sources.set(copy.id,sources.get(state.p.id));
    if(state.peaks)peaksMap.set(copy.id,state.peaks);
    useCaptions(copy,data);activate(copy);
    toast('新字幕已另存为项目，原稿已保留');
  }
}
function choseSampleMedia(file){
  const p=project(stem(file.name),soundFile(file)?'audio':'video',clone(visibleRows()),state.p.duration);
  p.style=clone(state.p.style);p.at=state.p.at;
  for(const c of p.rows){delete c.ref;c.issue=null;}
  connectMedia(p,file);activate(p);
}
async function ingest(files,intent='normal'){
  if(!files.length)return;
  pausePlayback();closePop();closeModal();
  const notices=[];
  try{
    if(intent==='media'){
      if(!medium(files[0]))throw new Error('请选择视频或音频文件');
      if(isSample()){
        const f=files[0];
        confirmDialog('关联新媒体',`<p>要将当前文稿复制到「${esc(f.name)}」并创建新项目吗？样片会保留。只需导入视频时，可使用顶部的「导入」。</p>`,'创建项目',()=>choseSampleMedia(f));return;
      }
      const attach=()=>{
        connectMedia(state.p,files[0]);activate(state.p);toast('媒体已关联，字幕保持不变');
      };
      if(state.p.mediaName&&state.p.mediaName!==files[0].name){
        confirmDialog('关联新媒体','<p>将此项目的媒体切换为「'+esc(files[0].name)+'」，保留字幕和时间轴。</p>','切换媒体',attach);
      }else attach();
      return;
    }
    if(intent==='captions'||intent==='translation'){
      const data=await readCaptionFile(files[0]);
      if(intent==='translation')linkTranslation(data,files[0].name);
      else attachCaptions(data,files[0].name);
      return;
    }
    const subs=[],av=files.filter(medium);
    for(const f of files){
      if(captionExt.test(f.name)){
        try{subs.push({name:f.name,data:await readCaptionFile(f)});}
        catch(e){notices.push(f.name+' · '+e.message);}
      }else if(!medium(f))notices.push(f.name+' · 文件格式暂不支持');
    }
    const batch=[];
    for(const f of av){
      const base=stem(f.name);
      const idx=subs.findIndex(s=>stem(s.name).toLowerCase()===base.toLowerCase());
      const cap=idx!==-1?subs.splice(idx,1)[0]:null;
      const p=project(base,soundFile(f)?'audio':'video',[],cap?captionLength(cap.data):60);
      connectMedia(p,f);
      if(cap)useCaptions(p,cap.data);
      else p.style.layout='dual';
      batch.push(p);
    }
    for(const s of subs){
      const p=project(stem(s.name),'text',[],0);useCaptions(p,s.data);batch.push(p);
    }
    if(batch.length){
      state.projects.unshift(...batch);activate(batch[0],batch.length>1?'projects':'captions');
      if(batch.length>1)toast('已导入 '+batch.length+' 个项目');
      else toast(rows().length?'已载入 '+rows().length+' 条字幕':'媒体已导入，可添加或关联字幕');
    }
    if(notices.length)showModal('部分文件无法导入',notices.map(msg=>'<p>'+esc(msg)+'</p>').join(''),button('close','知道了','','primary'));
  }catch(e){toast(e.message||'无法读取文件，请换一个文件重试','triangle-alert',5000);}
}
function enableImports(){
  fileInput.addEventListener('change',()=>ingest([...fileInput.files],state.importIntent));
  let depth=0;
  const shield=$('#dropShield');
  const dragging=on=>{
    if(!on)depth=0;
    shield.hidden=!on||!!modal.open;
    modal.classList.toggle('dropping',on);
  };
  document.addEventListener('dragenter',e=>{
    if(!e.dataTransfer.types.includes('Files'))return;
    e.preventDefault();depth++;dragging(true);
  });
  document.addEventListener('dragover',e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault();});
  document.addEventListener('dragleave',()=>{if(--depth<=0)dragging(false);});
  document.addEventListener('drop',e=>{
    e.preventDefault();dragging(false);
    if(modal.open&&!$('.drop-zone'))return;
    ingest([...e.dataTransfer.files]);
  });
}
