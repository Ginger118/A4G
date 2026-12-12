// The export keeps one row reference per entity/field and deduplicates complete time series.
(() => {
  const root = document.querySelector('#sections-content');
  let data, loading, tableIndex = -1, recordIndex = 0, fieldIndex = 0, period = 1, revision = 0;
  let pendingField, renderedTable=-1;
  const decoded = new Map();
  const byEntity = new Map();
  const masters = new Map();
  const usage = {
    identity:'实体识别与设备连接', static:'参数配置与限值核对', dynamic:'仿真模型参数配置',
    state:'按时点读取设备状态', system:'按时点查看系统指标', trading:'分时段、分报价段查看交易决策'
  };
  const display = v => v == null ? '空白' : v === '' ? '空字符串' : String(v);
  const short = v => Number(v.toPrecision(5)).toLocaleString('zh-CN',{maximumSignificantDigits:5});
  function el(parent,tag,text,className) {
    const node=document.createElement(tag);
    if(text!==undefined)node.textContent=text;
    if(className)node.className=className;
    parent.append(node);
    return node;
  }
  function button(parent,text,onClick) {
    const b=el(parent,'button',text); b.type='button'; b.onclick=onClick; return b;
  }
  function select(parent,label,choices,current,change) {
    const wrap=el(parent,'label',undefined,'section-control');
    el(wrap,'span',label); const s=el(wrap,'select');s.setAttribute('aria-label',label);
    for(const [value,name] of choices)s.add(new Option(name,String(value)));
    s.value=String(current);s.onchange=()=>change(s.value);return s;
  }
  function chooseTable(index,record=0,preferred) {
    tableIndex=index;recordIndex=record;const table=data.tables[index];
    const available=entries(table,table.records[record]);
    fieldIndex=available.find(i=>table.fields[i].key===preferred || (preferred && table.fields[i].column===preferred)) ??
      available.find(i=>table.source==='dynamic'?i>=4:!['element_id','name','model_id'].includes(table.fields[i].column) && !['elementId','name'].includes(table.fields[i].key)) ?? 0;
    if(table.periods)period=Math.min(period,table.periods);
    render();
  }
  function entries(table,record) {
    if(!record)return [];
    return table.periods?record.series.map(entry=>entry[0]):table.fields.map((_,i)=>i);
  }
  async function values(id) {
    const packed=data.series[id];
    if(Object.hasOwn(packed,'constant'))return packed.constant;
    if(!decoded.has(id)){
      if(decoded.size>=80)decoded.delete(decoded.keys().next().value);
      const bytes=Uint8Array.from(atob(packed.gzip),c=>c.charCodeAt(0));
      const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
      decoded.set(id,new Response(stream).json());
    }
    return decoded.get(id);
  }
  function chart(box,samples,n,at) {
    const isList=Array.isArray(samples);
    const read=i=>isList?samples[i]:samples;
    let min=Infinity,max=-Infinity;
    for(let i=0;i<n;i++){
      const value=read(i);
      if(Number.isFinite(value)){min=Math.min(min,value);max=Math.max(max,value)}
    }
    if(!Number.isFinite(min)){el(box,'small','该序列没有可绘制的数值。');return}
    const W=800,H=142,L=64,R=16,T=11,B=22,span=W-L-R;
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('viewBox','0 0 '+W+' '+H);svg.setAttribute('aria-label','全部 '+n+' 个时点的走势，当前第 '+at+' 点');svg.setAttribute('role','img');box.append(svg);
    const add=(tag,attrs,text)=>{const node=document.createElementNS(svg.namespaceURI,tag);for(const [k,v] of Object.entries(attrs))node.setAttribute(k,v);if(text!==undefined)node.textContent=text;svg.append(node)};
    const x=i=>L+i/Math.max(1,n-1)*span;
    const y=v=>min===max?(T+H-B)/2:T+(max-v)/(max-min)*(H-B-T);
    for(const tick of min===max?[min]:[min,(min+max)/2,max]){
      add('line',{x1:L,x2:W-R,y1:y(tick),y2:y(tick),stroke:'#dde6e8'});
      add('text',{x:L-6,y:y(tick)+4,'text-anchor':'end'},short(tick));
    }
    // Retain each pixel column's extrema and their original time order; gaps break the path.
    const path=[];let bucket=null,pen='M';
    function flush(){
      if(!bucket)return;
      for(const i of [...new Set([bucket.first,bucket.lo,bucket.hi,bucket.last])].sort((a,b)=>a-b)){
        path.push(pen+x(i).toFixed(2)+' '+y(read(i)).toFixed(2));pen='L';
      }
      bucket=null;
    }
    for(let i=0;i<n;i++){
      const v=read(i);if(!Number.isFinite(v)){flush();pen='M';continue}
      const col=Math.floor(x(i));
      if(bucket?.col!==col){flush();bucket={col,first:i,lo:i,hi:i,last:i}}
      bucket.last=i;if(v<read(bucket.lo))bucket.lo=i;if(v>read(bucket.hi))bucket.hi=i;
    }
    flush();add('path',{d:path.join(' '),fill:'none',stroke:'#117a78','stroke-width':1.7});
    const cx=x(at-1);add('line',{x1:cx,x2:cx,y1:T,y2:H-B,stroke:'#667b84','stroke-dasharray':'3 4'});
    if(Number.isFinite(read(at-1)))add('circle',{cx,cy:y(read(at-1)),r:4,fill:'#117a78',stroke:'white'});
    add('text',{x:L,y:H-4},'时点 1');add('text',{x:W-R,y:H-4,'text-anchor':'end'},String(n));
  }
  function relate(box,table,record) {
    const matches=byEntity.get(JSON.stringify([table.family,record.id])) || [];
    const group=el(box,'details',undefined,'section-relations');
    el(group,'summary','同一实体的关联表 · '+(matches.length-1));
    const hasIdentity=matches.some(([ti])=>data.tables[ti].source==='identity');
    el(group,'p',hasIdentity?'按实体类型和完整设备 ID 核对。':'基础信息导出中没有相同类型和 ID 的主记录。');
    el(group,'p','实体键 · '+record.id);
    for(const [ti,ri] of matches){
      if(ti===tableIndex && ri===recordIndex)continue;
      const other=data.tables[ti];button(group,other.label,()=>chooseTable(ti,ri));
    }
    const master=matches.find(([ti])=>data.tables[ti].source==='identity');
    if(!master)return;
    const base=data.tables[master[0]], row=base.records[master[1]];
    const refs=base.fields.flatMap((field,i)=>{
      if(!field.column?.endsWith('_id')||field.column==='element_id')return [];
      const targets=masters.get(String(row.values[i]));
      return targets?.length===1?[[field,...targets[0]]]:[];
    });
    if(refs.length){
      const links=el(box,'details',undefined,'section-relations');
      el(links,'summary','连接与归属 · '+refs.length);
      for(const [field,ti,ri] of refs){
        const target=data.tables[ti].records[ri];
        button(links,field.label+' → '+target.name,()=>chooseTable(ti,ri));
      }
    }
  }
  async function render() {
    const token=++revision,table=data.tables[tableIndex],record=table.records[recordIndex];
    const source=data.sources.find(s=>s.id===table.source);
    const sameTable=renderedTable===tableIndex;
    const fieldScroll=sameTable?root.querySelector('.section-table-scroll')?.scrollTop||0:0;
    const keepOrigin=sameTable && root.querySelector('.field-definition')?.open;
    const restoreFocus=document.activeElement?.getAttribute('aria-label');
    renderedTable=tableIndex;
    root.replaceChildren();
    const side=el(root,'div',undefined,'section-rail');el(side,'h2','断面数据');
    if(window.currentSectionSnapshot)button(side,'← 返回三维视图',()=>window.dispatchEvent(new Event('section-return')));
    const nav=el(side,'nav');nav.setAttribute('aria-label','导出业务表');
    const moveSource=id=>{
      if(id===table.source)return;
      const related=record && (byEntity.get(JSON.stringify([table.family,record.id]))||[]).find(([i])=>data.tables[i].source===id);
      if(related){chooseTable(...related);return}
      const preferred={identity:'bus',static:'interplant_ac_line_para',state:'pq_load_state'};
      let next=data.tables.findIndex(t=>t.source===id&&t.table===preferred[id]);
      if(next<0)next=data.tables.findIndex(t=>t.source===id);
      chooseTable(next,0,id==='state'?'p':id==='static'?'line_max_transmission_limit':null);
    };
    for(const s of data.sources){
      const count=data.tables.filter(t=>t.source===s.id).length;
      const b=button(nav,s.label,()=>moveSource(s.id));el(b,'span',String(count));b.setAttribute('aria-pressed',String(s===source));
    }
    const mobile=select(side,'业务表',data.sources.map(s=>[s.id,s.label]),table.source,moveSource);
    mobile.parentElement.classList.add('section-mobile');
    const main=el(root,'div',undefined,'section-main');
    const head=el(main,'div',undefined,'section-heading');el(head,'h1',source.label);
    el(head,'small',usage[table.source]);
    const controls=el(main,'div',undefined,'section-controls');
    select(controls,'数据表',data.tables.flatMap((t,i)=>t.source===table.source?[[i,t.label]]:[]),tableIndex,v=>chooseTable(Number(v)));
    if(!record){el(main,'p','这张工作表只有表头，没有导出记录。','section-empty');return}
    const nameCounts=new Map();
    for(const r of table.records)nameCounts.set(r.name,(nameCounts.get(r.name)||0)+1);
    const options=table.records.map((r,i)=>[i,nameCounts.get(r.name)>1?r.name+' · 源行 '+(r.row??r.series[0][1]):r.name]);
    select(controls,'实体',options,recordIndex,v=>chooseTable(tableIndex,Number(v),table.fields[fieldIndex]?.key));
    if(table.periods){
      const label=el(controls,'label',undefined,'section-control period-control');el(label,'span','时点');
      const input=el(label,'input');input.type='number';input.min=1;input.max=table.periods;input.value=period;input.setAttribute('aria-label','时点');
      input.onchange=()=>{period=Math.min(table.periods,Math.max(1,Math.trunc(input.valueAsNumber)||1));render()};
    }
    const items=table.periods?record.series:table.fields.map((_,i)=>[i,record.row]);
    const selected=items.find(it=>it[0]===fieldIndex)||items[0];
    if(!selected)return;
    const field=table.fields[selected[0]];
    const hero=el(main,'section',undefined,'section-hero');
    const heroHead=el(hero,'div',undefined,'section-hero-head');
    const heading=el(heroHead,'div');el(heading,'small',record.name+' / '+table.label);el(heading,'h2',field.label);
    const reading=el(heroHead,'strong','…');
    const definition=el(hero,'details',undefined,'field-definition');el(definition,'summary','字段来源');
    definition.open=Boolean(keepOrigin);
    el(definition,'p',source.file+'  /  '+table.sheet+'  /  第 '+selected[1]+' 行');
    el(definition,'code',String(field.key)+' → '+(field.column?table.table+'.'+field.column:'待核映射'));
    el(definition,'p',field.status+(table.domainGroup?' · Domain / '+table.domainGroup:''));
    if(table.table==='interplant_ac_line_state' && ['bus1_p','bus2_p'].includes(field.column)){
      const mate=(byEntity.get(JSON.stringify([table.family,record.id]))||[]).find(([ti])=>data.tables[ti].source==='static');
      if(mate){
        const [ti,ri]=mate,para=data.tables[ti],j=para.fields.findIndex(f=>f.column==='line_static_active_power_limit');
        el(definition,'p','同设备静态有功限值：'+display(para.records[ri].values[j])+'。有效分母与同单位口径待核。');
        button(definition,'查看对应限值',()=>chooseTable(ti,ri,'line_static_active_power_limit'));
      }
    }
    const graph=el(hero,'div',undefined,'section-chart');
    const bottom=el(main,'section',undefined,'section-fieldbox');
    const caption=el(bottom,'div',undefined,'section-caption');el(caption,'h2','字段明细');el(caption,'small',items.length+' 个字段'+(table.periods?' · 共 '+table.periods+' 个时点':''));
    const scroll=el(bottom,'div',undefined,'section-table-scroll');
    const grid=el(scroll,'table');const tr=el(el(grid,'thead'),'tr');
    for(const name of ['字段','断面原值','Domain 列'])el(tr,'th',name);
    const body=el(grid,'tbody');
    relate(main,table,record);
    try{
      const loaded=await Promise.all(items.map(async ([i,,seriesId])=>table.periods?await values(seriesId):record.values[i]));
      if(token!==revision)return;
      items.forEach(([i],j)=>{
        const f=table.fields[i],raw=loaded[j],value=table.periods&&Array.isArray(raw)?raw[period-1]:raw;
        if(i===fieldIndex){reading.textContent=display(value);if(table.periods)chart(graph,raw,table.periods,period)}
        const row=el(body,'tr');if(i===fieldIndex)row.className='current-field';
        const cell=el(row,'td');const pick=button(cell,f.label,()=>{fieldIndex=i;render()});pick.setAttribute('aria-pressed',String(i===fieldIndex));
        el(row,'td',display(value));el(row,'td',f.column || '待对照');
      });
      scroll.scrollTop=fieldScroll;
      if(restoreFocus && document.activeElement===document.body){
        [...controls.querySelectorAll('select,input')].find(c=>c.getAttribute('aria-label')===restoreFocus)?.focus({preventScroll:true});
      }
    }catch(err){if(token===revision)el(hero,'p','读取时序失败：'+err.message)}
  }
  function locate() {
    const field=pendingField;pendingField=null;
    if(field){
      const index=data.tables.findIndex(t=>(!field.sheet||t.sheet===field.sheet)&&t.table===field.table && t.records.length && (!field.column||t.fields.some(f=>f.column===field.column)));
      if(index>=0){
        const next=data.tables[index],prior=data.tables[tableIndex];
        const ri=field.id?next.records.findIndex(r=>r.id===field.id):prior?.family===next.family?next.records.findIndex(r=>r.id===prior.records[recordIndex]?.id):-1;
        if(Number.isInteger(field.period) && next.periods)period=Math.max(1,Math.min(field.period,next.periods));
        chooseTable(index,Math.max(0,ri),field.member||field.column);return;
      }
    }
    if(tableIndex<0){
      const first=data.tables.findIndex(t=>t.table==='pq_load_state'&&t.records.length);
      chooseTable(first<0?0:first,0,'p');
    }
  }
  async function load(){
    if(data){locate();return}
    if(loading)return;
    loading=true;
    try{
      const embedded=document.getElementById('section-data');
      if(window.currentSectionSnapshot)data=window.currentSectionSnapshot;
      else if(embedded)data=JSON.parse(embedded.textContent);
      else {
        const r=await fetch('/api/bos/sections',{credentials:'same-origin'});
        if(!r.ok)throw Error(r.status===401?'请先登录本机 A4G。':'未载入本地断面导出包。');
        data=await r.json();
      }
      data.tables.forEach((t,ti)=>t.records.forEach((r,ri)=>{
        const key=JSON.stringify([t.family,r.id]);if(!byEntity.has(key))byEntity.set(key,[]);byEntity.get(key).push([ti,ri]);
        if(t.source==='identity'){
          if(!masters.has(r.id))masters.set(r.id,[]);
          masters.get(r.id).push([ti,ri]);
        }
      }));
      locate();
    }catch(e){data=null;root.textContent=e.message;button(root,'重新读取',load)}
    finally{loading=false}
  }
  window.addEventListener('section-snapshot',e=>{
    revision++;data=null;window.currentSectionSnapshot=e.detail;decoded.clear();byEntity.clear();masters.clear();
    pendingField=null;renderedTable=tableIndex=-1;period=1;
  });
  window.addEventListener('original-source-row',e=>{pendingField=e.detail;window.dispatchEvent(new Event('original-open-sheets'))});
  window.addEventListener('section-field',async e=>{
    const target=document.querySelector('#model-bar [data-model=sections]');
    if(target){pendingField=e.detail;target.click();return}
    const host=window.frameElement?.closest('.immersive')?.querySelector('[data-wave-details]');
    if(!host)return;
    host.replaceChildren();const box=el(host,'section');el(box,'h2','断面字段');
    host.dispatchEvent(new CustomEvent('wave-node-selected',{detail:{id:'section-field',name:'断面字段',reveal:true}}));
    try{
      const res=await fetch('/api/bos/sections',{credentials:'same-origin'});if(!res.ok)throw Error('断面读取失败');
      const data=new OceanData(await res.json()),f=e.detail;
      if(!box.isConnected)return;
      const ti=data.tables.findIndex(t=>t.table===f.table&&t.fields.some(col=>col.key===f.member||col.column===f.column));
      if(ti<0){el(box,'p','当前导出没有对应工作表或字段。');return}
      const t=data.tables[ti],fi=t.fields.findIndex(col=>col.key===f.member||col.column===f.column);
      const at=Math.max(1,Math.min(t.periods||1,f.period||1));
      el(box,'p',t.sheet+' / '+t.fields[fi].key+(t.periods?' / 时点 '+at:''));
      const values=await Promise.all(t.records.map((_,ri)=>data.at({ti,ri,fi},at)));
      const table=el(box,'table');t.records.forEach((r,i)=>{const row=el(table,'tr');el(row,'th',r.name);el(row,'td',display(values[i]))});
    }catch(err){box.textContent=err.message}
  });
  window.addEventListener('a4g-catalog',({detail:{catalog}})=>{
    const types=new Set(catalog.sectionTypes);
    window.addSectionTypeLink=(parent,deviceType)=>{
      const key=deviceType?.replaceAll('_','').toLowerCase();
      const table=catalog.relationSchemas?.[key]?.identity?.table;
      if(types.has(table))button(parent,'查看同类设备断面',()=>window.dispatchEvent(new CustomEvent('section-field',{detail:{table}})));
    };
  });
  window.addEventListener('model-change',e=>{if(e.detail==='sections')load()});
})();
