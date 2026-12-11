// One index for both projections. A row identity includes the source sheet.
class LayerSource extends OceanData {
  constructor(raw,catalog){
    super(raw);
    this.entities=[];this.stations=[];this.lines=[];this.lookup=new Map();
    this.rpc=catalog.domains.flatMap(([,rows])=>rows);
    for(const [ti,t] of this.tables.entries())if(t.source==='identity'){
      t.records.forEach((row,ri)=>{
        const props=Object.fromEntries(t.fields.map((f,i)=>[f.key,row.values[i]]));
        const e={key:t.family+'/'+row.id,id:row.id,name:row.name,family:t.family,ti,ri,props};
        this.lookup.set(e.key,e);this.entities.push(e);
        if(['power_station','sub_station'].includes(t.family))this.stations.push(e);
        if(t.family==='interplant_ac_line_set')this.lines.push(e);
      });
    }
    // Some state rows have no matching master. Keep their values and unknown ownership.
    for(const [ti,t] of this.tables.entries())if(['state','static','dynamic','trading','system'].includes(t.source)){
      for(const [ri,row] of t.records.entries()){
        const key=t.family+'/'+row.id;if(this.lookup.has(key))continue;
        const e={key,id:row.id,name:row.name,family:t.family,ti,ri,props:{},unmatched:true};
        this.entities.push(e);this.lookup.set(key,e);
      }
    }
    this.byStation=new Map(this.stations.map(s=>[s.id,[]]));
    const terminals=e=>{
      if(e.props.stationId)return [e.props.stationId];
      if(e.props.station1Id)return [e.props.station1Id,e.props.station2Id];
      return ['bus1Id','bus2Id','busId'].map(k=>this.lookup.get('bus/'+e.props[k])?.props.stationId).filter(Boolean);
    };
    for(const e of this.entities){
      for(const id of new Set(terminals(e)))this.byStation.get(id)?.push(e);
    }
  }
  refs(e,sources){
    if(!e)return [];
    return (this.index.get(JSON.stringify([e.family,e.id]))||[]).filter(r=>sources.includes(this.tables[r.ti].source));
  }
  async fieldRows(ref,tick){
    if(!ref)return [];
    const {ti,ri}=ref,t=this.tables[ti],row=t.records[ri];
    return Promise.all(super.fields(ti,ri).map(async fi=>{
      const f=t.fields[fi],sourceRow=t.periods?row.series.find(s=>s[0]===fi)[1]:row.row;
      return {label:f.key,description:f.label,value:await this.at({ti,ri,fi},tick),sheet:t.sheet,sourceRow,table:t.table,column:f.column,ref:{ti,ri,fi}};
    }));
  }
  async axes(rows){
    return Promise.all(rows.map(async a=>{
      if(!a.ref||!Number.isFinite(a.value))return {...a,r:null};
      const {ti,fi}=a.ref,vals=await Promise.all(this.tables[ti].records.map((_,ri)=>this.at({ti,ri,fi},a.tick)));
      const max=Math.max(0,...vals.filter(Number.isFinite).map(Math.abs));
      return {...a,max,r:max?Math.abs(a.value)/max:0};
    }));
  }
  async moduleAxes(rows){
    const number=v=>typeof v==='number'?v:typeof v==='string'&&v.trim()!==''?Number(v):NaN;
    const params=rows.filter(a=>Number.isFinite(number(a.value))&&!['设备ID','设备名','模型ID','模型名'].includes(a.label)).slice(0,7);
    return params.map(a=>{
      const {ti,fi}=a.ref;
      const max=Math.max(0,...this.tables[ti].records.map(row=>number(row.values[fi])).filter(Number.isFinite).map(Math.abs));
      return {...a,max,r:max?Math.abs(number(a.value))/max:0};
    });
  }
  async recordReading(ref,tick){
    const rows=await this.fieldRows(ref,tick);
    const table=this.tables[ref.ti];
    const candidates=rows.filter(a=>Number.isFinite(a.value)&&!a.label.endsWith('Id'));
    let axes=table.source==='dynamic'?await this.moduleAxes(rows):
      await this.axes(candidates.slice(0,7).map(a=>({...a,tick})));
    // Keep the exact categorical data visible when a sheet carries no measured axes.
    if(!axes.length)axes=rows.filter(a=>a.value!=null).slice(0,3).map(a=>({...a,r:null,note:'原值 · 类别或标识'}));
    return {rows,axes};
  }
  async staticRows(e,tick){
    const refs=this.refs(e,['static','identity']);
    refs.sort((a,b)=>Number(this.tables[a.ti].source==='identity')-Number(this.tables[b.ti].source==='identity'));
    const rows=(await Promise.all(refs.map(r=>this.fieldRows(r,tick)))).flat();
    const eligible=rows.filter(a=>Number.isFinite(a.value)&&!['status','x','y'].includes(a.label)&&!a.label.endsWith('Id'));
    if(eligible.length)return {rows,axes:await this.axes(eligible.slice(0,7).map(a=>({...a,tick})))};
    const state=this.refs(e,['state','system'])[0];
    if(state){
      const observed=await this.recordReading(state,tick);
      return {rows:[...rows,...observed.rows],axes:observed.axes};
    }
    const axes=rows.filter(a=>a.value!=null&&a.label!=='elementId').slice(0,3).map(a=>({...a,r:null}));
    return {rows,axes};
  }
  async dynamic(station,devices,tick){
    const axes=[],rows=[];
    for(const e of [station,...devices].filter(Boolean)){
      const state=this.refs(e,['state'])[0],items=await this.fieldRows(state,tick);
      const priorities=['p','bus1P','price','v','eventSign'];
      const reading=priorities.map(k=>items.find(a=>a.label===k&&Number.isFinite(a.value))).find(Boolean)||items.find(a=>Number.isFinite(a.value));
      axes.push({...reading,label:e.name,field:reading?.label,value:reading?.value??null,tick});
      rows.push(...items.map(a=>({...a,owner:e.name})));
      for(const ref of this.refs(e,['dynamic'])){
        const t=this.tables[ref.ti],label=e.name+' / '+t.label;
        axes.push({label,value:null,field:'未导出模块运行时序'});
        rows.push(...(await this.fieldRows(ref,tick)).map(a=>({...a,owner:label+' · 固定配置'})));
      }
    }
    return {axes:await this.axes(axes),rows};
  }
  async limitReading(ref,tick,scope){
    const labels=['最大限值比','平均限值比','越限占比'];
    const missing={axes:labels.map(label=>({label,value:null,r:null,qualifier:'无有效限值'})),rows:[],notes:[]};
    if(!ref){missing.notes.push('该实体在本批导出中缺少状态序列。');return missing}
    const {ti,ri,fi}=ref,table=this.tables[ti],member=table.fields[fi].key;
    const limitKey={syn:'pGmax',photovoltaic:'pGmax',direct_drive_wind_turbine:'pGmax',pq_load:'pMax'}[table.family];
    const record=table.records[ri],end=scope==='space'?tick:Math.min(table.periods,tick+23);
    const raw=await this.at(ref,tick);
    if(member!=='p'||!limitKey){
      missing.notes.push(table.label+' · '+member+' 缺少已配对的同口径限值字段。');
      missing.rows.push({label:member,value:raw,sheet:table.sheet,sourceRow:record.series.find(s=>s[0]===fi)?.[1],note:'时点 '+tick});
      return missing;
    }
    const selected=scope==='time'?[[ri,record]]:[...table.records.entries()];
    const rows=[],ratios=[];
    for(const [index,owner] of selected){
      const e=this.lookup.get(table.family+'/'+owner.id);
      const limitRef=this.refs(e,['static']).find(({ti})=>this.tables[ti].fields.some(f=>f.key===limitKey));
      const limits=limitRef&&this.tables[limitRef.ti];
      const col=limits?.fields.findIndex(f=>f.key===limitKey);
      const bound=limits?.records[limitRef.ri].values[col];
      const series=await this.series({ti,ri:index,fi});
      const sourceRow=owner.series.find(s=>s[0]===fi)?.[1];
      for(let i=tick;i<=end;i++){
        const value=Array.isArray(series)?series[i-1]:series;
        const ratio=Number.isFinite(bound)&&bound>0&&Number.isFinite(value)?100*Math.abs(value)/bound:null;
        if(Number.isFinite(ratio))ratios.push(ratio);
        rows.push({owner:owner.name,label:'时点 '+i+' · '+member,value,
          ref:{ti,ri:index,fi},sheet:table.sheet,sourceRow,
          note:limitKey+' = '+(bound??'空白')+(limits?'（'+limits.sheet+' · 行 '+limits.records[limitRef.ri].row+'）':'')+
            (ratio==null?' · 缺少有效配对':' · 同单位假设下的原值比 '+Number(ratio.toFixed(4))+'%')});
      }
    }
    const scopeLabel=scope==='time'?record.name+'，时点 '+tick+'–'+end:
      scope==='space'?table.label+'同表实体，时点 '+tick:table.label+'同表实体，时点 '+tick+'–'+end;
    const notes=['原值试算（假设同单位） · 导出状态 p 未注明单位，物理限值须核实单位和口径。',scopeLabel+'；当前样本 '+rows.length+'，有效配对 '+ratios.length+'。',
      '每个样本的限值比 = |'+member+'| ÷ 同设备静态 '+limitKey+' × 100%。越限按比值严格大于 100% 统计。'];
    if(!ratios.length)return {...missing,rows,notes:[...notes,'无有效限值，保留观测原值。']};
    const sum=ratios.reduce((a,b)=>a+b,0);
    const values=[Math.max(...ratios),sum/ratios.length,100*ratios.filter(v=>v>100).length/ratios.length];
    const axes=values.map((value,i)=>({label:labels[i],qualifier:'原值试算 · 单位待核',value:Number(value.toFixed(6)),rawValue:value,unit:'%',max:i===2?100:Math.max(100,values[0]),
      r:value/(i===2?100:Math.max(100,values[0])),note:'原值试算 · 假设状态和限值同单位 · 有效样本 '+ratios.length}));
    return {axes,rows,notes};
  }

  async aggregate(ref,tick){
    if(!ref)return null;
    const {ti,ri,fi}=ref,t=this.tables[ti],end=Math.min(t.periods,tick+23);
    const series=await Promise.all(t.records.map((_,ri)=>this.series({ti,ri,fi})));
    const get=(s,i)=>Array.isArray(s)?s[i-1]:s;
    const add=v=>v.reduce((a,b)=>a+b,0);
    const sum=t.family==='pq_load'&&t.fields[fi].key==='p';
    const valid=v=>v.length&&v.every(Number.isFinite);
    const at=series.map(s=>get(s,tick));
    const window=[],spatial=[];
    for(let i=tick;i<=end;i++){
      window.push(get(series[ri],i));
      const vals=series.map(s=>get(s,i));
      spatial.push(valid(vals)?add(vals)/(sum?1:vals.length):null);
    }
    const stats=v=>valid(v)?[Math.min(...v),add(v)/v.length,Math.max(...v)]:[null,null,null];
    return {time:stats(window),space:stats(at),both:stats(spatial),end,count:series.length,sum,at,endValue:spatial[0]};
  }
}
