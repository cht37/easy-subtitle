'use strict';
const one=q=>document.querySelector(q);
const pages=[
 ['04-studio','画面剪辑','直接在画面上双击改字，上下拖动可调整这一句的位置。','G　辅助线','T　时间线','空格　播放'],
 ['05-import','导入素材','一起拖入同名视频和字幕文件，沿用已有时间轴。','Ctrl O　导入','Ctrl N　新建或粘贴文稿'],
 ['06-draft','逐段出稿','点击待识别的第 5 句，跳过前面尚未处理的第 4 句。','样片演示','后台继续出稿','已改内容保留'],
 ['07-transcript','双语文稿','点一句话，镜头、字幕和播放头一起定位。','Ctrl B　侧栏','R　回听本句','L　循环'],
 ['08-timing','精调时间码','对照波形拖动原文或译文，两条轨道一起移动。','拖中间　移位','拖边缘　修剪','Alt　暂停吸附'],
 ['09-review','逐句校对','回听原句，再判断这里的 studio 用「工作室」还是「影棚」。','采纳建议','手动编辑','保留原稿'],
 ['10-translation','补齐译文','只补第 9 句。已确认的译文和锁定句保持不变。','样片预置翻译','本地项目支持导入译文'],
 ['11-style','字幕样式','切换方形画幅，检查双语字幕与人物的位置。','画幅预览','字体和配色','间距与底边'],
 ['12-search','命令与定位','同一输入框能查命令、找台词，也能输入时间码跳转。','Ctrl K　搜索','↑ ↓　选择','Enter　执行'],
 ['13-export','导出字幕','检查缺译、范围和文件内容，确认后再保存。','SRT','WebVTT','ASS','TXT']
];
const palette=[
 ['#262326','墨色','深色图形'],['#362B2C','暖灰','画面周围'],['#FE5553','珊瑚红','图形标志与工具'],['#F0F991','浅柠黄','播放头与选区'],['#B4B0B1','雾灰','辅助信息'],['#F4F3F2','暖白','主要文字']
];
const typography=[
 ['译文正文','Noto Sans SC','15 / 21'],['原文对照','Geist','13.5 / 19'],['项目与工具','Geist + Noto Sans SC','13 / 20'],['精确时间码','Geist Mono','11.2 / 21'],['轨道文字','Noto Sans SC','12.5 / 17']
];
const keys=[
 ['播放或暂停','Space'],['搜索命令、字幕或时间','Ctrl','K'],['展开或收起侧栏','Ctrl','B'],['切换画面辅助线','G'],['上一句或下一句','↑','↓'],['回听或循环当前句','R','L'],['拆分或合并下一句','S','M'],['编辑或新增字幕','Enter','N'],['撤销或重做','Ctrl','Z / Y'],['导出字幕','Ctrl','E']
];
one('.swatches').innerHTML=palette.map(([ink,title,note],k)=>`<div style="background:${ink};color:${[0,1].includes(k)?'#f6f3ee':'#201e20'}"><span>${title}<small>${note}</small></span><b>${ink}</b></div>`).join('');
one('#typeRows').innerHTML=typography.map(([use,face,size])=>`<div>${use}<small>${face}</small><b>${size}</b></div>`).join('');
one('#keyRows').innerHTML=keys.map(([name,...shortcuts])=>`<div><span>${name}</span>${shortcuts.map(k=>'<kbd>'+k+'</kbd>').join('')}</div>`).join('');
for(const [file,name,desc,...tags] of pages){
  const p=document.createElement('section');
  p.id=file.slice(0,2);p.className='page screen';p.dataset.name=name;p.dataset.file=file;
  p.innerHTML=`<div class="folio"><span>${p.id}</span><h2>${name}</h2><p>${desc}</p></div>
    <img class="workspace" src="screens/${file}.png" alt="${name}的 Windows 桌面窗口" width="1440" height="900">
    <div class="pageNote"><span>${tags.map(t=>'<b>'+t+'</b>').join('')}</span><span>EZ Subtitle　 /　1440 × 900</span></div>`;
  one('.handoff').before(p);
}
const all=Array.from(document.querySelectorAll('.page'));
const stage=one('#stage');
let pos=0,actual=false;
const jump=one('#jump');
jump.innerHTML=all.map(p=>`<option value="${p.id}">${p.id}　${p.dataset.name}</option>`).join('');
function fit(){
  const z=actual?1:Math.min((stage.clientWidth-36)/1600,(stage.clientHeight-36)/1050);
  stage.style.setProperty('--fit',Math.max(.1,z));
  one('#scale').textContent=actual?'适合窗口':'原始大小';
}
function openPage(i){
  pos=Math.max(0,Math.min(i,all.length-1));
  const p=all[pos];
  all.forEach((el,j)=>el.classList.toggle('current',j===pos));
  one('#prev').disabled=pos===0;
  one('#next').disabled=pos===all.length-1;
  const link=one('#svgFile');
  link.hidden=!p.dataset.file&&pos>1;
  link.href=p.dataset.file?'source/'+p.dataset.file+'.svg':'brand/mark-coral.svg';
  jump.value=p.id;
  history.replaceState(null,'','#'+p.id);
  stage.scrollTop=0;stage.scrollLeft=0;
  fit();
}
jump.onchange=()=>openPage(+jump.value-1);
one('#prev').onclick=()=>openPage(pos-1);
one('#next').onclick=()=>openPage(pos+1);
one('#scale').onclick=()=>{actual=!actual;fit()};
one('.home').onclick=e=>{e.preventDefault();openPage(0)};
addEventListener('resize',fit);
addEventListener('keydown',e=>{
 if(e.target===jump)return;
 if(['ArrowLeft','PageUp','ArrowRight','PageDown','Home','End'].includes(e.key)){
  e.preventDefault();
  openPage(({ArrowLeft:pos-1,PageUp:pos-1,ArrowRight:pos+1,PageDown:pos+1,Home:0,End:all.length-1})[e.key]);
 }
});
openPage((parseInt(location.hash.slice(1),10)||1)-1);
