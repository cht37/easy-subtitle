/* Read the project's CSS boxes into editable geometry. Video frames and thumbnails
 * are raster media. Type, controls, masks, waveform bars and icons stay separate. */
(key) => {
 const root=document.querySelector('#studio'),ns='http://www.w3.org/2000/svg';
 const clean=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
 const n=x=>Math.round(x*100)/100,px=s=>parseFloat(s)||0;
 const box=e=>{
   const b=e.getBoundingClientRect();
   return {x:n(b.x),y:n(b.y),w:n(b.width),h:n(b.height)};
 };
 const attr=b=>`x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}"`;
 const color=(s,p='fill')=>{
   const cv=document.createElement('canvas');cv.width=cv.height=1;
   const ctx=cv.getContext('2d');ctx.fillStyle=s;ctx.fillRect(0,0,1,1);
   const [r,g,b,a]=ctx.getImageData(0,0,1,1).data;
   return a?`${p}="rgb(${r},${g},${b})"`+(a===255?'':` ${p}-opacity="${n(a/255)}"`):p+'="none"';
 };
 const swatches={};
 const paint=s=>swatches[s]??=color(s);
 const rect=(b,c,r=0)=>`<rect ${attr(b)} rx="${n(r)}" ${paint(c)}/>`;
 const line=(x,y,w,h,c)=>rect({x:n(x),y:n(y),w:n(w),h:n(h)},c);
 const grouped=(name,body,style='')=>`<g id="${clean(name)}" ${style}>${body}</g>`;
 let serial=0;
 const next=()=>++serial;
 const unique=name=>clean((name||'item').replace(/[^a-zA-Z0-9_-]/g,'_'))+'-'+next();
 const cut=(b,r=0)=>{const id='clip'+next(); defs+=`<clipPath id="${id}"><rect ${attr(b)} rx="${r}"/></clipPath>`;return `clip-path="url(#${id})"`;};
 let defs=`<radialGradient id="room" cx="38%" cy="70%" r="80%" gradientTransform="translate(0,-.07) scale(1,1.1)"><stop stop-color="#483331"/><stop offset=".49" stop-color="#362b2c"/><stop offset="1" stop-color="#242325"/></radialGradient>
 <linearGradient id="shadeBottom" x1="0" x2="0" y1="0" y2="1"><stop offset=".56" stop-color="#060508" stop-opacity="0"/><stop offset=".68" stop-color="#060508" stop-opacity=".055"/><stop offset="1" stop-color="#060508" stop-opacity=".5"/></linearGradient>`;
 const visible=(b,s)=>b.w>.1&&b.h>.1&&b.y+b.h>0&&b.x+b.w>0&&b.x<innerWidth&&b.y<innerHeight&&s.visibility!=='hidden'&&+s.opacity>0&&s.display!=='none';
 function raster(b,url,fit='none'){
   return `<image ${attr(b)} preserveAspectRatio="${fit}" xlink:href="${url}"/>`;
 }
 function label(node,s,el){
   if(!node.textContent.trim())return '';
   const r=document.createRange();r.selectNodeContents(node);
   const make=(v,b)=>{
     if(!v.trim()||b.width<.1||b.height<.1)return '';
     const size=px(s.fontSize),cjk=/[\u3001-\u9fff]/.test(v);
     const family=s.fontFamily.includes('SimSun')?'SimSun,serif':s.fontFamily.includes('Mono')?'Geist Mono,Consolas,monospace':'Geist,Noto Sans SC,Microsoft YaHei,sans-serif';
     const x=b.left,y=b.top+b.height/2+size*(cjk?.35:.345);
     if(el.closest('#positionRail')){
        return `<text transform="translate(${n(b.left+b.width*.86)} ${n(b.bottom)}) rotate(-90)" font-family="${family}" font-size="${size}" ${paint(s.color)}>${clean(v)}</text>`;
     }
     const extra=el.closest('#overlayText')?' stroke="#181318" stroke-opacity=".33" stroke-width="1.3" paint-order="stroke fill"':'';
     return `<text x="${n(x)}" y="${n(y)}" font-size="${n(size)}" font-family="${family}" font-weight="${s.fontWeight}" letter-spacing="${n(px(s.letterSpacing))}" ${paint(s.color)}${extra}>${clean(v)}</text>`;
   };
   const v=node.textContent,bs=r.getClientRects();
   if(bs.length<=1||el.closest('#positionRail'))return make(v.trim(),r.getBoundingClientRect());
   let lines=[],prev=null;
   for(let i=0;i<v.length;i++){
     r.setStart(node,i);r.setEnd(node,i+1);
     const b=r.getBoundingClientRect();
     if(!prev||Math.abs(b.y-prev.rect.y)>Math.max(5,b.height*.48)) {
       prev={v:'',rect:b};lines.push(prev);
     }
     prev.v+=v[i];
   }
   return lines.map(l=>make(l.v,l.rect)).join('');
 }
 function edgeBox(b,s){
   let result='';
   for(const side of ['Top','Left','Bottom','Right']){
     const v=px(s['border'+side+'Width']),c=s['border'+side+'Color'];
     if(!v||s['border'+side+'Style']==='none')continue;
     const isX=side==='Left'||side==='Right';
     result+=line(b.x+(side==='Right'?b.w-v:0),b.y+(side==='Bottom'?b.h-v:0),isX?v:b.w,isX?b.h:v,c);
   }
   return result;
 }
 function iconLayer(e,b,s){
   let markup=e.innerHTML.replaceAll('currentColor',s.color);
   const [vx,vy,w,h]=e.getAttribute("viewBox").split(' ').map(Number);
   return `<g id="${unique(e.classList[1]||'logo')}" transform="translate(${b.x} ${b.y}) scale(${b.w/w} ${b.h/h}) translate(${-vx} ${-vy})" stroke="${s.stroke}" stroke-width="${px(s.strokeWidth)}" stroke-linecap="round" stroke-linejoin="round" fill="${s.fill}">${markup}</g>`;
 }
 function videoLayer(e,b){
   const cv=document.createElement('canvas');cv.width=e.videoWidth;cv.height=e.videoHeight;
   cv.getContext('2d').drawImage(e,0,0);
   return raster(b,cv.toDataURL('image/jpeg',.97),'xMidYMid slice');
 }
 const thumbs={};
 function thumbnail(e,b){
   const idx=e.classList.contains('mini-frame')?+(e.style.backgroundPosition.split('%')[0])/25:2;
   if(!thumbs[idx]){
     const cv=document.createElement('canvas');cv.width=320;cv.height=180;
     cv.getContext('2d').drawImage(colorSheet,idx*320,0,320,180,0,0,320,180);
     thumbs[idx]=cv.toDataURL('image/jpeg',.97);
   }
   return raster(b,thumbs[idx],'xMidYMid slice');
 }
 function waveform(b){
   const pk=state.peaks,off=scrollArea.scrollLeft,t=pk.length/(pixels*state.p.duration);
   let bars='';
   for(let x=-(off%2.15);x<Math.min(b.w,state.p.duration*pixels-off);x+=2.15){
     const from=Math.floor((x+off)*t),end=Math.min(pk.length,Math.max(from+1,Math.ceil((x+off+2.15)*t)));
     let best=0;for(let i=from;i<end;i++)best=Math.max(best,pk[i]||0);
     const h=Math.max(1.1,(b.h-7)*best/255);
     bars+=`M${n(b.x+x)} ${n(b.y+(b.h-h)/2)}h1.35v${n(h)}h-1.35Z`;
   }
   return `<path fill="#a49998" d="${bars}"/>`;
 }

 function draw(e){
   const b=box(e),s=getComputedStyle(e);
   if(!visible(b,s)&&!e.classList.contains('row-state'))return '';
   if(e.tagName.toLowerCase()==='svg')return iconLayer(e,b,s);
   const has=k=>e.classList.contains(k);
   const round=Math.min(b.h/2,b.w/2,px(s.borderTopLeftRadius));
   let body='',attrs='',after='';
   if(+s.opacity!==1)attrs+=` opacity="${s.opacity}"`;
   if(e!==root&&s.backgroundColor!=='rgba(0, 0, 0, 0)')body+=rect(b,s.backgroundColor,round);
   if(s.overflowX!=='visible'||s.overflowY!=='visible'||has('mini-frame')||e.id==='frame')attrs+=' '+cut(b,round);
   if(e.id==='studio')body=`<rect width="1440" height="900" fill="url(#room)"/>`;
   const border=(color,w=1)=>`<rect ${attr(b)} rx="${round}" fill="none" ${color} stroke-width="${w}"/>`;
   if(s.borderTopWidth!=='0px'&&s.borderBottomWidth===s.borderTopWidth&&s.borderLeftWidth===s.borderTopWidth){
     after+=border(color(s.borderTopColor,'stroke'),px(s.borderTopWidth));
   }else if(e.id!=='studio')body+=edgeBox(b,s);
   if(has('icon-btn')&&e.closest('.transport')&&s.boxShadow!=='none'){
     after+=border('stroke="#fff9f7" stroke-opacity=".055"');
   }
   if(e.tagName==='VIDEO')body+=videoLayer(e,b);
   if(e.id==='shade')body+=`<rect ${attr(b)} fill="url(#shadeBottom)"/>`;
   if((has('mini-frame')&&s.backgroundImage!=='none')||has('picture')){
     body+=thumbnail(e,b);
     if(e.closest('.preset[aria-pressed=true]'))after+=border('stroke="#f0f991"',3.2);
     if(e.closest('.cue.active'))after+=border('stroke="#f0f991"',2.4);
   }
   if(e.id==='filmCanvas')body+=raster(b,e.toDataURL('image/png'));
   if(e.id==='waveCanvas')body+=waveform(b);
   if(e.id==='ruler'){
     const tick=px(s.getPropertyValue('--tick'));
     const x0=Math.max(0,Math.floor(-b.x/tick));
     for(let j=x0;j<Math.min(50000,x0+Math.ceil(innerWidth/tick)+2);j++)
       body+=line(b.x+tick*j,b.y+b.h-13,1,7,'#ffffff16');
   }
   if(e.parentElement?.id==='ruler')body+=line(b.x+(e.previousElementSibling?b.w/2:0),b.y+15,1,8,'#ffffff40');
   if(e.id==='positionRail'){
     for(let j=1;j<=35;j++)body+=line(b.x+b.w-5,b.y+b.h*j/35-1,5,1,'#ffffff18');
   }
   if(e.tagName==='I'&&e.parentElement?.id==='positionRail')body+=line(b.x+b.w-8,b.y+b.h/2,8,1,'#ffffff20');
   if(e.id==='filmSelection')body+=`<path d="M${b.x+10} ${b.y}h${b.w-20}q10 0 10 10v${b.h-20}q0 10 -10 10h-${b.w-20}q-10 0 -10 -10v-${b.h-20}q0 -10 10 -10Z M${b.x+16} ${b.y+3}h${b.w-32}q7 0 7 7v${b.h-20}q0 7 -7 7h-${b.w-32}q-7 0 -7 -7v-${b.h-20}q0 -7 7 -7Z" fill="#f0f991" fill-rule="evenodd"/>`;
   if(e.tagName==='EM'&&e.parentElement?.id==='filmSelection')body+=line(b.x+b.w/2-.85,b.y+b.h*.36,1.7,b.h*.28,'#32351e');
   if(e.id==='playhead'){
     const thumb=getComputedStyle(e,'::after');
     const y=b.y+px(thumb.top)+px(thumb.marginTop);
     body+=rect({x:b.x-3,y,w:7,h:34},'#f0f991',3.5);
     for(let i=0;i<4;i++)body+=`<circle cx="${b.x+.5}" cy="${y+6+7*i}" r="1.2" fill="#36342d"/>`;
   }
   if(e.parentElement?.id==='playhead'&&e.tagName==='SPAN'){
     body+=`<path d="M${b.x+b.w/2-5} ${b.y+b.h-.5}h10l-5 5Z" fill="#f0f991"/>`;
   }
   if(e.tagName==='INPUT'&&e.type==='range'){
     const v=(Number(e.value)-Number(e.min))/(Number(e.max)-Number(e.min)),y=b.y+b.h/2;
     body+=line(b.x,y-1.5,b.w,3,'#ffffff22')+line(b.x,y-1.5,b.w*v,3,'#aea5a7')+`<circle cx="${b.x+5+v*(b.w-10)}" cy="${y}" fill="#dedbdb" r="5"/>`;
   }
   if(e.tagName==='PROGRESS')body+=rect({...b,w:b.w*e.value/e.max},'#f0f991',b.h/2);
   if(e.tagName==='INPUT'&&e.type==='color')body+=rect(b,e.value,5);
   if(e.tagName==='INPUT'&&(e.type==='text'||e.type==='search')&&e.value){
     body+=`<text x="${b.x+px(s.paddingLeft)+1}" y="${b.y+b.h/2+px(s.fontSize)*.34}" font-family="Geist,Noto Sans SC,Microsoft YaHei,sans-serif" font-size="${px(s.fontSize)}" ${paint(s.color)}>${clean(e.value)}</text>`;
   }
   if(e.tagName==='SELECT'){

     body+=`<text x="${b.x+11}" y="${b.y+b.h/2+4.5}" font-family="Microsoft YaHei, sans-serif" font-size="13" fill="#f6f3ee">${clean(e.selectedOptions[0].textContent)}</text><path stroke="#e3dedf" fill="none" d="M${b.x+b.w-17} ${b.y+b.h/2-2}l4 4 4-4"/>`;
   }else for(const c of e.childNodes){
     if(c.nodeType===3)body+=label(c,s,e);
     else if(c.nodeType===1)body+=draw(c);
   }
   if(!body&&!after)return '';
   return grouped(unique(e.id||e.dataset.act||Array.from(e.classList)[0]||e.tagName.toLowerCase()),body+after,attrs);
 }
 let doc=draw(root);
 const popup=document.querySelector('#modal');
 if(popup.open){
   defs+='<filter id="unfocused"><feGaussianBlur stdDeviation="3"/></filter>';
   doc=grouped('InactiveWorkspace',doc,'filter="url(#unfocused)"')+rect({x:0,y:0,w:1440,h:900},'#05060986')+draw(popup);
 }
 return `<svg xmlns="${ns}" xmlns:xlink="http://www.w3.org/1999/xlink" width="1440" height="900" viewBox="0 0 1440 900"><title>EZ Subtitle • ${key}</title><defs>${defs}</defs>${doc}</svg>`;
}
