// A Dynamic declaration describes the device's behaviour model, even when
// the source has not assigned a B/X/I class. The same rule guides field lookup.
function waveFieldBand(field){
 if(field.category==='Trading')return 'model';
 if(field.category==='Dynamic')return 'model';
 if(field.state_class==='B')return 'base';
 if(field.state_class==='I')return 'indicator';
 return 'model';
}

// Seven depth bands, ordered from the horizon towards the viewer.
function systemGraph(space,catalog,selection={}){
 const layers=['L7 · 时空聚合指标','L6 · 空间 / 时间聚合指标','L5 · 实体指标','L4 · 业务接口','L3 · 业务实体与当前实例','L2 · 仿真组件实例','L1 · 属性、配置与断面记录'];
 const nodes=[],edges=[],byId=new Map(),fieldOwners=new Map();
 const node=(id,name,layer,groups=[],detail='')=>{
  const n={id,name,layer,groups,detail};nodes.push(n);byId.set(id,n);return n;
 };
 const link=(from,to,kind)=>{if(byId.has(from)&&byId.has(to))edges.push({from,to,kind})};
 const norm=s=>s.replaceAll('_','').toLowerCase();
 const devices=new Map(space.devices.map(d=>[norm(d.device_type),d]));
 const businessNames={
  threevsc:'三端 VSC 换流器',threelcc:'三端 LCC 换流器',buscircuitbreaker:'母线断路器',
  transmissionline:'输电线路',synccondenser:'调相机',svc:'静止无功补偿器（SVC）',
  svg:'静止无功发生器（SVG）',sssc:'静止同步串联补偿器（SSSC）',
  tcsc:'可控串联补偿器（TCSC）',upfc:'统一潮流控制器（UPFC）',section:'输电断面'
 };
 const entities=new Set([...Object.keys(catalog.fields),...space.devices.filter(d=>!Object.keys(catalog.fields).some(k=>norm(k)===norm(d.device_type))).map(d=>d.device_type)]);
 for(const key of entities){
  const d=devices.get(norm(key)),id=d?.device_type||key,name=businessNames[norm(key)]||d?.name;
  if(!name)continue;
  const rows=catalog.fields[key]||[],live=space.fields.filter(f=>f.device_type===id);
  // Only equipment model-parameter tables define component bindings.
  function fieldLayer([level,path,,source]){
   return source.endsWith('/dynamic_model_parameter.json') && path.split('.')[0].endsWith('_dynamic') ? 'component' : level;
  }
  function axes(layer){
   const groups=new Map();
   for(const [l,path,label,source,pointer] of rows.filter(r=>fieldLayer(r)===layer)){
    const table=path.split('.')[0];
    const axis=layer==='component'?'模型关联字段':layer==='L1'?
     (table.endsWith('_para')?'静态参数':'身份与归属'):label.split(/[（(]/)[0]||path;
    if(!groups.has(axis))groups.set(axis,[]);
    groups.get(axis).push(path+' · '+label+' · '+source+'#'+pointer);
    fieldOwners.set(path,(layer==='component'?'model:':layer==='L1'?'base:':layer==='L2'?'model:':'indicator:')+id);
   }
   return [...groups];
  }
  const stat=axes('L1'),dynamic=axes('L2'),metrics=axes('L3'),market=[];
  const component=axes('component');
  const bands={base:stat,component,model:dynamic,indicator:metrics};
  for(const f of live){
   const target=f.category==='Trading'?market:f.category==='Dynamic'?component:bands[waveFieldBand(f)];
   let group=target.find(g=>g[0]===f.category);
   if(!group){group=[f.category,[]];target.push(group)}
   group[1].push(f.key);
  }
  if(stat.length||component.length)node('base:'+id,name+' · 静态字段定义',6,stat);
  const entity=node('model:'+id,name,4,dynamic);
  entity.catalogGroups=[...market,...component];
  entity.deviceType=id;
  entity.typeName=name;entity.choices=[];entity.schema=catalog.relationSchemas?.[norm(id)]||{};
  link('base:'+id,'model:'+id,'设备静态属性');
  if(metrics.length)node('indicator:'+id,name+'指标',2,metrics,'展开指标可查看定义；已有断面计算结果会显示数值和单位。');
 }
 // Every attachment belongs to one device in one scene. Type-level RPC
 // mappings and instance ownership are deliberately separate relationships.
 const instances=space.component_entities ?? catalog.component_entities ?? [];
 for(const entity of instances){
  const deviceType=devices.get(norm(entity.device_type))?.device_type||entity.device_type;
  const parent=byId.get('model:'+deviceType);
  if(!parent)continue;
  parent.choices.push({key:JSON.stringify([entity.scene_id??null,entity.element_id]),record:entity});
 }
 const families=nodes.filter(n=>n.choices);
 for(const family of families){
  const {deviceType,choices}=family;
  const keys=selection[deviceType]?.length?selection[deviceType]:[choices[0]?.key];
  keys.forEach((key,slot)=>{
   const choice=choices.find(c=>c.key===key)||choices[0];
   const owner=slot===0?family:node('peer:'+deviceType+':'+slot,family.typeName,4,family.groups);
   Object.assign(owner,{slot,deviceType,typeName:family.typeName,choices,schema:family.schema,
    mountSchema:!!family.schema.dynamic,mounts:[],choiceKey:choice?.key});
   if(slot)link('base:'+deviceType,owner.id,'同类设备的静态字段定义');
   if(!choice)return;
   const entity=choice.record,scope=JSON.stringify([owner.id,choice.key]);
   const deviceLabel=String(entity.element_id);
   owner.deviceLabel=deviceLabel;owner.name=family.typeName+' · '+deviceLabel;
   owner.detail=entity.source;owner.samples=entity.state_samples||[];
   if(entity.static_parameters?.length){
    const attributes=node('attributes:'+scope,deviceLabel+' · 设备静态属性',6,[],entity.source);
    attributes.parameters=entity.static_parameters;owner.attributes=attributes.id;
    link(owner.id,attributes.id,'设备自身的静态属性');
   }
   if(owner.samples.length){
    const state=node('observed:'+scope,deviceLabel+' · 断面有功',6,[],entity.source);
    state.parameters=owner.samples.map(([at,value])=>[at,value+' MW']);
    link(owner.id,state.id,'各断面的设备观测');
   }
  for(const mount of entity.components??[]){
   const key=JSON.stringify([scope,mount.binding_key]);
   const component=node('mount:'+key,mount.name+' · '+deviceLabel,5,[],entity.source);
   component.deviceType=deviceType;component.deviceLabel=deviceLabel;component.role=mount.role;
   component.modelName=mount.name;component.modelKey=mount.model_id??mount.name;
   component.modelId=mount.model_id;component.dynamicId=mount.dynamic_id;
   component.owner=owner.id;component.slot=slot;
   const config=node('config:'+key,deviceLabel+' · '+mount.role+'参数',6,[],entity.source);
   config.deviceType=deviceType;config.parameters=mount.parameters??[];
   component.config=config.id;owner.mounts.push(component);
   link(owner.id,component.id,'该设备挂载的模型');
   link(component.id,config.id,'本次挂载的固定参数');
  }
  });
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
 // Protocol-defined lookup and response shape. These edges describe schema support.
 const requests=[
  ['identity','GetBasicElement','读取设备身份'],['static','GetElementParam','读取静态参数'],
  ['dynamic','QueryDeviceDynamicEquation','按设备查询模型与参数'],['state','QueryElementState','查询运行状态']
 ];
 for(const [role,method,label] of requests){
  const service=catalog.domains.find(([name,methods])=>name==='场景与物理系统建模'&&methods.some(m=>m[0].endsWith('.'+method)));
  if(!service)continue;
  const rpc=node('lookup:'+role,label,3,[],'Proto 声明 · '+method);
  rpc.methods=service[1].filter(m=>m[0].endsWith('.'+method));
  for(const root of nodes.filter(n=>n.choices&&n.schema[role])){
   link(root.id,rpc.id,'按设备查询 · '+root.schema[role].table);
   if(role==='dynamic')for(const m of root.mounts)link(rpc.id,m.id,'返回结构 deviceModels[] · 参数归本次挂载');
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
