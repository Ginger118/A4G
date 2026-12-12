// Connect the original instance controls to a read-only workbook snapshot.
(() => {
  if(new URLSearchParams(location.search).get('toolbar')!=='original'||window.sectionStage)return;
  let root, pending, sourcePromise, revision=0;
  const send=(type,detail)=>parent.postMessage({type,...detail},location.origin);
  const controls=document.querySelector('.map-controls');
  const run=document.createElement('button');
  run.textContent='断面 KES';run.title='时间或空间聚合任一有效指标 > 60%';
  run.style.order='3';controls.append(run);
  run.onclick=()=>send('layer-request-kes',{task:'goal'});
  const tick=document.createElement('input');
  tick.type='number';tick.min='1';tick.value='1';tick.setAttribute('aria-label','断面时点');
  tick.style.cssText='width:5em;order:3';controls.append(tick);
  const indicator=document.createElement('output');indicator.style.order='4';controls.append(indicator);
  const readings=new Map();
  const threshold='时间或空间任一指标 > 60%';
  indicator.textContent=threshold;
  function reset(){revision++;readings.clear();indicator.textContent=threshold}
  tick.onchange=reset;
  window.originalSnapshot={
    setRoot(next){if(root!==next)reset();root=next},
    axes(scope){
      const result=readings.get(scope);
      if(result)return result.axes.map(a=>({label:a.label,text:a.value==null?'缺测':a.value+'% · '+a.qualifier,
        items:result.notes,r:a.r??0,pending:a.value==null}));
      return ['最大限值比','平均限值比','越限占比'].map(label=>({label,text:'待运行断面 KES',items:[threshold],r:0,pending:true}));
    }
  };
  async function source(){
    if(!sourcePromise)sourcePromise=window.loadWaveSnapshot().then(book=>new LayerSource(book.data,{domains:[]})).catch(e=>{sourcePromise=null;throw e});
    return sourcePromise;
  }
  async function execute(runId,task){
    if(pending)throw Error('已有断面计算正在运行');
    if(task&&task!=='goal')throw Error('这个框架入口用于时间或空间聚合指标判定。');
    pending=runId;run.disabled=true;
    const version=++revision,selected=root;
    const message=text=>send('layer-kes-event',{runId,text});
    try{
      if(!selected?.deviceLabel)throw Error('请先在设备关系中选择根实体');
      const data=await source();
      const at=Number(tick.value);
      if(!Number.isInteger(at)||at<1||at>data.periods)throw Error('时点范围 1–'+data.periods);
      const norm=s=>s.replaceAll('_','').toLowerCase();
      const matches=data.entities.filter(e=>!e.unmatched&&norm(e.family)===norm(selected.deviceType)&&e.name===selected.deviceLabel);
      if(matches.length!==1)throw Error('缺少唯一同名同类本体，无法绑定断面');
      const entity=matches[0],ref=data.refs(entity,['state']).find(r=>data.tables[r.ti].fields.some(f=>f.key==='p'));
      if(!ref)throw Error('本实体缺少可配对的有功状态字段');
      const fi=data.tables[ref.ti].fields.findIndex(f=>f.key==='p');
      message(entity.name+' · 时点 '+at+' · 时间或空间聚合任一有效指标严格大于 60%');
      window.dispatchEvent(new Event('original-run-start'));
      const hits=[],unknown=[],facts=new Set();
      for(const [scope,label] of [['time','时间聚合'],['space','空间聚合']]){
        const result=await data.limitReading({...ref,fi},at,scope);
        if(version!==revision)throw Error('实例或时点已切换，请重新运行');
        readings.set(scope,result);
        const valid=result.axes.filter(a=>Number.isFinite(a.value)&&!a.qualifier?.includes('单位待核'));
        hits.push(...valid.filter(a=>(a.rawValue??a.value)>60).map(a=>label+' '+a.label));
        if(valid.length!==result.axes.length)unknown.push(label);
        message(label+' · '+result.axes.map(a=>a.label+' '+(a.value==null?'缺测':a.value+'%')).join('，')+'。'+result.notes[0]);
        for(const row of result.rows)if(row.ref&&Number.isFinite(row.value))facts.add([row.ref.ti,row.ref.ri,row.ref.fi,row.label].join('/'));
        const origin=document.querySelector('#sea').getBoundingClientRect();
        if(!matchMedia('(prefers-reduced-motion:reduce)').matches)await new Promise(resolve=>launchKnownField({key:scope,label:label+' · 已读取',index:0,origin:{x:origin.left+origin.width*.5,y:origin.top+origin.height*.22},counter:indicator,arrive:resolve}));
        if(version!==revision)throw Error('实例或时点已切换，请重新运行');
        indicator.textContent='K = '+facts.size+' 个源观测';
      }
      const status=hits.length?'达标 · '+hits.join('、'):unknown.length?'待核 · 缺少有效限值或可确认的功率单位':'未达到 > 60%';
      indicator.textContent+=' · '+status;return entity.name+' · '+status;
    }finally{pending=null;run.disabled=false}
  }
  window.addEventListener('message',async event=>{
    if(event.source!==parent||event.origin!==location.origin||event.data?.type!=='layer-run-kes')return;
    const {runId,task}=event.data;
    try{send('layer-kes-result',{runId,text:await execute(runId,task)})}
    catch(e){send('layer-kes-result',{runId,text:e.message})}
  });
})();
