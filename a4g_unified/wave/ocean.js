'use strict';
(async function(){
  const $=id=>document.getElementById(id);
  function add(parent,tag,text,cls){
    const el=document.createElement(tag);if(text!=null)el.textContent=String(text);if(cls)el.className=cls;parent.append(el);return el;
  }
  function button(parent,text,fn){const b=add(parent,'button',text,'chip');b.type='button';b.onclick=fn;return b}
  function pick(parent,name,items,current,fn){
    const label=add(parent,'label',name,'pick'),control=add(label,'select');
    for(const [id,title] of items)control.add(new Option(title,String(id)));
    control.value=String(current);control.onchange=()=>fn(control.value);return control;
  }
  function fmt(value,compact=false){
    if(value==null)return '空白';
    if(value==='')return '空字符串';
    if(typeof value==='object')return JSON.stringify(value);
    if(compact&&typeof value==='number')return Number(value.toPrecision(8)).toString();
    return String(value);
  }
  const offline=Boolean($('section-data'));
  async function request(url,options){
    const res=await fetch(url,{credentials:'same-origin',cache:'no-store',...options});
    if(!res.ok)throw Error(res.status===401?'请先登录本机 A4G，再打开三维浪潮。':'读取失败（HTTP '+res.status+'）');
    return res;
  }
  const [raw,study]=await Promise.all([
    offline?$('section-data').textContent:(await request('/api/bos/sections')).text(),
    offline?JSON.parse($('offline-trials').textContent):(await request('/api/bos/section-trials')).json()]);
  const data=new OceanData(JSON.parse(raw));
  if(!offline){
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw))),b=>b.toString(16).padStart(2,'0')).join('');
    if(digest!==study.digest)throw Error('原表与实验来自不同批次，请重新载入同一批数据。');
  }
  const directory=offline?JSON.parse($('wave-business').textContent):await (async()=>{
    const r=await fetch('/api/bos/wave-catalogs/modeling-catalog',{credentials:'same-origin'});
    const c=r.ok?await r.json():await (await request('/wave/modeling-catalog.json')).json();
    return {businessModel:c.businessModel,protocolRows:c.protocolRows||[]};
  })();
  const catalog=directory.businessModel;
  const specs={load_peak:[['pq_load_state','p']],residual:[['pq_load_state','p'],['photovoltaic_state','p'],['direct_drive_wind_turbine_state','p']],
    bids:[['battery_storage_trading','chargeEnergyBid@@1'],['battery_storage_trading','dischargeEnergyBid@@1']],
    limit_ratio:[['interplant_ac_line_para','lineStaticActivePowerLimit'],['interplant_ac_line_state','bus1P']]};
  const tableId=ref=>'field-'+ref.ti+'-'+ref.fi;
  const shortTable=t=>t.label.replace(/(状态表|决策表|参数表|表)$/,'');
  const fieldName=ref=>data.tables[ref.ti].fields[ref.fi]?.key||'无字段';
  const fieldTitle=ref=>shortTable(data.tables[ref.ti])+' · '+fieldName(ref);
  const sample=(task)=>specs[task].map(([t,f])=>data.field(t,f)).filter(Boolean);
  const params=new URLSearchParams(location.search);
  const initPeriod=data.periods>=5784?5761:1;
  let task=study.tasks.residual?'residual':Object.keys(study.tasks)[0],tick=initPeriod,policy=study.selected||'kes',condition='normal';
  let focus=data.field('pq_load_state','p')||data.pick(0),pane='events',focusId=tableId(focus),related=null;
  let expanded=null;
  let active=null,queue=[],shown=[],highlight=-1,timer=null,job=0,pending=false,viewVersion=0,valueVersion=0;
  const metricRows=new Map(),effectRows=new Map();
  let currentMetricKey='',hostRun=null,hostRevision='',hostRecord=null;
  const taskBox=$('task'),tickBox=$('tick'),feed=$('conversation'),graph=new OceanGraph($('ocean'),selectNode,(ref)=>inspect(ref),message=>{$('caption').textContent=message});
  const dataMode=study.dataMode==='demo'||data.data.dataMode==='demo'?'教学样本':'本机原表';
  $('source-status').textContent=dataMode+' · '+data.tables.length+' 张表 · '+data.periods.toLocaleString()+' 时点';
  tickBox.value=tick;tickBox.max=data.periods;
  for(const [key,entry] of Object.entries(study.tasks))taskBox.add(new Option(entry.business+' / '+entry.label,key));
  taskBox.value=task;

  function changePane(next){
    pane=next;$('inspector').hidden=false;$('work').classList.remove('closed');$('toggle-side').setAttribute('aria-expanded','true');$('toggle-side').textContent='收起侧栏';
    for(const b of document.querySelectorAll('[data-pane]'))b.setAttribute('aria-pressed',String(b.dataset.pane===next));
    $('values-pane').hidden=next!=='values';$('events-pane').hidden=next!=='events';
    if(next==='values'){if(graph.state?.nodes.some(n=>n.id===expanded&&!n.ref))updateGraph().catch(fail);else drawValues().catch(fail)}
  }
  for(const b of document.querySelectorAll('[data-pane]'))b.onclick=()=>changePane(b.dataset.pane);
  $('toggle-side').onclick=()=>{
    if($('inspector').hidden){changePane(pane);return}
    $('inspector').hidden=true;$('work').classList.add('closed');$('toggle-side').textContent='展开侧栏';$('toggle-side').setAttribute('aria-expanded','false');
  };
  $('reset-camera').onclick=()=>graph.reset();
  function inspect(ref,link=null,id=tableId(ref)){
    focus=ref;related=link;focusId=expanded=id;changePane('values');updateGraph().catch(fail);
  }
  function selectNode(id){
    const node=graph.state?.nodes.find(n=>n.id===id);if(!node)return;
    if(node.ref){inspect(node.ref,null,id);return}
    focusId=expanded=id;++valueVersion;changePane('values');
  }
  function workflowAxes(node,edges){
    if(node.id==='source'&&!hostRun&&!hostRecord)return data.data.sources.map(s=>({
      label:s.label,value:data.tables.filter(t=>t.source===s.id).length,unit:' 张表'}));
    return [
      {label:'上游连接',value:edges.filter(e=>e.to===node.id).length},
      {label:'下游连接',value:edges.filter(e=>e.from===node.id).length},
      {label:'关联事件',value:shown.filter(e=>e.edges.some(a=>a.to===node.id||a.from===node.id)).length}
    ];
  }
  async function nodeAxes(node,edges){
    if(node.ref){
      const {ti,ri}=node.ref,t=data.tables[ti],indexes=data.fields(ti,ri);
      const priority=['p','q','v','theta','bus1P','bus1Q','bus1V'];
      const rank=i=>{const j=priority.indexOf(t.fields[i].key);return j<0?99:j};
      const axes=[];
      for(const fi of indexes.sort((a,b)=>rank(a)-rank(b))){
        const value=await data.at({ti,ri,fi},tick);if(!Number.isFinite(value))continue;
        const peers=await Promise.all(t.records.map((_,ri)=>data.at({ti,ri,fi},tick)));
        const max=Math.max(0,...peers.filter(Number.isFinite).map(Math.abs));
        axes.push({label:t.fields[fi].key,value,max});if(axes.length===6)break;
      }
      if(axes.length>=2)return axes;
    }
    const axes=workflowAxes(node,edges),max=Math.max(1,...axes.map(a=>a.value));
    return axes.map(a=>({...a,max,unit:a.unit||' 项'}));
  }
  function metricKey(){return JSON.stringify([task,active?.start||tick,active?.length||Math.min(24,data.periods-tick+1)])}
  function chooseEvent(i){
    highlight=i;for(const [k,el] of Array.from(feed.children).entries())el.classList.toggle('selected',k===i);
    updateGraph().catch(fail);
    const selected=feed.children[i],panel=$('events-pane');
    if(selected&&!panel.hidden){
      const a=selected.getBoundingClientRect(),b=panel.getBoundingClientRect();
      if(a.bottom>b.bottom)panel.scrollTop+=a.bottom-b.bottom+6;
      else if(a.top<b.top)panel.scrollTop+=a.top-b.top-6;
    }
  }
  function edge(from,to,kind='read',label=''){return {from,to,kind,label}}
  function distinct(refs){return [...new Map(refs.map(r=>[tableId(r),r])).values()]}
  function asSelected(ref){return ref.ti===focus.ti&&ref.fi===focus.fi?focus:ref}
  async function updateGraph(){
    const version=++viewVersion,entry=study.tasks[task],sourceRefs=sample(task);
    const displayed=shown[highlight]?.refs.filter(r=>data.tables[r.ti].source!=='identity')||[];
    let refs=distinct([...sourceRefs.map(asSelected),...displayed.map(asSelected),focus]);
    if(related)refs=distinct([focus,related,...sourceRefs.map(asSelected),...displayed.map(asSelected)]);
    const rec=data.tables[focus.ti].records[focus.ri],ev=shown[highlight],lastMetric=shown.some(e=>e.metric)&&metricRows.get(currentMetricKey);
    const fieldNodes=await Promise.all(refs.map(async ref=>{
      const t=data.tables[ref.ti],row=t.records[ref.ri],value=await data.at(ref,tick);
      const samples=await Promise.all(t.records.map(async(record,ri)=>{
        const point={...ref,ri},raw=await data.at(point,tick);
        return {ref:point,name:record.name,value:raw,label:record.name+' · '+fieldName(ref)+' = '+fmt(raw)+' · 时点 '+tick};
      }));
      return {id:tableId(ref),level:3,title:fieldTitle(ref),value:row?row.name+' · '+fmt(value,true):'表内无记录',ref,samples};
    }));
    if(version!==viewVersion)return;
    const counts=active?active.length:Math.min(24,data.periods-tick+1);
    const committed=shown.find(e=>e.effects)?.effects||[];
    const exemplar=committed.find(e=>e.ref.ti===focus.ti&&e.ref.ri===focus.ri&&e.ref.fi===focus.fi)||committed[0];
    let nodes=[{id:'source',level:1,title:'表数据资产',value:data.tables.length+' 张表 · '+data.periods+' 时点'},
      {id:'log',level:2,title:'本轮事件记录',value:shown.length+' 条已呈现'},
      {id:'entity-write',level:2,title:'实体派生结果表',kind:'write',value:exemplar?exemplar.name+' · '+fmt(exemplar.value,true):'待回填'},
      ...fieldNodes,{id:'rpc',level:4,title:'按需读取 RPC',value:ev?.method||'定位实体 / 按需读取'},
      {id:'compute',level:4,title:'窗口计算',value:shown.some(e=>e.tag==='计算')&&active?.result?fmt(active.result.value,true):counts+' 个时点'},
      {id:'business',level:5,title:entry.business,value:entry.subbusiness},
      {id:'metric',level:6,title:'本轮指标结果',kind:'metric',value:lastMetric?fmt(lastMetric.value,true):'待更新'},
      {id:'scene',level:7,title:entry.label,value:active?'窗口 '+active.start+'–'+(active.start+active.length-1):'观测时点 '+tick}];
    if(!hostRun&&!hostRecord){
      const masters=mastersFor(refs).slice(0,3);
      for(const ref of masters){
        const t=data.tables[ref.ti];
        nodes.push({id:masterId(ref),level:1,title:t.label,value:t.records.length+' 条实体记录',ref});
      }
    }
    let edges=distinct(refs).map(r=>edge('source',tableId(r),'relation','源表与选中实体'));
    for(const ref of refs){
      const master=mastersFor([ref])[0];
      if(master&&master.ti!==ref.ti)edges.push(edge(masterId(master),tableId(ref),'relation','按实体类型与主键对应'));
    }
    const all=new Map(edges.map(e=>[[e.from,e.to,e.kind].join('|'),e]));
    for(const item of shown)for(const e of item.edges)all.set([e.from,e.to,e.kind].join('|'),e);
    if(related)all.set('related',edge(tableId(related),tableId(focus),'relation','同一实体或唯一外键关联'));
    edges=Array.from(all.values(),e=>({...e,active:ev?.edges.some(k=>k.from===e.from&&k.to===e.to&&k.kind===e.kind)}));
    if(hostRun||hostRecord){
      const h=hostRun||hostRecord,known=h.known||{},events=h.events||[],last=events.at(-1);
      const outputs=last?.outputs||last?.output||{};
      const hostValue=v=>v?.axes?v.axes.map(a=>a.value).join(' / '):fmt(v,true);
      nodes=nodes.filter(n=>!n.ref).concat([{id:'host-observation',level:3,title:'宿主观测',value:Object.keys(known).length+' 个已知项'}]);
      for(const n of nodes){
        const values={source:['宿主快照',h.scene?.name||String(h.snapshot_version||'教学运行')],log:['宿主运行记录',events.length+' 个事件'],
          'entity-write':['实体结果',Object.keys(outputs).length+' 个本步输出'],rpc:['宿主观测','已知 '+Object.keys(known).length+' 项'],
          compute:['本步处理',last?.label||'等待推进'],business:['宿主动作',last?.action||last?.operation||'等待执行'],
          metric:['宿主结果',Object.keys(outputs).length?hostValue(Object.values(outputs).at(-1)):'待读取'],scene:['宿主任务',h.status||'运行中']};
        if(values[n.id])[n.title,n.value]=values[n.id];
      }
      edges=last?[edge('source','host-observation'),edge('host-observation','compute'),edge('compute','metric','metric')]:[];
    }
    const chosen=nodes.find(n=>n.id===expanded);
    const axes=chosen?await nodeAxes(chosen,edges):[];
    if(version!==viewVersion)return;
    graph.set({nodes,edges,selected:focusId,expanded,axes});
    if(chosen&&pane==='values'){
      if(!chosen.ref){
        const box=$('values');box.replaceChildren();add(box,'h2',chosen.title);add(box,'p',chosen.value);
        add(box,'small','L'+chosen.level+' · '+OCEAN_LEVELS[chosen.level-1]);
        for(const e of shown.filter(e=>e.edges.some(a=>a.to===chosen.id||a.from===chosen.id)))add(box,'p',e.title+' · '+e.body);
        button(box,'浏览源工作表',()=>inspect(focus));
      }
      let legend=$('node-axis-values');if(!legend){legend=add($('values-pane'),'div');legend.id='node-axis-values'}
      legend.replaceChildren();add(legend,'strong',chosen.title+' · 雷达轴');
      axes.forEach((a,i)=>add(legend,'p',(i+1)+'　'+a.label+'　'+fmt(a.value)+(a.unit||'')+' / 满刻度 '+fmt(a.max)));
    }else $('node-axis-values')?.remove();
    $('caption').textContent=hostRun||hostRecord?'宿主快照 · 运行事件':ev?ev.title+' · '+ev.tag:(rec?.name||'无记录')+' · 时点 '+tick;
  }

  let radarOpen=false;
  function entityRadar(box,ref,t,ids,values){
    const priority=['p','q','v','theta','bus1P','bus1Q','bus1V','bus1Theta'];
    const rank=k=>priority.includes(k)?priority.indexOf(k):priority.length;
    const axes=ids.map((fi,i)=>({fi,key:t.fields[fi].key,value:values[i]})).filter(a=>Number.isFinite(a.value));
    axes.sort((a,b)=>rank(a.key)-rank(b.key));
    if(axes.length<3)return;
    const visible=axes.slice(0,6),panel=add(box,'details');add(panel,'summary','展开实体雷达 · 当前时点');
    panel.open=radarOpen;
    let rendered=false;
    async function render(){
      if(!panel.isConnected)return;
      radarOpen=panel.open;
      if(!panel.open||rendered)return;
      rendered=true;
      const rows=await Promise.all(visible.map(async a=>{
        const peers=await Promise.all(t.records.map((_,ri)=>data.at({...ref,ri,fi:a.fi},tick)));
        const max=Math.max(0,...peers.filter(Number.isFinite).map(Math.abs));
        return {...a,max,radius:max?Math.abs(a.value)/max:0};
      }));
      if(!panel.isConnected)return;
      const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');panel.append(svg);
      svg.setAttribute('viewBox','0 0 250 126');svg.setAttribute('class','entity-radar');svg.setAttribute('aria-label','实体字段相对幅值');
      const point=(i,r)=>[125+49*r*Math.sin(i*Math.PI*2/rows.length),63-49*r*Math.cos(i*Math.PI*2/rows.length)];
      const shape=scale=>rows.map((a,i)=>point(i,scale(a)).join(',')).join(' ');
      for(const radius of [.5,1])graph.el('polygon',svg,{points:shape(()=>radius),fill:'none',stroke:'#acc9ca'});
      rows.forEach((a,i)=>{
        const [x,y]=point(i,1);graph.el('line',svg,{x1:125,y1:63,x2:x,y2:y,stroke:'#bcd1d1'});
        const [tx,ty]=point(i,1.18);graph.el('text',svg,{x:tx,y:ty+3,'text-anchor':'middle',fill:'#345e65','font-size':10},String(i+1));
      });
      graph.el('polygon',svg,{points:shape(a=>a.radius),fill:'#27999e','fill-opacity':.25,stroke:'#087982','stroke-width':2});
      add(panel,'small','每根轴以同表实体在本时点的最大绝对值为满刻度，正负号见原值。');
      rows.forEach((a,i)=>add(panel,'p',(i+1)+'　'+a.key+' = '+fmt(a.value)+'　/　满刻度 '+fmt(a.max,true),'radar-axis'));
    }
    panel.ontoggle=()=>render().catch(fail);
    if(panel.open)render().catch(fail);
  }
  async function drawValues(){
    const version=++valueVersion,ref={...focus},t=data.tables[ref.ti],r=t.records[ref.ri],field=t.fields[ref.fi],box=$('values');
    if(expanded&&graph.state?.nodes.some(n=>n.id===expanded&&!n.ref))return;
    box.replaceChildren();add(box,'h2','节点原值','side-title');
    pick(box,'源表 / 工作表',data.tables.map((t,i)=>[i,t.label+' · '+t.sheet]),ref.ti,v=>inspect(data.pick(+v)));
    if(!r){add(box,'p','该工作表只有表头，没有源记录。');return}
    pick(box,'实体 / 记录',t.records.map((r,i)=>[i,r.name+' · '+(i+1)]),ref.ri,v=>inspect(data.pick(ref.ti,+v,field?.key)));
    if(!field){add(box,'p','这条记录没有可读字段。');return}
    const ids=data.fields(ref.ti,ref.ri),all=await Promise.all(ids.map(fi=>data.at({...ref,fi},tick)));
    if(version!==valueVersion)return;
    add(box,'small',field.label+' · '+field.key+(t.periods?' · 时点 '+tick:' · 静态原值'));
    add(box,'div',fmt(all[ids.indexOf(ref.fi)]),'primary-value');
    const source=data.data.sources.find(s=>s.id===t.source),row=t.periods?r.series.find(s=>s[0]===ref.fi)?.[1]:r.row;
    add(box,'p',(source?.file||t.source)+' / '+t.sheet+' / 第 '+row+' 行','source-line');
    add(box,'code',t.table+'.'+(field.column||field.key));
    if(t.periods&&typeof all[ids.indexOf(ref.fi)]==='number'){
      const src=await data.series(ref);
      if(version!==valueVersion)return;
      const start=Math.max(1,Math.min(tick-11,t.periods-23)),end=Math.min(start+23,t.periods);
      const values=Array.from({length:end-start+1},(_,i)=>Array.isArray(src)?src[start+i-1]:src);
      const finite=values.filter(Number.isFinite);
      if(finite.length){
        const low=Math.min(...finite),high=Math.max(...finite),div=add(box,'figure',null,'series-trace');
        const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');div.append(svg);
        svg.setAttribute('viewBox','0 0 248 42');svg.setAttribute('aria-hidden','true');
        let d='',gap=true;
        values.forEach((v,i)=>{
          if(!Number.isFinite(v)){gap=true;return}
          const x=4+240*i/Math.max(1,values.length-1),y=high===low?21:37-32*(v-low)/(high-low);
          d+=(gap?' M':' L')+x+' '+y;gap=false;
          if(i+start===tick)graph.el('circle',svg,{cx:x,cy:y,r:3,fill:'#995414'});
        });
        graph.el('path',svg,{d,fill:'none',stroke:'#197a83','stroke-width':1.8});
        add(div,'figcaption','时点 '+start+'–'+end+' · 最小 '+fmt(low,true)+' / 最大 '+fmt(high,true));
      }
    }
    entityRadar(box,ref,t,ids,all);
    const effects=[...effectRows.values()].filter(e=>e.ref.ti===ref.ti&&e.id===r.id&&e.member===field.key);
    if(effects.length){const item=effects.at(-1);add(box,'p','本页实体回填 · '+item.column+' = '+fmt(item.value)+'（窗口 '+item.start+'–'+(item.start+item.length-1)+'）','asset-note')}
    const relations=data.relations(ref);
    const rel=add(box,'details');add(rel,'summary','实体关联 · '+relations.length);
    for(const item of relations){
      const target=data.tables[item.ti];button(rel,item.kind+' → '+target.records[item.ri].name+' / '+target.label,()=>inspect(data.pick(item.ti,item.ri),ref));
    }
    add(box,'h3','字段值 · '+ids.length,'side-title');
    ids.forEach((fi,i)=>{
      const b=button(box,'',()=>inspect({...ref,fi}));b.className='value-row';b.setAttribute('aria-current',String(fi===ref.fi));
      add(b,'span',t.fields[fi].label+' · '+t.fields[fi].key);add(b,'b',fmt(all[i]));
    });
  }
  const mastersFor=refs=>distinct(refs.flatMap(ref=>{
    const table=data.tables[ref.ti],ti=data.tables.findIndex(t=>t.source==='identity'&&t.family===table.family);
    if(ti<0)return [];
    const ri=data.tables[ti].records.findIndex(r=>r.id===table.records[ref.ri]?.id);
    return ri>=0?[data.pick(ti,ri,'name')]:[];
  }));
  const masterId=ref=>'master-'+ref.ti;
  function makeEvent(title,tag,kind,body,refs,edges,extra={}){return {title,tag,kind,body,refs,edges,...extra}}
  async function buildEvents(result){
    const actions=[],readFields=[],start=result.start,taskInfo=study.tasks[result.task];
    const ids=refs=>refs.map(r=>tableId(r)),to=(list,target,kind)=>list.map(id=>edge(id,target,kind));
    actions.push(makeEvent('接收业务动作','开始','read',taskInfo.business+' › '+taskInfo.subbusiness+' · 时点 '+start+'–'+(start+result.length-1),[],[edge('scene','business')]));
    for(const step of result.events){
      const fields=step.fields.map(f=>data.field(f.table,f.member)).filter(Boolean);
      if(step.action==='compute'){
        actions.push(makeEvent('计算'+taskInfo.label,'计算','metric',result.result?'窗口结果 '+fmt(result.result.value)+' '+result.result.unit:result.reason,
          distinct(readFields),[...to(ids(distinct(readFields)),'compute','read'),edge('business','compute','metric')]));
        continue;
      }
      if(!step.rpcs.length){
        actions.push(makeEvent('读取未返回','反馈','read',step.effect,fields,[edge('business','rpc')]));
        continue;
      }
      for(const rpc of step.rpcs){
        const method=rpc.method.split('.').pop();
        if(rpc.role==='定位主实体'){
          const masters=mastersFor(fields);
          actions.push(makeEvent('定位主实体','本机 RPC 适配','read',rpc.effect,masters,
            [...to(masters.map(masterId),'rpc','read'),edge('business','rpc')],{method,contract:rpc}));
        }else{
          const relevant=fields.filter(ref=>{
            const source=data.tables[ref.ti].source;
            return method===({static:'QueryDeviceOnDemand',trading:'QueryTradingOnDemand'}[source]||'QueryStateOnDemand');
          });
          const notes=[];
          for(const ref of relevant){
            const t=data.tables[ref.ti],r=t.records[ref.ri];
            notes.push((r?.name||'无记录')+' / '+fieldName(ref)+' = '+fmt(await data.at(ref,start)));
          }
          const edges=to(ids(relevant),'rpc','read');
          actions.push(makeEvent('读取'+(method==='QueryTradingOnDemand'?'交易报价':method==='QueryStateOnDemand'?'状态字段':'静态参数'),'本机 RPC 适配','read',
            rpc.effect+'。源表首条记录（时点 '+start+'）'+notes.join('，'),relevant,edges,{method,contract:rpc}));
          if(result.result)readFields.push(...relevant);
        }
      }
    }
    if(!result.result){
      actions.push(makeEvent('停止 · 证据未齐或预算用尽','停止','read',result.reason,sample(result.task),[edge('rpc','log','relation')]));return actions;
    }
    // The entity projection is computed from the same successful, task-required inputs.
    const required=sample(result.task),effects=await data.effects(required,start,result.length,result.task);
    if(effects.length){
      actions.push(makeEvent('回填实体派生字段','本页实体表','write','按设备与字段记录本窗口的'+(result.task==='bids'?'非零报价个数':'观测最大值')+'。',required,
        [...to(ids(required),'compute','read'),edge('compute','entity-write','write'),...required.map(r=>edge('entity-write',tableId(r),'write'))],{effects}));
    }
    actions.push(makeEvent('更新上层指标','本页指标表','metric',taskInfo.label+' · '+fmt(result.result.value)+' '+result.result.unit+(result.result.period?' · 峰值时点 '+result.result.period:''),
      required,[edge('compute','business','metric'),edge('business','metric','metric'),edge('metric','scene','metric')],{metric:result.result}));
    return actions;
  }
  function stopClock(){clearInterval(timer);timer=null}
  function controls(){
    $('run').textContent=pending?'读取中…':timer?'暂停':queue.length&&shown.length<queue.length?'继续':'运行编排';
    $('run').disabled=pending||!!hostRun||!!hostRecord;$('step').disabled=pending||!!hostRun||!!hostRecord||Boolean(queue.length&&shown.length===queue.length);
    const where=active?' · '+active.start+'–'+(active.start+active.length-1):'';
    $('event-heading').textContent=(hostRun||hostRecord?'宿主事件':study.tasks[task].subbusiness+where)+(queue.length?' · '+shown.length+'/'+queue.length+' 步':'');
  }
  function clearRun(){
    ++job;pending=false;stopClock();queue=[];shown=[];highlight=-1;active=null;currentMetricKey='';feed.replaceChildren();controls();
  }
  function renderBubble(item,i){
    const article=add(feed,'article',null,'bubble');article.dataset.kind=item.kind;
    add(article,'small',String(i+1).padStart(2,'0')+'  /  '+item.tag);add(add(article,'div'),'strong',item.title);
    add(article,'p',item.body);
    for(const ref of item.refs)button(article,fieldTitle(ref),()=>inspect(ref));
    if(item.contract){
      const detail=add(article,'details');add(detail,'summary',item.method);add(detail,'code',item.contract.method);
      add(detail,'p',item.contract.source);
    }
    if(item.changes?.length){
      const detail=add(article,'details');add(detail,'summary','字段变化 · '+item.changes.length);
      for(const change of item.changes){add(detail,'p',change.label+'　'+change.before+' → '+change.after);if(change.ref)button(detail,'查看 '+change.name,()=>inspect(change.ref))}
    }
    button(article,'定位连线',()=>chooseEvent(i));return article;
  }
  function advance(){
    if(shown.length>=queue.length)return;
    const i=shown.length,item=queue[i];
    if(item.effects){
      item.changes=item.effects.map(e=>{
        const prior=effectRows.get(e.key);effectRows.set(e.key,e);
        return {label:e.name+' · '+e.member+' / '+e.column,before:prior?fmt(prior.value):'未生成',after:fmt(e.value),ref:e.ref,name:e.name};
      });
      active.written=item.changes.length;
    }
    if(item.metric){
      const prior=metricRows.get(currentMetricKey);metricRows.set(currentMetricKey,item.metric);
      item.changes=[{label:'wave_metric_result.value',before:prior?fmt(prior.value):'未生成',after:fmt(item.metric.value)}];
      if(item.metric.period)item.changes.push({label:'wave_metric_result.period',before:prior?.period??'未生成',after:fmt(item.metric.period)});
    }
    shown.push(item);renderBubble(item,i);chooseEvent(i);
    if(shown.length===queue.length)stopClock();
    controls();if(pane==='values'&&item.effects)drawValues().catch(fail);
  }
  async function begin(play){
    if(hostRun||hostRecord)return;
    if(!queue.length||shown.length===queue.length){
      clearRun();const nonce=job;pending=true;controls();changePane('events');
      try{
        const start=offline?offlineStart:tick,length=offline?24:Math.min(windowLength,data.periods-start+1);
        const req={task,policy,condition,start,length};
        const result=offline?study.examples.find(r=>Object.entries(req).every(([k,v])=>r[k]===v)):
          await (await request('/api/bos/section-trials/run',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(req)})).json();
        if(!result)throw Error('该离线档案缺少此窗口的执行记录。');
        if(result.digest!==study.digest)throw Error('执行返回了不同批次，请刷新。');
        const events=await buildEvents(result);
        if(nonce!==job)return;
        active={...result,written:0};currentMetricKey=metricKey();queue=events;pending=false;
      }catch(e){if(nonce===job){pending=false;controls();fail(e)}return}
    }
    $('error').hidden=true;advance();
    if(play&&shown.length<queue.length){stopClock();timer=setInterval(advance,1150);controls()}
  }
  $('run').onclick=()=>{if(timer){stopClock();controls()}else begin(true)};
  $('step').onclick=()=>{stopClock();begin(false)};
  function resetStudy(){expanded=null;clearRun();focus=sample(task)[0]||focus;focusId=tableId(focus);related=null;updateGraph().catch(fail);if(pane==='values')drawValues().catch(fail)}
  taskBox.onchange=()=>{task=taskBox.value;resetStudy()};
  tickBox.onchange=()=>{
    tick=Math.min(data.periods,Math.max(1,Math.floor(+tickBox.value)||1));tickBox.value=tick;
    clearRun();updateGraph().catch(fail);if(pane==='values')drawValues().catch(fail);
  };
  let windowLength=24,offlineStart=study.examples.find(r=>r.start===initPeriod)?.start||1;
  const opts=$('options');
  if(offline){
    const starts=[...new Set(study.examples.map(r=>r.start))].sort((a,b)=>a-b);
    pick(opts,'存档执行窗口',starts.map(s=>[s,s+'–'+(s+23)]),offlineStart,v=>{offlineStart=+v;clearRun();updateGraph().catch(fail)});
  }else{
    const label=add(opts,'label','执行窗口长度','pick'),input=add(label,'input');
    input.type='number';input.min=1;input.max=168;input.value=24;
    input.onchange=()=>{windowLength=Math.min(168,Math.max(1,Math.floor(+input.value)||24));input.value=windowLength;resetStudy()};
  }
  pick(opts,'编排策略',Object.entries(study.policies),policy,v=>{policy=v;resetStudy()});
  pick(opts,'实验条件',Object.entries(study.conditions),condition,v=>{condition=v;resetStudy()});
  function protocolList(parent,label,rows){
    if(!rows.length)return;
    const detail=add(parent,'details');add(detail,'summary',label+' · '+rows.length);
    detail.ontoggle=()=>{
      if(!detail.open||detail.childElementCount>1)return;
      const label=add(detail,'label','查找 RPC','pick'),search=add(label,'input');search.type='search';
      const list=add(detail,'div');
      function filter(){
        list.replaceChildren();
        const match=rows.filter(r=>(r.service+' '+r.name+' '+r.note).toLowerCase().includes(search.value.toLowerCase()));
        add(list,'small','匹配 '+match.length+' 项 · 显示前 20 项');
        for(const r of match.slice(0,20)){
          const item=add(list,'details');add(item,'summary',r.name);add(item,'p',r.note||r.service);
          add(item,'code',r.req+' → '+r.resp);add(item,'p',r.source+' · '+r.business_basis);
        }
      }
      search.oninput=filter;filter();
    };
  }
  if(catalog?.categories){
    const business=add(opts,'details');add(business,'summary','业务分类与任务');
    for(const c of catalog.categories){
      const detail=add(business,'details');add(detail,'summary',c.code+' '+c.label);
      for(const sub of c.sub){
        const box=add(detail,'div');add(box,'small',sub+'　');
        for(const [id,entry] of Object.entries(study.tasks))if(entry.business_id===c.id&&entry.subbusiness===sub){
          button(box,entry.label,()=>{taskBox.value=id;taskBox.onchange();begin(true)});
        }
      }
      protocolList(detail,'本类协议声明',directory.protocolRows.filter(r=>r.business===c.label));
    }
    protocolList(business,'基础设施／待业务复核',directory.protocolRows.filter(r=>r.business==='基础设施／待业务复核'));
    if(catalog.engine)add(business,'p',catalog.engine.label+' · '+catalog.engine.capabilities.join(' / '));
  }
  if(study.summary?.holdout){
    const comparison=add(opts,'details');add(comparison,'summary','策略实验 · 留出对照');
    for(const [id,s] of Object.entries(study.summary.holdout))add(comparison,'p',study.policies[id]+'：完成 '+s.completed+'/'+s.available+'，读取 '+s.reads+' 次');
    if(study.review){
      const r=study.review;
      const target=add(comparison,'div');
      let win=r.examples.find(x=>x.window===241)||r.examples[0],strategy=r.posthoc||r.selected;
      const info=add(comparison,'p');
      function refresh(){info.textContent='预选 '+win.predictions[strategy].join('、')+'，实际峰值 '+win.observedPeak}
      pick(target,'复核窗口',r.examples.map(x=>[x.window,x.window]),win.window,v=>{win=r.examples.find(x=>x.window===+v);refresh()});
      pick(target,'复核策略',Object.entries(r.policies),strategy,v=>{strategy=v;refresh()});refresh();
    }
  }
  function fail(error){
    const box=$('error');box.replaceChildren();box.hidden=false;add(box,'span',error.message+' ');
    button(box,'关闭',()=>box.hidden=true);
  }
  function showHost(run,record=false){
    if(!run){if(!hostRun)return;hostRun=null;hostRevision='';clearRun();resetStudy();return}
    const stamp=run.id+':'+(run.revision??run.events?.length??0);
    if(stamp===hostRevision)return;
    if(hostRun?.id===run.id&&hostRun.revision>run.revision)return;
    hostRevision=stamp;
    if(record)hostRecord=run;else hostRun=run;
    clearRun();changePane('events');
    for(const [i,event] of (run.events||[]).entries()){
      const changes=Object.entries(event.outputs||event.output||{}).map(([key,v])=>key+' = '+fmt(v,true));
      for(const obs of event.observed_fields||[])changes.push(obs.key+' · '+obs.values.map(x=>x.line_id+' = '+x.value).join('，'));
      const item=makeEvent(event.label||event.operation,'宿主快照','metric',changes.join('；')||'已完成本步',[],[edge('host-observation','compute'),edge('compute','metric','metric')]);
      shown.push(item);renderBubble(item,i);
    }
    highlight=shown.length-1;controls();updateGraph().catch(fail);
    if(!record&&parent!==window)parent.postMessage({type:'demo-field-progress',id:run.id,revision:run.revision,count:Object.keys(run.known||{}).length},location.origin);
  }
  window.addEventListener('message',event=>{
    if(parent===window||event.source!==parent||event.origin!==location.origin)return;
    const m=event.data;
    if(m?.type==='demo-state')showHost(m.run);
    if(m?.type==='locate-metric')selectNode('metric');
    if(m?.type==='locate-field'&&typeof m.field==='string'){
      const [family,kind,,member]=m.field.split('|'),source={State:'state',Para:'static',Ontology:'identity',Trading:'trading',Dynamic:'dynamic'}[kind];
      const ti=data.tables.findIndex(t=>t.source===source&&t.family.replaceAll('_','').toLowerCase()===family.toLowerCase()&&t.fields.some(f=>f.key===member));
      if(ti>=0)inspect(data.pick(ti,0,member));
    }
  });
  window.addEventListener('hashchange',()=>{
    if(location.hash==='#sections'){stopClock();controls();changePane('values')}
    else changePane('events');
  });
  controls();await updateGraph();
  if(params.has('run')&&!offline){
    const id=params.get('run');let loading=false;
    async function refresh(){if(loading||hostRun)return;loading=true;try{showHost(await (await request('/api/unified/runs/'+encodeURIComponent(id))).json(),true)}catch(e){fail(e)}finally{loading=false}}
    await refresh();setInterval(refresh,3500);
  }else{
    add(feed,'p','点击「运行编排」查看每一步取数、回填与指标变化。','muted');
  }
  if(parent!==window&&!offline)parent.postMessage({type:'wave-ready'},location.origin);
  if(location.hash==='#sections')changePane('values');
  else if(parent===window&&!params.has('run')&&!matchMedia('(prefers-reduced-motion: reduce)').matches)await begin(true);
})().catch(err=>{
  const box=document.getElementById('error');box.hidden=false;box.textContent=err.message+' ';
  const a=document.createElement('a');a.textContent='打开工作台';a.href='/';a.target='_top';box.append(a);
  document.getElementById('source-status').textContent='数据未载入';
});
