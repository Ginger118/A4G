// A Dynamic declaration describes the device's behaviour model, even when
// the source has not assigned a B/X/I class. The same rule guides field lookup.
function waveFieldBand(field){
 if(field.category==='Trading')return 'model';
 if(field.category==='Dynamic'||field.state_class==='B')return 'base';
 if(field.state_class==='I')return 'indicator';
 return 'model';
}

// Six depth bands, ordered from the horizon towards the viewer.
function systemGraph(space,catalog){
 const layers=['L6 · 时空聚合指标','L5 · 空间 / 时间聚合指标','L4 · 实体指标','L3 · RPC 接口','L2 · 实体数据雷达','L1 · 静态数据点'];
 const nodes=[],edges=[],byId=new Map(),fieldOwners=new Map();
 const node=(id,name,layer,groups=[],detail='')=>{
  const n={id,name,layer,groups,detail};nodes.push(n);byId.set(id,n);return n;
 };
 const link=(from,to,kind)=>{if(byId.has(from)&&byId.has(to))edges.push({from,to,kind})};
 const norm=s=>s.replaceAll('_','').toLowerCase();
 const devices=new Map(space.devices.map(d=>[norm(d.device_type),d]));
 const entities=new Set([...Object.keys(catalog.fields),...space.devices.filter(d=>!Object.keys(catalog.fields).some(k=>norm(k)===norm(d.device_type))).map(d=>d.device_type)]);
 for(const key of entities){
  const d=devices.get(norm(key)),id=d?.device_type||key,name=d?.name||key;
  const rows=catalog.fields[key]||[],live=space.fields.filter(f=>f.device_type===id);
  function axes(layer){
   const groups=new Map();
   for(const [l,path,label,source,pointer] of rows.filter(r=>r[0]===layer)){
    const axis=layer==='L1'?path.split('.')[0]:label.split(/[（(]/)[0]||path;
    if(!groups.has(axis))groups.set(axis,[]);
    groups.get(axis).push(path+' · '+label+' · '+source+'#'+pointer);
    fieldOwners.set(path,(layer==='L1'?'base:':layer==='L2'?'model:':'indicator:')+id);
   }
   return [...groups];
  }
  const stat=axes('L1'),dynamic=axes('L2'),metrics=axes('L3'),market=[];
  const bands={base:stat,model:dynamic,indicator:metrics};
  for(const f of live){
   const target=f.category==='Trading'?market:bands[waveFieldBand(f)];
   let group=target.find(g=>g[0]===f.category);
   if(!group){group=[f.category,[]];target.push(group)}
   group[1].push(f.key);
  }
  if(stat.length)node('base:'+id,name+' · 静态',5,stat);
  if(stat.length||dynamic.length||market.length){
   const entity=node('model:'+id,name,4,[...(stat.length?[['静态属性',stat.flatMap(g=>g[1])]]:[]),...dynamic]);
   entity.catalogGroups=market;
  }
  link('base:'+id,'model:'+id,'静态属性维度');
  if(metrics.length)node('indicator:'+id,name+'指标',2,metrics,'目录轴的“项”表示字段条目数。本地断面计算所得的指标另列数值和单位。');
 }
 for(const [index,[name,methods]] of catalog.domains.entries()){
  const n=node('rpc:'+index,name,3,[],methods.length+' 个 RPC · 按原协议目录顺序');n.methods=methods;
  for(const [rpc,, ,maps] of methods)for(const [side,path,field,status] of maps){
   const owner=fieldOwners.get(field);
   if(!owner)continue;
   const label=rpc+' · '+path+' ↔ '+field+' · '+status;
   link(side==='input'?owner:n.id,side==='input'?n.id:owner,label);
  }
 }
 const stats=['最大限值比','平均限值比','越限占比'];
 for(const [key,name,depth] of [['space','空间聚合',1],['time','时间聚合',1],['spacetime','时空聚合',0]]){
  node('metric:'+key,name,depth,stats.map(k=>[k,[]]),'当前可执行标准：线路样本限值比的最大值、均值与越限比例。');
 }
 node('local:read','本地断面读取',3,[['输入',['场景、断面索引']],['输出',['线路有功观测（MW）']]],'本地样本适配器');
 node('local:calculate','线路指标计算',3,[['输入',['有功与静态限值']],['输出',['各线路、各断面的限值比']]],'本地运算 |P| / L × 100');
 link('base:interplantACLine','local:read','场景 / 线路范围');
 link('local:read','model:interplantACLine','断面有功观测');
 link('model:interplantACLine','local:calculate','有功与限值');
 link('local:calculate','indicator:interplantACLine','线路 × 断面的指标样本');
 for(const key of ['space','time']){
  link('indicator:interplantACLine','metric:'+key,key==='space'?'按断面分组':'按线路分组');
  link('metric:'+key,'metric:spacetime','分组样本与统计');
 }
 // Only the local line calculation supplies values to these three aggregates.
 // Other registered entity indicators remain traceable at their own nodes.
 for(const id of ['space','time','spacetime']){
  const aggregate=byId.get('metric:'+id);
  aggregate.definitionGroups=aggregate.groups;
  const sources=edges.filter(edge=>edge.to===aggregate.id);
  aggregate.standards=sources.map(edge=>{
   const source=byId.get(edge.from);
   return [source.name,[edge.kind,...source.groups.map(([axis])=>axis)]];
  });
 }
 return {layers,nodes,edges,byId};
}
