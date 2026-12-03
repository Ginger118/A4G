'use strict';
const $ = s=>window.waveInspector?.find(s)||document.querySelector(s);
const svgNS='http://www.w3.org/2000/svg';
const params=new URLSearchParams(location.search);
const embedded=params.get('embed')==='1';
if(embedded)document.documentElement.classList.add('embedded');
document.documentElement.dataset.theme=params.get('theme')==='light'?'light':'dark';
const themeStyle=getComputedStyle(document.documentElement);
const ink=name=>themeStyle.getPropertyValue('--map-'+name).trim();
const palette=['primary','ink','secondary','muted','primary','secondary'].map(ink);
const categories=['Ontology','Para','State','Dynamic','Trading','Indicator'];
const labels=['B · 本体','B · 静态参数','X · 运行状态','动态模型配置 · 固有信息','市场决策输入 · 报价与配置','I · 派生指标'];
const catLabel=cat=>labels[categories.indexOf(cat)]||cat;
const catColor=cat=>palette[categories.indexOf(cat)]||ink('ink');
const tint=['primary','primary','secondary','ink','secondary','muted'].map((fallback,layer)=>ink('layer-'+layer)||ink(fallback));
const clamp=(v,min,max)=>Math.min(max,Math.max(min,v));
const reduce=matchMedia('(prefers-reduced-motion:reduce)').matches;
async function start(){
 const response=await fetch('/api/bos/space',{credentials:'same-origin',cache:'no-store'});
 if(!response.ok)throw Error(response.status===401?'请先登录序流，再查看统一数据库':'统一数据库读取失败 '+response.status);
 const space=await response.json();
 const catalog=await fetch('/wave/system-catalog.json').then(r=>{if(!r.ok)throw Error('无法读取协议目录');return r.json()});
 const graph=systemGraph(space,catalog),{layers,nodes,edges}=graph;
 document.documentElement.classList.add('teaching-wave');
 const fieldMap=new Map(space.fields.map(f=>[JSON.stringify([f.device_type,f.category,f.json_path]),f]));
 // The historical field key is shared with saved runs. Only its built-in display copy changes.
 const indicator=space.fields.find(f=>f.key==='interplantACLine.Indicator.activePowerLimitRatio');
 if(indicator)for(const key of ['label','description','source']){
   if(typeof indicator[key]==='string')indicator[key]=indicator[key].replaceAll('教学','演示');
 }
 const fieldsByKey=new Map(space.fields.map(f=>[f.key,f]));
 let dataRevision=space.observation_revision, observationSelection=null, observationHost=null;
 const byId=new Map(nodes.map(n=>[n.id,n])), sea=$('#sea'), ctx=$('canvas').getContext('2d');
 const graphInk={surface:ink('relief'),grid:ink('muted'),edge:ink('edge'),pending:ink('pending'),active:ink('primary'),field:ink('field'),label:ink('muted')};
 let selected=null, focus=0, targetZ=2.5, z=targetZ, targetX=0, x=0, frame=0, width,height, dragging;
 const axisEls=[],paths=[];
 let approach=null, cameraLift=0;
 let openedAt=0, fieldPanel=null, activeAxis=-1, profile=null;
 const rays=[],rings=[],tips=[];
 let waveTime=0, lastDraw=0;
 let exploredFields=new Set();
 let direction='out', neighbors=new Set(), operationNodes=new Set();
 const traceLayer=svg('svg',sea,{'aria-hidden':'true',class:'operation-layer'});
 sea.insertBefore(traceLayer,$('#points'));
 const linksFor=(n,way)=>edges.filter(e=>way==='out'?e.from===n.id:e.to===n.id);
 const neighbor=(e,way)=>byId.get(way==='out'?e.to:e.from);
 function updateDirection(){
   $('#direction').hidden=!selected;
   if(!selected)return;
   for(const b of document.querySelectorAll('[data-way]')){
     const way=b.dataset.way,count=linksFor(selected,way).length;
     b.textContent=(way==='out'?'下游去向':'上游来源')+' '+count;
     b.disabled=!count;b.setAttribute('aria-pressed',String(way===direction));
     b.onclick=()=>{direction=way;rebuildOverlay();updateDirection();schedule()};
   }
 }
 function element(tag,parent,content){
   const el=document.createElement(tag);if(content!==undefined)el.textContent=content;parent.append(el);return el;
 }
 function svg(tag,parent,attrs){
   const el=document.createElementNS(svgNS,tag);for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);parent.append(el);return el;
 }
 // Each entry keeps its displayed quantity separate from its drawing radius.
 function radarAxes(n){
   const number=v=>Number(v.toFixed(1)).toString();
   if(n.axisValues){
     return n.groups.map(([label],i)=>{
       const value=n.axisValues[i];
       const text=n.axisLabels?.[i]??(value==null?'待观测':number(value)+'%');
       return {label,text,r:value==null?0:Math.min(1,Math.abs(value)/n.axisScales[i])};
     });
   }
   if(n.id.startsWith('metric:')&&catalog.baseline){
     const b=catalog.baseline, ratios=n.id==='metric:time'?[b.ratios[b.timeEntity]]:Object.values(b.ratios);
     const values=[Math.max(...ratios),ratios.reduce((a,v)=>a+v,0)/ratios.length,100*ratios.filter(v=>v>100).length/ratios.length];
     return n.groups.map(([label],i)=>({label,text:number(values[i])+'% · 首断面参考',r:Math.min(1,values[i]/(i===2?100:150))}));
   }
   const counts=n.groups.map(([,fields])=>fields.length);
   const max=Math.max(1,...counts);
   return n.groups.map(([label],i)=>({label,text:counts[i]+' 项 · 目录',r:counts[i]/max}));
 }
 // A glyph identifies the layer even before any observations exist.
 const glyphs=[
   ['path',{d:'M0 -11 9.5 -5.5 9.5 5.5 0 11 -9.5 5.5 -9.5 -5.5Z'}],
   ['path',{d:'M0 -10 10 0 0 10 -10 0Z'}],
   ['path',{d:'M0 -10 10 8 -10 8Z'}],
   ['rect',{x:-10,y:-7,width:20,height:14,rx:3}],
   ['circle',{r:7.5}],
   ['circle',{r:4.5}]
 ];
 const demoNodes=nodes.filter(n=>n.id.startsWith('metric:')||n.id==='indicator:interplantACLine'||n.id==='model:interplantACLine');
 function geometry(n){
   const icon=svg('svg',n.el,{width:32,height:32,viewBox:'-16 -16 32 32','aria-hidden':true,class:'overview-glyph'});
   const [shape,attrs]=glyphs[n.layer];
   n.el.style.setProperty('--glyph-color',tint[n.layer]);
   svg(shape,icon,attrs);
 }
 for(const [l,title] of layers.entries()){
   const row=nodes.filter(n=>n.layer===l);
   row.forEach((n,i)=>{
     n.world=(i-(row.length-1)/2)*150;
     n.el=element('button',$('#points'));n.el.className='node';n.el.dataset.id=n.id;
     geometry(n);
     n.el.classList.toggle('has-radar',n.layer!==5&&n.groups.length>0);
     element('span',n.el,n.name);n.el.onclick=()=>select(n,'out');
   });
 }
 // Keep the available computation and its source types in the initial camera window.
 for(const layer of [2,4,5]){
   const row=nodes.filter(n=>n.layer===layer);
   const center=row.find(n=>n.id.endsWith(':interplantACLine'))?.world||0;
   row.forEach(n=>n.world-=center);
 }
 const contracts=nodes.filter(n=>n.methods);
 const mid=Math.floor(contracts.length/2);
 contracts.forEach((n,i)=>n.world=(i-mid+(i<mid?-1:2))*150);
 byId.get('local:read').world=-65;byId.get('local:calculate').world=85;
 const structural=[...new Map(edges.map(e=>[e.from+'>'+e.to,e])).values()];
 let arrivals=[],lastEvent='';
 function directory(){
   const dir=$('#directory');dir.replaceChildren();
   const term=$('#search').value.trim().toLowerCase();
   layers.forEach((label,i)=>{
     const found=nodes.filter(n=>n.layer===i&&((n.name+n.id).toLowerCase().includes(term)||n.methods?.some(m=>m[0].toLowerCase().includes(term))));
     if(!found.length)return;
     const group=element('details',dir);group.open=!!term;element('summary',group,label+' · '+found.length);
     for(const n of found){const b=element('button',group,n.name);b.className='item';b.onclick=()=>{fold($('.left'),true);select(n)}}
   });
 }
 function fold(dock,closed){dock.classList.toggle('folded',closed);dock.querySelector('.handle').setAttribute('aria-expanded',String(!closed));schedule()}
 for(const dock of document.querySelectorAll('.dock')){const h=dock.querySelector('.handle');h.onclick=()=>fold(dock,!dock.classList.contains('folded'));fold(dock,dock.classList.contains('folded')||dock.classList.contains('left'))}
 const revisionLabel=element('small',$('.top section'),'DB · '+space.counts.source_fields+' 原始字段');
 revisionLabel.title='目录版本 '+space.catalog_revision+'；3D 与 BOS 字段页面读取同一数据库';
 function fieldButtons(ul,n,cat,paths){
   for(const path of paths){
     const k=JSON.stringify([n.id.slice(6),cat,path]),f=fieldsByKey.get(path)||fieldMap.get(k);
     const li=element('li',ul);li.dataset.fieldKey=k;li.classList.toggle('acquired',exploredFields.has(k));
     if(!f){element('span',li,path);continue}
     const b=element('button',li,f.label+' · '+path);b.className='db-field-button';b.title=f.key;
     b.onclick=()=>{fold($('.right'),false);showObservation(f);window.waveInspector?.selected(selected?.id,selected?.name)};
   }
 }
 async function refreshObservation(){
   const f=observationSelection,host=observationHost;if(!f||!host)return;
   try{
     const r=await fetch('/api/bos/latest-observations?field_key='+encodeURIComponent(f.key),{credentials:'same-origin',cache:'no-store'});
     if(!r.ok)throw Error('读取观测失败');const records=await r.json();
     if(observationSelection!==f||observationHost!==host)return;
     host.replaceChildren();
     if(!records.length){element('p',host,'该字段暂无已录入或计算的值，未知不填零。');return}
     for(const row of records){
       const item=element('div',host);item.className='db-observation';
       element('strong',item,String(row.value)+' '+(row.unit||''));
       element('small',item,row.project+' / '+row.scene+' / '+row.snapshot+' / '+row.device);
       element('small',item,'记录 #'+row.id+' · '+({local_manual:'本地录入',synthetic_teaching:'演示快照',synthetic_calculated:'演示计算'}[row.source]||row.source)+(row.run_id?' · '+row.run_id:''));
     }
   }catch(e){if(observationHost===host)host.textContent=e.message}
 }
 function showObservation(f){
   observationSelection=f;
   $('#db-field-detail')?.remove();
   const section=element('section',$('#details'));section.id='db-field-detail';section.className='db-field-detail';
   $('#details').prepend(section);
   element('strong',section,f.label);element('small',section,f.key+' · '+f.go_type);
   const classification=['Dynamic','Trading'].includes(f.category)?catLabel(f.category):(f.state_class||'待核');
   element('small',section,'数据分类 '+classification+' · '+(f.unit||'单位待核/未定义'));
   element('p',section,f.description||'暂无字段说明');element('small',section,f.source||'本地定义');
   observationHost=element('div',section);observationHost.textContent='读取同源数据库观测…';
   refreshObservation();
 }
 function details(n){
   observationSelection=null;observationHost=null;const box=$('#details');box.replaceChildren();element('small',box,n?layers[n.layer]:'BOS');element('h2',box,n?.name||'选择浪面上的节点');
   $('.right .handle').textContent=n?'详情 · 数据':'≡';
   if(!n)return;
   if(n.layer!==3){
    const direct=edges.filter(e=>e.from===n.id||e.to===n.id);
    if(!direct.some(e=>e.from.startsWith('rpc:')||e.to.startsWith('rpc:'))&&n.layer>=2)
      element('small',box,'原协议中尚无已绑定的直接 RPC 字段映射');
   }
   if(n.standards){
    const registry=element('details',box);element('summary',registry,'聚合输入与维度 · '+n.standards.length+' 类');
    for(const [name,fields] of n.standards){const d=element('details',registry);element('summary',d,name);const ul=element('ul',d);for(const f of fields)element('li',ul,f)}
   }
   if(n.methods){
    for(const [id,signature,note,maps,ports] of n.methods){
     const d=element('details',box);element('summary',d,id);element('p',d,note);element('code',d,signature);
     for(const [side,keys] of Object.entries(ports)){const group=element('details',d);element('summary',group,(side==='input'?'输入字段':'输出字段')+' · '+keys.length);element('p',group,keys.join('、')||'空消息')}
     for(const [direction,path,field,status] of maps)element('p',d,(direction==='input'?'输入 ':'输出 ')+path+' ↔ '+field+' · '+status);
     const a=element('a',d,'查看请求 / 响应字段');a.href='/api/reference/bos_action_dictionary/index.html#rpc='+encodeURIComponent(id);a.target='_blank';a.rel='noopener';
    }
   }
   if(n.field_key&&fieldsByKey.has(n.field_key))showObservation(fieldsByKey.get(n.field_key));
   if(n.id.startsWith('business:')){for(const a of space.actions.filter(x=>x.business_id===n.id.slice(9))){const d=element('details',box);element('summary',d,a.label+' · '+a.kind);element('p',d,'读取：'+a.reads.join('、'));element('p',d,'写入：'+(a.writes.join('、')||'无'));}}
   if(n.detail)element('p',box,n.detail);
   if(n.layer!==5&&n.groups.length){
    const axes=radarAxes(n);
    const note=n.axisValues?'本轮演示结果。带“目录”的轴显示字段数':n.id.startsWith('metric:')?'首断面参考 · '+catalog.baseline.at+' · 独立于本轮已知集合 K':'目录初值按各轴条目数绘制，外圈对应本节点最多条目的轴';
    element('p',box,note);element('p',box,axes.map(a=>catLabel(a.label)+' '+a.text).join(' ｜ '));
   }
   for(const [cat,fields] of n.groups){
     const d=element('details',box);d.dataset.axis=cat;
     if(window.waveInspector)d.ontoggle=()=>{
       const index=n.groups.findIndex(([label])=>label===cat);
       if(selected===n)axisEls[index]?.setAttribute('aria-expanded',String(d.open));
     };
     element('summary',d,catLabel(cat)+' · '+fields.length);const ul=element('ul',d);fieldButtons(ul,n,cat,fields);
   }
   for(const [category,fields] of n.catalogGroups||[]){
     const d=element('details',box);
     element('summary',d,catLabel(category)+' · '+fields.length);
     element('p',d,'按设备查找报价段、策略参数及其标识。单位以所选字段的定义为准。');
     fieldButtons(element('ul',d),n,category,fields);
   }
   for(const way of ['out','in']){
     const links=linksFor(n,way);
     const section=element('details',box);section.open=way===direction;
     element('summary',section,(way==='out'?'下游去向':'上游来源')+' · '+links.length);
     for(const e of links){
       const target=neighbor(e,way),button=element('button',section,(way==='out'?'→ ':'← ')+target.name+' · '+e.kind);
       button.className='item';button.onclick=()=>select(target,way);
     }
   }
 }
 function select(n,way='out',reveal=true){
   neighbors=new Set([n.id,...['out','in'].flatMap(side=>linksFor(n,side).map(edge=>neighbor(edge,side).id))]);
   direction=linksFor(n,way).length?way:(way==='out'?'in':'out');
   selected?.el.classList.remove('selected');
   const screenX=n.point?.x??width/2;
   const margin=Math.min(width*.46,Math.min(147,width*.255,height*.18)+118);
   const landingX=clamp(screenX,margin,width-margin);
   targetZ=n.layer;
   targetX=n.world-(landingX-width/2);
   const duration=reduce?0:clamp(Math.abs(z-targetZ)*110+Math.abs(x-targetX)*.12,0,390);
   selected=n;openedAt=performance.now();focus=0;
   approach={x,z,lift:cameraLift,duration};
   n.el.classList.add('selected');
   updateDirection();rebuildOverlay();details(n);fold($('.right'),false);window.waveInspector?.selected(n.id,n.name,reveal);schedule();
 }
 function clear(){approach=null;cameraLift=0;selected?.el.classList.remove('selected');selected=null;focus=0;updateDirection();rebuildOverlay();details(null);window.waveInspector?.selected(null,'');schedule()}
 const flow=$('#flow');
 function showFields(index){
   if(window.waveInspector){
     const group=Array.from($('#details').querySelectorAll('[data-axis]')).find(el=>el.dataset.axis===selected.groups[index][0]);
     if(!group)return;
     window.waveInspector.selected(selected.id,selected.name);
     group.open=!group.open;
     axisEls[index].setAttribute('aria-expanded',String(group.open));
     if(group.open)requestAnimationFrame(()=>group.scrollIntoView({block:'nearest'}));
     return;
   }
   fieldPanel?.remove();fieldPanel=null;
   activeAxis=activeAxis===index?-1:index;
   axisEls.forEach((el,i)=>el.setAttribute('aria-expanded',String(i===activeAxis)));
   if(activeAxis<0)return;
   const [cat,fields]=selected.groups[index];
   fieldPanel=element('section',sea);fieldPanel.className='field-panel';
   fieldPanel.style.setProperty('--axis',catColor(cat));
   const head=element('header',fieldPanel);
   element('strong',head,catLabel(cat)+' · '+selected.displayAxes[index].text);
   const close=element('button',head,'×');close.setAttribute('aria-label','收起字段');
   close.onclick=()=>{showFields(index);axisEls[index].focus()};
   const list=element('ul',fieldPanel);list.tabIndex=0;
   fieldButtons(list,selected,cat,fields);
   list.focus({preventScroll:true});schedule();
 }
 function rebuildOverlay(){
   fieldPanel?.remove();fieldPanel=null;activeAxis=-1;profile=null;rays.length=0;rings.length=0;tips.length=0;
   flow.replaceChildren();axisEls.splice(0).forEach(v=>v.remove());paths.length=0;
   if(!selected)return;
   if(selected.layer!==5&&selected.groups.length){
     for(const fraction of [1,.66,.33])rings.push(svg('polygon',flow,{'data-fraction':fraction,fill:fraction===1?ink('radar-ground'):'none',stroke:fraction===1?ink('secondary'):ink('stratum'),'stroke-width':fraction===1?2:1}));
     profile=svg('polygon',flow,{fill:ink('profile-fill'),stroke:ink('primary'),'stroke-width':2.4});
   }
   selected.displayAxes=radarAxes(selected);
   (selected.layer===5?[]:selected.groups).forEach(([cat,fields],index)=>{
     const el=element('button',$('#points')), axis=selected.displayAxes[index];
     const caption=catLabel(cat)+' · '+axis.text;
     el.className='axis';el.style.color=catColor(cat);
     el.textContent=selected.groups.length>10?(index+1)+' · '+axis.text.split(' · ')[0]:caption;
     el.title=caption;el.setAttribute('aria-label',caption);el.setAttribute('aria-expanded','false');
     el.onclick=()=>showFields(index);
     axisEls.push(el);
     rays.push(svg('line',flow,{stroke:catColor(cat),'stroke-width':1.5}));
     tips.push(svg('circle',flow,{r:3.5,fill:catColor(cat)}));
   });
   for(const edge of linksFor(selected,direction)){
     const target=neighbor(edge,direction), incoming=direction==='in';
     const label=(incoming?'追溯来源':'查看下游')+'：'+target.name+' · '+edge.kind;
     if(paths.some(p=>p.target===target))continue;
     const group=svg('g',flow,{role:'button',tabindex:0,'aria-label':label,'data-target':target.id});
     svg('title',group,{}).textContent=label;
     const color=incoming?ink('secondary'):ink('primary');
     const line=svg('path',group,{fill:'none',stroke:color,'stroke-width':1.2,opacity:.75,class:'running'});
     const hit=svg('path',group,{fill:'none',stroke:'transparent','stroke-width':13,class:'edge'});
     const arrow=svg('path',group,{d:'M-7,-5 L3,0 L-7,5',stroke:color,'stroke-width':2.5,fill:'none',class:'edge'});
     group.onclick=()=>select(target,direction);group.onkeydown=e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();group.onclick()}};
     flow.insertBefore(group,flow.firstChild);
     paths.push({target,line,hit,arrow});
   }
 }
 // Nodes and mesh samples share one height field in world coordinates.
 const rowCenters=layers.map((_,i)=>nodes.filter(n=>n.layer===i)[0].world);
 const rowShift=layers.map(()=>0);
 function basePoint(world,depth,time=waveTime){
   const d=depth-z, scale=1-.28*Math.tanh(Math.abs(d)*.48);
   const crest=Math.exp(-d*d*1.7);
   const center=Math.exp(-(((world-x)*scale/Math.max(175,width*.30))**2));
   const drift=1.7*Math.sin(time*.65+depth*1.8)+1.2*Math.sin(world/190-time*.78+depth*.9);
   const row=clamp(Math.round(depth),0,layers.length-1);
   const ridge=Math.cos(Math.PI*clamp(depth-row,-.5,.5))**2;
   const peak=(.5+.5*Math.cos((world-rowCenters[row])*2*Math.PI/150))**2;
   const wave=(25*Math.cos(world/220+depth*.85)+12*Math.sin(world/97+depth)+drift-17*ridge*peak)*scale-34*center*crest;
   return {x:width/2+(world-x)*scale,y:height*(.49+.143*d)+wave*.35,scale:scale*(.82+.63*center*crest)};
 }
 function project(world,depth,fixedTime){
   const lo=clamp(Math.floor(depth),0,layers.length-1),hi=clamp(Math.ceil(depth),0,layers.length-1);
   const f=clamp(depth-lo,0,1);
   const freeze=selected?Math.max(0,1-Math.abs(depth-selected.layer)):0;
   const point=basePoint(world,depth,fixedTime??(reduce?0:waveTime*(1-freeze)+openedAt/1000*freeze));
   point.y+=cameraLift+rowShift[lo]*(1-f)+rowShift[hi]*f;
   return point;
 }
 // Pack visible row envelopes around the active layer, preserving depth order.
 function spaceLayers(radius,opening,collapsed=null){
   rowShift.fill(0);
   const bounds=layers.map(()=>({top:Infinity,bottom:-Infinity}));
   for(const n of nodes){
     const p=project(n.world,n.layer);
     if(n!==selected&&(p.x< -90||p.x>width+90))continue;
     const band=bounds[n.layer],scale=clamp(p.scale,.55,1.48);
     let above=27*scale,below=53*scale;
     if(n===selected){
       if(n.layer>=2){
         // Reserve the finished silhouette before the axes unfold. Axis buttons
         // sit at their final bearings even while the polygon is still growing.
         const titleHalf=n.el.querySelector('span').offsetHeight*.72;
         const labelHalf=Math.max(0,...axisEls.map(el=>el.offsetHeight/2));
         above=Math.max(above,17+(radius+66+titleHalf-17)*opening);
         below=Math.max(below,(radius+22+labelHalf)*opening);
         if(fieldPanel){
           const panelReach=fieldPanel.offsetHeight+8;
           above+=panelReach;below+=panelReach;
         }
       }else if(n.groups.length){above=Math.max(above,(radius+42)*focus);below=Math.max(below,(radius+44)*focus)}
       else {above=46;below=56}
     }
     band.top=Math.min(band.top,p.y-above);
     band.bottom=Math.max(band.bottom,p.y+below);
   }
   const layer=selected?.layer??Math.round(z);
   const breathingRoom=selected?.layer>=2?12+clamp(height*.085,42,82)*opening:12;
   let limit=bounds[layer].top+rowShift[layer]-breathingRoom;
   for(let l=layer-1;l>=0;l--){
     if(!Number.isFinite(bounds[l].bottom)){rowShift[l]=rowShift[l+1];continue}
     rowShift[l]=Math.min(collapsed?collapsed[l]-opening*clamp(height*.105,48,92):0,limit-bounds[l].bottom);
     limit=bounds[l].top+rowShift[l]-12;
   }
   limit=bounds[layer].bottom+rowShift[layer]+breathingRoom;
   for(let l=layer+1;l<layers.length;l++){
     if(!Number.isFinite(bounds[l].top)){rowShift[l]=rowShift[l-1];continue}
     rowShift[l]=Math.max(collapsed?collapsed[l]+opening*clamp(height*.105,48,92):0,limit-bounds[l].top);
     limit=bounds[l].bottom+rowShift[l]+12;
   }
 }
 // Preserve node order and wave height. The offset decays smoothly with distance.
 function spread(point,node,origin,owner,gap,reach,amount){
   const dx=point.x-origin.x,dy=(point.y-origin.y)/reach;
   const side=Math.sign(dx)||(node.id<owner.id?-1:1);
   point.x+=side*gap*Math.exp(-Math.abs(dx)/(gap*2)-dy**4)*amount;
 }
 function mesh(){
   ctx.clearRect(0,0,width,height);
   const step=34, subdivisions=4;
   const start=Math.floor((x-width*.75-50)/step)*step, end=x+width*.75+50;
   let previous=null;
   for(let k=-3;k<=(layers.length-1)*subdivisions+3;k++){
     const depth=k/subdivisions, row=[];
     for(let u=start;u<=end;u+=step)row.push(project(u,depth));
     if(previous){
       ctx.beginPath();ctx.moveTo(previous[0].x,previous[0].y);
       for(const point of previous)ctx.lineTo(point.x,point.y);
       for(let j=row.length-1;j>=0;j--)ctx.lineTo(row[j].x,row[j].y);
       ctx.closePath();ctx.fillStyle=graphInk.surface;ctx.globalAlpha=.09;ctx.fill();
       ctx.beginPath();
       for(let j=0;j<row.length;j++){
         ctx.moveTo(previous[j].x,previous[j].y);ctx.lineTo(row[j].x,row[j].y);
       }
       ctx.strokeStyle=graphInk.grid;ctx.globalAlpha=.11;ctx.stroke();
     }
     const boundary=Number.isInteger(depth);
     ctx.beginPath();ctx.moveTo(row[0].x,row[0].y);
     for(const point of row)ctx.lineTo(point.x,point.y);
     const bordering=boundary&&selected&&Math.abs(depth-selected.layer)===1;
     ctx.strokeStyle=boundary?tint[depth]:graphInk.grid;ctx.globalAlpha=bordering?.90:boundary?.56:.12;
     ctx.lineWidth=bordering?2:1;ctx.stroke();ctx.lineWidth=1;previous=row;
   }
   ctx.globalAlpha=1;
 }
 function draw(now){
   frame=0;
   if(document.hidden)return;
   if(!reduce&&now-lastDraw<30){schedule();return}
   lastDraw=now;waveTime=reduce?0:now/1000;
   const radarSize=Math.min(147,width*.255,height*.18);
   const elapsed=now-openedAt;
   const age=Math.max(0,elapsed-(approach?.duration??0));
   if(approach){
     const progress=approach.duration?clamp(elapsed/approach.duration,0,1):1;
     const t=progress*progress*(3-2*progress);
     x=approach.x+(targetX-approach.x)*t;z=approach.z+(targetZ-approach.z)*t;
     const base=basePoint(selected.world,selected.layer,reduce?0:openedAt/1000);
     const top=Math.min(height*.57,radarSize+148),bottom=Math.max(height*.57,height-radarSize-72);
     const lift=selected.layer>=2?clamp(base.y,top,bottom)-base.y:0;
     cameraLift=approach.lift*(1-t)+lift*t;
     focus=reduce?1:1-(1-clamp(age/320,0,1))**3;
   }else{
     const t=reduce?1:.19;x+=(targetX-x)*t;z+=(targetZ-z)*t;focus=0;
   }
   const phase=reduce?1:clamp(age/980,0,1);
   const opening=phase*phase*(3-2*phase);
   const unfoldAge=age-(selected?.layer>=2?400:0);
   if(selected?.layer>=2){
     spaceLayers(radarSize,0);
     spaceLayers(radarSize,opening,rowShift.slice());
   }else if(selected)spaceLayers(radarSize,opening);else rowShift.fill(0);
   mesh();
   const anchor=selected?project(selected.world,selected.layer):null;
   for(const n of nodes){
     const p=project(n.world,n.layer);
     if(n===selected)p.y=anchor.y;
     else if(anchor&&n.layer===selected.layer)spread(p,n,anchor,selected,radarSize+98,radarSize+110,focus);
     else if(anchor&&neighbors.has(n.id)){
       const toward=clamp((selected.world-n.world)*.09,-26,26)*focus;
       const closer=project(n.world+toward,n.layer);
       p.x=closer.x;p.y=closer.y;
     }
     n.point=p;
   }
   const visible=p=>p.x>=0&&p.x<=width&&p.y>=0&&p.y<=height;
   ctx.save();
   for(const e of structural){
    const a=byId.get(e.from).point,b=byId.get(e.to).point;
    if(!visible(a)||!visible(b))continue;
    const pending=e.kind.includes('待绑定')||e.kind.includes('候选');
    const active=selected&&(selected.id===e.from||selected.id===e.to);
    ctx.strokeStyle=active?graphInk.active:pending?graphInk.pending:graphInk.edge;ctx.lineWidth=active?1.7:1;
    ctx.setLineDash(pending?[1,8]:[4,7]);ctx.lineDashOffset=reduce?0:-now/140;
    ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();ctx.setLineDash([]);
    const t=.66,px=a.x+(b.x-a.x)*t,py=a.y+(b.y-a.y)*t,angle=Math.atan2(b.y-a.y,b.x-a.x);
    ctx.beginPath();ctx.moveTo(px-6*Math.cos(angle-.55),py-6*Math.sin(angle-.55));ctx.lineTo(px,py);ctx.lineTo(px-6*Math.cos(angle+.55),py-6*Math.sin(angle+.55));ctx.stroke();
   }
   for(const pulse of arrivals){
    const a=byId.get(pulse.from).point,b=byId.get(pulse.to).point,t=clamp((now-pulse.start)/560,0,1);
    if(now<pulse.start||now>pulse.start+720)continue;
    ctx.fillStyle=graphInk.field;ctx.shadowColor=graphInk.field;ctx.shadowBlur=10;ctx.beginPath();ctx.arc(a.x+(b.x-a.x)*t,a.y+(b.y-a.y)*t,5,0,2*Math.PI);ctx.fill();
   }
   ctx.restore();
   if(!selected){ctx.save();ctx.fillStyle=graphInk.label;ctx.font='11px system-ui';layers.forEach((title,i)=>ctx.fillText(title,12,basePoint(x,i).y-26));ctx.restore()}
   for(const n of nodes){
     const p=n.point;
     n.el.hidden=false;
     n.el.style.display=p.x< -65||p.x>width+65||p.y>height+50?'none':'grid';
     n.el.style.left=p.x+'px';n.el.style.top=p.y+'px';
     n.el.style.setProperty('--node-scale',n===selected?1+focus*.38:clamp(p.scale,.55,1.48));
     const related=neighbors.has(n.id)||operationNodes.has(n.id);
     n.el.style.opacity=operationNodes.has(n.id)?1:selected?(related?1:.64):clamp(.58+.34*p.scale,.58,1);
     n.el.classList.toggle('operation-node',operationNodes.has(n.id));
   }
   if(anchor){

     const vertices=[], outer=[];
     const grow=reduce?1:1-(1-clamp(unfoldAge/720,0,1))**3;
     const outerRadius=17+(radarSize-17)*grow;
     const expanded=axisEls.length>0;
     if(expanded){
       selected.el.style.setProperty('--name-offset',(-outerRadius-66)*grow+'px');
     }
     axisEls.forEach((el,i)=>{
       const angle=2*Math.PI*i/axisEls.length-Math.PI/2;
       const progress=reduce?1:clamp((unfoldAge-220*i/Math.max(1,axisEls.length-1))/650,0,1);
       const growth=1-(1-progress)**3;
       const radius=outerRadius*selected.displayAxes[i].r*growth;
       outer.push([Math.cos(angle)*outerRadius,Math.sin(angle)*outerRadius]);
       const vx=anchor.x+Math.cos(angle)*radius, vy=anchor.y+Math.sin(angle)*radius;
       vertices.push(vx+','+vy);
       const line=rays[i];
       for(const [key,value] of Object.entries({x1:anchor.x,y1:anchor.y,x2:vx,y2:vy}))line.setAttribute(key,value);
       tips[i].setAttribute('cx',vx);tips[i].setAttribute('cy',vy);
       const lx=anchor.x+Math.cos(angle)*(outerRadius+15+el.offsetWidth*.5);
       el.style.left=clamp(lx,el.offsetWidth/2+4,width-el.offsetWidth/2-4)+'px';
       el.style.top=anchor.y+Math.sin(angle)*(outerRadius+22)+'px';
       el.style.opacity=clamp((progress-.30)/.70,0,1);
       el.hidden=axisEls.length>15&&i%Math.ceil(axisEls.length/12)!==0;
     });
     if(outer.length>0&&outer.length<3){outer.length=0;for(let k=0;k<3;k++){const a=2*Math.PI*k/3-Math.PI/2;outer.push([outerRadius*Math.cos(a),outerRadius*Math.sin(a)])}}
     for(const ring of rings){
       const f=Number(ring.dataset.fraction);
       ring.setAttribute('points',outer.map(([dx,dy])=>(anchor.x+dx*f)+','+(anchor.y+dy*f)).join(' '));
     }
     if(profile)profile.setAttribute('points',vertices.join(' '));
     if(fieldPanel){
       const btn=axisEls[activeAxis].getBoundingClientRect();
       fieldPanel.style.left=clamp(btn.x+btn.width/2-fieldPanel.offsetWidth/2,6,width-fieldPanel.offsetWidth-6)+'px';
       const below=btn.bottom-sea.getBoundingClientRect().top+8;
       fieldPanel.style.top=(below+fieldPanel.offsetHeight<height-45?below:Math.max(6,btn.top-sea.getBoundingClientRect().top-8-fieldPanel.offsetHeight))+'px';
     }
     const arrowPositions=[];
     for(const {target,line,hit,arrow} of paths){
       const b=target.point,dx=b.x-anchor.x,dy=b.y-anchor.y;
       const len=Math.max(1,Math.hypot(dx,dy)),endX=b.x-dx/len*25,endY=b.y-dy/len*25;
       const path='M'+anchor.x+' '+anchor.y+' L'+endX+' '+endY;
       hit.setAttribute('d',path);line.setAttribute('d',path);
       let ratio=Math.min(.72,(width*.39)/Math.max(1,Math.abs(dx)),(height*.30)/Math.max(1,Math.abs(dy)));
       // Keep the clickable tip clear of nodes and previously placed tips.
       for(let j=0;j<12;j++){
         const r=ratio*(1-j*.065),px=anchor.x+dx*r,py=anchor.y+dy*r;
         if(nodes.some(n=>n!==selected&&Math.abs(n.point.x-px)<48&&Math.abs(n.point.y-py)<44))continue;
         if(arrowPositions.some(([sx,sy])=>Math.hypot(px-sx,py-sy)<17))continue;
         ratio=r;break;
       }
       arrowPositions.push([anchor.x+dx*ratio,anchor.y+dy*ratio]);
       arrow.setAttribute('transform','translate('+(anchor.x+dx*ratio)+' '+(anchor.y+dy*ratio)+') rotate('+(Math.atan2(dy,dx)*180/Math.PI+(direction==='in'?180:0))+')');
     }
   }
   $('#level').textContent=selected?layers[selected.layer]:'六层状态空间';
   const shownLayer=selected?String(selected.layer):Number.isInteger(targetZ)?String(targetZ):'';
   if(picker.value!==shownLayer)picker.value=shownLayer;
   if(!reduce||Math.abs(targetX-x)>.06||Math.abs(targetZ-z)>.001||(selected&&(focus<.998||(!reduce&&performance.now()-openedAt<650+axisEls.length*90))))schedule();
 }
 function schedule(){if(!frame)frame=requestAnimationFrame(draw)}
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)schedule()});
 function resize(){width=sea.clientWidth;height=sea.clientHeight;

 const ratio=Math.min(2,devicePixelRatio);ctx.canvas.width=width*ratio;ctx.canvas.height=height*ratio;ctx.setTransform(ratio,0,0,ratio,0,0);schedule()}
 function travel(dx,dz){if(selected)clear();targetX=clamp(targetX+dx,-Math.max(1650,...nodes.map(n=>Math.abs(n.world))),Math.max(1650,...nodes.map(n=>Math.abs(n.world))));targetZ=clamp(targetZ+dz,0,layers.length-1);schedule()}
 sea.onwheel=e=>{if(e.target.closest('.field-panel'))return;e.preventDefault();travel(e.shiftKey?e.deltaY:e.deltaX,e.shiftKey?0:e.deltaY*.005) };
 sea.onpointerdown=e=>{if(e.target.closest('button,g[role],.field-panel'))return;dragging=[e.clientX,e.clientY];sea.setPointerCapture(e.pointerId)};
 sea.onpointermove=e=>{if(!dragging)return;travel(dragging[0]-e.clientX,(dragging[1]-e.clientY)*.009);dragging=[e.clientX,e.clientY]};
 sea.onlostpointercapture=()=>{dragging=null};sea.onpointerup=()=>{dragging=null};
 const picker=$('#layer-picker');
 for(const [index,name] of layers.entries())picker.add(new Option(name,String(index)));
 picker.onchange=()=>{
   if(picker.value===''){$('#reset').click();return}
   const depth=Number(picker.value);
   travel(0,depth-targetZ);
 };
 $('#home-view').onclick=()=>$('#reset').click();
 $('#prev').onclick=()=>travel(0,Math.max(0,Math.round(targetZ)-1)-targetZ);
 $('#next').onclick=()=>travel(0,Math.min(layers.length-1,Math.round(targetZ)+1)-targetZ);
 $('#reset').onclick=()=>{clear();targetX=0;targetZ=2.5;schedule()};
 document.onkeydown=e=>{if(e.target.tagName==='INPUT')return;if(e.key==='Escape'){if(fieldPanel){const i=activeAxis;showFields(i);axisEls[i].focus();return}clear();fold($('.right'),true)}};
 $('#search').oninput=directory;directory();details(null);resize();new ResizeObserver(resize).observe(sea);window.addEventListener('resize',resize);
 const traceId=params.get('run');
 let activeDemo=null, latestTrace=null, showingKnown=null;
 const motionPreference=matchMedia('(prefers-reduced-motion: reduce)');
 const counter=$('#known-count'),inventory=$('#known-list');
 counter.setAttribute('aria-live','polite');
 function fieldPresentation(key){
  if(showingKnown?.source==='trace'){
   const value=showingKnown.known[key];
   return {label:value.label,source:value.nodeId,detail:value.detail};
  }
  const [kind,id,tick]=key.split(':');
  if(kind==='power'){
   const at=showingKnown?.scene?.observed_at?.[Number(tick)]?.slice(11,16)||'';
   return {label:id+' 有功 '+at,source:'model:interplantACLine'};
  }
  if(kind==='samples')return {label:id+' 断面指标',source:'indicator:interplantACLine'};
  if(kind==='metric')return {label:({space:'空间',time:'时间',spacetime:'时空'}[id]||id)+'指标',source:key};
  if(kind==='limit')return {label:id+' 静态限值',source:'base:interplantACLine'};
  if(kind==='window')return {label:'观测时刻',source:'local:read'};
  return {label:key==='scene'?'场景':key,source:null};
 }
 function flightOrigin(nodeId){
  const rect=sea.getBoundingClientRect();
  const point=byId.get(nodeId)?.point;
  // A focused camera may place the surveyed entity outside the viewport.
  // Project to the near edge so the destination remains the actual K badge.
  return {
   x:rect.left+clamp(point?.x??rect.width*.5,12,Math.max(12,rect.width-12)),
   y:rect.top+clamp(point?.y??rect.height*.5,15,Math.max(15,rect.height-15)),
  };
 }
 function reportFieldProgress(count){
  if(!embedded||!activeDemo||showingKnown!==activeDemo)return;
  parent.postMessage({type:'demo-field-progress',id:activeDemo.id,revision:activeDemo.revision,count},location.origin);
 }
 const knownDisplay=new KnownFieldArrivals({
  render(keys,active){
   const trace=showingKnown?.source==='trace';
   counter.textContent=active?(trace?'本任务已取字段 '+keys.size+' / 2':'K = '+keys.size+' · 已知集合'):'尚未采集';
   inventory.replaceChildren();
   for(const key of keys){
    const field=fieldPresentation(key);
    const li=element('li',inventory,field.detail||field.label+' · '+key);
    li.dataset.fieldKey=key;
   }
   reportFieldProgress(keys.size);
  },
  fly(key,event,arrive,index){
   const field=fieldPresentation(key);
   if(!counter.getClientRects().length){arrive();return}
   return launchKnownField({key,label:field.label,index,origin:flightOrigin(field.source),counter,arrive});
  },
 });
 function presentKnown(animate=true){
  showingKnown=activeDemo||latestTrace;
  knownDisplay.update(showingKnown,animate&&!document.hidden&&!motionPreference.matches);
 }
 document.addEventListener('visibilitychange',()=>{if(document.hidden)presentKnown(false)});
 motionPreference.addEventListener('change',()=>{if(motionPreference.matches)presentKnown(false)});
 window.addEventListener('pagehide',()=>knownDisplay.update(null));
 window.addEventListener('pageshow',ev=>{if(ev.persisted)presentKnown(false)});

 const startView=traceId?(data,view)=>startUnifiedTrace(data,view,traceId,embedded):startEmbeddedPreview;
 startView(space,{
   traceKnown(snapshot,animate){
    latestTrace=snapshot;
    if(!activeDemo)presentKnown(animate);
   },
   acquired(field){
     const key=JSON.stringify([field.device_type,field.category,field.json_path]);exploredFields.add(key);
     if(fieldPanel)for(const li of fieldPanel.querySelectorAll('li'))if(li.dataset.fieldKey===key)li.classList.add('acquired');
   },
   produced(id){
     const f=space.fields.find(f=>f.id===id);const n=f&&byId.get('indicator:'+f.device_type);if(n){operationNodes.add(n.id);n.el.classList.add('operation-node');schedule()}
   },
   showLog(){fold($('.right'),false);$('#process').open=true;$('#process').scrollIntoView({block:'nearest'})},
   focusOperation(api){
     const n=byId.get('model:'+api.device);
     if(!n)return;
     if(!embedded){select(n);return}
     operationNodes.add(n.id);
     if(!selected&&(!n.point||n.point.x<0||n.point.x>width))targetX=n.world;
     schedule();
   }
 });
 function selectedValues(){
   if(!demoNodes.includes(selected))return '';
   return JSON.stringify([selected.groups,selected.axisValues,selected.axisLabels,selected.detail]);
 }
 function state(run){
   if(run&&activeDemo?.id===run.id&&run.revision<activeDemo.revision)return;
   const forward=Boolean(run&&activeDemo?.id===run.id&&run.revision===activeDemo.revision+1);
   const previousValues=selectedValues();
   const known=run?.known||{};
   activeDemo=run;
   presentKnown();
   // The host may have reloaded or re-sent a revision that was already visible.
   reportFieldProgress(knownDisplay.visible.size);
   for(const n of demoNodes){
    delete n.axisLabels;delete n.axisValues;
    const metric=known[n.id];
    if(metric?.axes){
     n.axisValues=metric.axes.map(a=>a.value);n.axisScales=metric.axes.map(a=>a.scale);
     n.groups=metric.axes.map(a=>[a.name,[a.formula,Number(a.value.toFixed(2))+' %',...metric.sources]]);
     n.detail='当前聚合样本 '+metric.samples+' 个'+(metric.scope!==undefined?' · '+(n.id==='metric:space'?'断面序号 ':'线路 ')+metric.scope:'');
    }else if(n.id.startsWith('metric:')){
     n.groups=n.definitionGroups;n.detail='可展开聚合来源和统计口径，待获取线路样本。';
    }else{
     n.groups=n.groups.filter(([axis])=>!axis.endsWith(' · 样本峰值'));
     const entries=Object.entries(known).filter(([k])=>k.startsWith(n.layer===2?'samples:':'power:'));
     if(entries.length){
      const norm=[],labels=[];const groups=[];
      for(const e of run.entities){
       const samples=n.layer===2?Object.entries(known['samples:'+e.id]||{}):entries.filter(([k])=>k.startsWith('power:'+e.id+':'));
       if(!samples.length)continue;
       const peak=Math.max(...samples.map(([,v])=>Math.abs(v)));
       labels.push(Number(peak.toFixed(1))+(n.layer===2?'%':' MW'));
       groups.push([e.id+' · 样本峰值',samples.map(([k,v])=>k+' = '+Number(v).toFixed(2)+(n.layer===2?' %':' MW'))]);norm.push(peak/(n.layer===2?150:e.limit_mw*1.5));
      }
      n.axisLabels=[...n.groups.map(([,fields])=>fields.length+' 项 · 目录'),...labels];
      n.groups.push(...groups);
      n.axisValues=n.groups.map((g,i)=>i<n.groups.length-groups.length?null:norm[i-n.groups.length+groups.length]);
      n.axisScales=n.groups.map(()=>1);
     }
    }
   }
   const last=run?.events.at(-1),tag=run?.id+':'+run?.revision;
   if(last&&lastEvent!==tag){
    const pairs=last.action==='window'?[['base:interplantACLine','local:read']]:
     last.action.startsWith('observe')?[['local:read','model:interplantACLine']]:
     last.action==='entity'?[['model:interplantACLine','local:calculate'],['local:calculate','indicator:interplantACLine']]:
     last.action==='spacetime'?[['metric:space','metric:spacetime'],['metric:time','metric:spacetime']]:
     [['indicator:interplantACLine','metric:'+last.action]];
    arrivals=forward&&!motionPreference.matches?pairs.map(([from,to],i)=>({from,to,start:performance.now()+i*130})):[];
    operationNodes=new Set(pairs.flat());
   }else if(!run){arrivals=[];operationNodes.clear()}
   lastEvent=tag;
   if(selected&&previousValues!==selectedValues()){
     const host=$('#details');
     const disclosureKey=el=>el.dataset.axis??el.querySelector(':scope > summary')?.textContent;
     const open=new Set(Array.from(host.querySelectorAll('details[open]'),disclosureKey));
     const field=observationSelection;
     const panelAxis=activeAxis>=0?selected.displayAxes[activeAxis]?.label:null;
     details(selected);
     rebuildOverlay();
     for(const el of host.querySelectorAll('details'))el.open=open.has(disclosureKey(el));
     if(field)showObservation(field);
     if(panelAxis&&!window.waveInspector){
       const index=selected.groups.findIndex(([label])=>label===panelAxis);
       if(index>=0)showFields(index);
     }
   }
   schedule();
 }
 if(!traceId)state(null);
 window.addEventListener('message',event=>{
  if(event.source!==parent||event.origin!==location.origin)return;
  if(event.data?.type==='demo-state')state(event.data.run);
  if(event.data?.type==='locate-metric'){
   const target=event.data.target==='all'?'spacetime':event.data.target;
   if(['space','time','spacetime'].includes(target)){
    const n=byId.get('metric:'+target);
    if(n)select(n,'in',false);
   }
  }
  if(event.data?.type==='locate-field'){
   const f=fieldsByKey.get(event.data.field);if(!f)return;
   const n=byId.get(waveFieldBand(f)+':'+f.device_type);
   if(n){select(n);showObservation(f)}
  }
 });
 parent.postMessage({type:'wave-ready'},location.origin);
 let polling=false;
 setInterval(async()=>{
   if(polling||document.hidden)return;polling=true;
   try{
     const r=await fetch('/api/bos/revision',{credentials:'same-origin',cache:'no-store'});if(!r.ok)return;
     const next=await r.json();
     if(next.catalog_revision!==space.catalog_revision){location.reload();return}
     if(next.observation_revision!==dataRevision){dataRevision=next.observation_revision;refreshObservation()}
   }catch{/* Last obtained values remain visibly scoped; next successful poll refreshes. */}finally{polling=false}
 },4500);

}
start().catch(error=>{
 const notice=document.createElement('p');
 notice.className='graph-error';
 notice.setAttribute('role','alert');
 notice.textContent='三维状态空间加载失败 · '+error.message;
 document.querySelector('#sea').append(notice);
 console.error(error);
});
