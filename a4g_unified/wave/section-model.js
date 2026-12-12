'use strict';
// Object and worksheet keys are scoped to a single immutable workbook snapshot.
// A new snapshot always owns a new model, cache and exploration session.
const SectionModel=(()=>{
 const layers=['L7 · 时空指标','L6 · 时间 / 空间指标','L5 · 字段与实体指标','L4 · 业务','L3 · 动态数据','L2 · 设备与模块','L1 · 厂架与实例'];
 const scopes={time:'时间聚合',space:'空间聚合',spacetime:'时空聚合'};
 const ready=v=>v!==null&&v!==undefined&&v!==''&&(typeof v!=='number'||Number.isFinite(v));
 const pct=n=>n==null?'未接入':(n*100).toFixed(1).replace(/\.0$/,'')+'%';
 const avg=xs=>xs.length?xs.reduce((a,b)=>a+b,0)/xs.length:null;
 const format=v=>!ready(v)?'缺测':typeof v==='number'?String(+v.toPrecision(6)):String(v);
 const rules=new Map([['readiness',{label:'数据就绪度',score:()=>1}]]);
 function registerScore(id,rule){
   if(!id||rules.has(id)||!rule.label||typeof rule.score!=='function')throw Error('评分规则需要唯一标识、名称和计算函数');
   rules.set(id,rule);
   if(typeof window!=='undefined')window.dispatchEvent(new Event('section-rule-added'));
 }
 // Each business references named operations from the installed Proto dictionary.
 // These are contracts. Only the explicitly labelled local reads are executed.
 const flows=[
  ['state','运行工况核对','工况抽样与运行状态核对',[
   ['OntologyEquipmentBasicInformationService','GetBasicElement'],['EquipmentStateService','QueryElementState'],['GetDataOnDemandService','QueryStateOnDemand']]],
  ['flow','潮流计算','检查输入，提交计算，查询潮流结果',[
   ['PowerFlowService','QueryPowerFlowConfig','CommitPowerFlow','QueryPowerFlowResult']]],
  ['security','安全校核','核对配置与限值，提交校核并获取结果',[
   ['OntologyEquipmentStaticParameterService','GetElementParam'],['AssessmentMetricsService','QuerySecurityAssessmentConfig','CommitSecurityAssessment','QuerySecurityAssessmentResultTableData']]],
  ['simulation','时域仿真','核对绑定模型、初始工况与仿真输出',[
   ['OntologyEquipmentDynamicParameterService','QueryDeviceDynamicEquation'],['TimeDomainSimulationService','QueryTimeDomainConfig','CommitTimeDomain','QueryTimeDomainResult']]],
  ['assessment','指标评估','按 Domain 对应实体评估字段，核查字段可用性与来源',[
   ['ComprehensiveAssessmentService','GetIndicatorAssessmentConfig','CommitIndicatorAssessment','QueryIndicatorAssessmentParquetData']]],
  ['trading','交易策略','核对申报分段、出力与报价',[
   ['TradingStrategyService','QueryTradingStrategyTree','QueryTradingStrategyTreeData'],['GetDataOnDemandService','QueryTradingOnDemand']]]
 ];
 const keyOf=(...parts)=>JSON.stringify(parts);
 function validate(data,domain){
  if(!data||data.version!==1||!Array.isArray(data.tables)||!data.tables.length||!Array.isArray(data.series)||
     !Array.isArray(data.sources)||!data.sources.length||!data.domainSha256||domain&&data.domainSha256!==domain)
   throw Error('需要同版 Domain 的 A4G 断面 JSON');
  const seen=new Set();
  if(!data.sources.every(s=>s.id&&s.label&&s.file&&/^[a-f0-9]{64}$/.test(s.sha256)))throw Error('来源文件清单不完整');
  if(!data.series.every(s=>s&&(Object.hasOwn(s,'constant')||typeof s.gzip==='string')))throw Error('断面缺少时序值');
  for(const t of data.tables){
   if(!t.family||!t.sheet||!Array.isArray(t.fields)||!Array.isArray(t.records)||!Number.isSafeInteger(t.periods)||t.periods<0||
      !t.fields.every(f=>typeof f.key==='string')||new Set(t.fields.map(f=>f.key)).size!==t.fields.length)throw Error('工作表结构不完整');
   for(const r of t.records){
    if(!r.id||typeof r.name!=='string')throw Error('导入缺少实体主键');
    const k=keyOf(t.family,r.id,t.source,t.source==='dynamic'?t.sheet:'');
    if(seen.has(k))throw Error('同一实体存在重复记录，无法唯一绑定');
    seen.add(k);
    if(!t.periods){
     if(!Array.isArray(r.values)||r.values.length!==t.fields.length)throw Error('静态字段数量与表头不一致');
    }else if(!Array.isArray(r.series)||r.series.some(([fi,row,si])=>!t.fields[fi]||!row||!data.series[si])||
             new Set(r.series.map(v=>v[0])).size!==r.series.length)throw Error('时序索引或源行异常');
   }
  }
  return data;
 }
 class Model{
  constructor(data,catalog){
   this.db=new LayerSource(validate(data),catalog);
   this.raw=data;
   this.catalog=catalog;
   this.roots=this.db.entities.filter(e=>!e.unmatched).sort((a,b)=>a.name.localeCompare(b.name,'zh-CN',{numeric:true}));
   if(!this.roots.length)throw Error('断面没有可用实体');
   this.families=[...new Set(['syn',...this.roots.map(e=>e.family)])].filter(k=>this.roots.some(e=>e.family===k));
   this.batch=data.sources.map(s=>s.sha256).join('/');
   this.bindings=new Map();
   this.businesses=flows.map(([id,label,description,groups])=>({id,label,description,
    methods:groups.flatMap(([service,...names])=>(catalog.protocolRows||[]).filter(r=>r.service===service&&names.includes(r.name)))}));
  }
  siblings(e){return this.roots.filter(r=>r.family===e.family)}
  type(e){return this.db.tables[e.ti].label.replace(/表$/,'')}
  station(e){
   if(this.db.stations.includes(e))return e;
   const id=e.props.stationId||this.bus(e)[0]?.props.stationId||e.props.station1Id;
   return this.db.stations.find(s=>s.id===id);
  }
  bus(e){
   if(e.family==='bus')return [e];
   return ['busId','bus1Id','bus2Id'].map(k=>this.db.lookup.get('bus/'+e.props[k])).filter(Boolean);
  }
  title(e){
   const s=this.station(e),prefix=s&&s!==e?s.name+' ':'';
   return prefix+this.type(e)+' · '+(e.name==='未命名'?'源行 '+this.db.tables[e.ti].records[e.ri].row:e.name.toUpperCase());
  }
  modules(e){
   return this.db.refs(e,['dynamic']).map(ref=>{
    const t=this.db.tables[ref.ti],r=t.records[ref.ri],id=r.values[t.fields.findIndex(f=>f.column==='model_id')];
    const label=t.label,role=label.includes('稳定器')?'附加稳定控制':label.includes('励磁')?'励磁控制':label.includes('同步机')?'本体模型':'关联模型';
    return {...ref,id,label,role,key:keyOf(e.key,id,t.sheet),sheet:t.sheet};
   });
  }
  // Optional module outputs are attached to this batch and exact instance/model.
  // Validate the entire file before replacing any previous overlay.
  attach(payload){
   if(payload.batch!==this.batch||!Array.isArray(payload.traces)||!payload.traces.length)throw Error('模型时序批次不匹配或无记录');
   const next=new Map();
   for(const [i,v] of payload.traces.entries()){
    const e=this.db.lookup.get(v.entity),m=e&&this.modules(e).find(m=>m.id===v.modelId&&m.sheet===v.sheet);
    if(!m||typeof v.field!=='string'||!v.field.trim()||!['实测','仿真','推算'].includes(v.kind)||!v.run||!v.unit||
      !Array.isArray(v.values)||v.values.length!==this.db.periods||!v.values.every(x=>x===null||Number.isFinite(x)))
      throw Error('第 '+(i+1)+' 条模型时序的归属、长度或来源信息不完整');
    const list=next.get(m.key)||[];
    if(list.some(x=>x.field===v.field))throw Error('同一模块字段重复');
    list.push({...v,row:i+1});next.set(m.key,list);
   }
   this.bindings=next;
  }
  async rows(e,sources,at){
   const refs=this.db.refs(e,sources);
   return (await Promise.all(refs.map(ref=>this.db.fieldRows(ref,at)))).flat();
  }
  async config(e,m){
   const rows=m?await this.db.fieldRows(m,1):await this.rows(e,['static','identity'],1);
   const station=this.station(e);
   if(!m&&station&&station!==e){
    const ss=await this.rows(station,['static','identity'],1);
    rows.push(...ss.map(a=>({...a,owner:station.name+' · 厂站'})));
   }
   const axes=rows.filter(a=>!a.owner&&!/id$|设备名|模型名|^x$|^y$/i.test(a.label.trim())&&
       ready(a.value)&&typeof a.value!=='boolean'&&Number.isFinite(Number(a.value))).slice(0,6).map(a=>{
     const max=Math.max(0,...this.db.tables[a.ref.ti].records.map(r=>Math.abs(Number(r.values[a.ref.fi]))||0));
     return {label:a.label.trim(),text:format(a.value),r:max?Math.abs(Number(a.value))/max:0,rows:[a]};
   });
   return {rows,axes,info:'数值按本批同表同字段的最大绝对值缩放。原值、标识与来源见下方。'};
  }
  async dynamic(e,at){
   const fields=await this.rows(e,['state','trading','system'],at);
   const axes=[{label:e.name+' 本体',rows:fields},...this.modules(e).map(m=>{
    const rows=(this.bindings.get(m.key)||[]).map(v=>({label:v.field,description:v.kind+' · '+v.run,unit:v.unit,value:v.values[at-1],
     sourceRow:v.row,sheet:'模块时序 · '+m.label,trace:v}));
    return {label:m.label,rows,module:m};
   })];
   for(const axis of axes){
    const count=axis.rows.filter(r=>ready(r.value)).length;
    axis.r=axis.rows.length?count/axis.rows.length:0;
    axis.pending=!axis.rows.length;axis.text=axis.pending?'未接入':pct(axis.r);
   }
   return {axes,rows:fields,info:'每轴显示当前已接入字段的有效值占比。零值有效，未接入单独标记。设备出力只记录一次。'};
  }
  definitions(e){
   const norm=s=>s.replaceAll('_','').toLowerCase();
   return Object.entries(this.catalog.fields||{}).find(([id])=>norm(id)===norm(e.family))?.[1]||[];
  }
  indicatorFields(e){
   const paths=new Set(this.definitions(e).filter(([level])=>level==='L3').map(r=>r[1]));
   return this.db.refs(e,['state','system']).flatMap(ref=>{
    const t=this.db.tables[ref.ti];
    return t.fields.filter(f=>paths.has(t.table+'.'+f.column));
   });
  }
  async metric(e,at,flow='state',ruleId='readiness'){
   const rule=rules.get(ruleId);
   if(!rule||!Number.isInteger(at)||at<1||at>this.db.periods)throw Error('时点或评分规则无效');
   const source=flow==='trading'?['trading']:['state','system'];
   const ref=this.db.refs(e,source)[0],t=ref&&this.db.tables[ref.ti];
   const end=Math.min(at+23,t?.periods||this.db.periods);
   const cols=(t?.fields||[]).map(f=>f.key);
   const wanted=flow==='assessment'?this.indicatorFields(e).map(f=>f.key):flow==='trading'?cols.filter(k=>/Output@@|Bid@@/.test(k)):
    flow==='security'?['p','q','v','runStandbyState','isInMaintenance','bus1P','bus2P']:
    flow==='flow'?['p','q','v','theta','bus1P','bus2P','bus1V','bus2V']:
    ['p','q','v','theta','frequency','bus1P','bus2P','bus1V','bus2V','price','eventSign'];
   const core=wanted.filter(k=>cols.includes(k)).slice(0,6);
   const basic=flow==='assessment'?wanted:core.length?core:cols.slice(0,5);
   const required=flow==='simulation'?this.modules(e).map(m=>m.label):[];
   const fields=[...basic,...required];
   const peers=[e,...this.siblings(e).filter(p=>p!==e)],cells=[];
   for(const peer of peers){
    const r=this.db.refs(peer,source)[0];
    for(const name of basic){
     const table=r&&this.db.tables[r.ti],fi=table?.fields.findIndex(f=>f.key===name);
     const entry=table?.records[r.ri].series.find(x=>x[0]===fi),ref=entry?{ti:r.ti,ri:r.ri,fi}:null;
     const series=ref?await this.db.series(ref):null;
     for(let tick=at;tick<=end;tick++){
      const value=Array.isArray(series)?series[tick-1]:series;
      const cell={key:keyOf(peer.key,name,tick),owner:peer.name,entity:peer.key,label:name,description:table?.fields[fi]?.label,
       tick,value,ref,sheet:table?.sheet,table:table?.table,sourceRow:entry?.[1]};
      const score=ready(value)?rule.score(Object.freeze({...cell}),peer):null;
      if(score!=null&&(!Number.isFinite(score)||score<0||score>1))throw Error('业务评分须在 0 和 1 之间');
      cells.push({...cell,score});
     }
    }
    for(const label of required){
     const m=this.modules(peer).find(x=>x.label===label);
     const traces=m&&this.bindings.get(m.key)||[];
     for(let tick=at;tick<=end;tick++){
      const rows=traces.map(trace=>({trace,label:trace.field,description:trace.kind+' · '+trace.run,unit:trace.unit,
       value:trace.values[tick-1],owner:peer.name,tick,sourceRow:trace.row}));
      const count=rows.filter(r=>ready(r.value)).length;
      const value=count?count/rows.length:null;
      cells.push({key:keyOf(peer.key,'module',label,tick),owner:peer.name,entity:peer.key,label,tick,value,
       description:!traces.length?'模型时序未接入':'模块字段就绪度',children:rows,score:value});
     }
    }
   }
   return new Metrics({cells,e,fields,at,end,peers,rule,flow});
  }
 }
 class Metrics{
  constructor(config){
   Object.assign(this,config);
   this.samples={time:this.cells.filter(v=>v.entity===this.e.key),space:this.cells.filter(v=>v.tick===this.at),spacetime:this.cells};
   this.samples.entity=this.samples.time.filter(v=>v.tick===this.at);
  }
  read(scope,known=null){
   const cells=this.samples[scope];
   const axes=this.fields.map(label=>{
    const rows=cells.filter(r=>r.label===label),values=rows.filter(r=>r.score!=null&&(!known||known.has(r.key)));
    const score=rows.length?(values.reduce((s,v)=>s+v.score,0)/rows.length):null;
    const observations=rows.map(r=>known&&!known.has(r.key)?{...r,value:null,unread:true,children:[]}:r);
    const field=rows[0]?.ref&&rows[0]?.description;
    const title=this.flow==='assessment'&&field?field:label;
    return {label:title,rows:observations,text:values.length?pct(score):(known?'待获取':'缺测'),r:score??0,score,pending:!values.length,count:values.length};
   });
   const score=axes.length&&cells.length?avg(axes.map(a=>a.score)):null;
   return {axes,score,rows:cells,info:this.rule.label+' · '+(scope==='time'||scope==='entity'?this.e.name:this.peers.length+' 个同类实例')+
    ' · 时点 '+this.at+(scope==='space'||scope==='entity'||this.at===this.end?'':'–'+this.end)+' · '+pct(score)};
  }
 }
 // Backward relevance from the selected radar. Bind the selected instance first,
 // then make one field query per step. Each query commits all its outputs together.
 class Exploration{
  constructor(metrics,goal,threshold){
   if(!Object.hasOwn(scopes,goal)||!Number.isFinite(threshold)||threshold<=0||threshold>100)throw Error('选择目标并填写 0 到 100 之间的正数');
   this.metrics=metrics;this.goal=goal;this.threshold=threshold;this.known=new Map();this.done=new Set();this.log=[];
   this.actions=[{id:'bind',label:'核对实例与断面',needs:[],outputs:[]}];
   for(const field of metrics.fields){
    const rows=metrics.samples[goal].filter(c=>c.label===field);
    this.actions.push({id:'read:'+field,label:'读取 '+field,needs:['bind'],outputs:rows.filter(r=>ready(r.value)),rows});
   }
  }
  get reading(){return this.metrics.read(this.goal,this.known)}
  get reached(){return this.reading.score!=null&&this.reading.score*100+1e-10>=this.threshold}
  search(){
   if(this.reached)return null;
   const available=this.actions.filter(a=>!this.done.has(a.id)&&a.needs.every(id=>this.done.has(id)));
   // Rank candidate reads by the number of uncovered slots, never by the
   // hidden values in the workbook. Failed or empty reads cannot be retried.
   const gain=a=>(a.rows||[]).filter(r=>!this.known.has(r.key)).length;
   return available.sort((a,b)=>gain(b)-gain(a))[0]||null;
  }
  step(action){
   if(!action||this.search()!==action)throw Error('候选已失效，请重新搜索');
   this.done.add(action.id);
   for(const c of action.outputs)this.known.set(c.key,c);
   const item={action,score:this.reading.score,size:this.known.size};
   this.log.push(item);return item;
  }
 }
 return {Model,Metrics,Exploration,layers,scopes,pct,format,registerScore,rules,validate};
})();
