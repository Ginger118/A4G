// Browse a record by its export key. Screenshot and teaching instances may only share a name.
(() => {
  let loading;
  function load(){
    if(!loading)loading=(async()=>{
      const embedded=document.getElementById('section-data');
      if(embedded)return new OceanData(JSON.parse(embedded.textContent));
      const r=await fetch('/api/bos/sections',{credentials:'same-origin'});
      if(!r.ok)throw Error('断面数据读取失败（'+r.status+'）');
      const snapshot=new OceanData(await r.json());
      snapshot.fromSql=r.headers.get('X-A4G-Section-Storage')==='sqlite';
      return snapshot;
    })().catch(error=>{loading=null;throw error});
    return loading;
  }
  window.loadWaveSnapshot=load;
  // The historical topology has site labels but no export keys. Resolve only
  // a unique label; within the workbook all children join by stationId.
  window.stationExportLinks=async(parent,name)=>{
    const panel=document.createElement('details');parent.append(panel);
    const title=document.createElement('summary');title.textContent='厂站与直属设备 · 本机断面';panel.append(title);
    try{
      const data=await load();if(!panel.isConnected)return;
      const stations=[],children=[];
      for(const t of data.tables.filter(t=>t.source==='identity')){
        const station=t.fields.findIndex(f=>f.key==='stationId');
        for(const row of t.records){
          const entry={key:t.family+'/'+row.id,label:t.label.replace(/表$/,'')+' · '+row.name};
          if(['power_station','sub_station'].includes(t.family)&&row.name===name)stations.push({...entry,id:row.id});
          if(station>=0)children.push({...entry,parent:row.values[station]});
        }
      }
      if(stations.length!==1){title.textContent+=' · 无唯一同名记录';return}
      const site=stations[0],owned=children.filter(e=>e.parent===site.id);
      title.textContent='同名厂站的断面 · '+owned.length+' 台直属设备';
      for(const entry of [site,...owned]){
        const b=document.createElement('button');b.textContent=entry.label;panel.append(b);
        b.onclick=()=>window.parent.postMessage({type:'wave-inspect-exports',key:entry.key},location.origin);
      }
    }catch{title.textContent='本机厂站断面暂不可读'}
  };
  // Prototype labels and exported primary keys belong to different catalogs.
  // Offer a cross-reference only for a unique same-family name. Join the workbooks by ID.
  window.deviceWorkbookRows=(host,root)=>{
    if(!root.deviceLabel)return;
    const box=document.createElement('details'),caption=document.createElement('summary');
    caption.textContent='查看同名设备的 Excel 原值';box.append(caption);host.append(box);
    box.addEventListener('toggle',async()=>{
      if(!box.open||box.dataset.loaded)return;
      box.dataset.loaded='true';
      const add=(parent,tag,text)=>{const el=document.createElement(tag);el.textContent=text;parent.append(el);return el};
      try{
        const data=await load();if(!box.isConnected)return;
        const norm=s=>s.replaceAll('_','').toLowerCase();
        const family=data.tables.filter(t=>norm(t.family)===norm(root.deviceType));
        const masters=family.filter(t=>t.source==='identity').flatMap(t=>t.records.filter(r=>r.name===root.deviceLabel));
        if(masters.length!==1){add(box,'p','该类型未找到唯一同名本体记录。');return}
        const master=masters[0];
        const batch=data.fromSql?'本机 SQLite':data.data.dataMode==='demo'?'教学样本':'断面文件';
        caption.textContent=batch+' · '+master.name+(data.data.dataMode==='demo'?' 的示例值':' 的 Excel 原值');
        for(const t of family.filter(t=>['static','dynamic'].includes(t.source))){
          for(const r of t.records.filter(r=>r.id===master.id)){
            const section=add(box,'details',''),source=data.data.sources.find(s=>s.id===t.source);
            add(section,'summary',t.label+' · '+source.file+' · 第 '+r.row+' 行');
            const list=add(section,'table','');list.className='component-values';
            for(const [i,f] of t.fields.entries()){
              const line=list.insertRow();add(line,'th',f.key);add(line,'td',r.values[i]??'空白');
            }
          }
        }
        const button=add(box,'button','查看该设备全部断面');
        button.onclick=()=>{
          if(window.originalSnapshot){
            window.dispatchEvent(new CustomEvent('original-source-row',{detail:{table:family.find(t=>t.source==='identity').table,id:master.id}}));
          }else window.parent.postMessage({type:'wave-inspect-exports',key:family[0].family+'/'+master.id},location.origin);
        };
      }catch(error){caption.textContent='读取断面失败 · 再次展开可重试';delete box.dataset.loaded}
    });
  };
  window.waveExportPanel=async(parent,node,family,onAxes)=>{
    const doc=parent.ownerDocument;
    if(!doc.querySelector('link[data-node-exports]')){
      const style=doc.createElement('link');style.rel='stylesheet';style.dataset.nodeExports='';
      style.href=new URL('node-exports.css',document.baseURI).href;doc.head.append(style);
    }
    const box=document.createElement('section');box.className='node-exports';parent.append(box);
    const add=(tag,text,to=box)=>{const el=document.createElement(tag);el.textContent=text;to.append(el);return el};
    const select=(label)=>{const wrap=add('label',label+' '),el=add('select','',wrap);el.setAttribute('aria-label',label);return el};
    add('strong','同类设备导出记录');
    try{
      const data=await load();if(!box.isConnected)return;
      const norm=s=>s.replaceAll('_','').toLowerCase();
      const tables=data.tables.map((t,i)=>[t,i]).filter(([t])=>norm(t.family)===norm(family));
      if(!tables.length){add('p','本批导出没有该设备类型的工作表。');return}
      const table=select('工作表'),row=select('导出记录');
      for(const [t,i] of tables)table.add(new Option(t.label,i));
      const preferred=node.config||node.id.startsWith('config:')?'dynamic':node.id.startsWith('base:')?'static':'state';
      table.value=String((tables.find(([t])=>t.source===preferred)||tables[0])[1]);
      const timeLabel=add('label','观测时点 '),time=add('input','',timeLabel);time.type='number';time.min=1;time.value=1;
      const mode=add('button','在节点上查看断面雷达');mode.type='button';
      const output=add('div','');let version=0,plot=node.id.startsWith('model:')&&!node.deviceLabel,axes=[];
      mode.textContent=plot?'返回节点雷达':'在节点上查看断面雷达';
      mode.onclick=()=>{plot=!plot;onAxes(plot?axes:null);mode.textContent=plot?'返回节点雷达':'在节点上查看断面雷达'};
      let lastId=node.deviceLabel;
      function records(){
        const t=data.tables[+table.value];row.replaceChildren();
        t.records.forEach((r,i)=>row.add(new Option(r.name+' · 第 '+(i+1)+' 条',i)));
        const i=t.records.findIndex(r=>r.id===lastId);
        if(i>=0)row.value=String(i);
        else if(node.deviceLabel){
          const named=t.records.map((r,i)=>r.name===node.deviceLabel?i:-1).filter(i=>i>=0);
          if(named.length===1)row.value=String(named[0]);
        }
        timeLabel.hidden=!t.periods;time.max=t.periods||1;render();
      }
      async function render(){
        const seq=++version,ti=Number(table.value),ri=Number(row.value),t=data.tables[ti],record=t.records[ri];
        const tick=Math.max(1,Math.min(t.periods||1,Math.floor(+time.value)||1));time.value=tick;
        output.replaceChildren();mode.disabled=true;
        if(!record){add('p','该工作表只有表头。',output);if(plot)onAxes(null);return}
        lastId=record.id;
        try{
          const fields=data.fields(ti,ri),values=await Promise.all(fields.map(fi=>data.at({ti,ri,fi},tick)));
          if(seq!==version||!box.isConnected)return;
          const source=data.data.sources.find(s=>s.id===t.source);
          add('small',(data.data.dataMode==='demo'?'教学样本 · ':'导出记录 · ')+(source?.file||t.source)+' / '+t.sheet+' / '+record.name+(node.deviceLabel&&record.id!==node.deviceLabel?'（同类记录浏览）':'')+(t.periods?' / 时点 '+tick:''),output);
          const grid=add('dl','',output);
          const pIndex=fields.findIndex(fi=>['p','bus1P'].includes(t.fields[fi].key));
          if(pIndex>=0){const reading=add('b',t.fields[fields[pIndex]].key+' = '+(values[pIndex]??'空白'),output);output.insertBefore(reading,grid)}
          fields.forEach((fi,j)=>{add('dt',t.fields[fi].key,grid);add('dd',values[j]??'空白',grid)});
          const rank=fi=>{const i=['p','q','v','theta','bus1P','bus1Q','bus1V','bus1Theta'].indexOf(t.fields[fi].key);return i<0?99:i};
          const candidates=fields.filter((fi,j)=>Number.isFinite(values[j])&&!/(^id$|_id$)/.test(t.fields[fi].column||'')).sort((a,b)=>rank(a)-rank(b)).slice(0,6);
          const next=await Promise.all(candidates.map(async fi=>{
            const peers=await Promise.all(t.records.map((_,ri)=>data.at({ti,ri,fi},tick)));
            const max=Math.max(0,...peers.filter(Number.isFinite).map(Math.abs)),v=values[fields.indexOf(fi)];
            return {label:t.fields[fi].key,text:String(v),r:max?Math.abs(v)/max:0,items:[record.name+' · '+t.fields[fi].key+' = '+v,'同表同字段最大绝对值 '+max,t.sheet+(t.periods?' · 时点 '+tick:'')]};
          }));
          if(seq!==version||!box.isConnected)return;
          axes=next;mode.disabled=axes.length<2;
          if(plot)onAxes(mode.disabled?null:axes);
        }catch(e){if(seq===version&&box.isConnected){output.textContent=e.message;if(plot)onAxes(null)}}
      }
      table.onchange=records;row.onchange=time.onchange=render;records();
    }catch(error){add('p',error.message)}
  };
})();
