// The same axis records drive the hover chart, pinned chart and value table.
function atlasRadar(parent,axes,color,onAxis){
 const number=n=>Number(n.toFixed(2)).toString();
 const svgNS='http://www.w3.org/2000/svg';
 function svg(tag,attrs,to){const el=document.createElementNS(svgNS,tag);for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);to.append(el);return el}
 if(axes.length<2)return;
 const plot=svg('svg',{viewBox:'0 0 260 125',class:'atlas-radar',role:'img','aria-label':axes.map(a=>a.label+' '+(a.text??number(a.value)+a.unit)).join('，')},parent);
 const two=axes.length===2,c=[130,two?103:60],r=two?92:43;
 const points=(fraction,i)=>{
   const angle=two?[-2.48,-.66][i]:-Math.PI/2+2*Math.PI*i/axes.length;
   return [c[0]+fraction*r*Math.cos(angle),c[1]+fraction*r*Math.sin(angle)];
 };
 const outline=values=>[...(two?[c]:[]),...values.map(points)].map(p=>p.join(',')).join(' ');
 for(const f of [1,2/3,1/3])svg('polygon',{points:outline(axes.map(()=>f)),fill:f===1?color+'0a':'none',stroke:'#d5d6de'},plot);
 axes.forEach((a,i)=>{
   const [x,y]=points(1,i);svg('line',{x1:c[0],y1:c[1],x2:x,y2:y,stroke:'#ceccd9'},plot);
   const [tx,ty]=points(1.18,i);const t=svg('text',{x:tx,y:ty+3,'text-anchor':tx<c[0]-5?'end':tx>c[0]+5?'start':'middle',fill:'#514960','font-size':9},plot);
   t.textContent=a.label;
   if(onAxis){
     t.setAttribute('tabindex','0');t.setAttribute('role','button');t.style.cursor='pointer';
     t.onclick=()=>onAxis(i);t.onkeydown=e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();onAxis(i)}};
   }
 });
 if(axes.every(a=>Number.isFinite(a.value)||Number.isFinite(a.r)))svg('polygon',{points:outline(axes.map(a=>Math.min(1,Math.max(0,a.r??Math.abs(a.value)/a.scale)))),fill:color+'35',stroke:color,'stroke-width':2,class:'radar-shape'},plot);
}
function atlasInspector(host,atlas,selectNode,refresh){
 const q=s=>host.querySelector(s),pane=q('#detail-pane'),list=q('#node-list'),search=q('#node-search');
 const live=new Map(),levelGroups=new Map(),searchText=new Map();
 let selected=null,at=0,line=Math.max(0,atlas.datasets.findIndex(d=>d.id==='L02'));
 function el(p,t,text){const n=document.createElement(t);p.append(n);if(text!==undefined)n.textContent=text;return n}
 function fold(p,title,body,open=false){
   const d=el(p,'details');el(d,'summary',title);let ready=false;
   function populate(){if(d.open&&!ready){ready=true;body(d)}}
   d.ontoggle=populate;d.open=open;populate();return d;
 }
 function item(p,s){return el(p,'p',s)}
 function jump(p,id,label){const b=el(p,'button',label||atlas.nodes.get(id).name);b.type='button';b.onclick=()=>selectNode(id);return b}
 function rows(p,items){
   const table=el(p,'table');for(const [k,v] of items){const tr=el(table,'tr');el(tr,'th',k);el(tr,'td',typeof v==='object'?JSON.stringify(v):v)}
 }
 function tab(mode){
   q('#station-pane').hidden=mode!=='station';q('#catalog-pane').hidden=mode!=='catalog';
   q('#station-tab').setAttribute('aria-pressed',mode==='station');q('#catalog-tab').setAttribute('aria-pressed',mode==='catalog');
 }
 function dataFor(n){return live.get(n.id)||n}
 function detail(n){
   selected=n;pane.replaceChildren();if(!n)return;const current=dataFor(n);
   let box=fold(pane,'L'+n.level+'　'+n.name,()=>{},true);
   item(box,current.detail||n.detail||atlas.levels[n.level-1]);
   if(n.measurement)item(box,n.measurement);
   if(current.axes?.length){
     atlasRadar(box,current.axes,atlas.colors[n.level-1]);
     for(const a of current.axes){
       const row=el(box,'div');row.className='axis-readout';el(row,'span',a.label);
       el(row,'b',a.text??Number(a.value.toFixed(2))+a.unit);
       if(Number.isFinite(a.value)&&a.scale>0){
         const bar=el(row,'meter');bar.min=0;bar.max=a.scale;bar.value=Math.abs(a.value);
         bar.setAttribute('aria-label',a.label);el(row,'small','图轴上限 '+a.scale+a.unit);
       }
     }
   }
   if(atlas.datasets.length&&(['metric:space','metric:time','metric:spacetime'].includes(n.id)||n.id.startsWith('load:'))&&!live.has(n.id)){
     const times=atlas.datasets[line].samples.map(([t])=>t);
     for(const [title,opts,value,change] of [['采样时刻',times,at,v=>at=v],['线路',atlas.datasets.map(d=>d.id),line,v=>{line=v;at=Math.min(at,atlas.datasets[v].samples.length-1)}]]){
       const label=el(box,'label',title),sel=el(label,'select');opts.forEach((text,i)=>sel.add(new Option(text,i)));sel.value=value;
       sel.onchange=()=>{change(+sel.value);atlas.setMetrics(at,line);detail(n);refresh()};
     }
   }
   if(n.parameters?.length)rows(box,n.parameters);
   for(const [title,groups] of [['维度与字段',current.groups],['模型与交易定义',n.catalogGroups],['来源与聚合口径',n.standards]]){
     if(groups?.length)fold(box,title+' · '+groups.length,d=>{for(const [k,v] of groups)fold(d,k+'　'+v.length,s=>v.forEach(x=>item(s,x)))});
   }
   if(n.coverage?.length)fold(box,'原二维雷达轴 · 字段覆盖',d=>{item(d,'覆盖率为所选实例已观测字段数 / 本轴定义字段数。当前目录未载入该实例的观测快照。');rows(d,n.coverage.map(a=>[a.label,a.ids.length+' 个字段 · 覆盖率待观测']))});
   if(n.protocols?.length)fold(box,'协议声明 · '+n.protocols.length,d=>{for(const r of n.protocols)fold(d,r.service+'.'+r.name,s=>rows(s,Object.entries(r)))});
   if(n.series?.length)fold(box,'系列原值',d=>rows(d,n.series.map(s=>[s.name,s.value])));
   if(n.fields?.length)fold(box,'字段定义 · '+n.fields.length,d=>{for(const f of n.fields)fold(d,f.label+' · '+f.json_path,s=>rows(s,Object.entries(f)))});
   if(n.methods?.length)fold(box,'接口 · '+n.methods.length,d=>{for(const [id,sig,desc,maps,ports] of n.methods)fold(d,id,s=>{item(s,desc);item(s,sig);for(const [k,v] of Object.entries(ports||{}))fold(s,k==='input'?'输入':'输出',t=>v.forEach(x=>item(t,x)));if(maps?.length)fold(s,'字段映射',t=>maps.forEach(m=>item(t,m.join(' · '))))})});
   const relations=atlas.links.get(n.id);
   if(relations.length)fold(box,'关联节点 · '+relations.length,d=>{for(const e of relations){const out=e.from===n.id,id=out?e.to:e.from;jump(d,id,(out?'→ ':'← ')+atlas.nodes.get(id).name+'　·　'+e.kind)}});
 }
 function directory(term=''){
   list.replaceChildren();levelGroups.clear();term=term.trim().toLowerCase();
   for(let l=1;l<=8;l++){
     const matches=[...atlas.nodes.values()].filter(n=>n.level===l&&(!term||searchText.get(n.id).includes(term)));
     if(!matches.length)continue;
     const d=fold(list,'L'+l+'　'+atlas.levels[l-1]+'　'+matches.length,p=>matches.forEach(n=>jump(p,n.id,n.name+(n.origin?' · '+n.origin:''))),!!term);
     levelGroups.set(l,d);
   }
   if(!list.childElementCount)item(list,'没有匹配的节点、字段或接口。');
 }
 for(const n of atlas.nodes.values())searchText.set(n.id,JSON.stringify([n.name,n.id,n.fields,n.groups,n.methods,n.protocols,n.catalogGroups,n.parameters]).toLowerCase());
 search.oninput=()=>directory(search.value);
 q('#station-tab').onclick=()=>tab('station');q('#catalog-tab').onclick=()=>tab('catalog');
 directory();tab('station');
 window.addEventListener('a4g-measurements',({detail:changes})=>{live.clear();for(const n of changes)if(n.axes?.length)live.set(n.id,n);if(selected)detail(selected);refresh()});
 return {tab,detail,dataFor,directory,openGroups(open){for(const d of levelGroups.values())d.open=open}};
}
