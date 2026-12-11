'use strict';
(async function(){
  const $=id=>document.getElementById(id),params=new URLSearchParams(location.search);
  if(parent===window){location.replace('/?view=unified&model='+(location.hash==='#topology'?'stack':'wave'));return}
  const host=window.frameElement.closest('.immersive')?.querySelector('[data-wave-details]');
  if(!host)throw Error('需要从执行工作台打开');
  const add=(p,t,s)=>{const e=p.ownerDocument.createElement(t);if(s!=null)e.textContent=s;p.append(e);return e};
  const btn=(p,label,fn)=>{const b=add(p,'button',label);b.type='button';b.onclick=fn;return b};
  function notify(id,name,reveal=true){host.dispatchEvent(new CustomEvent('wave-node-selected',{detail:{id,name,reveal}}))}
  async function request(url,opts){
    const r=await fetch(url,opts);
    if(!r.ok){
      const error=await r.json().catch(()=>null);
      throw Error(typeof error?.detail==='string'?error.detail:'读取失败 HTTP '+r.status);
    }
    return r;
  }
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
  const initial=source.entities.find(e=>e.family==='syn'&&e.name==='syn1')||mainLoad||source.entities[0];
  let station=network.owners.get(initial?.key)?.[0];
  let device=initial,mode=params.get('model')==='stack'?'stack':'wave',tick=1,id=null,member='',revision=0,current=null,sheetsOpen=false;
  let sourceRevision=0,running=null,inspectedSheet=null,lastScope=null,peakReading=null;
  const peakKey='result/load-peak';
  const peakNode={id:peakKey,label:'负荷合计峰值',kind:'peak',layer:7};
  network.byId.set(peakKey,peakNode);
  const goalNode={id:'result/goal',layer:7,kind:'goal',label:'断面目标'};
  network.byId.set(goalNode.id,goalNode);
  let goalReading=null;
  const comparisons=new Map();
  function renderPeers(node){
    const panel=$('peers');panel.replaceChildren();panel.hidden=true;
    const choices=byFamily.get(node?.e?.family);
    if(running||mode!=='wave'||!choices||choices.length<2)return;
    panel.hidden=false;
    const family=node.e.family;
    const slots=comparisons.get(family)||[];
    comparisons.set(family,slots);
    function target(key){
      if(node.kind==='module'||node.kind==='record'){
        const e=network.byId.get(key).e;
        const match=source.refs(e,[source.tables[node.ref.ti].source]).find(r=>r.ti===node.ref.ti);
        if(match)return node.kind+'/'+match.ti+'/'+match.ri;
      }
      return key;
    }
    function picker(key,label,onchange){
      const line=add(panel,'label',label+' '),select=add(line,'select');
      select.setAttribute('aria-label',label);
      for(const item of choices)select.add(new Option(item.e.name,item.id));
      select.value=key;select.onchange=()=>onchange(select.value);
      return line;
    }
    function activate(key){
      const slot=slots.indexOf(key);
      if(slot!==-1)slots[slot]=node.e.key;
      selectNode(target(key));
    }
    picker(node.e.key,'当前实例',activate);
    slots.forEach((key,i)=>{
      const line=picker(key,'对照 '+(i+1),next=>{const other=slots.indexOf(next);if(next!==node.e.key){if(other!==-1)slots[other]=key;slots[i]=next}refresh()});
      const peer=network.byId.get(target(key));
      const ref=peer.ref||source.refs(peer.e,['state','system'])[0];
      if(ref){
        const summary=add(line,'small');
        source.recordReading(ref,tick).then(data=>{
          if(!summary.isConnected)return;
          const a=data.axes.find(a=>a.label.trim()==='T_J')||data.axes[0];
          if(a)summary.textContent=a.label.trim()+' '+display(a.value);
        }).catch(()=>{summary.textContent='读数不可用'});
      }
      btn(line,'展开',()=>activate(slots[i]));
      btn(line,'移除',()=>{slots.splice(i,1);refresh()});
    });
    const next=choices.find(n=>n.id!==node.e.key&&!slots.includes(n.id));
    if(next)btn(panel,'＋ 创建同类实体',()=>{slots.push(next.id);refresh()});
  }
  const scene=new LayerScene(next=>{stop();selectNode(next)},s=>chooseStation(s),i=>{
    const row=host.querySelector('[data-axis="'+i+'"]');if(row){notify(sheetsOpen?'sources':id,sheetsOpen?'源工作表':current?.label);const section=row.closest('details');if(section)section.open=true;row.focus();row.scrollIntoView({block:'nearest'})}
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
  const byFamily=new Map();
  for(const n of network.nodes.filter(n=>n.kind==='device').sort((a,b)=>a.label.localeCompare(b.label,'zh-CN',{numeric:true}))){
    if(!byFamily.has(n.family))byFamily.set(n.family,[]);
    byFamily.get(n.family).push(n);
  }
  for(const group of byFamily.values()){
    const options=add($('device'),'optgroup');
    options.label=source.tables[group[0].e.ti].label.replace(/表$/,'')+' · '+group.length;
    for(const n of group)options.append(new Option(n.label,n.id));
  }
  const typesGroup=add($('device'),'optgroup');typesGroup.label='类型定义';
  for(const n of network.nodes.filter(n=>n.kind==='type'))typesGroup.append(new Option(n.label,n.id));
  setStation(station,true);
  $('tick').max=source.periods;
  const batch=source.data.dataMode==='demo'?'教学导出':'本机导出';
  const types=network.nodes.filter(n=>n.kind==='type').length;
  $('batch').textContent='全网 · '+source.stations.length+' 个厂站 · '+source.entities.length+' 个导出对象 · '+types+' 个类型 · '+source.tables.length+' 张表';
  const stateRef=()=>source.refs(device,['state','system'])[0];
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
    const preview=sheetsOpen&&!running?inspectedSheet:null;
    const nodeId=preview?preview.node?.id:id;
    const detail=network.byId.get(nodeId);
    const context=preview?preview.node?.e:device;
    const site=preview?network.owners.get(context?.key)?.[0]||((context&&source.stations.includes(context))?context:null):station;
    const projection=mode==='stack'?network.branch(context,site):network.overview(context);
    const focus=detail;
    const nodes=[...projection.nodes];
    if(focus&&!projection.ids.has(focus.id))nodes.push(focus);
    if(running?.sourceId){
      const input=network.byId.get(running.sourceId);
      if(input&&!nodes.includes(input))nodes.push(input);
    }
    if(mode==='wave')for(const key of comparisons.get(context?.family)||[]){
      const peer=network.byId.get(key);if(peer&&!nodes.includes(peer))nodes.push(peer);
    }
    if(peakReading&&!nodes.includes(peakNode))nodes.push(peakNode);
    const edges=peakReading?[...projection.edges,['space',peakKey],['time',peakKey]]:projection.edges;
    const goalEdges=running?.sourceId&&id===goalNode.id?
      [...edges,[running.sourceId,running.role+'-api'],[running.role+'-api',goalNode.id]]:edges;
    return {nodes,edges:goalEdges,stations:source.stations,lines:source.lines,station:site,
      chain:mode==='stack',selected:focus?.id||nodeId,axes:preview?preview.axes:current?.axes};
  }
  function refresh(){
    $('reset').textContent=id||sheetsOpen?'返回全景':'视角复位';
    renderPeers(network.byId.get(id));
    $('gesture').textContent=mode==='stack'?'拖动旋转 · Shift 拖动平移 · 滚轮缩放':'拖动浏览 · 滚动换层 · 捏合缩放';
    scene.set(graph());
  }
  function send(type,props={}){
    parent.postMessage({type,...props},location.origin);
  }
  function stop(message='已停止本次断面 KES。'){
    if(!running)return;
    running.controller.abort();
    if(running.task==='load_peak'&&id===peakKey){peakReading=null;id=running.prior===peakKey?null:running.prior;current=null}
    send('layer-kes-result',{runId:running.id,text:message});
    running=null;$('kes').textContent='运行断面 KES';
    $('feedback').textContent=message;
  }
  function chooseStation(site){
    stop();if(!site){overview(true);return}
    const owned=source.byStation.get(site.id)||[];
    const local=owned.filter(e=>e.props.stationId===site.id);
    if(!local.includes(device))device=local.find(e=>e.family==='syn')||local[0]||site;
    setStation(site,true);member='';clearStaleReceipt(device);
    if(mode==='stack'){
      id=null;current=null;sheetsOpen=false;revision++;refresh();
      host.replaceChildren();add(host,'h2',site.name+' · '+deviceName(device));
      add(host,'p','从 L0 网架沿连线查看该实体，点击节点可展开本层读数。');
      notify(site.key,site.name);
    }else selectNode(site.key);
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
    if(n?.kind==='type'||(n?.kind==='record'&&!n.e)){
      device=null;station=null;member='';$('device').value=n.kind==='type'?next:'';$('station').value='';
    }
    else if(n?.e){$('device').value=source.stations.includes(n.e)?'':n.e.key}
    clearStaleReceipt(device);
    const physical=$('goal-task').querySelector('[value=output_ratio]');
    physical.disabled=device?.family!=='syn';
    if(physical.disabled&&$('goal-task').value==='output_ratio')$('goal-task').value='goal';
    id=next;current=null;refresh();return render(reveal).catch(fail);
  }
  function setMode(next){
    mode=next;document.documentElement.dataset.model=mode;
    for(const button of document.querySelectorAll('[data-mode]'))button.setAttribute('aria-pressed',String(button.dataset.mode===mode));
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
      add(tr,'th',[...owner,...desc,a.label].join(' · '));add(tr,'td',display(a.value)+(a.value!=null&&a.unit?a.unit:''));
      if(a.note||a.sheet||a.axis!=null){
        const origin=a.origins?.join('、') || (a.sheet?a.sheet+' · 行 '+a.sourceRow:'');
        const c=add(tr,'td',[a.note,origin].filter(Boolean).join(' · '));c.title=[a.table,a.column].filter(Boolean).join('.');
        if(a.inspectTick!=null&&a.ref)btn(c,'核对原值',()=>browse(a.ref.ti,a.ref.ri,a.inspectTick));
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
    if(id===goalNode.id&&goalReading)return goalReading;
    if(id===peakKey&&peakReading)return peakReading;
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
      const e=n.exports.find(value=>!value.unmatched);
      if(e){
        const {axes}=await source.staticRows(e,tick);
        out.axes=axes;out.rows=axes;
        out.notes.push('雷达显示本批 '+e.name+' 的实际读数。其余实例可从下方列表定位。');
      }
    }else if(kind==='module'||kind==='record'){
      Object.assign(out,await source.recordReading(n.ref,tick));
      const t=source.tables[n.ref.ti],row=t.records[n.ref.ri],file=source.data.sources.find(s=>s.id===t.source)?.file;
      out.notes.push([file,t.sheet,row.name,t.periods?'时点 '+tick:'第 '+row.row+' 行'].filter(Boolean).join(' / '));
    }else if(kind==='station'||kind==='device'){
      Object.assign(out,await source.staticRows(n.e,tick));
      if(n.e.unmatched){
        out.notes.push('此条记录只有运行数据，厂站归属待核。点「查看字段」可读本时点的状态原值。');
      }else out.notes.push('雷达取本体及静态表中的固有数值。表内空白保留，每根轴按本表同字段最大绝对值定标。');
    }else if(kind==='dynamic'){
      const owned=(source.byStation.get(station.id)||[]).filter(e=>e.props.stationId===station.id);
      Object.assign(out,await source.dynamic(station,owned,tick));
      out.notes.push('每个厂站、直属设备和已匹配的模块各占一轴。设备按 stationId 归属，模块按设备主键挂载。模块仅有固定配置时以空心点标记。');
    }else if(n?.layer===4){
      const method=n.method;
      const contract=source.rpc.find(row=>row[0]===method||row[0].endsWith('.'+method));
      out.notes.push('协议声明 '+(contract?.[0]||method)+' · 本机导出适配');
      for(const [direction,title] of [['input','协议输入'],['output','协议输出']]){
        out.rows.push({label:title,value:contract?.[4]?.[direction]?.join('、')||'当前字典未提供'});
      }
      const refs=source.refs(device,[n.role]);
      if(!refs.length)out.notes.push(device?'本批该实体在此类表中没有对应行。':'选择本批实体后可查看此接口对应的源行。');
      for(const read of refs){
        const t=source.tables[read.ti],file=source.data.sources.find(s=>s.id===t.source)?.file;
        const part=await source.recordReading(read,tick);
        out.notes.push([file,t.sheet,t.periods?'时点 '+tick:null].filter(Boolean).join(' / '));
        out.rows.push(...part.rows);
        // Include every installed module when a single RPC reads multiple model worksheets.
        const limit=refs.length>1?Math.max(1,Math.floor(7/refs.length)):7;
        const axes=part.axes.slice(0,limit);
        if(n.role==='dynamic'){
          const key=part.axes.find(a=>['T_J','{K_P}','{K_0}'].includes(a.label.trim()));
          if(key&&!axes.includes(key))axes[0]=key;
        }
        for(const a of axes)out.axes.push(refs.length===1?a:{...a,field:a.label,label:t.label+' · '+a.label});
      }
    }else if(kind==='fields'){
      out.rows=(await Promise.all(source.refs(device,['identity','static','state','system','trading','dynamic']).map(r=>source.fieldRows(r,tick)))).flat();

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
        Object.assign(out,await source.limitReading(ref,tick,id));
        const v=await source.aggregate(ref,tick);
        const vals=id==='space'?v.space:id==='both'?v.both:v.time;
        out.rawStats=statsAxes(vals);
        if(id==='both')out.rawScope='逐时点取同表的'+(v.sum?'合计':'均值')+'，再统计时点 '+tick+'–'+v.end+'。';
        else out.rawScope=id==='space'?'时点 '+tick+' 的同表记录。':device.name+' · 时点 '+tick+'–'+v.end+'。';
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
    if(['fields','entity','time','space','both'].includes(kind))fieldPicker(host,stateRef());
    const rows=detailRows(data,kind);
    if(rows.length){
      const section=add(host,'details');section.open=!summarize;
      add(section,'summary',layer===4?'接口输入与输出':'数据明细 · '+rows.length);
      if(summarize)for(const note of data.notes)add(section,'p',note);
      fieldTable(section,rows);
    }
    if(data.rawStats){
      const section=add(host,'details');add(section,'summary','原字段统计 · '+member);
      add(section,'p',data.rawScope);fieldTable(section,data.rawStats);
    }
    if(data.type)typeDirectory(host,data);
    const entity=network.byId.get(id)?.e;
    if(entity){
      const paths=[['field/'+entity.key,'查看字段'],['metric/'+entity.key,'查看实体指标']];
      if(kind==='station')paths.push(['dynamic/'+entity.key,'查看联合动态']);
      if(!['station','device'].includes(kind))paths.unshift([entity.key,'返回实体']);
      if(kind==='device'||kind==='station'){
        for(const ref of source.refs(entity,['identity','static','state','system','trading'])){
          const t=source.tables[ref.ti];paths.push(['record/'+ref.ti+'/'+ref.ri,t.label]);
        }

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
  function browse(ti=0,ri=0,at=tick){
    sheetsOpen=true;inspectedSheet={ti,ri,at,node:network.byId.get('record/'+ti+'/'+ri),axes:null};
    if(!(peakReading&&at===peakReading.period))clearStaleReceipt(inspectedSheet.node?.e);revision++;const version=++sourceRevision;host.replaceChildren();
    refresh();
    const t=source.tables[ti],s=source.data.sources.find(s=>s.id===t.source);
    add(host,'h2','源工作表');add(host,'p',(fromSql?'本机 SQLite · Excel 导出 / ':'')+(s?.file||t.source)+' / '+t.sheet+(t.periods?' / 时点 '+at:''));
    const sel=add(host,'select');sel.setAttribute('aria-label','源工作表');source.tables.forEach((v,i)=>sel.add(new Option(v.label+' / '+v.sheet,i)));sel.value=ti;sel.onchange=()=>browse(+sel.value);
    const rec=add(host,'select');rec.setAttribute('aria-label','源记录');t.records.forEach((r,i)=>rec.add(new Option(r.name+' · '+(i+1),i)));rec.value=ri;rec.onchange=()=>browse(ti,+rec.value,at);
    if(t.records.length)btn(host,'在图中定位这条记录',()=>{stop();tick=at;$('tick').value=tick;selectNode('record/'+ti+'/'+ri)});
    if(t.records.length){
      source.recordReading({ti,ri},at).then(data=>{
        if(version!==sourceRevision||!sheetsOpen)return;
        inspectedSheet.axes=data.axes;
        fieldTable(host,detailRows(data,'record'));refresh();
      }).catch(fail);
    }else add(host,'p','只有表头，没有记录。');
    notify('sources','源工作表');
  }
  function fail(e){$('feedback').textContent=e.message}
  for(const b of document.querySelectorAll('[data-mode]'))b.onclick=()=>send('layer-select-mode',{mode:b.dataset.mode});
  $('sources').onclick=()=>{
    const focus=network.byId.get(id),ref=focus?.ref||source.refs(device,['identity','state'])[0];
    browse(ref?.ti||0,ref?.ri||0);
  };
  function overview(clear=false){
    const wasInspecting=Boolean(id)||sheetsOpen;
    stop();if(clear){device=null;station=null;member='';clearStaleReceipt(null)}
    id=null;current=null;sheetsOpen=false;revision++;sourceRevision++;
    setStation(station,true);$('feedback').textContent='';
    host.replaceChildren();add(host,'p','点选图上的节点查看详情。');notify('','',false);
    if(!wasInspecting)scene.reset();
    refresh();
  }
  $('station').onchange=()=>chooseStation(source.stations.find(s=>s.id===$('station').value));
  $('device').onchange=()=>{stop();if($('device').value)selectNode($('device').value);else overview(true)};
  $('tick').onchange=()=>{stop();tick=Math.min(source.periods,Math.max(1,Math.floor(+$('tick').value)||1));$('tick').value=tick;clearStaleReceipt(device);if(sheetsOpen){browse(inspectedSheet.ti,inspectedSheet.ri)}else if(id)selectNode(id)};
  $('reset').onclick=()=>overview();
  $('scene').addEventListener('click',event=>{
    if(id&&!running&&!scene.suppressClick&&!event.target.closest('[data-node],[data-grid],[data-radar],[role=button]'))overview();
  });
  function escapeFocus(event){
    if(event.key==='Escape'&&(id||sheetsOpen)&&!event.defaultPrevented){
      event.preventDefault();overview();$('scene').focus({preventScroll:true});
    }
  }
  document.addEventListener('keydown',escapeFocus);
  parent.document.addEventListener('keydown',escapeFocus);
  window.addEventListener('pagehide',()=>parent.document.removeEventListener('keydown',escapeFocus),{once:true});
  $('theme').onclick=()=>parent.postMessage({type:'layer-theme-toggle'},location.origin);
  const percent=n=>Number.isFinite(n)?Number(n.toFixed(2))+'%':'待核';
  function eventMessage(run,text){
    if(running!==run)return;
    $('feedback').textContent=text;
    send('layer-kes-event',{runId:run.id,text});
  }
  function clearStaleReceipt(context,force=false){
    if(!lastScope||running||(!force&&lastScope.entity===context?.key&&lastScope.tick===tick))return;
    lastScope=null;peakReading=null;goalReading=null;if(id===peakKey||id===goalNode.id){id=null;current=null}
    resetLedger('已取得字段');
    $('score-note').textContent='运行断面 KES 后可查看本次采集的原值和出处。';$('feedback').textContent='';
  }
  function resetLedger(name){
    $('known-list').replaceChildren();$('known-count').textContent='K = 0';
    $('score-title').textContent=name;$('score-note').textContent='等待读取本机断面。';
  }
  function sourcePoint(output){
    const point=document.querySelector('[data-node="record/'+output.ti+'/'+output.ri+'"] .pin');
    const radar=document.querySelector('[data-radar="'+(running?.task==='load_peak'?peakKey:'record/'+output.ti+'/'+output.ri)+'"] .radar-face');
    const index=current?.axes?.findIndex(a=>a.ref?.ti===output.ti&&a.ref?.ri===output.ri&&a.ref?.fi===output.fi);
    const axis=radar&&index>=0?radar.parentNode.querySelector('[data-axis-index="'+index+'"] .reading'):null;
    const rect=(axis||radar||point)?.getBoundingClientRect(),sceneRect=$('scene').getBoundingClientRect();
    if(rect?.width){
      return {x:Math.max(sceneRect.left+8,Math.min(sceneRect.right-8,(rect.left+rect.right)/2)),
        y:Math.max(sceneRect.top+8,Math.min(sceneRect.bottom-8,(rect.top+rect.bottom)/2))};
    }
    const pos=scene.edgeLocations?.get('record/'+output.ti+'/'+output.ri);
    if(pos){
      const projected=new DOMPoint(...pos).matrixTransform($('scene').getScreenCTM());
      return {x:Math.max(sceneRect.left+8,Math.min(sceneRect.right-8,projected.x)),
        y:Math.max(sceneRect.top+8,Math.min(sceneRect.bottom-8,projected.y))};
    }
    return {x:sceneRect.left+sceneRect.width/2,y:sceneRect.top+sceneRect.height/2};
  }
  function flyReading(run,output,index=0){
    return new Promise(resolve=>{
      const {signal}=run.controller;
      if(signal.aborted){resolve(false);return}
      const arrived=()=>{
        signal.removeEventListener('abort',cancel);
        if(signal.aborted){resolve(false);return}
        const row=add($('known-list'),'li');
        row.dataset.fieldKey=output.key;
        add(row,'strong',output.label+' = '+display(output.value));
        add(row,'div',[output.source,output.sheet,'行 '+output.row,output.tick!=null?'时点 '+output.tick:null].filter(Boolean).join(' / '));
        btn(row,'源行',()=>{$('ledger').open=false;browse(output.ti,output.ri,output.tick??tick)});
        const reached=$('known-list').childElementCount;
        $('known-count').textContent='K = '+reached+(run.task==='load_peak'?'':' · '+percent(output.scoreAfter));
        resolve(true);
      };
      let cancelFlight;
      function cancel(){cancelFlight?.();resolve(false)}
      signal.addEventListener('abort',cancel,{once:true});
      if(matchMedia('(prefers-reduced-motion: reduce)').matches){arrived();return}
      const value=display(output.value);
      cancelFlight=launchKnownField({key:output.key,label:output.label+' = '+(value.length>18?value.slice(0,16)+'…':value),
        index,origin:sourcePoint(output),counter:$('known-count'),arrive:arrived});
    });
  }
  async function postTrial(path,body,run){
    const result=await request('/api/bos/section-trials/'+path,{method:'POST',
      headers:{'Content-Type':'application/json'},signal:run.controller.signal,body:JSON.stringify(body)}).then(r=>r.json());
    if(result.digest!==digest)throw Error('计算与页面的导出批次不一致，请刷新');
    return result;
  }
  async function runGoal(run){
    if(!device||network.byId.get(id)?.kind==='type')throw Error('请先选择本批导出的一个具体实体');
    const selected=device.key,at=tick,physical=run.task==='output_ratio';
    const result=await postTrial('goal',{entity:selected,tick:at,threshold:60,metric:physical?'output_ratio':'coverage'},run);
    if(running!==run)return;
    resetLedger(result.name+' · 时点 '+at+' · '+result.goal);
    const formula=result.formula.replace(/[。]+$/,'')+'。';
    const breakdown=physical?'':result.axes.map(a=>a.label+' '+percent(100*a.weight)+'（'+a.fields.map(f=>f.label).join('、')+'）').join('；');
    $('score-note').textContent=formula+breakdown;
    eventMessage(run,result.name+' · 时点 '+at+' · 目标 '+result.goal+' ≥ '+percent(result.threshold)+'。'+formula);
    goalNode.label=result.goal;
    const observed=new Set();
    function updateGoal(){
      const axes=physical?[{label:'有功出力比',value:null,unit:'%',r:null}]:result.axes.map(a=>{
        const count=a.fields.filter(f=>observed.has(f.key)).length;
        const fraction=count/a.fields.length;
        return {label:a.label,value:Number((fraction*100).toFixed(2)),unit:'%',r:fraction};
      });
      goalReading={label:result.goal,notes:[formula],axes,rows:[]};
      id=goalNode.id;current=goalReading;refresh();
    }
    updateGoal();
    for(const event of result.events){
      if(running!==run)return;
      $('feedback').textContent=event.label+' · '+event.method+'（本机取数）';
      const readings=[];
      for(const output of event.outputs){
        if(running!==run)return;
        run.role=event.role;run.sourceId='record/'+output.ti+'/'+output.ri;refresh();
        if(!await flyReading(run,output))return;
        observed.add(output.key);updateGoal();
        // Reference the full source in the ledger; keep the event text compact.
        readings.push(output.label+' = '+display(output.value));
      }
      const missing=event.missing.map(f=>f.label).join('、');
      eventMessage(run,event.label+' · '+event.method+'（本机取数）　'+readings.join('，')+
        (missing?'　空白 '+missing:'')+'　K '+event.knownBefore+' → '+event.knownAfter+
        '，'+result.goal+' '+percent(event.before)+' → '+percent(event.after)+'。'+event.reason);
    }
    const evidence=physical?Object.entries(result.operands||{}).map(([key,r])=>
      key+' = '+display(r?.value)+(r?.unit?' '+r.unit:'')+(r?.sheet?'（'+r.sheet+' · 行 '+r.row+'）':'')).join('，'):
      result.axes.map(a=>a.label+' '+a.observed+'/'+a.fields.length+' × '+percent(100*a.weight)).join('，');
    const status=result.reached===true?'已达到':result.reached===false?'未达到':'待核';
    goalReading.notes.push(evidence,result.reason);
    if(physical){const a=goalReading.axes[0];a.value=result.score;a.r=result.score==null?null:Math.max(0,Math.min(1,result.score/100))}
    if(running===run&&!sheetsOpen)await render(false);
    return result.name+' · 时点 '+at+' · '+result.goal+' '+percent(result.score)+' / 目标 '+percent(result.threshold)+
      '（'+status+'）。'+formula+evidence+'。'+result.reason;
  }
  async function runLoadPeak(run){
    const at=tick,length=Math.min(24,source.periods-at+1);
    if(!mainLoad)throw Error('本批次无可用 PQ 负荷');
    resetLedger('全网 PQ 负荷 · 原值统计');
    $('score-note').textContent='全窗口逐时求峰；K 记录峰值时点已复核的负荷原值。';
    eventMessage(run,'全网 PQ 负荷 · 时点 '+at+'–'+(at+length-1)+' · 计算合计有功峰值');
    const result=await postTrial('run',{task:'load_peak',policy:'kes',condition:'normal',start:at,length},run);
    if(running!==run)return;
    for(const event of result.events){
      if(running!==run)return;
      const methods=event.rpcs.map(r=>r.method).join('、');
      eventMessage(run,[methods,event.effect].filter(Boolean).join(' · '));
    }
    if(!result.result)return '全网 PQ 负荷 · '+result.reason;
    const {period,value}=result.result,ref=source.field('pq_load_state','p');
    if(!ref)throw Error('当前工作簿缺少 PQ 负荷有功列');
    const t=source.tables[ref.ti],file=source.data.sources.find(s=>s.id===t.source)?.file;
    const rows=await Promise.all(t.records.map(async(record,ri)=>{
      const address={...ref,ri},v=await source.at(address,period);
      const row=record.series.find(entry=>entry[0]===address.fi)?.[1];
      return {ref:address,label:record.name+' · p',value:v,sheet:t.sheet,sourceRow:row,inspectTick:period};
    }));
    if(running!==run)return;
    const sum=rows.reduce((a,b)=>a+b.value,0);
    if(rows.some(r=>!Number.isFinite(r.value))||Math.abs(sum-value)>1e-8*Math.max(1,Math.abs(value))){
      throw Error('峰值时点的源行合计与计算结果未对齐');
    }
    const note='窗口 '+at+'–'+(at+length-1)+' 逐时合计 '+rows.length+' 条负荷的 p 后取最大值。';
    const scale=values=>{
      const max=Math.max(0,...values.map(r=>Math.abs(r.value)));
      return values.map(r=>({...r,max,r:max?Math.abs(r.value)/max:0}));
    };
    peakReading={label:peakNode.label,notes:[note,'峰值时点 '+period+' · '+t.sheet+' · 各轴沿用源字段量纲。'],
      axes:[],rows,period};
    id=peakKey;
    for(let first=0;first<rows.length;first+=4){
      if(running!==run)return;
      const part=rows.slice(first,first+4);
      peakReading.axes=scale(part);current=peakReading;refresh();
      // Let the result radar paint its four source axes before their values depart.
      await new Promise(resolve=>requestAnimationFrame(resolve));
      if(running!==run)return;
      await Promise.all(part.map((r,i)=>flyReading(run,{...r.ref,key:r.ref.ti+'/'+r.ref.ri+'/'+r.ref.fi+'/'+period,
        label:r.label,value:r.value,source:file,sheet:r.sheet,row:r.sourceRow,tick:period},i)));
    }
    if(running!==run)return;
    const total={label:'负荷合计峰值',value,note:'峰值时点 '+period};
    const largest=[...rows].sort((a,b)=>Math.abs(b.value)-Math.abs(a.value)).slice(0,5);
    peakReading.axes=scale([total,...largest]);current=peakReading;
    peakReading.notes.push('图上展示合计和绝对值最大的五项贡献。其余负荷可在明细与 K 清单中逐行核对。');
    if(!sheetsOpen)await render(false);
    refresh();
    return '全网 PQ 负荷 · '+result.reason+'　负荷合计峰值 '+value+' · 时点 '+period+
      '。'+note+'峰值时点复核 K = '+rows.length+'，源表 '+t.sheet+'。';
  }
  async function startKes(runId,task){
    if(running){
      if(running.id!==runId)send('layer-kes-result',{runId,text:'本图有正在执行的断面 KES。'});
      return;
    }
    task=['load_peak','output_ratio'].includes(task)?task:'goal';
    $('goal-task').value=task;
    if(sheetsOpen&&inspectedSheet?.node)await selectNode(inspectedSheet.node.id,false);
    sheetsOpen=false;id=null;current=null;revision++;refresh();
    const run={id:runId,task,prior:id,controller:new AbortController()};
    running=run;lastScope={entity:device?.key,tick};resetLedger('已取得字段');$('kes').textContent='停止 KES';$('feedback').textContent='正在读取本机断面…';
    try{
      const text=await (task==='load_peak'?runLoadPeak(run):runGoal(run));
      if(running===run){$('feedback').textContent=text;send('layer-kes-result',{runId,text})}
    }catch(error){
      if(running===run){fail(error);send('layer-kes-result',{runId,text:'断面 KES 未完成 · '+error.message})}
    }finally{
      if(running===run){running=null;$('kes').textContent='运行断面 KES';refresh()}
    }
  }
  $('kes').onclick=()=>{if(running)stop();else send('layer-request-kes',{task:$('goal-task').value})};
  $('goal-task').onchange=()=>{stop();clearStaleReceipt(device,true);send('layer-goal-task',{task:$('goal-task').value})};
  window.addEventListener('message',e=>{
    if(e.source!==parent||e.origin!==location.origin)return;
    const m=e.data||{};
    if(m.type==='locate-export-node'&&network.byId.has(m.id))selectNode(m.id);
    if(m.type==='layer-mode')setMode(m.mode==='stack'?'stack':'wave');
    if(m.type==='layer-run-kes'&&m.runId)void startKes(m.runId,m.task||$('goal-task').value);
    if(m.type==='layer-theme')setTheme(m.theme);
    // Explicit teaching guidance still needs an acknowledgement to advance its own player.
    if(m.type==='demo-state'&&m.run){
      send('demo-field-progress',{id:m.run.id,revision:m.run.revision,count:Object.keys(m.run.known||{}).length});
    }
    if(m.type==='locate-metric')selectNode(['space','time'].includes(m.target)?m.target:'both',false);
    if(m.type==='locate-field'&&typeof m.field==='string'){
      const [family,category,,key]=m.field.split('|'),role={State:'state',Para:'static',Dynamic:'dynamic',Ontology:'identity',Trading:'trading'}[category];
      const i=source.tables.findIndex(t=>t.source===role&&t.family.replaceAll('_','').toLowerCase()===family.replaceAll('_','').toLowerCase()&&t.fields.some(f=>f.key===key));if(i>=0)browse(i);
    }
  });
  $('goal-task').querySelector('[value=output_ratio]').disabled=device?.family!=='syn';
  setMode(mode);refresh();parent.postMessage({type:'wave-ready'},location.origin);
})().catch(e=>{document.querySelector('#feedback').textContent=e.message});
