window.addEventListener('a4g-catalog',({detail:{space,catalog}})=>{
 const atlas=buildAtlas(space,catalog),{nodes,links,levels,colors,sites,spans,physical}=atlas;
 const host=document.querySelector('#topology'),q=s=>host.querySelector(s);
 const canvas=q('canvas'),ctx=canvas.getContext('2d'),picker=q('#site-index'),gap=q('input[type=range]');
 const initialSite = catalog.gridTopology.focus || sites[0][0];
 q('#grid-title').textContent = catalog.gridTopology.title;
 const allLevels=levels.map((_,i)=>i+1),visible=new Set(allLevels),openLayers=new Set(),openSites=new Set([initialSite]);
 const positions=new Map(),siteById=new Map(sites.map(s=>[s[0],s])),slots=new Map(),hits=[];
 const families=new Map(),reduced=matchMedia('(prefers-reduced-motion: reduce)');
 for(const n of nodes.values())if(n.choices){
   if(!families.has(n.deviceType))families.set(n.deviceType,[]);
   families.get(n.deviceType).push(n);
 }
 const typeFor=kind=>({火:['syn'],风:['directDriveWindTurbine','doublyFedInductionGeneratorWindTurbine'],光:['photovoltaic']})[kind]||[];
 for(const [id,,,kind] of sites){
   picker.add(new Option(nodes.get('station:'+id).name,id));
   slots.set(id,[]);
   atlas.setStationSelection(id,slots.get(id));
 }
 let allRelations=false;
 let site=initialSite,selected='',tabMode='station',yaw=-.13,tilt=.3,zoom=1,panX=0,panY=0,plan=false,drag=null,motion=null,frame=0,hover='';
 const slotNodes=id=>slots.get(id).map(k=>nodes.get(k));
 const side=atlasInspector(host,atlas,focus,schedule);
 const byLayer=allLevels.map(l=>[...nodes.values()].filter(n=>n.level===l&&!n.site&&!n.sites));
 function el(p,t,txt){const n=document.createElement(t);p.append(n);if(txt!=null)n.textContent=txt;return n}
 function button(p,txt,fn){const b=el(p,'button',txt);b.onclick=fn;return b}
 const filter=q('#filter-list');
 allLevels.forEach(l=>{
   const row=el(filter,'label'),input=el(row,'input');input.type='checkbox';input.checked=true;input.value=l;el(row,'span','L'+l+'　'+levels[l-1]);row.style.color=colors[l-1];
   input.onchange=()=>{input.checked?visible.add(l):visible.delete(l);schedule()};
 });
 function syncFilters(){for(const i of filter.querySelectorAll('input'))i.checked=visible.has(+i.value)}
 function setTab(v){tabMode=v;side.tab(v)}
 q('#station-tab').onclick=()=>setTab('station');q('#catalog-tab').onclick=()=>setTab('catalog');
 function focusedDetails(n){
   side.detail(n);
   if(n)window.addSectionTypeLink?.(q('#detail-pane'),n.deviceType);
   if(n&&tabMode==='catalog')q('#detail-pane').scrollIntoView({block:'nearest'});
 }
 function focus(id){
   const n=nodes.get(id);if(!n)return;
   selected=id;visible.add(n.level);if(plan&&n.level!==1)plan=false;
   if(n.site){site=n.site;openSites.add(site);setTab('station');stationInfo()}else if(n.sites){setTab('catalog')}
   syncFilters();focusedDetails(n);schedule();
 }
 function stationInfo(){
   picker.value=site;const n=nodes.get('station:'+site);
   q('aside h2').textContent=n.name;q('#fold-site').textContent=openSites.has(site)?'收起分支':'展开分支';
   const neighbors=nodes.get('neighbors:'+site);q('#top-neighbors').textContent='相邻　'+neighbors.parameters[1][1];
   const values=q('#top-values');values.replaceChildren();
   if(new URLSearchParams(location.search).get('toolbar')==='prototype')window.stationExportLinks?.(values,site);
   const d=el(values,'details');el(d,'summary','图元成员与跨站接线');el(d,'p',n.parameters[0][1]);
   for(const e of links.get('grid:'+site)){if(e.to.startsWith('span:'))button(d,nodes.get(e.to).name,()=>focus(e.to))}
   const box=q('#instance-box');box.replaceChildren();if(!openSites.has(site))return;
   const options=typeFor(siteById.get(site)[3]).flatMap(t=>families.get(t)||[]);
   button(box,'L4 · 站内拓扑',()=>focus('yard:'+site));
   if(!options.length){el(box,'p','站内设备与端子接线待导出。');return}
   el(box,'small','L3　设备与当前实例');const id=site;
   slotNodes(id).forEach((root,i)=>{
     const row=el(box,'div');row.className='sample-row';const select=el(row,'select');select.setAttribute('aria-label','试挂实例 '+(i+1));
     for(const n of options)select.add(new Option(n.typeName+(n.deviceLabel?' · '+n.deviceLabel:' · 类型目录'),n.id));select.value=root.id;
     select.onchange=()=>{const key=select.value;animate(id,()=>slots.get(id)[i]=key)};
     button(row,'查看',()=>focus(root.id));
     if(i)button(row,'移除',()=>animate(id,()=>slots.get(id).splice(i,1)));
     if(physical.has(root.id)){
       const label=el(box,'p','试挂 · '+root.mounts.length+' 个可见组件。现场场站绑定待核。');
       label.className='muted';
       for(const m of root.mounts)button(box,m.role,()=>focus(m.id));
     }else el(box,'p','类型定义可查，本站实例与模型待核。');
   });
   button(box,slots.get(id).length?'＋ 同类实体':'＋ 选择设备类型或实例',()=>animate(id,()=>slots.get(id).push(options.find(n=>!slots.get(id).includes(n.id))?.id||options[0].id)));
 }
 function chooseSite(id){
   settle();site=id;selected='station:'+id;openSites.add(id);setTab('station');stationInfo();focusedDetails(null);
   if(!reduced.matches)motion={site:id,start:performance.now(),enter:true};
   schedule();
 }
 function settle(){if(motion?.commit)motion.commit();motion=null}
 function animate(id,commit){
   settle();selected='';focusedDetails(null);
   const apply=()=>{commit();atlas.setStationSelection(id,slots.get(id))};
   if(reduced.matches){apply();stationInfo()}else motion={site:id,start:performance.now(),commit:apply};
   schedule();
 }
 const pins=[[],[],[],[],['local:calculate','indicator:interplantACLine','evaluation:0'],['metric:space'],['metric:time'],['metric:spacetime']];
 const ring=Array.from({length:49},(_,i)=>[620*Math.cos(i*Math.PI/24),475*Math.sin(i*Math.PI/24)]);
 function schedule(){if(!frame)frame=requestAnimationFrame(draw)}
 function draw(now){
   frame=0;if(host.hidden)return;
   let fraction=1;
   if(motion){
     const t=Math.max(0,Math.min(1,(now-motion.start)/300)),v=t*t*(3-2*t);fraction=motion.enter?v:1-v;
     if(t===1&&motion.commit){motion.commit();motion={site:motion.site,start:now,enter:true};fraction=0;stationInfo()}
     else if(t===1)motion=null;
   }
   const w=canvas.clientWidth,h=canvas.clientHeight;if(!w||!h)return;
   const dpr=Math.min(devicePixelRatio||1,2);
   if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr)}
   ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);hits.length=0;positions.clear();
   const pitch=plan?Math.PI/2:tilt,angle=plan?0:yaw,spacing=Number(gap.value);
   const fit=zoom*Math.min((w-65)/1250,(h-70)/(plan?900:7*155*Math.abs(Math.cos(pitch))+860*Math.abs(Math.sin(pitch))));
   function point(x,y,l){
     const xx=x-500,yy=y-390,rx=xx*Math.cos(angle)-yy*Math.sin(angle),ry=xx*Math.sin(angle)+yy*Math.cos(angle);
     return [w*.50+panX+rx*fit,h*.51+panY+(ry*Math.sin(pitch)-((l===7?6:l===8?7.45:l)-4.15)*spacing*Math.cos(pitch))*fit];
   }
   function xy(x,y,l){return plan?point(x,y,4.15):point(x,y,l)}
   function line(a,b,color,width=1,dash=[]){
     ctx.beginPath();ctx.setLineDash(dash);ctx.moveTo(...a);ctx.lineTo(...b);ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke();ctx.setLineDash([]);
   }
   function text(str,x,y,color,size=10,align='left'){
     ctx.font='550 '+size+'px system-ui';ctx.textAlign=align;ctx.lineWidth=3.2;ctx.strokeStyle='#f8fafb';ctx.strokeText(str,x,y);ctx.fillStyle=color;ctx.fillText(str,x,y);ctx.textAlign='left';
   }
   function drawNode(id,p,label='',r=3.7){
     const n=nodes.get(id);if(!n)return;const color=colors[n.level-1],active=id===selected;
     if(active||hover===id){ctx.beginPath();ctx.arc(...p,r+4,0,Math.PI*2);ctx.strokeStyle=color;ctx.stroke()}
     ctx.beginPath();ctx.arc(...p,r,0,Math.PI*2);ctx.fillStyle=color;ctx.fill();
     if(label)text(label,p[0]+r+4,p[1]-3,color,active?12:10);
     positions.set(id,p);hits.push({id,x:p[0],y:p[1],r:Math.max(r+3,7)});
   }
   const show=l=>visible.has(l)&&(!plan||l===1);
   const contours=new Map();
   for(const l of allLevels.filter(show)){
     if(l===8||l===7&&show(6))continue;
     const contour=ring.map(([x,y])=>xy(500+x,390+y,l));
     contours.set(l,contour);ctx.beginPath();contour.forEach(([x,y],i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y));ctx.closePath();
     ctx.fillStyle=colors[l-1]+'09';ctx.fill();ctx.strokeStyle=colors[l-1]+'48';ctx.stroke();
   }
   if(!plan){
     for(const [l,rim] of contours){
       const above=contours.get(l+1)||(l===5?contours.get(7):null);
       if(above)for(const i of [0,24])line(rim[i],above[i],'#63718639');
     }
     const base=contours.get(6)||contours.get(7);
     if(show(8)&&base)for(const i of [0,12,24,36])line(base[i],xy(500,390,8),'#77679065');
   }
   const neighborIds=new Set((links.get(selected)||[]).flatMap(e=>[e.from,e.to]));
  
   for(const l of allLevels.filter(show)){
     const layer=byLayer[l-1];
     const pool=l>=6?layer.filter(n=>pins[l-1].includes(n.id)):openLayers.has(l)?layer:layer.filter(n=>pins[l-1].includes(n.id)||n.id===selected||neighborIds.has(n.id));
     const useLabel=pool.length<=5;
     pool.forEach((n,i)=>{
       let x,y;
       if(useLabel){x=120+(i+1)*730/(pool.length+1)+(l===6?-145:l===7?145:0);y=378+(i%2)*80}
       else{const a=i*2.3999632297,r=Math.sqrt((i+.5)/pool.length);x=500+525*r*Math.cos(a);y=390+372*r*Math.sin(a)}
       if(l===6||l===7)x=(l===6?290:710)+(x-500)*.45;
       if(l===8){x=500+(x-500)*.46;y=390+(y-390)*.46}
       const p=xy(x,y,l);drawNode(n.id,p,useLabel||n.id===selected?n.name:'',useLabel?4.7:2.9);
     });
     if(l===1){
       const seen=new Map();
       spans.forEach(([a,b],i)=>{
         const A=siteById.get(a),B=siteById.get(b),p=xy(A[1],A[2],1),t=xy(B[1],B[2],1);
         const key=a+'|'+b;if(seen.has(key)){p[0]+=3;t[0]+=3}seen.set(key,true);
         line(p,t,a===site||b===site?'#a27027':'#c8ad7c',a===site||b===site?2:1);
         const mid=[(p[0]+t[0])/2,(p[1]+t[1])/2];positions.set('span:'+i,mid);if(openLayers.has(1)||selected==='span:'+i)drawNode('span:'+i,mid,'',2);
       });
       const labels=[];
       for(const [id,x,y,k] of sites){
         const p=xy(x,y,1);drawNode('grid:'+id,p,!plan&&(id===site||zoom>1.5)?id:'',k?4.5:3);
         if(!plan)continue;
         ctx.fillStyle='white';ctx.strokeStyle='#d0992c';ctx.lineWidth=1.6;
         if(k){ctx.fillRect(p[0]-8,p[1]-8,16,16);ctx.strokeRect(p[0]-8,p[1]-8,16,16);text(k,p[0],p[1]+4,'#946426',10,'center')}
         else{for(const r of [6,3.5]){ctx.beginPath();ctx.arc(...p,r,0,2*Math.PI);ctx.fill();ctx.stroke()}}
         const name=nodes.get('station:'+id).name.replace('图元','');
         ctx.font='550 10px system-ui';const width=ctx.measureText(name).width;
         const left=Math.max(2,Math.min(w-width-3,p[0]+11));let top=p[1]+4;
         while(labels.some(b=>left<b.x+b.w&&left+width>b.x&&Math.abs(top-b.y)<13))top+=13;
         labels.push({x:left,y:top,w:width});text(name,left,top,'#664b2b');
       }
     }
   }
   for(const [id,x,y] of sites){
     const isSite=site===id,isOpen=openSites.has(id),s=xy(x,y,2),g=xy(x,y,1);
     if(show(2)&&(isOpen||openLayers.has(2)||selected==='station:'+id)){
       if(show(1))line(g,s,colors[1]+'73',1,[2,3]);drawNode('station:'+id,s,isSite?id:'');
     }
     if(show(4)&&(isOpen||openLayers.has(4)||selected==='yard:'+id)){
       const yard=xy(x-24,y+20,4);if(show(2))line(s,yard,colors[3]+'42',1,[2,5]);
       drawNode('yard:'+id,yard,isSite&&!slotNodes(id).length?'站内拓扑 · 待核':'',3);
     }
     if(!isOpen)continue;
     const roots=slotNodes(id);
     const f=motion?.site===id?fraction:1;
     roots.forEach((n,i)=>{
       const dx=(i-(roots.length-1)/2)*100,p=xy(x+dx,y,3);
       if(show(3)){if(show(2))line(s,p,colors[2]+'85',1,[4,3]);drawNode(n.id,p,isSite?n.name:'')}
       const pid=physical.get(n.id);if(!pid||!show(4))return;
       const within=(ox,oy)=>xy(x+dx+ox*f,y+oy*f,3+f);
       const device=within(0,0);if(show(3))line(p,device,colors[3]+'99');
       const yard=positions.get('yard:'+id);if(yard)line(yard,device,colors[3]+'75',1,[2,3]);
       drawNode(pid,device,isSite?n.deviceLabel+' · 试挂':'',5);
       n.mounts.forEach((m,j)=>{
         const a=(j+.5)/Math.max(n.mounts.length,1)*Math.PI*1.2-.6*Math.PI;
         const cx=(x>550?-1:1)*(75+90*Math.cos(a)),cy=152*Math.sin(a);
         const child=within(cx,cy);line(device,child,colors[3]+'60');drawNode(m.id,child,isSite&&zoom>1.35?m.role:'',2.9);
         if(openLayers.has(4)||selected===m.config){const config=within(cx*1.2,cy*1.25);line(child,config,colors[3]+'66');drawNode(m.config,config,'',2)}
       });
     });
   }
   // Only connect visible nodes. Underlying links keep the original direction and labels in the inspector.
   if(allRelations){
     ctx.beginPath();ctx.setLineDash([]);for(const e of atlas.edges){const a=positions.get(e.from),b=positions.get(e.to);if(a&&b){ctx.moveTo(...a);ctx.lineTo(...b)}}ctx.strokeStyle='#63718626';ctx.lineWidth=.65;ctx.stroke()
   }
   const important=new Set(['local:calculate','indicator:interplantACLine','metric:space','metric:time','metric:spacetime']);
   const activeEdges=selected?links.get(selected)||[]:atlas.edges.filter(e=>important.has(e.from)&&important.has(e.to));
   for(const e of activeEdges){
     const a=positions.get(e.from),b=positions.get(e.to);if(!a||!b)continue;
     line(a,b,'#64798b73',1,[3,3]);
     const t=Math.atan2(b[1]-a[1],b[0]-a[0]),tip=[b[0]-5*Math.cos(t),b[1]-5*Math.sin(t)];
     for(const offset of [-.45,.45])line(tip,[tip[0]-5*Math.cos(t+offset),tip[1]-5*Math.sin(t+offset)],'#627083');
   }
   if(!plan)for(const l of allLevels.filter(show)){
     const p=point(500,390,l),x=l===7&&show(6)?109:12,y=p[1]+3;
     ctx.fillStyle='#fafbfcde';ctx.fillRect(x-3,y-13,138,18);
     text((openLayers.has(l)?'− ':'＋ ')+'L'+l+'　'+levels[l-1],x,y,colors[l-1],11);
     hits.push({id:'level/'+l,x:x+64,y:y-4,r:0,rect:[x-4,y-15,139,19]});
   }
   q('#stage-status').textContent=plan?'L1　网架俯视 · '+sites.length+' 个图元，'+spans.length+' 条接线':visible.size+' / 8 层　·　'+openSites.size+' 个场站展开';
   if(motion)schedule();
 }
 function hit(e){const b=canvas.getBoundingClientRect(),x=e.clientX-b.left,y=e.clientY-b.top;
   const h=hits.findLast(h=>h.rect&&x>=h.rect[0]&&x<=h.rect[0]+h.rect[2]&&y>=h.rect[1]&&y<=h.rect[1]+h.rect[3]);
   if(h)return h;
   return hits.filter(h=>!h.rect&&Math.hypot(x-h.x,y-h.y)<=h.r+2).sort((a,b)=>Math.hypot(x-a.x,y-a.y)-Math.hypot(x-b.x,y-b.y))[0];
 }
 let hoverTimer;
 function hidePeek(){clearTimeout(hoverTimer);hover='';q('#radar-peek').hidden=true}
 function peek(id){
   const panel=q('#radar-peek'),n=nodes.get(id);panel.replaceChildren();if(!n){panel.hidden=true;return}
   const data=side.dataFor(n);el(panel,'strong','L'+n.level+' · '+n.name);
   if(data.axes?.length)atlasRadar(panel,data.axes,colors[n.level-1]);panel.hidden=false;
 }
 canvas.onpointerdown=e=>{hidePeek();drag={x:e.clientX,y:e.clientY,sx:e.clientX,sy:e.clientY};canvas.setPointerCapture(e.pointerId)};
 canvas.onpointermove=e=>{
   if(!drag){const id=hit(e)?.id||'';if(hover!==id){hidePeek();hover=id;if(id)hoverTimer=setTimeout(()=>peek(id),180);schedule()}return}
   const dx=e.clientX-drag.x,dy=e.clientY-drag.y;drag.x=e.clientX;drag.y=e.clientY;
   if(e.shiftKey||plan){panX+=dx;panY+=dy}else{yaw+=dx*.006;tilt=Math.max(-1.3,Math.min(1.35,tilt+dy*.005))}schedule();
 };
 canvas.onpointerleave=hidePeek;
 canvas.onpointerup=e=>{
   if(drag&&Math.hypot(e.clientX-drag.sx,e.clientY-drag.sy)<6){const h=hit(e);
     if(h?.id.startsWith('level/')){const l=Number(h.id.slice(6));openLayers.has(l)?openLayers.delete(l):openLayers.add(l);schedule()}
     else if(h){const n=nodes.get(h.id);if(n?.site)chooseSite(n.site);else focus(h.id)}
   }drag=null;
 };
 canvas.onpointercancel=()=>drag=null;
 function magnify(f){zoom=Math.max(.4,Math.min(6,zoom*f));schedule()}
 canvas.onwheel=e=>{e.preventDefault();magnify(Math.exp(-e.deltaY*.0015))};
 canvas.onkeydown=e=>{if(!e.key.startsWith('Arrow'))return;e.preventDefault();yaw+=(e.key==='ArrowLeft'?-.15:e.key==='ArrowRight'?.15:0);tilt=Math.max(-1.3,Math.min(1.35,tilt+(e.key==='ArrowUp'?.1:e.key==='ArrowDown'?-.1:0)));schedule()};
 picker.onchange=()=>chooseSite(picker.value);q('#fold-site').onclick=()=>{const id=site;if(openSites.has(id))animate(id,()=>openSites.delete(id));else chooseSite(id)};
 q('#all-levels').onclick=()=>{allLevels.forEach(l=>visible.add(l));syncFilters();schedule()};
 q('#expand-all').onclick=()=>{settle();plan=false;allRelations=true;for(const l of allLevels){visible.add(l);openLayers.add(l)}sites.forEach(([id])=>openSites.add(id));side.openGroups(true);stationInfo();syncFilters();schedule()};
 q('#fold-all').onclick=()=>{settle();allRelations=false;openSites.clear();openLayers.clear();selected='';side.openGroups(false);focusedDetails(null);stationInfo();hidePeek();schedule()};
 q('#top-minus').onclick=()=>magnify(1/1.2);q('#top-plus').onclick=()=>magnify(1.2);
 function view(flat){plan=flat;panX=panY=0;zoom=1;yaw=-.13;tilt=.3;if(flat){visible.add(1);syncFilters()}schedule()}
 q('#top-reset').onclick=()=>{gap.value=155;view(false)};gap.oninput=schedule;
 q('#top-full').onclick=()=>document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen();
 const modelBar=document.querySelector('#model-bar');
 if(new URLSearchParams(location.search).get('toolbar')==='actions')document.documentElement.classList.add('dedicated-actions');
 const prototype=new URLSearchParams(location.search).get('toolbar')==='prototype'&&parent!==window;
 if(new URLSearchParams(location.search).get('toolbar')==='original'){
   document.documentElement.classList.add('original-frame');
   const controls=document.querySelector('.map-controls');
   const modes=document.createElement('nav');modes.className='original-modes';
   for(const mode of ['wave','stack']){
     const button=modelBar.querySelector('[data-model="'+mode+'"]').cloneNode(true);
     button.disabled=false;button.onclick=()=>parent.postMessage({type:'layer-select-mode',mode},location.origin);
     modes.append(button);
   }
   controls.prepend(modes);
   window.addEventListener('original-open-sheets',()=>showModel('sections'));
   const sheets=document.createElement('button');sheets.textContent='源工作表';sheets.style.order='3';
   sheets.onclick=()=>showModel('sections');controls.append(sheets);
   window.addEventListener('message',event=>{
     if(event.source===parent&&event.origin===location.origin&&event.data?.type==='layer-mode'&&['wave','stack'].includes(event.data.mode)){
       showModel(event.data.mode);
       for(const b of modes.children)b.setAttribute('aria-pressed',String(b.dataset.model===event.data.mode));
     }
   });
 }
 if(prototype){
   document.documentElement.classList.add('prototype-host');
   document.getElementById('inspect-exports').onclick=()=>parent.postMessage({type:'wave-inspect-exports'},location.origin);
   document.getElementById('play-k-demo').onclick=()=>parent.postMessage({type:'wave-play-demo'},location.origin);
   window.addEventListener('message',e=>{
     if(e.source===parent&&e.origin===location.origin&&e.data?.type==='layer-mode'&&['wave','stack'].includes(e.data.mode))showModel(e.data.mode);
   });
 }
 const modes={stack:host, actions:document.querySelector('#action-space'), sections:document.querySelector('#sections-view')};
 const hashes={sections:'#sections',actions:'#actions',wave:'#wave',stack:'#topology'};
 function modeFromURL(){
   if(location.hash==='#experiments')return 'actions';
   return Object.keys(hashes).find(mode=>hashes[mode]===location.hash)
     || 'wave';
 }
 function showModel(mode){
   for(const [id,view] of Object.entries(modes)){
     view.hidden=id!==mode;
     view.inert=view.hidden;
   }
   for(const sibling of host.parentElement.children){
     if(sibling===modelBar || Object.values(modes).includes(sibling) || ['STYLE','SCRIPT','LINK'].includes(sibling.tagName))continue;
     sibling.inert=mode!=='wave';
   }
   for(const tab of modelBar.querySelectorAll('[data-model]'))tab.setAttribute('aria-pressed',String(tab.dataset.model===mode));
   document.documentElement.dataset.model=mode;
   document.documentElement.classList.toggle('stack-active',mode==='stack');
   document.documentElement.classList.toggle('actions-active',mode==='actions');
   if(mode==='stack')schedule();
   if(mode==='wave')window.dispatchEvent(new Event('wave-resume'));
   window.dispatchEvent(new CustomEvent('model-change',{detail:mode}));
 }
 for(const button of modelBar.querySelectorAll('[data-model]')){
   button.disabled=false;
   button.onclick=()=>{
     const mode=button.dataset.model;
     if(parent===window && mode!==document.documentElement.dataset.model)history.pushState(null,'',hashes[mode]);
     if(document.documentElement.classList.contains("original-frame")&&["wave","stack"].includes(mode))parent.postMessage({type:"layer-select-mode",mode},location.origin);
     showModel(mode);
   };
 }
 stationInfo();
 new ResizeObserver(schedule).observe(canvas);
 window.addEventListener('popstate',()=>showModel(modeFromURL()));
 showModel(modeFromURL());
});

// The unified projection reads the same graph as the wave. Project the selected
// lineage above the real station plane and keep unrelated apparatus collapsed.
function sectionTopology(host,read,inspect,switchTo){
 host.replaceChildren();
 const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
 canvas.setAttribute('aria-label','L0 至 L7 厂站链路，拖动旋转，滚轮缩放');
 const hits=document.createElement('div');hits.className='sc-hits';
 host.append(canvas,hits);
 let yaw=-.13,zoom=1,tilt=.33,dx=0,dy=0,drag=null,frame=0;
 const actions=document.createElement('div');actions.className='sc-camera';host.append(actions);
 for(const [text,fn] of [['−',()=>scale(.9)],['＋',()=>scale(1.1)],['复位视角',()=>{yaw=-.13;zoom=1;tilt=.33;dx=dy=0;draw()}]]){
  const b=document.createElement('button');b.textContent=text;b.onclick=fn;actions.append(b);
 }
 const scale=f=>{zoom=Math.max(.52,Math.min(3,zoom*f));draw()};
 canvas.onwheel=e=>{e.preventDefault();scale(Math.exp(-e.deltaY*.001))};
 canvas.onpointerdown=e=>{drag=[e.clientX,e.clientY];canvas.setPointerCapture(e.pointerId)};
 canvas.onpointermove=e=>{
  if(!drag)return;
  const x=e.clientX-drag[0],y=e.clientY-drag[1];drag=[e.clientX,e.clientY];
  if(e.shiftKey){dx+=x;dy+=y}else{yaw+=x*.005;tilt=Math.max(.09,Math.min(.7,tilt+y*.002))}
  draw();
 };
 canvas.onlostpointercapture=canvas.onpointerup=()=>{drag=null};
 function draw(){if(!frame)frame=requestAnimationFrame(render)}
 function render(){
  frame=0;if(host.hidden)return;
  const {model,entity,graph,active,grid}=read();
  const w=host.clientWidth,h=host.clientHeight,ratio=Math.min(2,devicePixelRatio);
  if(!w||!h)return;
  canvas.width=w*ratio;canvas.height=h*ratio;ctx.setTransform(ratio,0,0,ratio,0,0);
  const ink=getComputedStyle(document.documentElement),get=k=>ink.getPropertyValue('--map-'+k).trim();
  const text=get('ink'),dim=get('muted'),accent=get('secondary'),ground=get('surface');
  const selected=model.station(entity);
  const sites=model.db.stations.filter(s=>Number.isFinite(s.props.x)&&Number.isFinite(s.props.y));
  const center=list=>list.length?(Math.min(...list)+Math.max(...list))/2:0;
  const cx=center(sites.map(s=>s.props.x)),cy=center(sites.map(s=>s.props.y));
  const radius=Math.max(1,...sites.map(s=>Math.hypot(s.props.x-cx,s.props.y-cy)));
  const plane=Math.min(w*.42,h*.46)*zoom,c=w*.51+dx,base=h*.84+dy;
  function project(x,y){
   return [c+plane*(x*Math.cos(yaw)-y*Math.sin(yaw)),base+plane*tilt*(x*Math.sin(yaw)+y*Math.cos(yaw))];
  }
  const places=new Map(sites.map(s=>[s.id,project((s.props.x-cx)/radius,(s.props.y-cy)/radius)]));
  function line(a,b,color,width=1,dash=[]){
   ctx.strokeStyle=color;ctx.lineWidth=width;ctx.setLineDash(dash);ctx.beginPath();ctx.moveTo(...a);ctx.lineTo(...b);ctx.stroke();ctx.setLineDash([]);
  }
  function dot(p,r,color){ctx.fillStyle=color;ctx.beginPath();ctx.arc(...p,r,0,Math.PI*2);ctx.fill()}
  const top=(level)=>base-level*h*.108*zoom;
  ctx.font='12px system-ui';ctx.textAlign='left';ctx.textBaseline='middle';
  for(let i=0;i<=7;i++){
   const y=top(i);
   ctx.fillStyle=dim;ctx.fillText(i?SectionModel.layers[7-i].split(' · ')[0]+(w>800?'  '+SectionModel.layers[7-i].split(' · ')[1]:''):'L0  物理网架',14,y);
   ctx.globalAlpha=.24;
   if(i)line([w*.23,y],[w*.93,y],dim,1,[2,6]);
   else for(let j=-5;j<=5;j++){
    line(project(-1,j/5),project(1,j/5),dim,.6);line(project(j/5,-1),project(j/5,1),dim,.6);
   }
   ctx.globalAlpha=1;
  }
  hits.replaceChildren();
  function hit(n,p,short,label,handler){
   const b=document.createElement('button');b.textContent=short;b.dataset.key=n.id;b.title=label;
   b.setAttribute('aria-label',label);b.setAttribute('aria-pressed',String(active?.id===n.id));
   b.style.left=p[0]+'px';b.style.top=p[1]+'px';b.onclick=handler;hits.append(b);return b;
  }
  for(const span of model.db.lines){
   const a=span.props.station1Id,b=span.props.station2Id,A=places.get(a),B=places.get(b);
   if(A&&B)line(A,B,[a,b].includes(selected?.id)?accent:get('edge'),1.3);
  }
  for(const s of sites){
   const p=places.get(s.id);dot(p,4,dim);
   if(s===selected)continue;
   const b=hit(s,p,s.name,'定位 '+s.name,()=>{
    const members=model.db.byStation.get(s.id)||[];
    switchTo(members.find(r=>r.family===entity.family&&!r.unmatched)||members.find(r=>['syn','photovoltaic','direct_drive_wind_turbine'].includes(r.family))||s);
   });
   b.className='sc-site';
  }
  const anchor=places.get(selected?.id)||[c,base];
  const nodes=graph.nodes.filter(n=>!n.switchEntity&&!n.alternative);
  const positions=new Map(nodes.map(n=>[n.id,[c+n.world*Math.cos(yaw*.6)*Math.min(1,w/900)*zoom,top(n.level)+n.world*Math.sin(yaw)*.042]]));
  line(anchor,positions.get('root'),accent,2);
  hit(grid,anchor,selected?.name||'位置待核','L0 · '+grid.name,()=>inspect(grid)).className='sc-anchor';
  for(const edge of graph.edges){
   const a=positions.get(edge.from),b=positions.get(edge.to);
   if(a&&b)line(a,b,accent,1.6,edge.kind.includes('模型运行')?[4,4]:[]);
  }
  for(const n of nodes){
   const p=positions.get(n.id);
   if(n.id!=='empty'){
    dot(p,8,ground);dot(p,5,accent);dot(p,2,ground);
   }
   const label=n.name.replace('电力系统稳定器(PSS2)','稳定器 PSS2').replace('励磁环节(AVR3)','励磁 AVR3');
   hit(n,p,label,'L'+n.level+' · '+n.name,()=>inspect(n));
  }
 }
 new ResizeObserver(draw).observe(host);
 actions.lastElementChild.title='拖动旋转 · Shift 拖动平移 · 滚轮缩放';
 return {draw};
}
