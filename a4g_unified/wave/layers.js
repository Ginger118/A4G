'use strict';
(async function(){
  const $=id=>document.getElementById(id),params=new URLSearchParams(location.search);
  if(parent===window){location.replace('/?view=unified&model='+(location.hash==='#topology'?'stack':'wave'));return}
  const host=window.frameElement.closest('.immersive')?.querySelector('[data-wave-details]');
  if(!host)throw Error('需要从执行工作台打开');
  const add=(p,t,s)=>{const e=p.ownerDocument.createElement(t);if(s!=null)e.textContent=s;p.append(e);return e};
  const btn=(p,label,fn)=>{const b=add(p,'button',label);b.type='button';b.onclick=fn;return b};
  function notify(id,name,reveal=true){host.dispatchEvent(new CustomEvent('wave-node-selected',{detail:{id,name,reveal}}))}
  async function request(url,opts){const r=await fetch(url,opts);if(!r.ok)throw Error('读取失败 HTTP '+r.status);return r}
  const [response,catalog,model,space]=await Promise.all([
    request('/api/bos/sections'),
    ...['wave-catalogs/system-catalog','wave-catalogs/modeling-catalog','space'].map(path=>request('/api/bos/'+path).then(r=>r.json()))
  ]);
  const raw=await response.text();
  const fromSql=response.headers.get('X-A4G-Section-Storage')==='sqlite';
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw))),b=>b.toString(16).padStart(2,'0')).join('');
  const source=new LayerSource(JSON.parse(raw),catalog);
  const network=new LayerNetwork(source,catalog,model,space);
  const mainLoad=source.entities.find(e=>e.family==='pq_load'&&e.name==='L26')||source.entities.find(e=>e.family==='pq_load');
  const overviewGraph=network.overview(mainLoad||source.entities.find(e=>source.refs(e,['state']).length));
  let station=source.stations.find(s=>s.id===mainLoad?.props.stationId)||source.stations[0];
  let device=mainLoad,mode=params.get('model')==='stack'?'stack':'wave',tick=1,id=null,member='',revision=0,current=null,sheetsOpen=false;
  let timer=null,kesEpoch=0,resumeKes=null,sourceRevision=0,chatRun=null;
  const scene=new LayerScene(next=>{stop();selectNode(next)},s=>{stop();setStation(s);selectNode('grid')},i=>{
    const row=host.querySelector('[data-axis="'+i+'"]');if(row){notify(id,current?.label);const section=row.closest('details');if(section)section.open=true;row.focus();row.scrollIntoView({block:'nearest'})}
  });
  function setTheme(theme){document.documentElement.dataset.theme=theme==='dark'?'dark':'light'}
  setTheme(params.get('theme')||parent.document.documentElement.dataset.theme);
  const deviceName=e=>network.name(e);
  function setStation(s,keep=false){
    station=s;$('station').value=s?.id||'';
    if(!keep){device=s;member=''}
    $('device').value=device&&!source.stations.includes(device)?device.key:'';
  }
  for(const site of source.stations)$('station').add(new Option(site.name+' · '+source.tables[site.ti].label,site.id));
  for(const kind of ['device','type']){
    const options=add($('device'),'optgroup');options.label=kind==='type'?'设备与业务类型目录':'导出实例';
    for(const n of network.nodes.filter(n=>n.kind===kind).sort((a,b)=>a.label.localeCompare(b.label,'zh-CN'))){
      options.append(new Option(n.label+(kind==='device'?' · '+source.tables[n.e.ti].label:''),n.id));
    }
  }
  $('tick').max=source.periods;
  const batch=source.data.dataMode==='demo'?'教学导出':'本机导出';
  const types=network.nodes.filter(n=>n.kind==='type').length;
  $('batch').textContent='全网 · '+source.stations.length+' 个厂站 · '+source.entities.length+' 个导出对象 · '+types+' 个类型 · '+source.tables.length+' 张表';
  const stateRef=()=>source.refs(device,['state'])[0];
  function readable(ref){
    if(!ref)return [];
    return source.fields(ref.ti,ref.ri).map(fi=>({fi,key:source.tables[ref.ti].fields[fi].key}));
  }
  function pickField(){
    const base=stateRef(),choices=readable(base);if(!choices.length)return null;
    const field=[member,'p','bus1P','price','v','eventSign'].map(key=>choices.find(c=>c.key===key)).find(Boolean)||choices[0];
    member=field.key;return {...base,fi:field.fi};
  }
  function graph(){
    const detail=network.byId.get(id);
    const focus=detail?.kind==='fields'?network.byId.get(detail.e.key):detail;
    const nodes=focus&&!overviewGraph.ids.has(focus.id)?[...overviewGraph.nodes,focus]:overviewGraph.nodes;
    return {nodes,edges:overviewGraph.edges,stations:source.stations,lines:source.lines,
      station:id?station:null,selected:focus?.id||id,axes:mode==='wave'?current?.axes:[]};
  }
  function refresh(){
    $('reset').textContent=id||sheetsOpen?'返回全景':'视角复位';
    $('gesture').textContent=id?'Esc 返回全景':mode==='stack'?'拖动旋转 · Shift 拖动平移 · 滚轮缩放':'左右拖动浏览 · 点选节点展开';
    scene.set(graph());
  }
  function reportChat(text){
    if(chatRun!=null)parent.postMessage({type:'layer-kes-result',text,runId:chatRun},location.origin);
    chatRun=null;
  }
  function stop(message='已停止本次断面 KES 演示。'){
    reportChat(message);kesEpoch++;clearTimeout(timer);timer=null;resumeKes=null;$('kes').textContent='KES 连续演示'
  }
  function selectNode(next,reveal=true){
    if(next==='fields')next='field/'+device?.key;
    const n=network.byId.get(next);
    if(!n&&next!=='grid')return;
    sheetsOpen=false;sourceRevision++;
    if(n?.e && (device!==n.e||n.kind==='station')){
      if(device!==n.e)member='';device=n.e;
      const owners=network.owners.get(device.key)||[];
      setStation(source.stations.includes(device)?device:owners.includes(station)?station:owners[0],true);
    }
    if(n?.kind==='type'){$('device').value=next;$('station').value=''}
    else if(n?.e){$('device').value=source.stations.includes(n.e)?'':n.e.key}
    id=next;current=null;refresh();render(reveal).catch(fail);
  }
  function setMode(next){
    mode=next;document.documentElement.dataset.model=mode;document.querySelector('h1').textContent=mode==='stack'?'实际断面 · 链路':'实际断面 · 原值';
    $('kes').hidden=mode!=='wave';if(mode==='stack')stop();
    if(id==='grid'&&mode==='wave')id=station?.key||device?.key;
    scene.setMode(next);refresh();if(id&&!sheetsOpen)render(false).catch(fail);
  }
  const display=v=>v==null?'未提供':v===''?'空字符串':String(v);
  function fieldTable(p,rows){
    const table=add(p,'table');table.className='layer-readings';
    for(const a of rows){
      const tr=add(table,'tr');
      if(a.axis!=null){tr.tabIndex=-1;tr.dataset.axis=a.axis}
      const owner=a.owner?[a.owner]:[],desc=a.description&&a.description!==a.label?[a.description]:[];
      add(tr,'th',[...owner,...desc,a.label].join(' · '));add(tr,'td',display(a.value));
      if(a.note||a.sheet||a.axis!=null){
        const origin=a.origins?.join('、') || (a.sheet?a.sheet+' · 行 '+a.sourceRow:'');
        const c=add(tr,'td',[a.note,origin].filter(Boolean).join(' · '));c.title=[a.table,a.column].filter(Boolean).join('.');
        if(a.axis!=null)tr.title='雷达轴 '+(a.axis+1)+' · 满刻度 '+display(a.max);
      }
    }
  }
  function detailRows(data,kind){
    const key=r=>r.ref?[r.ref.ti,r.ref.ri,r.ref.fi].join('/'):null;
    const used=new Set(),out=[];
    data.axes.forEach((axis,i)=>{
      const row=data.rows.find(r=>!used.has(r)&&(r===axis||(key(r)&&key(r)===key(axis)&&(axis.field===r.label||axis.label===r.label))));
      if(row)used.add(row);
      out.push({...row,...axis,owner:axis.field?null:row?.owner,axis:i,note:axis.field||axis.note});
    });
    out.push(...data.rows.filter(r=>!used.has(r)));
    if(!['station','device','fields'].includes(kind))return out;
    // The identity and parameter sheets can repeat an identical entity property.
    const unique=new Map();
    for(const row of out){
      const role=row.ref&&source.tables[row.ref.ti].source;
      const key=['identity','static'].includes(role)?JSON.stringify([row.label,row.value]):row;
      const existing=unique.get(key);
      const origin=row.sheet?row.sheet+' · 行 '+row.sourceRow:null;
      if(existing){if(origin&&!existing.origins.includes(origin))existing.origins.push(origin)}
      else unique.set(key,{...row,origins:origin?[origin]:[]});
    }
    return [...unique.values()];
  }
  function fieldPicker(p,ref){
    if(!ref)return;
    const wrap=add(p,'label','字段 '),box=add(wrap,'select');box.setAttribute('aria-label','指标字段');
    for(const f of readable(ref))box.add(new Option(f.key,f.key));box.value=member;
    box.onchange=()=>{member=box.value;stop();selectNode(id)};
  }
  function statsAxes(values){
    const scale=Math.max(0,...values.filter(Number.isFinite).map(Math.abs));
    return values.map((value,i)=>({label:['最小值','均值','最大值'][i],value,r:value==null?null:scale?Math.abs(value)/scale:0,max:scale}));
  }
  async function reading(){
    const n=network.byId.get(id),kind=n?.kind||'grid',ref=pickField();
    return readSelected(n,kind,ref,device,station,tick,member,id);
  }
  async function readSelected(n,kind,ref,device,station,tick,member,id){
    const label=n?.label||(station?.name||'全网')+' · 网架',out={label,notes:[],rows:[],axes:[]};
    if(id==='grid'){
      out.notes.push('厂站坐标来自本体表 x / y，连线按集合的两个厂站主键连接。');
      out.rows=await source.fieldRows(station,tick);
      for(const l of source.lines.filter(e=>[e.props.station1Id,e.props.station2Id].includes(station?.id))){
        const ends=[l.props.station1Id,l.props.station2Id].map(k=>source.stations.find(s=>s.id===k)?.name||'待核');
        out.rows.push({label:l.name==='未命名'?'交流线集合':l.name,value:ends.join(' ↔ '),sheet:source.tables[l.ti].sheet,sourceRow:source.tables[l.ti].records[l.ri].row});
      }
    }else if(kind==='type'){
      out.notes.push(n.exports.length?'本批共有 '+n.exports.length+' 个导出对象，可在设备定位中查看。':'本批无该类型的实例导出。');
      const sheets=source.tables.filter(t=>t.family.replaceAll('_','').toLowerCase()===n.family);
      if(sheets.length&&!n.exports.length)out.notes.push('源工作表：'+sheets.map(t=>t.sheet+'（'+t.records.length+' 行）').join('、'));
      out.type=n;out.groups=layerTypeFields(n);
      const staticGroups=out.groups.filter(g=>['身份与归属','静态参数'].includes(g.label));
      const max=Math.max(1,...staticGroups.map(g=>g.rows.length));
      out.axes=staticGroups.map(g=>({label:g.label+' · 字段数',value:g.rows.length,max,r:g.rows.length/max}));
      if(out.axes.length)out.notes.push('类型雷达显示已收录的字段数。每组的定义与来源可展开查阅。');
    }else if(kind==='module'){
      out.rows=await source.fieldRows(n.ref,tick);
      out.axes=await source.moduleAxes(out.rows);
      out.notes.push('设备 '+deviceName(device)+' · 导出模块参数。');
    }else if(kind==='station'||kind==='device'){
      Object.assign(out,await source.staticRows(n.e,tick));
      if(n.e.unmatched){
        out.notes.push('此条记录只有运行数据，厂站归属待核。点「查看字段」可读本时点的状态原值。');
      }else out.notes.push('雷达取本体及静态表中的固有数值。表内空白保留，每根轴按本表同字段最大绝对值定标。');
    }else if(kind==='dynamic'){
      const owned=(source.byStation.get(station.id)||[]).filter(e=>e.props.stationId===station.id);
      Object.assign(out,await source.dynamic(station,owned,tick));
      out.notes.push('每个厂站、直属设备和已匹配的模块各占一轴。设备按 stationId 归属，模块按设备主键挂载。模块仅有固定配置时以空心点标记。');
    }else if(id.endsWith('-api')){
      const isStatic=id==='static-api',identity=id==='identity-api';
      const method=isStatic?'OntologyEquipmentStaticParameterService.GetElementParam':identity?'GetDataOnDemandService.QueryDeviceOnDemand':'GetDataOnDemandService.QueryStateOnDemand';
      const found=source.rpc.find(r=>r[0].endsWith(method));
      const reads=isStatic?[...new Set([...source.refs(station,['static']),...source.refs(device,['static'])])]:identity?source.refs(device,['identity']):ref?[ref]:[];
      out.notes.push('本地导出适配 · 协议声明 '+method);
      for(const [direction,title] of [['input','协议输入'],['output','协议输出']])out.rows.push({label:title,value:found?found[4][direction].join('、'):'当前字典未提供'});
      for(const read of reads){
        const t=source.tables[read.ti],fields=await source.fieldRows(read,tick);
        for(const a of (isStatic||identity?fields:fields.filter(f=>f.ref.fi===read.fi)))out.rows.push({...a,label:'取数 · '+a.label});
        out.notes.push('读取 '+t.sheet+' → L5 '+(identity?'字段所属实体':isStatic?'实体字段明细':'实体观测及窗口指标'));
      }
    }else if(kind==='fields'){
      out.rows=(await Promise.all(source.refs(device,['identity','static','state','trading','dynamic']).map(r=>source.fieldRows(r,tick)))).flat();

      if(device.family==='system'){
        for(const [ti,t] of source.tables.entries())if(t.source==='system'&&t.family==='system'){
          for(const [ri,row] of t.records.entries())out.rows.push(...(await source.fieldRows({ti,ri},tick)).map(a=>({...a,owner:row.name+' · 系统汇总'})));
        }
      }
      const fields=out.rows.filter(a=>(!ref||a.ref.ti===ref.ti)&&Number.isFinite(a.value));
      fields.sort((a,b)=>Number(b.label===member)-Number(a.label===member));
      out.axes=await source.axes(fields.slice(0,6).map(a=>({...a,tick})));
    }else if(kind==='entity'){
      if(ref){
        const rows=await source.fieldRows(ref,tick),raw=rows.find(f=>f.ref.fi===ref.fi);
        if(raw){
          out.rows=[raw];out.notes.push(deviceName(device)+' · 当前时点 '+tick+' · '+member);
          const [axis]=await source.axes([{...raw,tick}]);
          out.axes=[axis,{label:'绝对值 |'+member+'|',r:axis.r,max:axis.max,note:'由本行原值计算',
            value:Number.isFinite(raw.value)?Math.abs(raw.value):null}];
          out.notes.push('保留带符号的原值，并计算本实体该字段的幅值。两轴共用同表同字段满刻度。');
        }
      }
    }else if(['time','space','both'].includes(id)){
      if(ref){
        const v=await source.aggregate(ref,tick),t=source.tables[ref.ti],all=id==='space'||id==='both';
        const vals=id==='space'?v.space:id==='both'?v.both:v.time;
        out.axes=statsAxes(vals);
        out.notes.push(t.sheet+' / '+member+' · '+(all?'同表 '+v.count+' 条记录':device.name)+' · 时点 '+tick+(id==='space'?'':'–'+v.end));
        out.notes.push(id==='both'?'逐时点求同表字段的'+(v.sum?'合计':'均值')+'，再计算窗口内最小、均值和最大。':id==='space'?'在所选时点跨同表记录统计。':'按当前实体和字段，在最多 24 个连续时点内统计。');
        out.rows.push(...out.axes);if(id==='space')out.rows.push({label:v.sum?'当前空间合计':'当前空间均值',value:v.endValue});
        if(id==='time')out.rows.push(...(await source.fieldRows(ref,tick)).filter(a=>a.ref.fi===ref.fi));
        if(id==='space')t.records.forEach((r,i)=>out.rows.push({label:r.name,value:v.at[i]}));
      }else out.notes.push('当前实例无可对齐的状态行。');
    }
    return out;
  }
  async function render(reveal=true){
    const token=++revision;if(!id||sheetsOpen)return;
    const data=await reading();if(token!==revision||sheetsOpen)return;current=data;
    const layer=id==='grid'?0:network.byId.get(id)?.layer;
    host.replaceChildren();add(host,'small','L'+layer+'　'+tierNames[layer]+'　/　'+batch);add(host,'h2',data.label);
    const kind=network.byId.get(id)?.kind;
    const summarize=['device','station'].includes(kind)&&data.axes.length>0;
    if(summarize){
      const top=data.axes.slice(0,2).map(a=>(a.description||a.label)+' '+display(a.value));
      add(host,'p',top.join('　·　'));
    }else for(const note of data.notes)add(host,'p',note);
    if(['fields','entity','time','space','both','state-api'].includes(kind))fieldPicker(host,stateRef());
    const rows=data.type?[]:detailRows(data,kind);
    if(rows.length){
      const section=add(host,'details');section.open=!summarize;
      add(section,'summary',layer===4?'接口输入与输出':'数据明细 · '+rows.length);
      if(summarize)for(const note of data.notes)add(section,'p',note);
      fieldTable(section,rows);
    }
    if(data.type)typeDirectory(host,data);
    const entity=network.byId.get(id)?.e;
    if(entity){
      const paths=[['field/'+entity.key,'查看字段'],['metric/'+entity.key,'查看实体指标']];
      if(kind==='station')paths.push(['dynamic/'+entity.key,'查看联合动态']);
      if(!['station','device'].includes(kind))paths.unshift([entity.key,'返回实体']);
      if(kind==='device'){
        for(const ref of source.refs(entity,['dynamic']))paths.push(['module/'+ref.ti+'/'+ref.ri,source.tables[ref.ti].label]);
      }
      const nav=add(host,'nav');nav.setAttribute('aria-label','关联节点');
      for(const [key,title] of paths)if(key!==id&&network.byId.has(key))btn(nav,title,()=>selectNode(key));
      if(kind==='device'||kind==='station'){
        const local=kind==='station';
        const peers=local?source.byStation.get(entity.id):source.entities.filter(e=>e.family===entity.family);
        if(peers?.length>(local?0:1)){
          const title=local?'关联设备':'同类设备';
          const group=add(host,'details');
          add(group,'summary',title+' · '+peers.length);
          const list=add(group,'select');list.setAttribute('aria-label','定位'+title);
          if(local)list.add(new Option('选择设备',''));
          for(const peer of peers)list.add(new Option(deviceName(peer),peer.key));
          list.value=local?'':entity.key;list.onchange=()=>{if(list.value){stop();selectNode(list.value)}};
        }
      }
    }
    if(layer===4){
      const directory=add(host,'details');add(directory,'summary','查阅业务接口目录');
      directory.ontoggle=()=>{if(directory.open&&directory.childElementCount===1)rpcDirectory(directory)};
    }
    if(kind==='fields')registeredFields(host);
    if(!data.type&&!data.notes.length&&!data.axes.length&&!data.rows.length)add(host,'p','当前导出没有对应数据。');
    notify(id,data.label,reveal);refresh();
  }
  function typeDirectory(parent,data){
    const n=data.type;
    function directory(label,rows){
      if(!rows.length)return;
      const section=add(parent,'details'),heading=add(section,'summary',label+' · '+rows.length);
      const axis=data.axes.findIndex(a=>a.label===label+' · 字段数');
      if(axis>=0)heading.dataset.axis=axis;
      section.ontoggle=()=>{if(section.open&&section.childElementCount===1)fieldTable(section,rows)};
    }
    for(const group of data.groups)directory(group.label,group.rows);
    for(const entry of n.archive){
      const rows=[];
      for(const c of entry.components||[])for(const [label,value] of c.parameters||[])rows.push({owner:c.name,label,value});
      for(const [label,value] of [...entry.static_parameters||[],...entry.state_samples||[]])rows.push({label,value});
      directory((entry.element_id||entry.name)+' · '+entry.source,rows);
    }
    if(n.exports.length){const links=add(parent,'details');add(links,'summary','定位本批对象 · '+n.exports.length);
      for(const e of n.exports)btn(links,deviceName(e),()=>selectNode(e.key));}
  }
  const resources=new Map([['/api/bos/space',Promise.resolve(space)],['/api/bos/wave-catalogs/modeling-catalog',Promise.resolve(model)]]);
  function jsonResource(url){
    if(!resources.has(url))resources.set(url,request(url).then(r=>r.json()).catch(e=>{resources.delete(url);throw e}));
    return resources.get(url);
  }
  async function rpcDirectory(parent){
    const section=add(parent,'section');section.textContent='读取协议目录…';
    try{
      const cat=await jsonResource('/api/bos/wave-catalogs/modeling-catalog');
      if(!section.isConnected)return;section.replaceChildren();
      const rows=cat.protocolRows||[];
      const label=add(section,'label','查找接口 '),search=add(label,'input');search.type='search';search.placeholder='名称或业务';
      const list=add(section,'select');list.setAttribute('aria-label','业务接口');
      const output=add(section,'section');
      function show(){
        output.replaceChildren();const r=rows[+list.value];if(!list.options.length||!r)return;
        const name=r.service+'.'+r.name,contract=source.rpc.find(row=>row[0].endsWith('.'+name));
        add(output,'strong',r.note||name);add(output,'p',name+' · '+r.business);
        fieldTable(output,[{label:'输入消息',value:r.req},{label:'输入字段',value:contract?.[4]?.input?.join('、')||'见协议声明'},
          {label:'输出消息',value:r.resp},{label:'输出字段',value:contract?.[4]?.output?.join('、')||'见协议声明'},
          {label:'来源',value:r.source}]);
      }
      function filter(){
        const term=search.value.toLowerCase();list.replaceChildren();
        rows.forEach((r,i)=>{if((r.name+r.service+r.business+r.note).toLowerCase().includes(term))list.add(new Option(r.name+' · '+r.business,i))});show();
      }
      list.onchange=show;search.oninput=filter;filter();
    }catch(e){section.textContent=e.message}
  }
  function registeredFields(parent){
    const pane=add(parent,'details');add(pane,'summary','已录入字段与历史观测');
    const body=add(pane,'section');
    pane.ontoggle=async()=>{
      if(!pane.open||body.childElementCount)return;
      try{
        const db=await jsonResource('/api/bos/space');if(!body.isConnected)return;
        const norm=s=>s.replaceAll('_','').toLowerCase();
        const matches=db.fields.filter(f=>norm(f.device_type)===norm(device?.family||''));
        const select=add(body,'select');select.setAttribute('aria-label','已登记字段');
        for(const f of matches)select.add(new Option(f.label+' / '+f.json_path,f.key));
        const values=add(body,'div');
        async function show(){
          const key=select.value;values.replaceChildren();if(!key){add(values,'p','本类型无已登记字段。');return}
          const rows=await (await request('/api/bos/latest-observations?field_key='+encodeURIComponent(key))).json();
          if(!values.isConnected||key!==select.value)return;
          if(!rows.length)add(values,'p','该字段还没有已录入观测。');
          fieldTable(values,rows.map(r=>({label:[r.project,r.scene,r.snapshot,r.device,r.source].join(' / '),value:display(r.value)+' '+(r.unit||'')})));
        }
        select.onchange=()=>show().catch(fail);await show();
      }catch(e){body.textContent=e.message}
    };
  }
  function browse(ti=0,ri=0){
    stop();sheetsOpen=true;revision++;const version=++sourceRevision;host.replaceChildren();
    current=null;refresh();
    const t=source.tables[ti],s=source.data.sources.find(s=>s.id===t.source);
    add(host,'h2','源工作表');add(host,'p',(fromSql?'本机 SQLite · Excel 导出 / ':'')+(s?.file||t.source)+' / '+t.sheet);
    const sel=add(host,'select');sel.setAttribute('aria-label','源工作表');source.tables.forEach((v,i)=>sel.add(new Option(v.label+' / '+v.sheet,i)));sel.value=ti;sel.onchange=()=>browse(+sel.value);
    const rec=add(host,'select');rec.setAttribute('aria-label','源记录');t.records.forEach((r,i)=>rec.add(new Option(r.name+' · '+(i+1),i)));rec.value=ri;rec.onchange=()=>browse(ti,+rec.value);
    if(t.records.length)source.fieldRows({ti,ri},tick).then(rows=>{if(version===sourceRevision&&sheetsOpen)fieldTable(host,rows)}).catch(fail);else add(host,'p','只有表头，没有记录。');
    notify('sources','源工作表');
  }
  function fail(e){$('feedback').textContent=e.message}
  $('back-model').onclick=()=>parent.postMessage({type:'wave-return-model'},location.origin);
  $('sources').onclick=()=>browse();
  function overview(){
    const wasInspecting=Boolean(id)||sheetsOpen;
    stop();id=null;current=null;sheetsOpen=false;revision++;sourceRevision++;
    device=mainLoad;station=source.stations.find(s=>s.id===device?.props.stationId);member='';
    $('device').value=$('station').value='';$('feedback').textContent='';
    host.replaceChildren();add(host,'p','点选图上的节点查看详情。');notify('','',false);
    if(!wasInspecting)scene.reset();
    refresh();
  }
  $('station').onchange=()=>{stop();const site=source.stations.find(s=>s.id===$('station').value);if(site)selectNode(site.key);else overview()};
  $('device').onchange=()=>{stop();if($('device').value)selectNode($('device').value);else overview()};
  $('tick').onchange=()=>{stop();tick=Math.min(source.periods,Math.max(1,Math.floor(+$('tick').value)||1));$('tick').value=tick;if(sheetsOpen){const selects=host.querySelectorAll('select');browse(+selects[0].value,+selects[1].value||0)}else if(id)selectNode(id)};
  $('reset').onclick=overview;
  function escapeFocus(event){
    if(event.key==='Escape'&&(id||sheetsOpen)&&!event.defaultPrevented){
      event.preventDefault();overview();$('scene').focus({preventScroll:true});
    }
  }
  document.addEventListener('keydown',escapeFocus);
  parent.document.addEventListener('keydown',escapeFocus);
  window.addEventListener('pagehide',()=>parent.document.removeEventListener('keydown',escapeFocus),{once:true});
  $('theme').onclick=()=>parent.postMessage({type:'layer-theme-toggle'},location.origin);
  async function kes(){
    if(resumeKes&&timer!==null){clearTimeout(timer);timer=null;$('kes').textContent='继续 KES';return}
    if(resumeKes){$('kes').textContent='暂停 KES';resumeKes();return}
    if(timer!==null){stop();return}
    const epoch=++kesEpoch;timer=-1;$('kes').textContent='暂停 KES';
    const target=mainLoad;if(!target){stop();throw Error('本批次无可用 PQ 负荷')}
    const group=source.stations.find(s=>s.id===target.props.stationId);device=target;setStation(group,true);member='p';
    const result=await (await request('/api/bos/section-trials/run',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({task:'load_peak',policy:'kes',condition:'normal',start:tick,length:Math.min(24,source.periods-tick+1)})})).json();
    if(epoch!==kesEpoch)return;if(result.digest!==digest)throw Error('计算与当前导出批次不一致');
    const steps=result.events.flatMap(e=>e.rpcs.length?e.rpcs.map(r=>({id:r.method.endsWith('QueryDeviceOnDemand')?'identity-api':'state-api',label:r.method+' · '+r.effect})): [{id:e.action==='compute'?'both':'fields',label:e.effect}]);
    let i=0;
    function step(){if(epoch!==kesEpoch)return;const s=steps[i++];if(s){selectNode(s.id,chatRun==null);$('feedback').textContent='KES '+i+'/'+steps.length+'　'+s.label;timer=setTimeout(step,900)}
      else{const text='KES · '+result.reason+(result.result?'　负荷合计峰值 '+result.result.value+' · 时点 '+result.result.period:'');stop(text);$('feedback').textContent=text}}
    resumeKes=step;step();
  }
  $('kes').onclick=()=>kes().catch(e=>{stop();fail(e)});
  window.addEventListener('message',e=>{
    if(e.source!==parent||e.origin!==location.origin)return;
    const m=e.data||{};
    if(m.type==='locate-export-node'&&network.byId.has(m.id))selectNode(m.id);
    if(m.type==='layer-mode')setMode(m.mode==='stack'?'stack':'wave');
    if(m.type==='layer-run-kes'){
      if(!m.runId)return;
      if(timer!==null||resumeKes){parent.postMessage({type:'layer-kes-result',text:'已有断面 KES 正在演示。',runId:m.runId},location.origin);return}
      chatRun=m.runId;kes().catch(e=>{stop(e.message);fail(e)});
    }
    if(m.type==='layer-theme')setTheme(m.theme);
    if(m.type==='demo-state'){
      const hostRun=m.run;if(hostRun){const n=hostRun.events?.length||0;
        $('feedback').textContent='宿主教学回放 · 第 '+n+' 步　'+(hostRun.events?.at(-1)?.label||'等待推进');
        parent.postMessage({type:'demo-field-progress',id:hostRun.id,revision:hostRun.revision,count:Object.keys(hostRun.known||{}).length},location.origin);
      }
    }
    if(m.type==='locate-metric')selectNode(['space','time'].includes(m.target)?m.target:'both',false);
    if(m.type==='locate-field'&&typeof m.field==='string'){
      const [family,category,,key]=m.field.split('|'),role={State:'state',Para:'static',Dynamic:'dynamic',Ontology:'identity',Trading:'trading'}[category];
      const i=source.tables.findIndex(t=>t.source===role&&t.family.replaceAll('_','').toLowerCase()===family.replaceAll('_','').toLowerCase()&&t.fields.some(f=>f.key===key));if(i>=0)browse(i);
    }
  });
  setMode(mode);refresh();parent.postMessage({type:'wave-ready'},location.origin);
})().catch(e=>{document.querySelector('#feedback').textContent=e.message});
