'use strict';
// Adapter between the original wave renderer and the unified A4G sidebar.
async function sectionStage(catalog,space){
 const {Model,Exploration,layers,scopes,pct,format,rules}=SectionModel;
 const html=document.documentElement,q=s=>document.querySelector(s);
 const el=(parent,tag,text,cls)=>{const n=parent.ownerDocument.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;parent.append(n);return n};
 const button=(p,label,fn,cls)=>{const b=el(p,'button',label,cls);b.type='button';b.onclick=fn;return b};
 const options=(s,items,active)=>{
   s.replaceChildren(...items.map(([value,label])=>new Option(label,value)));s.value=active;
 };
 const send=(type,data={})=>parent.postMessage({type,...data},location.origin);
 const original=await window.loadWaveSnapshot();
 window.currentSectionSnapshot=original.data;
 let model=new Model(original.data,catalog),entity=model.roots.find(e=>e.family==='syn')||model.roots[0];
 let tick=1,business='state',ruleId='readiness',target='spacetime',threshold=60,mode='wave',lastMode='wave';
 let api,projection,session,metrics,active=null,peer=null,busy=false,auto=false,epoch=0,pending=null,runId=null;
 const graph={layers,nodes:[],edges:[],byId:new Map()};
 const toolbar=q('.map-controls'),bar=el(document.body,'div',null,'sc-tools');
 const controls=el(document.body,'div',null,'sc-context');
 const footer=el(document.body,'div',null,'sc-kes');
 const host=q('#topology');
 html.classList.add('original-frame','section-c');html.dataset.model=mode;
 const selector=(p,name,fn)=>{
   const s=el(p,'select');s.setAttribute('aria-label',name);s.title=name;s.onchange=()=>fn(s.value);return s;
 };
 const num=(p,title,val,max,onchange)=>{
   const n=el(p,'input');n.type='number';n.title=title;n.setAttribute('aria-label',title);
   n.min=1;n.max=max;n.value=val;n.onchange=()=>onchange(Number(n.value));return n;
 };
 const tabs=['wave','stack'].map((id,i)=>{
  const b=button(bar,i?'三维链路':'三维浪潮',()=>{show(id);send('layer-select-mode',{mode:id})});
  b.dataset.model=id;return b;
 });
 const family=selector(controls,'设备类型',v=>switchTo(model.roots.find(e=>e.family===v)));
 const station=selector(controls,'厂站',v=>switchTo(model.siblings(entity).find(e=>model.station(e)?.key===v)));
 const select=selector(controls,'设备实例',v=>switchTo(model.db.lookup.get(v)));
 const compare=selector(controls,'同类实例对照',async v=>{peer=model.db.lookup.get(v);await refresh(active?.module||active?.id==='root'?active.id:'dynamic',false)});
 const tlabel=el(controls,'label','时点 ');
 const at=num(tlabel,'断面时点',tick,model.db.periods,v=>{
   if(Number.isInteger(v)&&v>0&&v<=model.db.periods&&v!==tick)refresh(active?.id,false,{tick:v});
   else at.value=tick;
 });
 const origin=button(bar,'源工作表',()=>show('sections'));
 const input=button(bar,'导入数据',()=>dialog.showModal());
 const flow=selector(footer,'分析业务',v=>refresh('business:'+v,false,{business:v}));
 const goal=selector(footer,'目标雷达',v=>{target=v;resetRun()});
 options(goal,Object.entries(scopes),target);
 const label=el(footer,'label','≥ ');
 const limit=num(label,'目标百分比',threshold,100,v=>{
   if(v>0&&v<=100){threshold=v;resetRun()}else limit.value=threshold;
 });limit.step='any';el(label,'span','%');
 const search=button(footer,'搜索',()=>{find();syncRun()});
 const step=button(footer,'推进一次',()=>advance());
 const play=button(footer,'运行 KES',()=>{if(auto){auto=false;syncRun()}else if(runId)playLoop();else if(parent!==window)send('layer-request-kes',{task:'goal'});else playLoop()});
 const restart=button(footer,'重置探索',()=>resetRun());
 const status=el(footer,'output');status.setAttribute('role','status');
 const note=el(document.body,'div',null,'sc-note');note.setAttribute('aria-live','polite');
 const rulePicker=selector(footer,'评分函数',v=>refresh(null,false,{ruleId:v}));
 function ruleOptions(){
  options(rulePicker,[...rules].map(([k,v])=>[k,v.label]),ruleId);rulePicker.hidden=rules.size<2;
 }
 ruleOptions();
 window.addEventListener('section-rule-added',ruleOptions);
 const dialog=el(document.body,'dialog',null,'sc-import');
 button(dialog,'关闭',()=>dialog.close(),'sc-close');
 el(dialog,'h2','导入与来源');
 const sourceText=el(dialog,'p');
 el(dialog,'p','加载本机编译的断面 JSON，或按模板补充模块时序。文件仅用于当前页面，刷新后恢复已安装的断面。');
 const newFile=(name,load)=>{
   const box=el(dialog,'label',name),f=el(box,'input');f.type='file';f.accept='.json';f.setAttribute('aria-label',name);
   f.onchange=async()=>{
    const file=f.files[0];if(!file)return;
    try{
     if(file.size>64000000)throw Error('文件超过 64 MB');
     const data=JSON.parse(await file.text());
     await load(data);dialog.close();
    }catch(e){msg.textContent=e.message}finally{f.value=''}
   };
 };
 newFile('载入完整断面',data=>replaceBatch(data));
 newFile('补充模型时序',async data=>{
   const clone=new Model(model.raw,catalog);clone.attach(data);
   await refresh('dynamic',false,{model:clone,entity:clone.db.lookup.get(entity.key)});
 });
 button(dialog,'下载本实例的模块时序模板',()=>{
  const traces=model.modules(entity).map(m=>({entity:entity.key,modelId:m.id,sheet:m.sheet,run:'',kind:'仿真',field:'',unit:'',values:Array(model.db.periods).fill(null)}));
  if(!traces.length){msg.textContent='这台设备没有绑定模型';return}
  const url=URL.createObjectURL(new Blob([JSON.stringify({batch:model.batch,traces})],{type:'application/json'}));
  const link=el(dialog,'a');link.href=url;link.download='module-traces.json';link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1500);
 });
 button(dialog,'恢复已安装断面',async()=>{await replaceBatch(original.data);dialog.close()});
 const msg=el(dialog,'p');msg.setAttribute('role','alert');
 const fileHelp=el(dialog,'details');el(fileHelp,'summary','Excel 与模块时序的格式');
 el(fileHelp,'p','在 a4g_unified 目录双击「准备断面.command」，选择 Excel 目录、Domain 压缩包和新文件名，再载入生成的 JSON。也可执行下方命令。');
 el(fileHelp,'code','python3 scripts/section_pack.py "断面目录" "domain-package(1).zip" "sections-new.json"');
 el(fileHelp,'p','模板每条记录填写 field、unit、run、kind（实测、仿真或推算）和逐时点 values，空值写 null。删除未采集记录。每次导入替换本页此前补充的时序。');
 async function replaceBatch(data){
  SectionModel.validate(data,original.data.domainSha256);
  const next=new Model(data,catalog);
  const nextEntity=next.roots.find(e=>e.family==='syn')||next.roots[0];
  // Verify time-series lengths before installing a new snapshot into either projection.
  for(const [ti,t] of data.tables.entries()){
   if(!data.sources.some(s=>s.id===t.source))throw Error('缺少来源文件说明');
   if(t.periods)for(const [ri,r] of t.records.entries())for(const [fi] of r.series){
    const v=await next.db.series({ti,ri,fi});
    if(Array.isArray(v)&&v.length!==t.periods)throw Error('时序长度与表头不符');
   }
  }
  await refresh(null,true,{model:next,entity:nextEntity,tick:1,business:'state'});
 }
 function context(){
  options(family,model.families.map(k=>[k,model.type(model.roots.find(e=>e.family===k))]),entity.family);
  const siblings=model.siblings(entity),sites=new Map();
  for(const r of siblings){const s=model.station(r);if(s)sites.set(s.key,s.name)}
  options(station,[...sites],model.station(entity)?.key);station.hidden=!sites.size;
  options(select,siblings.map(e=>[e.key,e.name==='未命名'?model.title(e):e.name]),entity.key);
  options(compare,[['','＋ 同类对照'],...siblings.filter(e=>e!==entity).map(e=>[e.key,model.title(e)])],peer?.key||'');
  compare.hidden=siblings.length<2;
  at.max=model.db.periods;at.value=tick;
  options(flow,available().map(f=>[f.id,f.label]),business);
  sourceText.textContent=(model.raw===original.data?(original.fromSql?'已安装 SQLite':'已安装断面'):'临时断面')+' · '+model.raw.sources.length+' 份来源 · '+model.db.tables.length+' 张表 · '+model.bindings.size+' 个补充模块';
  input.textContent=model.raw!==original.data||model.bindings.size?'临时数据':'导入数据';
 }
 function available(){
  const names=model.db.refs(entity,['state','system']).flatMap(r=>model.db.tables[r.ti].fields.map(f=>f.key));
  return model.businesses.filter(f=>{
   if(f.id==='state')return true;
   if(f.id==='assessment')return model.indicatorFields(entity).length>0;
   if(f.id==='simulation')return model.modules(entity).length>0;
   if(f.id==='trading')return model.db.refs(entity,['trading']).length>0;
   return names.some(k=>['q','bus1Q','v','bus1V'].includes(k));
  });
 }
 async function build(){
  const nodes=[],edges=[],byId=new Map();
  function add(id,level,name,data={},world=0){
   const n={id,name,layer:7-level,level,world,groups:[],...data};
   nodes.push(n);byId.set(id,n);return n;
  }
  function link(from,to,kind){edges.push({from,to,kind})}
  const root=add('root',1,model.title(entity),await model.config(entity));
  const mounts=[];
  for(const m of model.modules(entity)){
    const id='module:'+m.ti;
    mounts.push(add(id,2,m.label,{...await model.config(entity,m),module:m}));
    link(root.id,id,m.role);link(id,'dynamic','模型运行输出');
  }
  mounts.forEach((n,i)=>n.world=(i-(mounts.length-1)/2)*245);
  if(!mounts.length)add('empty',2,'无已绑定模块',{info:'当前批次无此实例的模型配置。',axes:[]});
  const d=await model.dynamic(entity,tick);
  add('dynamic',3,entity.name+' · 动态数据',d);link('root','dynamic','设备运行记录');
  const list=available();
  if(!list.some(f=>f.id===business))business='state';
  for(const [i,f] of list.entries()){
   const id='business:'+f.id;
   const n=add(id,4,f.label,{business:f,info:f.description,axes:[],methods:f.methods.map(r=>[r.name])},0);
   const offset=(i-list.findIndex(x=>x.id===business)+list.length)%list.length;
   n.world=offset%2?Math.ceil(offset/2)*185:-offset/2*185;
   link('dynamic',id,'业务输入');
   if(f.id===business)link(id,'indicator','本地核对所需字段');
   else n.alternative=true;
  }
  metrics=await model.metric(entity,tick,business,ruleId);
  add('indicator',5,entity.name+' · 实体指标',{scope:'entity'});
  for(const [k,title] of Object.entries(scopes)){
    add('metric:'+k,k==='spacetime'?7:6,title,{scope:k},k==='time'?-137:k==='space'?137:0);
    if(k!=='spacetime'){link('indicator','metric:'+k,title);link('metric:'+k,'metric:spacetime','同一批样本按实体与时点去重')}
  }
  // The other families remain navigable in the panorama. Selecting one promotes
  // its own primary key and replaces the active lineage, never the data values.
  const other=model.families.filter(k=>k!==entity.family).map(k=>model.roots.find(e=>e.family===k));
  for(const [i,e] of other.entries()){
   const x=(i%2?1:-1)*(340+Math.floor(i/2)*240);
   add('family:'+e.family,1,model.title(e),{switchEntity:e},x);
  }
  const same=model.siblings(entity);
  const others=same.filter(e=>e!==entity);
  for(const [i,e] of others.entries())add('other:'+e.key,3,e.name+' · 动态数据',{switchEntity:e},(i%2?1:-1)*(327+Math.floor(i/2)*206));
  if(peer){
   const d=await model.dynamic(peer,tick);
   const cfg=await model.config(peer);
   byId.get('dynamic').comparison={...d,peer};root.comparison={...cfg,peer};
   for(const n of mounts){
    const m=model.modules(peer).find(m=>m.id===n.module.id&&m.sheet===n.module.sheet);
    if(m)n.comparison={...await model.config(peer,m),peer};
   }
  }
  return {nodes,edges,byId};
 }
 function updateScores(){
  for(const n of graph.nodes)if(n.scope){
    // The score is shown against a fixed denominator. Each radar only includes
    // observations inside its own space/time window.
    Object.assign(n,metrics.read(n.scope,session?.known));
    n.name=(n.scope==='entity'?entity.name+' · 实体指标':scopes[n.scope])+'  '+pct(n.score);
    if(n.el){
     n.el.querySelector('span').textContent=n.name;
     n.el.setAttribute('aria-label','L'+n.level+' · '+n.name);
    }
  }
  projection?.draw();api?.repaint();
 }
 Object.assign(graph,await build());context();updateScores();
 function cancel(){
  epoch++;auto=false;pending=null;session=null;
  if(runId)send('layer-kes-result',{runId,text:'探索已取消，保留原断面。'});
  runId=null;
 }
 async function switchTo(e){if(e&&e!==entity)await refresh('root',true,{entity:e})}
 async function refresh(focus,animate,changes={}){
  if(busy){context();if(changes.model)throw Error('正在切换实例，请稍后导入');return}
  busy=true;cancel();controls.inert=true;
  if(animate)api.overview();footer.inert=true;
  const before={model,entity,tick,business,peer,metrics,ruleId};
  try{
   if(animate)await api.mounts(false);
   if(changes.model){model=changes.model;peer=null}
   if(changes.entity){entity=changes.entity;if(peer===entity||peer?.family!==entity.family)peer=null}
   if(changes.tick!=null)tick=changes.tick;
   if(changes.business)business=changes.business;
   if(changes.ruleId)ruleId=changes.ruleId;
   const next=await build();
   if(changes.model)window.dispatchEvent(new CustomEvent('section-snapshot',{detail:model.raw}));
   active=null;api.swap(next,animate);
   context();updateScores();syncRun();projection.draw();
   if(animate)await api.mounts(true);
   const n=graph.byId.get(focus);
   if(n)inspect(n,true,!animate&&mode==='wave');
   else if(mode==='stack')inspect(graph.byId.get('root'),true,false);
  }catch(e){
   ({model,entity,tick,business,peer,metrics,ruleId}=before);ruleOptions();context();note.textContent='更新失败 · '+e.message;
   if(changes.model)throw e;
  }finally{busy=false;controls.inert=false;footer.inert=false}
 }
 function inspect(n,reveal=true,expand=mode==='wave'){
  if(!n)return;
  if(n.switchEntity){switchTo(n.switchEntity);return}
  if(n.alternative){refresh(n.id,false,{business:n.business.id});return}
  active=n;
  if(expand&&n.level>0)api.select(n);
  else{
   details(n);window.waveInspector?.selected(n.id,n.name,reveal);
   if(!window.waveInspector)q('.dock.right').classList.remove('folded');
  }
  projection?.draw();
 }
 function rowList(p,rows){
  const list=el(p,'div');let offset=0;
  function more(){
   list.querySelector('.sc-more')?.remove();
   for(const a of rows.slice(offset,offset+12)){
    const line=el(list,'div');line.style.cssText='border-bottom:1px solid var(--stroke,#8883);padding:5px 0;margin:0 0 4px;overflow-wrap:anywhere;font-size:12px';
    el(line,'b',(a.owner?a.owner+' · ':'')+a.label.trim()+'  ');
    el(line,'span',a.unread?'未探索':a.value==null||a.value===''?'缺测':a.children?pct(a.value):String(a.value));
    if(a.children?.length){const child=el(line,'details');el(child,'summary','查看模块原值');rowList(child,a.children)}
    const caption=el(line,'div',[a.description,a.unit||(!a.children&&typeof a.value==='number'&&/^(p|q|v|theta|frequency|bus[12][PQV])$/.test(a.label)?'单位待核':''),a.tick?'时点 '+a.tick:''].filter(Boolean).join(' · '));
    caption.style.opacity='.76';
    if(a.ref){
     const t=model.db.tables[a.ref.ti],r=t.records[a.ref.ri];
     button(line,t.sheet.split('-').slice(0,t.source==='dynamic'?1:2).join('-')+' · 行 '+a.sourceRow+' ↗',()=>{
      window.dispatchEvent(new CustomEvent('original-source-row',{detail:{table:t.table,sheet:t.sheet,id:r.id,member:a.label,period:a.tick||tick}}));
     });
    }else if(a.trace){
     const b=el(line,'details');el(b,'summary','时序记录 '+a.sourceRow);
     const from=Math.max(0,(a.tick||tick)-1);el(b,'p',a.trace.values.slice(from,from+24).map((v,i)=>(i+from+1)+' · '+format(v)).join(' / '));
    }
   }
   offset+=12;
   if(offset<rows.length)button(list,'继续显示 · 余 '+(rows.length-offset)+' 条',more,'sc-more');
  }
  more();
 }
 function details(n){
  const box=window.waveInspector?.find('#details')||q('#details');box.replaceChildren();
  if(!n){active=null;return}
  active=n;
  const scroller=box.closest('.side-content');if(scroller)scroller.scrollTop=0;
  el(box,'small','L'+n.level+'　/　'+(model.station(entity)?.name||'断面')+' · '+entity.name+'　/　时点 '+tick);
  el(box,'h2',n.name);
  el(box,'p',[...model.bus(entity).map(b=>b.name),n.module?.role,n.info].filter(Boolean).join(' · '));
  const lineage=el(box,'details');lineage.open=mode==='stack';el(lineage,'summary','完整链路 · '+model.title(entity));
  for(const a of [gridNode(),...graph.nodes.filter(a=>!a.switchEntity&&!a.alternative).sort((a,b)=>a.level-b.level)]){
   const b=button(lineage,'L'+a.level+'　'+a.name,()=>{if(!a.level){show('stack');send('layer-select-mode',{mode:'stack'})}inspect(a)});
   b.style.cssText='display:block;text-align:left;padding:4px;font-size:12px;'+(a.id===n.id?'font-weight:bold;color:var(--accent)':'');
  }
  if(n.level===1){
   const station=model.station(entity);
   if(station)el(box,'p','所属厂站 · '+station.name);
   el(box,'p','设备类型 · '+model.type(entity)+'　实例 · '+entity.name);
  }
  if(n.level===1||n.level===2||n.level===3||n.level===5){
   const definitions=model.definitions(entity).filter(([level,path])=>{
    const config=path.startsWith(entity.family+'_dynamic.');
    if(n.level===1)return level==='L1'&&!config;
    if(n.level===2)return config;
    if(n.level===5)return level==='L3';
    return level==='L2';
   });
   if(definitions.length){
    const d=el(box,'details');el(d,'summary','Domain 字段定义 · '+definitions.length);
    if(n.level===5){
     const rows=graph.byId.get('dynamic').rows;
     const labels=model.indicatorFields(entity).map(f=>f.key);
     rowList(d,rows.filter(a=>labels.includes(a.label)));
    }
    for(const [,path,title,src,location] of definitions){
     const row=el(d,'p',title+' · '+path);row.title=src+' '+location;
    }
   }
   const norm=k=>k.replaceAll('_','').toLowerCase();
   const registered=space.fields.filter(f=>norm(f.device_type)===norm(entity.family)&&
     (n.level===2?f.category==='Dynamic':n.level===1?['Ontology','Para'].includes(f.category):n.level===5?f.category==='Indicator':['State','Trading'].includes(f.category)));
   if(registered.length){
    const d=el(box,'details');el(d,'summary','BOS 历史录入 · '+registered.length+' 个字段');
    el(d,'p','按原项目、场景、断面和设备列出。未核对主键的记录不参与本批评分。');
    for(const f of registered){
     const b=button(d,f.label||f.key,()=>api.observation(f));b.style.display='block';b.title=f.key;
    }
   }
  }
  if(n.business){
   el(box,'p','本地核对 · '+metrics.fields.join('、')+'。以下为 Proto 接口声明，未调用生产服务。');
   for(const method of n.business.methods){
    const d=el(box,'details');el(d,'summary',method.note||method.name);el(d,'p',method.service+'.'+method.name);
    el(d,'p',method.req+' → '+method.resp);el(d,'p',method.source);
   }
  }
  if(n.scope&&!metrics.fields.length)el(box,'p','本批状态表缺少可匹配的实体主键，保留原表，不按名称或行号推断。');
  if(n.scope)el(box,'p','各字段等权。时间窗最多 24 点，空间范围为同类型实例。时空按实例 × 时点直接计算。'+(session?'当前只计入已探索样本。':'当前展示完整断面试算。'));
  if(n.comparison){
   const d=el(box,'details');d.open=true;el(d,'summary','同类对照 · '+n.comparison.peer.name);
   const rows=n.rows||[];
   for(const a of n.comparison.rows.filter(a=>['p','q','v','theta','T_J','ratedPower','pGmax','{K_0}','{K_P}'].includes(a.label.trim())).slice(0,6)){
    const left=rows.find(b=>b.label===a.label&&b.table===a.table);
    el(d,'p',a.label.trim()+'　'+format(left?.value)+' / '+format(a.value));
   }
   const all=el(d,'details');el(all,'summary','对照原值与来源');rowList(all,n.comparison.rows);
  }
  for(const a of n.axes||[]){
    const d=el(box,'details');d.dataset.chartAxis=a.label;
    el(d,'summary',a.label+' · '+a.text);
    if(a.rows?.length){
     const priority=['p','q','v','theta','frequency'];
     const rank=a=>priority.includes(a.label)?priority.indexOf(a.label):100;
     rowList(d,n.id==='dynamic'?[...a.rows].sort((x,y)=>rank(x)-rank(y)):a.rows);
    }
    else el(d,'p','当前批次仅有模型参数，没有独立运行时序。可在「导入数据」中补充。');
  }
  if(n.rows?.length&&!n.scope&&n.id!=='dynamic'){
    const all=el(box,'details');el(all,'summary','全部字段与来源 · '+n.rows.length);rowList(all,n.rows);
  }
 }
 function gridNode(){
  const s=model.station(entity);
  return {level:0,id:'grid',name:(s?.name||entity.name)+' · 网架位置',rows:graph.byId.get('root').rows.filter(r=>r.table==='bus'||r.table===s?.family||/Id$/.test(r.label)),info:'按厂站和母线主键定位。底图采用导出坐标与跨厂交流线集合。'};
 }
 function log(text){
   el(q('#events'),'li',text);
   if(runId)send('layer-kes-event',{runId,text});
 }
 function syncRun(){
  const end=session&&!session.search();
  play.textContent=auto?'暂停':session&&!end?'继续 KES':'运行 KES';
  search.disabled=auto||!!end;step.disabled=!pending||auto;
  goal.disabled=limit.disabled=auto;
  status.textContent=session?'K '+session.known.size+'　'+pct(session.reading.score):'待探索';
  note.textContent=rules.get(ruleId).label+' · '+(end?(session.reached?'已达标':'未达标，当前批次无更多可用观测'):pending?'下一步 · '+pending.label:session?'已取得 '+session.known.size+' 个观测':'断面预览 · '+scopes[target]+' '+pct(metrics.read(target).score));
  note.dataset.result=end?(session.reached?'success':'missing'):'';
  restart.disabled=!session;
 }
 function resetRun(){cancel();syncRun();updateScores();if(active)details(active)}
 function find(){
   if(!session){
    session=new Exploration(metrics,target,threshold);
    log(entity.name+' · 时点 '+tick+' · '+flow.selectedOptions[0].textContent+' / '+scopes[target]+' · '+metrics.rule.label+' ≥ '+threshold+'%');
    updateScores();if(active)details(active);
   }
   pending=session.search();syncRun();return pending;
 }
 function fly(action){
  if(matchMedia('(prefers-reduced-motion: reduce)').matches||document.hidden)return Promise.resolve();
  const rect=(mode==='stack'?host:q('#sea')).getBoundingClientRect();
  return new Promise(resolve=>{
   const timer=setTimeout(()=>{stop();resolve()},1400);
   const stop=launchKnownField({key:action.id,label:action.label,index:0,origin:{x:rect.width/2,y:rect.top+rect.height*.54},
     counter:status,arrive:()=>{clearTimeout(timer);resolve()}});
  });
 }
 let moving=false;
 async function advance(){
  if(moving||!pending)return;
  const action=pending,rev=epoch;
  moving=true;pending=null;step.disabled=true;search.disabled=true;
  try{
   api.highlight(action.id==='bind'?'root':'dynamic');
   await fly(action);
   if(rev!==epoch)return;
   const item=session.step(action);
   log(action.label+' · 新增 '+action.outputs.length+' 个源观测 · K = '+item.size+' · '+scopes[target]+' '+pct(item.score));
   updateScores();if(active)details(active);
   if(!session.search())finish();
  }finally{moving=false;api.highlight('');syncRun()}
 }
 function finish(){
  auto=false;
  const text=entity.name+' · '+scopes[target]+' · '+metrics.rule.label+' '+pct(session.reading.score)+' / '+threshold+'% · '+
   (session.reached?'已达标':'未达标，当前批次没有更多观测')+' · K = '+session.known.size;
  if(runId)send('layer-kes-result',{runId,text});
  el(q('#events'),'li',text);runId=null;
 }
 async function playLoop(id=null){
  if(busy||auto||moving||runId&&id){
   if(id)send('layer-kes-result',{runId:id,text:'已有切换或探索进行中。'});return;
  }
  if(session&&!session.search())resetRun();
  if(id)runId=id;
  const rev=epoch;auto=true;
  if(mode==='wave')api.overview();
  syncRun();
  while(auto&&epoch===rev){
   if(!find()){finish();break}
   await advance();
  }
  syncRun();
 }
 async function namedTrial(task,id){
   const rev=epoch,at=tick,name=entity.name;
   const respond=text=>send('layer-kes-result',{runId:id,text:rev===epoch?text:'观察对象已改变，旧结果未用于当前实例。'});
   try{
    if(task==='output_ratio'){
     const [p,limit]=await Promise.all([model.rows(entity,['state'],at),model.rows(entity,['static'],at)]);
     const raw=p.find(r=>r.label==='p')?.value,bound=limit.find(r=>r.label==='pGmax')?.value;
     return respond(name+' · 时点 '+at+' · p = '+format(raw)+'，pGmax = '+format(bound)+'。单位或配对待核，未判定达标。');
    }
    const t=model.db.tables.findIndex(t=>t.table==='pq_load_state'),table=model.db.tables[t];
    if(!table?.records.length)throw Error('未找到负荷断面');
    const fi=table.fields.findIndex(f=>f.key==='p');
    const series=await Promise.all(table.records.map((r,ri)=>model.db.series({ti:t,ri,fi})));
    let peak=-Infinity,when=0;
    for(let i=at;i<=Math.min(at+23,table.periods);i++){
     const vals=series.map(a=>Array.isArray(a)?a[i-1]:a);
     if(!vals.every(Number.isFinite))throw Error('窗口存在缺测，无法确定合计峰值');
     const total=vals.reduce((a,b)=>a+b,0);if(total>peak){peak=total;when=i}
    }
    respond(series.length+' 条负荷 · 时点 '+at+'–'+Math.min(at+23,table.periods)+' · 合计峰值 '+peak+'，时点 '+when+'，原值单位待核。');
   }catch(e){respond(e.message)}
 }
 function show(next){
  if(!['wave','stack','sections'].includes(next))return;
  if(next!=='sections')lastMode=next;
  const changed=mode!==next;mode=next;html.dataset.model=mode;
  html.classList.toggle('stack-active',mode==='stack');
  host.hidden=mode!=='stack';q('#sections-view').hidden=mode!=='sections';
  for(const b of tabs)b.setAttribute('aria-pressed',String(b.dataset.model===mode));
  if(mode==='wave'){
   window.dispatchEvent(new Event('wave-resume'));
   if(changed&&active)inspect(active.level>0?active:graph.byId.get('root'),false,true);
  }else if(mode==='stack'){
   if(changed&&active)details(active);
   projection?.draw();
  }
  window.dispatchEvent(new CustomEvent('model-change',{detail:mode}));
 }
 function mount(adapter){
  api=adapter;
  bar.append(q('.dock.left'),q('#layer-picker'),q('#home-view'),origin,input,q('#full-view'));
  controls.prepend(el(document.createDocumentFragment(),'b','L1'));
  projection=sectionTopology(host,()=>({model,entity,graph,active,grid:gridNode(),business}),inspect,switchTo);
  window.addEventListener('original-open-sheets',()=>show('sections'));
  window.addEventListener('section-return',()=>show(lastMode));
  window.addEventListener('message',e=>{
   if(e.source!==parent||e.origin!==location.origin)return;
   const v=e.data;
   if(v?.type==='layer-mode'&&mode!==v.mode)show(v.mode);
   if(v?.type==='layer-theme'){
    html.dataset.theme=v.theme==='light'?'light':'dark';api.theme();projection.draw();
   }
   if(v?.type==='layer-run-kes'){
    if(['load_peak','output_ratio'].includes(v.task))namedTrial(v.task,v.runId);
    else playLoop(v.runId);
   }
   if(v?.type==='locate-metric')inspect(graph.byId.get('metric:'+(v.target==='all'?'spacetime':v.target)));
   if(v?.type==='locate-field'){
    const key=String(v.field).split('.')[0].toLowerCase();
    const owner=model.roots.find(r=>r.family.replaceAll('_','')===key);
    const field=space.fields.find(f=>f.key===v.field);
    const open=()=>{inspect(graph.byId.get('dynamic'));if(field)api.observation(field)};
    if(owner&&owner.family!==entity.family)switchTo(owner).then(open);else open();
   }
  });
  show('wave');syncRun();
  if(parent!==window)send('wave-ready');
 }
 return {graph,mount,inspect,details};
}
