// Root choices change the graph projection only. Every model and value shown here
// comes from the same selected root used by the seven-layer overview.
function deviceBranchView(graph,changeFamily,onClose,focusRoot,animateMounts){
 const panel=document.getElementById('device-branch'),grid=panel.querySelector('.branch-grid');
 const back=panel.querySelector('.back-map'),title=document.getElementById('family-title');
 const picker=document.getElementById('device-instances');
 const colors=['#5744a1','#13706c','#95552a','#596888','#934767'];
 let type,active=0;
 const roots=()=>graph.nodes.filter(n=>n.choices&&n.deviceType===type).sort((a,b)=>a.slot-b.slot);
 function el(tag,parent,text,cls){
  const node=document.createElement(tag);if(text!=null)node.textContent=text;
  if(cls)node.className=cls;parent.append(node);return node;
 }
 function button(parent,label,click,cls){
  const b=el('button',parent,label,cls);b.type='button';b.onclick=click;return b;
 }
 function table(parent,rows){
  const t=el('table',parent,null,'component-values');
  const h=t.createTHead().insertRow();el('th',h,'参数');el('th',h,'值');
  const body=t.createTBody();
  for(const [key,value] of rows){const r=body.insertRow();el('th',r,key).scope='row';el('td',r,value??'未提供')}
 }
 function disclosure(parent,label){
  const d=el('details',parent);el('summary',d,label);return d;
 }
 function turbineShares(parent,rows){
  const values=new Map(rows),axes=['F_HP','F_LP'].map(k=>values.get(k));
  if(!axes.every(v=>Number.isFinite(v)&&v>=0&&v<=1))return;
  const box=disclosure(parent,'双维图 · 高压缸与低压缸出力份额');
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 310 118');svg.setAttribute('role','img');
  const [a,b]=axes,percent=v=>Number((v*100).toFixed(1))+'%';
  svg.setAttribute('aria-label','高压缸 '+percent(a)+'，低压缸 '+percent(b));box.append(svg);
  function shape(tag,attrs,text){
   const n=document.createElementNS(svg.namespaceURI,tag);
   for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);
   if(text)n.textContent=text;svg.append(n);
  }
  for(const f of [1,.5])shape('polygon',{points:'155,100 '+(155-87*f)+','+(100-72*f)+' '+(155+87*f)+','+(100-72*f),class:'pair-ring'});
  shape('polygon',{points:'155,100 '+(155-87*a)+','+(100-72*a)+' '+(155+87*b)+','+(100-72*b),class:'pair-fill'});
  shape('circle',{cx:155,cy:100,r:3,fill:'currentColor'});
  shape('text',{x:68,y:18,'text-anchor':'middle'},'高压缸 '+percent(a));
  shape('text',{x:242,y:18,'text-anchor':'middle'},'低压缸 '+percent(b));
  el('small',box,'两轴满刻度均为 100% · 填充面积占外框 '+percent(a*b));
 }
 function schemaView(parent,root){
  const box=disclosure(parent,'字段与接口依据');
  const refs=[['identity','设备身份','GetBasicElement'],['static','静态属性','GetElementParam'],
   ['dynamic','模型挂载','QueryDeviceDynamicEquation'],['state','断面状态','QueryElementState']];
  for(const [role,name,rpc] of refs){
   const row=root.schema[role];if(!row)continue;
   el('strong',box,name+' · '+row.table);
   el('code',box,row.fields.join(' · '));el('small',box,'读取接口 '+rpc);
  }
  if(root.schema.dynamic)el('p',box,'Proto 按 deviceId 返回 deviceModels[]。每项用 modelId 标识模型、modelInstanceId 标识挂载，params[] 保存这一项的参数。');
  box.className='schema-note';
 }
 function choiceButtons(picks,root){
  const index=root.choices.findIndex(c=>c.key===root.choiceKey);
  for(const [i,choice] of root.choices.entries()){
   const {element_id,scene_id}=choice.record;
   const repeated=root.choices.some(c=>c!==choice&&c.record.element_id===element_id);
   const b=button(picks,element_id+(repeated?' · '+(scene_id??'场景未知'):''),()=>alter(root.slot,'switch',choice.key),'state-pick');
   b.style.setProperty('--swatch',colors[i%colors.length]);b.setAttribute('aria-pressed',String(index===i));
  }
 }
 function controls(root){
  type=root.deviceType;active=root.slot;
  const bar=document.getElementById('map-instance');bar.replaceChildren();bar.hidden=false;
  const header=el('div',bar,null,'entity-heading');
  el('strong',header,root.typeName+' · '+(root.slot?'对照 '+root.slot:'根实体'));
  const siblings=roots();
  if(siblings.length>1){
   const list=el('select',header);list.setAttribute('aria-label','定位同类实体');
   for(const item of siblings)list.add(new Option((item.slot?'对照 '+item.slot:'根实体')+' · '+item.deviceLabel,item.slot));
   list.value=root.slot;list.onchange=()=>focusRoot(siblings[Number(list.value)]);
  }
  const picks=el('div',bar,null,'state-picks');el('small',picks,'状态选择');choiceButtons(picks,root);
  const actions=el('div',bar,null,'map-actions');
  if(root.choices.length)button(actions,'＋ 创建同类实体',()=>alter(root.slot,'add'),'add-peer');
  button(actions,'组件与参数 ↗',()=>open(root),'quiet');
  if(root.slot)button(actions,'移除对照',()=>alter(root.slot,'remove'),'quiet');
 }
 function drawColumn(column,root,expand=new Set(),filter=''){
  column.replaceChildren();column.dataset.slot=root.slot;
  const index=root.choices.findIndex(c=>c.key===root.choiceKey);
  column.style.setProperty('--accent',colors[Math.max(0,index)%colors.length]);
  const card=el('div',column,null,'entity-card');
  const top=el('div',card,null,'entity-heading');
  el('small',top,root.slot?'对照实体 '+root.slot:'根实体');
  if(root.slot)button(top,'移除',()=>alter(root.slot,'remove'),'quiet');
  el('h2',card,root.typeName+(root.deviceLabel?' · '+root.deviceLabel:''));
  el('small',card,'状态选择');
  const picks=el('div',card,null,'state-picks');
  choiceButtons(picks,root);
  if(!root.choices.length)el('p',card,'尚未取得此类设备的实例记录。');
  else button(card,'＋ 创建同类实体',()=>alter(root.slot,'add'),'add-peer');
  if(root.detail)el('p',card,root.detail,'source-note');
  if(['prototype','original'].includes(new URLSearchParams(location.search).get('toolbar')))window.deviceWorkbookRows?.(card,root);
  const attrs=root.attributes&&graph.byId.get(root.attributes);
  if(attrs)table(disclosure(card,'L1 · 设备静态属性'),attrs.parameters);
  if(root.samples?.length)table(disclosure(card,'L1 · 有功观测（MW）'),root.samples);
  const body=el('div',column,null,'branch-models');body.setAttribute('aria-label',(root.deviceLabel||root.typeName)+'的组件');
  const h=el('div',body,null,'component-head');el('h3',h,'L2 · 仿真组件');
  if(root.mounts.length){
   const select=el('select',h);select.setAttribute('aria-label','筛选当前设备模型');
   select.add(new Option('全部（'+root.mounts.length+'）',''));
   for(const [key,name] of new Map(root.mounts.map(m=>[String(m.modelKey),m.modelName])))select.add(new Option(name,key));
   select.value=filter;select.onchange=()=>drawColumn(column,root,new Set(),select.value);
  }else el('p',body,root.schema.dynamic?'该类型有模型挂载表，当前资料未提供这台设备的组件明细。':'当前来源仅提供设备字段或断面数据。');
  for(const m of root.mounts.filter(m=>!filter||String(m.modelKey)===filter)){
   const d=el('details',body,null,'branch-model');d.dataset.model=String(m.modelKey);
   d.open=expand.has(d.dataset.model)||Boolean(filter);
   const caption=el('summary',d);el('small',caption,m.role);el('span',caption,m.modelName);
   const cfg=el('div',d,null,'branch-config'),rows=graph.byId.get(m.config).parameters;
   el('small',cfg,root.deviceLabel+' / L1 · 模型目录挂载参数');
   if(m.role==='汽轮机')turbineShares(cfg,rows);
   if(rows.length)table(cfg,rows);else el('p',cfg,'尚无配置值。');
  }
  schemaView(column,root);
 }
 function render(mount){
  grid.replaceChildren();
  for(const root of roots())drawColumn(el('section',grid,null,'device-column'),root,
   new Set(mount&&root.id===mount.owner?[String(mount.modelKey)]:[]));
 }
 let switching=false;
 async function animateColumn(column,opening){
  const card=column.querySelector('.entity-card').getBoundingClientRect();
  const parts=column.querySelectorAll('.branch-model, .component-head, .branch-models > p');
  await Promise.all(Array.from(parts,node=>{
   const box=node.getBoundingClientRect();
   const dx=card.left+card.width/2-box.left-box.width/2;
   const dy=card.bottom-12-box.top-box.height/2;
   const folded={transform:`translate(${dx}px,${dy}px) scale(.06)`,opacity:0};
   const spread={transform:'none',opacity:1};
   return node.animate(opening?[folded,spread]:[spread,folded],
    {duration:opening?480:380,easing:'ease-in-out'}).finished;
  }));
 }
 async function alter(slot,action,key){
  if(switching)return;
  const root=roots()[slot];
  if(action!=='switch'||matchMedia('(prefers-reduced-motion: reduce)').matches){
   apply(slot,action,key);return;
  }
  if(root.choiceKey===key)return;
  switching=true;
  const map=panel.hidden,column=grid.children[slot];
  const stage=map?document.getElementById('map-instance'):panel;
  panel.setAttribute('aria-busy','true');
  const focused=document.activeElement;
  // Keep focus and prevent conflicting navigation during the two short phases.
  const block=e=>{e.preventDefault();e.stopImmediatePropagation()};
  const events=['click','keydown','pointerdown','wheel'];
  for(const name of events)document.addEventListener(name,block,{capture:true,passive:false});
  try{
   if(map)await animateMounts(root,false);else await animateColumn(column,false);
   apply(slot,action,key);
   if(map)await animateMounts(roots()[slot],true);else await animateColumn(column,true);
  }finally{
   for(const name of events)document.removeEventListener(name,block,true);
   switching=false;
   panel.removeAttribute('aria-busy');
   if(!focused.isConnected)(map?stage:column).querySelector('[aria-pressed="true"]')?.focus({preventScroll:true});
  }
 }
 function apply(slot,action,key){
  const before=roots(),keys=before.map(n=>n.choiceKey);
  if(action==='switch'&&keys[slot]===key)return;
  if(action==='add'){
   const choice=before[slot].choices.find(c=>!keys.includes(c.key));
   keys.splice(slot+1,0,choice?.key??keys[slot]);active=slot+1;
  }else if(action==='remove'){keys.splice(slot,1);active=Math.max(0,slot-1)}
  else{keys[slot]=key;active=slot}
  if(panel.hidden){
   changeFamily(type,keys);focusRoot(roots()[active]);return;
  }
  const old=grid.children[slot];
  const open=new Set(Array.from(old.querySelectorAll('.branch-model[open]'),d=>d.dataset.model));
  changeFamily(type,keys);
  if(action==='switch')drawColumn(old,roots()[slot],open);
  else render();
  const changed=grid.children[active];
  changed.classList.remove('just-changed');void changed.offsetWidth;if(action!=='switch')changed.classList.add('just-changed');
  changed.scrollIntoView({block:'nearest',inline:'nearest'});
  changed.querySelector('[aria-pressed="true"]')?.focus({preventScroll:true});
 }
 function open(root,mount){
  if(!root)return;
  type=root.deviceType;active=root.slot;title.textContent=root.typeName;
  picker.value='model:'+type;panel.hidden=false;document.documentElement.classList.add('branch-open');
  document.getElementById('sea').inert=true;render(mount);
  grid.children[active]?.scrollIntoView({block:'nearest',inline:'nearest'});back.focus({preventScroll:true});
 }
 function close(){
  if(panel.hidden)return;
  panel.hidden=true;document.documentElement.classList.remove('branch-open');
  document.getElementById('sea').inert=false;onClose(roots()[active]);
 }
 back.onclick=()=>{const root=roots()[active];close();if(root)focusRoot(root)};
 return {open,close,controls};
}
