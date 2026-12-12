// Construct one topology from the catalog selected by the active installation.
function buildAtlas(space,catalog){
 const {sites, spans, source} = catalog.gridTopology;
 const levels=['网架','场站','设备类型与当前实例','站内拓扑与物理设备','字段与实体指标','空间聚合','时间聚合','时空聚合'];
 const colors=['#aa7325','#15847e','#4477ae','#7750a1','#a45573','#37735c','#477596','#60478f'];
 const graph=systemGraph(space,catalog);
 const choices=Object.fromEntries(graph.nodes.filter(n=>n.choices?.length).map(n=>[n.deviceType,n.choices.map(c=>c.key)]));
 const full=systemGraph(space,catalog,choices);
 const nodes=new Map(),edges=[],links=new Map(),physical=new Map();
 function put(id,name,level,detail='',properties={}){
   if(nodes.has(id))throw Error('重复节点 '+id);
   const n={...properties,id,name,level,detail};nodes.set(id,n);links.set(id,[]);return n;
 }
 function link(from,to,kind){
   if(!nodes.has(from)||!nodes.has(to))throw Error('缺少关系端点 '+from+' → '+to);
   const e={from,to,kind};edges.push(e);links.get(from).push(e);if(from!==to)links.get(to).push(e);return e;
 }
 function classify(id){
   if(id==='metric:spacetime')return 8;
   if(id==='metric:time')return 7;
   if(id==='metric:space')return 6;
   if(/^(model|peer):/.test(id))return 3;
   if(/^(base|attributes|observed|mount|config):/.test(id))return 4;
   return 5;
 }
 for(const n of full.nodes){
   put(n.id,n.name,classify(n.id),n.detail,n);
   if(n.choiceKey){
     const record=n.choices.find(c=>c.key===n.choiceKey).record;
     const id='physical:'+JSON.stringify([n.deviceType,n.choiceKey]);
     put(id,n.typeName+' · '+n.deviceLabel,4,record.source,{parameters:[['设备标识',record.element_id],['场景标识',record.scene_id??'截图未给出']],owner:n.id});
     physical.set(n.id,id);link(n.id,id,'引用同一实例的物理设备');
   }
 }
 for(const e of full.edges){
   const via=physical.get(e.from);
   link(via&&/^(mount|observed|attributes):/.test(e.to)?via:e.from,e.to,e.kind);
 }
 const siteNames={火:'火电厂',风:'风电场',光:'光伏电站',清:'清洁能源场站'};
 for(const [id,x,y,kind] of sites){
   const members=id.split('-').map((s,i)=>i?id[0]+s:s);
   const stationName=siteNames[kind]||'变电站图元';
   const props={site:id,x,y,parameters:[['图元成员',members.join('、')]]};
   put('grid:'+id,id,1,source+' · 图元与相对位置',props);
   put('station:'+id,id+' · '+stationName,2,'网架图元对应的场站分组。站内清单与端子接线待核。',props);
   link('grid:'+id,'station:'+id,'展开场站分组');
   put('yard:'+id,id+' · 站内拓扑',4,'该分组保留场站上下文。实际设备清单、端点与站内接线待现场导出。',{...props,parameters:[['场站分组',id],['数据状态','待核对设备、母线与端点']]});
   link('station:'+id,'yard:'+id,'拥有站内拓扑');
 }
 spans.forEach(([a,b],i)=>{
   const n=put('span:'+i,a+' — '+b,1,source+' · 跨站接线',{sites:[a,b]});
   link('grid:'+a,n.id,'线路端点');link('grid:'+b,n.id,'线路端点');
 });
 const adjacency=new Map(sites.map(([id])=>[id,new Set()]));
 for(const [a,b] of spans){adjacency.get(a).add(b);adjacency.get(b).add(a)}
 const meanNeighbors=[...adjacency.values()].reduce((s,v)=>s+v.size,0)/sites.length;
 for(const [id,neighbors] of adjacency){
   const n=put('neighbors:'+id,id+' · 相邻站点数',5,source+' · 按相邻图元去重',{parameters:[['相邻数',neighbors.size],['相邻站点',[...neighbors].join('、')]]});
   link('grid:'+id,n.id,'从跨站接线计算');
 }
 for(const [id,label,level,value] of [['network-space','平均相邻站点数',6,meanNeighbors],['network-time','断面数量',7,1],['network-total','单断面时空均值',8,meanNeighbors]]){
   put(id,label,level,'网架图元 · 单次接线快照',{parameters:[['结果',Number(value.toFixed(3))]]});
 }
 for(const [id] of sites)link('neighbors:'+id,'network-space','计入空间均值');
 link('network-space','network-total','单断面空间平均');link('network-time','network-total','断面范围');
 // Keep historical graphs and their original provenance addressable even when names coincide.
 for(const [source,old] of Object.entries(catalog.legacyGraphs||{})){
   const prefix=source+'/';
   for(const n of old.nodes){
     const level=n.id.startsWith('metric:')&&!['metric:space','metric:time','metric:spacetime'].includes(n.id)?5:classify(n.id);
     put(prefix+n.id,n.name,level,source+' · '+(n.detail||'原图定义'),{...n,origin:source});
   }
   for(const e of old.edges)link(prefix+e.from,prefix+e.to,e.kind);
   for(const n of old.nodes){
     if(nodes.has(n.id)&&!n.id.startsWith('rpc:'))link(prefix+n.id,n.id,'对应本版目录');
     if(source==='二维设备雷达'&&n.id.startsWith('metric:')){
       const type=n.id.slice(7).split('|')[0];if(nodes.has('model:'+type))link('model:'+type,prefix+n.id,'指标所属设备类型');
     }
   }
 }
 const b=catalog.baseline;
 if(b)for(const [key,ratio] of [['space',Object.values(b.ratios)],['time',[b.ratios[b.timeEntity]]],['spacetime',Object.values(b.ratios)]]){
   const target='metric:'+key,n=put('baseline:'+key,'首断面参考 · '+nodes.get(target).name,classify(target),'旧三维图初值 · '+b.at+(key==='time'?' · '+b.timeEntity:' · 全部线路'));
   n.axes=['最大限值比','平均限值比','越限占比'].map((label,i)=>({label,value:[Math.max(...ratio),ratio.reduce((a,b)=>a+b,0)/ratio.length,100*ratio.filter(v=>v>100).length/ratio.length][i],scale:i===2?100:150,unit:'%'}));link(n.id,target,'首断面参考');
 }
 for(const [i,[voltage,frequency]] of (nodes.has('model:bus') ? [[.91,49.7],[1.03,50]] : []).entries()){
   const id='historical-bus:'+i,name='SYNTHETIC-BUS-'+(i+1);
   const n=put(id,name+' · 母线观测',4,'旧二维图内置合成快照 · bos_radar/library.js / sample()',{parameters:[['电压',voltage+' p.u.'],['频率',frequency+' Hz']]});
   link('model:bus',id,'历史教学观测');
   for(const [path,value,unit] of [['v',voltage,'p.u.'],['frequency',frequency,'Hz']]){
     const metric='二维设备雷达/metric:bus|State|BusState|'+path;
     if(nodes.has(metric)){const node=nodes.get(metric);(node.parameters??=[]).push([name,value+' '+unit]);link(n.id,metric,'合成观测');}
   }
 }
 const protocols=new Map();
 for(const row of catalog.protocolRows||[]){
   const id='proto:'+row.domain;
   if(!protocols.has(id))protocols.set(id,[]);protocols.get(id).push(row);
 }
 for(const [id,entries] of protocols)put(id,'协议源目录 · '+entries[0].domain,5,'Proto 原始声明（含 SDK）',{protocols:entries});
 const normalized=s=>s.replaceAll('_','').toLowerCase();
 const types=new Map(full.nodes.filter(n=>n.choices).map(n=>[normalized(n.deviceType),'model:'+n.deviceType]));
 for(const [type,rows] of Object.entries(catalog.fields)){
   const groups=new Map();
   for(const row of rows){
     const level=row[0]==='L3'?5:4,table=row[1].split('.')[0],key=level+'/'+table;
     if(!groups.has(key))groups.set(key,{level,table,items:[]});groups.get(key).items.push(row);
   }
   for(const [key,{level,table,items}] of groups){
     const id='table:'+type+'/'+key;
     put(id,table,level,'Domain 原始字段定义',{groups:[['字段 · 定义 · 来源',items.map(r=>r.slice(1).join(' · '))]]});
     const owner=types.get(normalized(type));if(owner)link(owner,id,'关联表定义');
     if(owner&&items.some(row=>row[1]===table+'.bus_id')&&nodes.has('model:bus'))link(id,'model:bus','bus_id 引用连接母线 · 类型定义');
     if(items.some(row=>row[1]===table+'.station_id'))nodes.get(id).detail+=' · station_id 表示所属厂站';
   }
 }
 const fieldIndex=new Map();
 for(const n of nodes.values()){
   if(n.origin!=='二维设备雷达'||!n.id.includes('/model:'))continue;
   const type=n.id.split('/model:')[1];
   const groups=['Ontology','Para','State','Dynamic','Trading'].map(cat=>[cat,space.fields.filter(f=>f.device_type===type&&f.category===cat)]).filter(([,fs])=>fs.length);
   n.coverage=groups.map(([label,fs])=>({label,ids:fs.map(f=>f.id)}));
   n.axes=n.coverage.map(a=>({label:a.label,text:'未载入观测 · '+a.ids.length+' 个定义字段'}));
 }
 for(const f of space.fields){
   const id='fields:'+f.device_type+'/'+f.category;
   if(!nodes.has(id)){
     const type=nodes.get('model:'+f.device_type),labels={Ontology:'身份',Para:'静态参数',Dynamic:'动态模型',State:'运行状态',Trading:'交易',Indicator:'指标'};
     put(id,(type?.typeName||f.device_type)+' · '+(labels[f.category]||f.category),['Trading','Indicator'].includes(f.category)?5:4,'字段目录',{fields:[]});if(type)link(type.id,id,'字段所属类型');
   }
   nodes.get(id).fields.push(f);fieldIndex.set(f.id,id);
 }
 for(const n of full.nodes.filter(n=>n.id.startsWith('indicator:'))){
   const type=n.id.slice('indicator:'.length),owner='model:'+type;
   if(nodes.has(owner))link(owner,n.id,'该类型的指标定义');
   const fields='fields:'+type+'/Indicator';if(nodes.has(fields))link(fields,n.id,'指标定义字段');
 }
 for(const n of nodes.values()){
   const prefix='二维设备雷达/metric:';
   if(!n.id.startsWith(prefix))continue;
   const field=n.id.slice(prefix.length),group=fieldIndex.get(field);
   if(group)link(group,n.id,'指标字段 · '+field);
 }
 for(const [i,r] of (catalog.nativeRadars||[]).entries()){
   put('evaluation:'+i,r.title,5,'BOS 综合评价返回格式 · 合成样例',{series:r.series,axes:r.indicator.map((a,j)=>({label:a.name,value:r.series[0].value[j],scale:Number(a.max),unit:''}))});
 }
 const lines=(space.component_entities??catalog.component_entities??[]).filter(r=>r.state_samples?.length&&r.static_parameters?.length);
 const datasets=lines.map(r=>({id:r.element_id,limit:r.static_parameters[0][1],samples:r.state_samples}));
 for(const d of datasets){
   const n=put('load:'+d.id,d.id+' · 有功与限值',5,'教学数据 · 两轴分别表示有功绝对值和本线路静态限值，统一以 1.5 倍限值为轴上限。');
   link('local:calculate',n.id,'读取有功与限值');
 }
 function setMetrics(at=0,lineIndex=0){
   if(!datasets.length)return;
   const focus=datasets[lineIndex],time=focus.samples[at]?.[0]??datasets[0].samples[0][0];
   for(const d of datasets){
     const sample=d.samples.find(s=>s[0]===time),node=nodes.get('load:'+d.id);
     node.axes=sample?[{label:'有功绝对值',value:Math.abs(sample[1]),scale:1.5*d.limit,unit:' MW'},{label:'静态限值',value:d.limit,scale:1.5*d.limit,unit:' MW'}]:[];
     node.measurement=time;
   }
   const ratios=d=>d.samples.map(([,v])=>100*Math.abs(v)/d.limit);
   const pools=[datasets.flatMap(d=>d.samples.filter(s=>s[0]===time).map(s=>100*Math.abs(s[1])/d.limit)),ratios(focus),datasets.flatMap(ratios)];
   ['space','time','spacetime'].forEach((k,i)=>{
     const n=nodes.get('metric:'+k),p=pools[i];
     n.measurement='线路教学样本 · '+[time,focus.id,'全部线路 × 时刻'][i]+' · '+p.length+' 个值';
     n.axes=['最大限值比','平均限值比','越限占比'].map((label,j)=>({label,value:[Math.max(...p),p.reduce((a,b)=>a+b,0)/p.length,100*p.filter(v=>v>100).length/p.length][j],scale:j===2?100:150,unit:'%'}));
   });
   for(const [id,isRatio] of [['model:interplantACLine',false],['indicator:interplantACLine',true]]){
     const n=nodes.get(id);if(!n)continue;
     n.measurement='线路教学样本 · 各线路所有断面绝对值的峰值';
     n.axes=datasets.map(d=>({label:d.id,value:Math.max(...(isRatio?ratios(d):d.samples.map(s=>Math.abs(s[1])))),scale:isRatio?150:1.5*d.limit,unit:isRatio?'%':' MW'}));
   }
 }
 setMetrics(0,Math.max(0,datasets.findIndex(d=>d.id===catalog.baseline?.timeEntity)));
 const previewEdges=new Map();
 function setStationSelection(site,selected){
   for(const e of previewEdges.get(site)||[]){
     for(const list of [edges,links.get(e.from),links.get(e.to)]){const i=list.indexOf(e);if(i!==-1)list.splice(i,1)}
   }
   const fresh=[];
   for(const id of new Set(selected)){
     fresh.push(link('station:'+site,id,'当前选择 · 研究视图试挂'));
     if(physical.has(id))fresh.push(link('yard:'+site,physical.get(id),'试挂设备 · 现场归属待核'));
   }
   previewEdges.set(site,fresh);
 }
 return {levels,colors,sites,spans,nodes,edges,links,physical,datasets,setMetrics,setStationSelection};
}
