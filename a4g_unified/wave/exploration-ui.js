'use strict';
function startWaveExploration(data,view){
 const session=new BOSExplorer.ExplorationSession(data,BOSCore.makeTree(data));
 const get=id=>document.getElementById(id);
 const goal=get('goal'),find=get('search-api'),advance=get('advance-api'),events=get('events');
 let presenting=false;
 const list=get('known-list'),deviceNames=new Map(data.devices.map(d=>[d.device_type,d.name]));
 function describe(id){
   const f=session.fields.get(id);
   return deviceNames.get(f.device_type)+' / '+f.category+' / '+f.json_path;
 }
 function appendKnown(id){view.acquired(session.fields.get(id));const li=document.createElement('li');li.textContent=describe(id);list.append(li)}
 for(const id of session.known)appendKnown(id);
 for(const d of data.devices)goal.add(new Option(d.name,'device:'+d.device_type));
 goal.value=session.goal;
 function sync(){
   get('known-count').textContent='已探索 '+session.displayKnown.size+' / '+session.fields.size;
   find.disabled=presenting||!!session.active||!!session.pending;advance.disabled=presenting||!session.pending;
   goal.disabled=presenting||!!session.active;
 }
 function log(text){
   const item=document.createElement('li');item.textContent=text;events.append(item);events.scrollTop=events.scrollHeight;
 }
 goal.onchange=()=>{session.setGoal(goal.value);view.route(null);sync()};
 find.onclick=()=>{
   const result=session.search();
   if(result.stop){view.showLog();log(result.reason);sync();return}
   const api=result.api;
   view.focusOperation(api);view.route(api,session);view.showLog();
   log('搜索 '+session.searches+' · '+goal.selectedOptions[0].text+' · 目标覆盖率 60%');
   presenting=true;sync();
   setTimeout(()=>{log(api.id+' · '+api.name+' · '+result.reason+'；等待推进。');presenting=false;sync()},240);
 };
 advance.onclick=()=>{
   const api=session.begin();sync();view.showLog();view.route(api,session);
   log('推进 '+api.id+' · 演示返回 · '+api.outputs.length+' 个输出');
   function reveal(){
     const step=session.reveal();if(step.fresh)appendKnown(step.id);
     view.route(api,session,step.id);
     log((step.fresh?'新增 ':'已知 ')+describe(step.id));sync();
     if(!step.done){setTimeout(reveal,240);return}
     view.route(api,session);
     log('完成 '+api.id+' · 新增 '+step.log.fresh+' · 目标覆盖率 '+Math.round(step.log.before*100)+'% → '+Math.round(step.log.after*100)+'%');
   }
   setTimeout(reveal,240);
 };
 sync();
}

// In integrated mode the workflow is server-owned. No synthetic operations or RPC calls.
function startUnifiedTrace(data,view,runId,embedded=false){
 const get=id=>document.getElementById(id), list=get('known-list'), events=get('events');
 const fields=new Map(data.fields.map(f=>[f.id,f])), seen=new Set();
 let seq=0, focused=false, initialized=false, fetching=false;
 const observations=Object.create(null);
 get('goal').disabled=true;
 get('goal').add(new Option('统合任务 · 只读轨迹','unified'));
 get('goal').value='unified';
 get('search-api').hidden=true;get('advance-api').hidden=true;
 const notice=document.createElement('div');notice.className='unified-wave-note';
 const link=document.createElement('a');link.href='/?view=unified&run='+encodeURIComponent(runId);link.textContent='← 返回序流任务';
 const title=document.createElement('strong');title.textContent='统合执行轨迹';
 const info=document.createElement('span');info.textContent='读取任务中…';
 const desc=document.createElement('small');desc.textContent='三层状态空间来自统一数据库；字段高亮来自此任务实际返回。';
 if(embedded){notice.classList.add('embedded-trace');notice.append(info)}else notice.append(link,title,info,desc);document.body.append(notice);
 const log=text=>{const li=document.createElement('li');li.textContent=text;events.append(li);};
 async function refresh(){
  if(fetching)return;
  fetching=true;
  try{
   const res=await fetch('/api/unified/runs/'+encodeURIComponent(runId));
   if(!res.ok)throw Error('任务不可读取，请在序流登录或核对任务 ID');
   const run=await res.json();
   info.textContent='快照 v'+run.snapshot_version+' · '+run.completed.length+'/5 步 · '+(run.stale?'数据库已更新，当前快照固定':run.status==='complete'?'已完成':'待推进');
   for(const e of run.events){
    if(e.seq<=seq)continue;
    log(e.seq+' · '+e.label);
    const outputs=Object.create(null);
    for(const observed of e.observed_fields){
     const field=fields.get(observed.field_id);
     if(!field){log('目录暂未映射 '+observed.key);continue}
     if(!seen.has(field.id)){
      seen.add(field.id);view.acquired(field);
      const detail=field.json_path+' · '+observed.unit+' · '+observed.values.map(v=>v.line_id+': '+v.value).join(' / ');
      if(view.traceKnown){
       observations[field.id]=outputs[field.id]={nodeId:waveFieldBand(field)+':'+field.device_type,label:field.label||field.json_path,detail};
      }else{
       const item=document.createElement('li');item.textContent=detail;list.append(item);
      }
     }
     if(!focused){focused=true;view.focusOperation({device:field.device_type});}
    }
    if(e.operation==='calculate'){log('程序计算：'+e.output.over_limit_count+' 项超过给定限值');if(e.output.indicator_id){log('已写回数据库指标 · '+e.output.indicator_key);view.produced?.(e.output.indicator_id)}}
    seq=e.seq;
    if(initialized)view.traceKnown?.({id:'trace:'+runId,source:'trace',revision:seq,known:{...observations},events:[{seq,outputs}]},true);
   }
   if(view.traceKnown){
    if(!initialized)view.traceKnown({id:'trace:'+runId,source:'trace',revision:seq,known:{...observations},events:[]},false);
   }else get('known-count').textContent='本任务已取字段 '+seen.size+' / 2';
   initialized=true;
   if(!embedded&&seq&&!get('process').open)view.showLog();
  }catch(e){info.textContent=e.message}finally{fetching=false}
 }
 refresh();setInterval(refresh,1000);
}

// No task selected: render only the static directory, never invent acquired fields.
function startEmbeddedPreview(data,view){
 const get=id=>document.getElementById(id);
 get('known-count').textContent='尚未选择任务';
 get('goal').disabled=true;
 get('goal').add(new Option('模型目录 · 只读','preview'));get('goal').value='preview';
 get('search-api').hidden=true;get('advance-api').hidden=true;
}
