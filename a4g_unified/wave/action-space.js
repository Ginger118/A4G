// Project local_demo events onto field definitions. Teaching effects live in this view.
window.addEventListener('a4g-catalog', ({detail:{catalog, space}}) => {
  const host=document.querySelector('#action-space');
  const q=selector=>host.querySelector(selector);
  const sample=catalog.actionReplay;
  if(!sample){q('#as-source').textContent='当前目录缺少教学轨迹';return}
  const titles={space:'空间',time:'时间',spacetime:'时空'};
  const fields={
    scene:['场景','left_graph_demo.id','教学场景'],
    window:['采样时刻','run.window','本轮读取窗口'],
    limit:['静态限值','interplant_ac_line_para.line_static_active_power_limit','Domain 定义 · 教学值 MW'],
    power:['首端有功','interplant_ac_line_state.bus1_p','Domain 定义 · 教学值 MW'],
    samples:['线路限值比','TeachingIndicator.activePowerLimitRatio','教学派生指标 · %'],
    metric:['聚合结果','action_result','教学结果投影 · 待核现场落表']
  };
  const axisFields=['max_ratio_pct','mean_ratio_pct','exceeded_share_pct'];
  const axisNames=['最大限值比','平均限值比','越限占比'];
  let trace=sample, count=0, choice=sample.events[0].action, scope='spacetime', timer=null, live=false;
  const number=v=>typeof v==='number'?Number(v.toFixed(2)).toString():String(v);
  function add(parent,tag,text,cls){
    const el=document.createElement(tag);if(text!==undefined)el.textContent=text;
    if(cls)el.className=cls;parent.append(el);return el;
  }
  function button(parent,label,fn,cls){
    const b=add(parent,'button',label,cls);b.type='button';b.onclick=fn;return b;
  }
  function clear(el){el.replaceChildren();return el}
  function knownAt(n){
    return Object.assign({},trace.initial,...trace.events.slice(0,n).map(e=>e.outputs));
  }
  function binding(key){
    const [kind,id,tick]=key.split(':');
    const [label,field,source]=fields[kind]||[key,key,'待核字段'];
    const row=kind==='metric'?titles[id]:[id,tick===undefined?'':trace.scene.observed_at[Number(tick)]?.slice(11,16)].filter(Boolean).join(' / ');
    return {label,field,source,row};
  }
  function showValue(value){
    if(value===undefined)return '待读取';
    if(Array.isArray(value))return value.map(v=>String(v).slice(11,16)).join('、');
    if(value?.axes)return value.axes.map(a=>a.name+' '+number(a.value)+'%').join(' · ');
    if(value && typeof value==='object')return Object.entries(value).map(([k,v])=>k+' = '+number(v)+'%').join('，');
    return number(value);
  }
  function resultRows(parent,key,before,after){
    const b=binding(key);
    function row(field,old,val,grain=b.row){
      const line=add(parent,'div',undefined,'as-pair');
      add(line,'code',field);add(line,'span',(grain?grain+' · ':'')+(old===undefined?'未生成':showValue(old))+' → '+showValue(val));
    }
    if(after?.axes){after.axes.forEach((a,i)=>row('action_result.'+axisFields[i],before?.axes?.[i]?.value,a.value));return}
    if(key.startsWith('samples:')){
      for(const [sample,value] of Object.entries(after)){
        const [line,tick]=sample.split(':');
        row(b.field,before?.[sample],value,line+' / '+trace.scene.observed_at[Number(tick)].slice(11,16)+' · %');
      }
      return;
    }
    row(b.field,before,after);
  }
  function plot(parent,known){
    const box=add(parent,'div',undefined,'as-panel');
    add(box,'h3','线路观测与限值');
    add(box,'small','首端有功（MW） · 虚线为本线路的正、负限值');
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('viewBox','0 0 600 168');svg.setAttribute('role','img');svg.setAttribute('aria-label','各线路按采样时刻绘制的有功与限值');box.append(svg);
    function mark(tag,attrs,text){
      const el=document.createElementNS(svg.namespaceURI,tag);for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);
      if(text!==undefined)el.textContent=text;svg.append(el);return el;
    }
    const ticks=trace.scene.observed_at;
    const scale=Math.max(1,...trace.entities.map(e=>e.limit_mw),...Object.entries(known).filter(([k])=>k.startsWith('power:')).map(([,v])=>Math.abs(v)))*1.22;
    const w=600/trace.entities.length;
    trace.entities.forEach((entity,i)=>{
      const left=i*w+12, right=(i+1)*w-12,mid=83,y=v=>mid-v/scale*53;
      mark('text',{x:left,y:17,fill:'#38556a','font-size':13},entity.id+'  ·  '+entity.limit_mw+' MW');
      [0,entity.limit_mw,-entity.limit_mw].forEach(v=>mark('line',{x1:left,x2:right,y1:y(v),y2:y(v),stroke:v?'#a1b3bc':'#dce2eb','stroke-dasharray':v?'4 4':'none'}));
      let prev;
      ticks.forEach((t,j)=>{
        const x=left+12+j*(right-left-26)/Math.max(1,ticks.length-1),v=known['power:'+entity.id+':'+j];
        mark('text',{x,y:158,'text-anchor':'middle','font-size':11,fill:'#616b7d'},t.slice(11,16));
        if(v===undefined){prev=null;return}
        if(prev)mark('line',{x1:prev.x,x2:x,y1:prev.y,y2:y(v),stroke:'#337e78','stroke-width':2});
        mark('circle',{cx:x,cy:y(v),r:4,fill:Math.abs(v)>entity.limit_mw?'#ba593a':'#337e78'});
        mark('text',{x,y:y(v)-8,'text-anchor':'middle','font-size':12,fill:'#25444a'},number(v));
        prev={x,y:y(v)};
      });
    });
  }
  // One row per scope in the local result projection. The radar and field rows share it.
  function resultTable(known){
    return Object.fromEntries(Object.keys(titles).filter(k=>known['metric:'+k]).map(k=>{
      const metric=known['metric:'+k];
      return [k,Object.fromEntries(metric.axes.map((a,i)=>[axisFields[i],a.value]))];
    }));
  }
  function metrics(parent,known){
    const box=add(parent,'div',undefined,'as-panel');add(box,'h3','指标表');
    const tabs=add(box,'div',undefined,'as-scopes');
    for(const [key,label] of Object.entries(titles))button(tabs,label,()=>{scope=key;render()}).setAttribute('aria-pressed',key===scope);
    const value=known['metric:'+scope];
    const record=resultTable(known)[scope];
    const body=add(box,'div',undefined,'as-result-body');
    const radar=add(body,'div');
    const rows=add(body,'div');
    atlasRadar(radar,axisNames.map((name,i)=>({label:name,value:record?.[axisFields[i]],text:record?undefined:'待计算',scale:value?.axes[i].scale??(i===2?100:150),unit:'%'})),'#596a9c',i=>{
      for(const row of rows.children)row.classList.remove('as-axis-selected');
      rows.children[i].classList.add('as-axis-selected');
    });
    axisFields.forEach((field,i)=>{
      const row=add(rows,'div',undefined,'as-pair');
      add(row,'span',axisNames[i]+'　'+(value?number(record[field])+'%':'待计算'));add(row,'code','action_result.'+field);
    });
    add(box,'small',value?value.samples+' 个样本 · '+(scope==='space'?'末断面':scope==='time'?trace.scene.time_entity:'全部线路 × 时刻'):'本轮教学结果 · 按选定范围汇总后回填');
  }
  function traceDetails(box,event,inputs,applied){
    const details=add(box,'details');add(details,'summary','输入与效果字段');
    for(const key of event.inputs){
      const b=binding(key),row=add(details,'div',undefined,'as-pair');add(row,'code',b.field);const value=inputs[key];
      if(event.action==='spacetime' && value?.values){
        add(row,'span',b.row+' · '+showValue(value.values));
        add(row,'code','运行记录 '+key+'.values');
      }else add(row,'span',[b.row,showValue(value)].filter(Boolean).join(' · '));
    }
    if(applied)for(const [key,val] of Object.entries(event.outputs))resultRows(details,key,inputs[key],val);
    else add(details,'small','运行到此步后显示实际输出值。');
  }
  function describe(id){
    if(id==='window')return '取场景中的采样时刻，绑定本轮读取范围。';
    if(id.startsWith('observe-'))return '读取选定断面的线路有功，加入本轮状态。';
    if(id==='entity')return '按线路及断面计算 |首端有功| ÷ 静态限值 × 100%。';
    return {space:'按断面分组，取末断面的跨线路统计。',time:'按线路分组，取目标线路的跨时刻统计。',spacetime:'核对两种分组覆盖同一批样本，去重后汇总。'}[id]||'按动作契约处理输入。';
  }
  function contract(parent){
    const idx=trace.events.findIndex(e=>e.action===choice);if(idx<0)return;
    const e=trace.events[idx],box=add(parent,'div',undefined,'as-panel');
    add(box,'small','动作与字段');add(box,'h3',e.label);add(box,'p',describe(e.action));
    const path=add(box,'div',undefined,'as-path');
    for(const [label,keys] of [['读取',e.inputs],['效果',Object.keys(e.outputs)]]){
      if(label==='效果')add(path,'span','→');
      const col=add(path,'div');add(col,'b',label);
      for(const key of new Set(keys.map(k=>k.split(':')[0]))){
        const field=fields[key]?.[1]||key;
        if(key==='metric'){
          for(const metricKey of keys.filter(k=>k.startsWith('metric:'))){
            const name=titles[metricKey.split(':')[1]];
            add(col,'code',label==='读取'?metricKey+'.values':field+'['+name+']');
          }
        }else add(col,'code',field);
        add(col,'small',key==='metric' && label==='读取'?'已生成的样本集合':fields[key]?.[2]||'待核');
      }
    }
    for(const kind of ['power','limit']){
      if(!e.inputs.some(key=>key.startsWith(kind+':')))continue;
      const [table,column]=fields[kind][1].split('.');
      button(box,'查断面 · '+fields[kind][0],()=>window.dispatchEvent(new CustomEvent('section-field',{detail:{table,column}})));
    }
    traceDetails(box,e,knownAt(Math.min(idx,count)),idx<count);
    if(!live && idx>=count)button(box,'回放至此步',()=>{stop();count=idx+1;if(choice in titles)scope=choice;render()});
  }
  function log(){
    const el=clear(q('#as-log'));
    if(!count)add(el,'p','已载入场景与静态限值。单步或连续回放后，此处逐项列出输入和效果。','as-note');
    for(let i=0;i<count;i++){
      const e=trace.events[i],box=add(el,'article',undefined,'as-event');
      add(box,'small','步骤 '+String(i+1).padStart(2,'0')+'　·　已知字段 '+e.before+' → '+e.after);
      button(box,e.label,()=>{choice=e.action;render()});
      add(box,'p',describe(e.action));
      const reads=[...new Set(e.inputs.map(k=>binding(k).label))].join('、'),writes=Object.keys(e.outputs);
      add(box,'small','读 '+reads+' → '+binding(writes[0]).label+'（'+writes.length+' 项）');
      traceDetails(box,e,knownAt(i),true);
    }
  }
  const category={identity:'实体表',static:'静态参数表',dynamic:'动态模型表',state:'状态表'};
  const schemas=Object.values(catalog.relationSchemas||{}).flatMap(types=>Object.entries(types).map(([kind,s])=>({...s,kind})));
  function tables(){
    const target=clear(q('#as-table-list')),term=q('#as-tables input').value.trim().toLowerCase();
    for(const [kind,name] of Object.entries(category)){
      const matches=schemas.filter(s=>s.kind===kind&&(!term||[s.table,...s.fields].some(f=>f.toLowerCase().includes(term))));
      if(!matches.length)continue;
      const section=add(target,'details');section.open=!!term;add(section,'summary',name+' · '+matches.length);
      for(const s of matches){
        const detail=add(section,'details');add(detail,'summary',s.table);add(detail,'code',s.fields.join(' · '));
      }
    }
    const resultFields=['scope',...axisFields];
    if(!term||['action_result',...resultFields].some(k=>k.includes(term))){
      const group=add(target,'details');group.open=!!term;add(group,'summary','指标结果表 · action_result');
      add(group,'p','教学回填 · 当前页面内按空间、时间、时空各投影一行。现场表和字段待确认。');
      for(const f of resultFields)add(group,'div',f);
    }
    if(!target.children.length)add(target,'small','未找到匹配的表或字段。');
  }
  function library(){
    const el=clear(q('#as-actions'));add(el,'small',live?'当前运行的执行顺序':'教学编排 · 按依赖顺序');
    for(const [i,e] of trace.events.entries())button(el,String(i+1).padStart(2,'0')+'　'+e.label,()=>{choice=e.action;render()},'as-step').setAttribute('aria-pressed',e.action===choice);
    const details=add(el,'details');add(details,'summary','按业务查动作');
    const byId=new Map(space.fields.map(f=>[f.id,f]));
    const model=catalog.businessModel;
    const workflow=model?.teaching;
    for(const b of catalog.businesses||[]){
      const group=add(details,'details');add(group,'summary',[b.code,b.label].filter(Boolean).join(' '));
      const subgroups=new Map();
      for(const name of b.sub||[]){
        const sub=add(group,'details');
        add(sub,'summary',name);
        subgroups.set(name,sub);
      }
      const actions=(catalog.actions||[]).filter(a=>a.business_id===b.id);
      for(const a of actions){
        const branch=workflow?.category===b.id && workflow.actions.includes(a.id) ? subgroups.get(workflow.sub) : null;
        const card=add(branch||group,'details');add(card,'summary',a.label);
        for(const [key,title] of [['reads','读取'],['writes','写入']]){
          const names=(a[key]||[]).map(id=>{const f=byId.get(id);return f?f.schema+'.'+f.json_path:id});
          add(card,'p',title+' · '+(names.join('，')||'无已声明字段'));
        }
        add(card,'small','前置 '+(a.needs.join('、')||'无')+'　产出 '+a.provides.join('、'));
      }
      for(const sub of subgroups.values()){
        if(sub.childElementCount===1)add(sub,'small','暂无已归入的教学动作。');
      }
    }
    if(model?.engine){
      const engine=add(details,'details');add(engine,'summary',model.engine.code+' '+model.engine.label+' · 共享能力');
      add(engine,'p',model.engine.capabilities.join(' · '));
    }
  }
  function stop(){clearInterval(timer);timer=null}
  function render(){
    const known=knownAt(count),visual=clear(q('#as-visual'));
    plot(visual,known);metrics(visual,known);contract(visual);
    log();library();
    q('#as-progress').textContent=count+' / '+trace.events.length+' 步';
    q('#as-next').disabled=q('#as-play').disabled=live||count===trace.events.length;
    q('#as-reset').disabled=live||(!count&&!timer);
    q('#as-play').textContent=timer?'暂停':'连续回放';
  }
  function advance(){
    if(count<trace.events.length)choice=trace.events[count++].action;
    if(choice in titles)scope=choice;
    if(count===trace.events.length)stop();render();
  }
  q('#as-next').onclick=()=>{stop();advance()};
  q('#as-play').onclick=()=>{if(timer){stop();render()}else{timer=setInterval(advance,900);advance()}};
  window.addEventListener('study-open',()=>{stop();render()});
  q('#as-reset').onclick=()=>{stop();count=0;choice=trace.events[0]?.action;scope='spacetime';render()};
  const panels={events:'#as-log',actions:'#as-actions',tables:'#as-tables'};
  for(const tab of host.querySelectorAll('[data-panel]')){
    tab.onclick=()=>{
      for(const item of host.querySelectorAll('[data-panel]')){
        const active=item===tab;
        item.setAttribute('aria-pressed',String(active));
        q(panels[item.dataset.panel]).hidden=!active;
      }
    };
  }
  q('#as-tables input').oninput=tables;
  window.addEventListener('model-change',e=>{if(e.detail!=='actions'&&timer){stop();render()}});
  window.addEventListener('message',e=>{
    if(parent===window||e.source!==parent||e.origin!==location.origin||e.data?.type!=='demo-state')return;
    const run=e.data.run;
    if(run && (!run.initial||!run.scene||!Array.isArray(run.entities)||!Array.isArray(run.events)))return;
    stop();trace=run||sample;live=!!run;count=live?trace.events.length:0;
    choice=(live?trace.events.at(-1):trace.events[0])?.action;
    if(choice in titles)scope=choice;
    q('#as-source').textContent=live?'线路负载 · 宿主运行事件':'线路负载 · 教学轨迹';render();
  });
  tables();render();
});
