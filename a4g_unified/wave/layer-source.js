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
    for(const [ti,t] of this.tables.entries())if(['state','static','dynamic','trading'].includes(t.source)){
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
  async staticRows(e,tick){
    const refs=this.refs(e,['static','identity']);
    refs.sort((a,b)=>Number(this.tables[a.ti].source==='identity')-Number(this.tables[b.ti].source==='identity'));
    const rows=(await Promise.all(refs.map(r=>this.fieldRows(r,tick)))).flat();
    const eligible=rows.filter(a=>Number.isFinite(a.value)&&!['status','x','y'].includes(a.label)&&!a.label.endsWith('Id'));
    return {rows,axes:await this.axes(eligible.slice(0,7).map(a=>({...a,tick})))};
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
