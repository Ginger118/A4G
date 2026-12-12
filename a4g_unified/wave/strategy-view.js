// Business labels come from the product model. RPC membership retains its own evidence.
window.addEventListener('a4g-catalog', ({detail:{catalog}}) => {
  const host=document.querySelector('#action-space'), pane=host.querySelector('#as-study');
  const chooser=host.querySelector('#as-view'), offline=document.querySelector('#offline-wave-data');
  const embedded=document.querySelector('#offline-trials');
  let study,loading=false,sequence=0;
  function add(parent,tag,content,cls){
    const e=document.createElement(tag);if(content!==undefined)e.textContent=content;
    if(cls)e.className=cls;parent.append(e);return e;
  }
  function select(parent,title,choices,initial){
    const label=add(parent,'label');add(label,'span',title);
    const box=add(label,'select');box.setAttribute('aria-label',title);
    for(const [key,val] of Object.entries(choices))box.add(new Option(val,key));
    box.value=initial;return box;
  }
  const fmt=v=>Number(v).toLocaleString('zh-CN',{maximumFractionDigits:4});
  const statusNames={complete:'计算完成',missing:'证据不足',budget:'预算用尽',unavailable:'当前条件不可达'};
  const actionNames={load:'读取负荷',wind:'读取风电出力',solar:'读取光伏出力',charge:'读取充电报价',discharge:'读取放电报价',
    limit:'核对线路静态有功限值',flow:'读取线路有功',batch_supply:'合并读取负荷与风光出力',batch_line:'合并核查线路参数与状态',
    batch_bid:'合并读取充放电报价',compute:'计算业务结果'};
  function showCurve(parent,values,start){
    if(!values.length)return;
    const ns='http://www.w3.org/2000/svg';
    const svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 600 84');svg.setAttribute('preserveAspectRatio','none');
    svg.setAttribute('role','img');svg.setAttribute('aria-label','本窗口各时点的实际计算值');parent.append(svg);
    const lo=Math.min(...values),hi=Math.max(...values);
    const line=document.createElementNS(ns,'polyline');
    line.setAttribute('points',values.map((v,i)=>[2+i*596/Math.max(1,values.length-1),hi===lo?42:78-(v-lo)/(hi-lo)*72].join(',')).join(' '));
    line.setAttribute('fill','none');line.setAttribute('stroke','#147675');line.setAttribute('stroke-width','2');svg.append(line);
    add(parent,'small','时点 '+start+'–'+(start+values.length-1)+'　范围 '+fmt(lo)+' 至 '+fmt(hi));
  }
  function renderResult(parent,r){
    parent.replaceChildren();const row=add(parent,'div',undefined,'trial-title');
    add(row,'h3',study.tasks[r.task].label);add(row,'strong',statusNames[r.status]);
    const binding=catalog.businessModel.tasks[r.task];
    const category=catalog.businessModel.categories.find(c=>c.id===binding?.category);
    const path=category ? category.code+' '+category.label+' › '+binding.sub : r.business;
    add(parent,'p',path+' · '+study.policies[r.policy]+' · 时点 '+r.start+'–'+(r.start+r.length-1));
    if(r.result){
      add(parent,'b',fmt(r.result.value)+' '+r.result.unit,'trial-number');
      if(r.result.period)add(parent,'small','峰值时点 '+r.result.period+'　窗口均值 '+fmt(r.result.mean));
      showCurve(parent,r.result.trend,r.start);
    }else add(parent,'b',r.reason,'trial-stop');
    add(parent,'p',r.steps+' 个编排步骤　'+r.reads+' 次读取请求　'+r.rpc_steps+' 个本地 RPC 适配步骤　'+fmt(r.cells)+' 个请求位置');
    const trail=add(parent,'details');trail.open=true;add(trail,'summary','动作与 RPC 明细');
    for(const [i,e] of r.events.entries()){
      const item=add(trail,'details',undefined,'trial-event');
      add(item,'summary',(i+1)+'　'+actionNames[e.action]+'　·　'+e.effect);
      add(item,'p',e.reason);
      for(const rpc of e.rpcs){
        add(item,'code',rpc.role+'　'+rpc.method);
        const contract=study.rpcs[rpc.method.split('.').at(-1)];
        if(contract)add(item,'small',contract.req+' → '+contract.resp);
        add(item,'small',rpc.effect+' · '+rpc.source);
      }
      if(e.action==='compute')add(item,'small','由本地统计函数读取已取得的字段并生成本次结果。');
      for(const f of e.fields){
        const device={pq_load_state:'负荷',photovoltaic_state:'光伏',direct_drive_wind_turbine_state:'风电',
          interplant_ac_line_para:'线路参数',interplant_ac_line_state:'线路状态',battery_storage_trading:'储能报价'};
        const b=add(item,'button',(device[f.table]||f.table)+' · '+f.member);b.type='button';b.title=f.domain;
        b.onclick=()=>window.dispatchEvent(new CustomEvent('section-field',{detail:{
          table:f.table,column:f.domain.split('.').at(-1),member:f.member,period:r.result?.period||r.start}}));
      }
    }
  }
  function comparison(parent){
    add(parent,'h3','留出窗口对照');
    add(parent,'p','开发段选定 '+study.policies[study.selected]+'。下表为最后 125 个窗口，每种策略 2,000 次尝试。');
    const grid=add(parent,'table'),head=add(add(grid,'thead'),'tr');
    for(const name of ['策略','完成 / 可算','请求位置','读取请求'])add(head,'th',name);
    const body=add(grid,'tbody');
    for(const [key,s] of Object.entries(study.summary.holdout)){
      const row=add(body,'tr');for(const v of [study.policies[key],s.completed+' / '+s.available,fmt(s.cells),fmt(s.reads)])add(row,'td',v);
    }
    add(parent,'small','可算指原值与口径齐备。请求位置按受理字段计数，包括空值；本次 RPC 均在本地适配。');
  }
  function reviewSchedule(parent){
    const r=study.review;
    if(!r)return;
    const group=add(parent,'details');const winner=r.summary.holdout[r.selected];
    add(group,'summary','复核时点回测 · '+winner.hits+' / '+winner.windows+' 窗命中峰值');
    add(group,'p','每窗优先复核 3 / 24 个时点。四种预设规则中，开发段选出「'+r.policies[r.selected]+'」。');
    const first=select(group,'回测窗口',Object.fromEntries(r.examples.map(e=>[e.window,'第 '+e.window+' 窗 · '+e.start+'–'+(e.start+23)])),'241');
    if(r.posthoc)add(group,'p','事后补测：仅用最初七窗固定第 '+r.frozenPositions.join('、')+' 点，本批留出命中 '+r.summary.holdout[r.posthoc].hits+' 窗。可切换查看逐窗差异。');
    let defaultPolicy = r.selected;
    if(r.posthoc){
      const baseline = r.summary.selection[r.posthoc];
      const primary = r.summary.selection[r.selected];
      if(baseline.hits > primary.hits || (baseline.hits === primary.hits && baseline.mean_gap <= primary.mean_gap))defaultPolicy = r.posthoc;
    }
    const strategy=select(group,'时点选择策略',r.policies,defaultPolicy);
    const display=add(group,'div');
    function update(){
      const e=r.examples.find(e=>e.window===+first.value);
      display.replaceChildren();
      add(display,'p','事前选定的时点　'+e.predictions[strategy.value].join('、'));
      add(display,'p','事后全窗峰值时点　'+e.observedPeak);
      const stats=r.summary.holdout[strategy.value];add(display,'small','留出命中 '+stats.hits+'/'+stats.windows+' 窗 · 平均少捕捉的峰值 '+fmt(stats.mean_gap)+'（导出有功数值）');
    }
    first.onchange=strategy.onchange=update;update();
  }
  function protocolList(parent,title,rows){
    const detail=add(parent,'details');
    add(detail,'summary',title+' · '+rows.length);
    detail.ontoggle=()=>{
      if(!detail.open || detail.childElementCount>1)return;
      if(!rows.length)add(detail,'small','现有字典尚未归入协议。');
      for(const row of rows){
        const item=add(detail,'details');
        add(item,'summary',row.service+'.'+row.name);
        add(item,'code',row.signature);
        add(item,'small',row.source+' · '+row.business_basis);
      }
    };
  }
  function directory(parent,runTask){
    const model=catalog.businessModel;
    const group=add(parent,'details');
    group.open=true;
    add(group,'summary','业务分类与协议目录');
    const options=Object.fromEntries(model.categories.map(c=>[c.id,c.code+' '+c.label]));
    const pick=select(group,'业务类别',options,'planning_dispatch');
    const content=add(group,'div');
    function entries(){
      content.replaceChildren();
      const category=model.categories.find(c=>c.id===pick.value);
      const items=Object.entries(model.tasks).filter(([,binding])=>binding.category===category.id);
      const subs=Object.fromEntries(category.sub.map(name=>[name,name]));
      const sub=select(content,'具体业务',{'':'全部子项',...subs},'');
      const tasks=add(content,'div');
      function showTasks(){
        tasks.replaceChildren();
        for(const [id,binding] of items){
          if(!study.tasks[id] || (sub.value && sub.value!==binding.sub))continue;
          const row=add(tasks,'div',undefined,'business-task');
          add(row,'small',binding.sub+' · 断面实验');
          const button=add(row,'button',study.tasks[id].label);
          button.type='button';
          button.onclick=()=>runTask(id);
          add(row,'p',binding.role);
        }
        if(!tasks.childElementCount)add(tasks,'small','此项暂无已接入的断面实验。');
      }
      sub.onchange=showTasks;
      showTasks();
      protocolList(content,'本类协议声明',catalog.protocolRows.filter(r=>r.business===category.label));
    }
    pick.onchange=entries;
    entries();
    const engine=add(group,'details');
    add(engine,'summary',model.engine.code+' '+model.engine.label+' · 共享能力');
    add(engine,'p',model.engine.capabilities.join(' · '));
    protocolList(group,'基础设施／待业务复核',catalog.protocolRows.filter(r=>r.business==='基础设施／待业务复核'));
  }
  function render(){
    pane.replaceChildren();const layout=add(pane,'div',undefined,'trial-layout');
    const main=add(layout,'section'),aside=add(layout,'aside');
    const heading=add(main,'div',undefined,'trial-title');add(heading,'h2','业务策略实验');
    add(heading,'small',offline?'离线实验回放':study.dataMode==='demo'?'合成教学断面 · 本机执行':'本机导出断面 · 本机执行');
    const form=add(main,'form',undefined,'trial-form');
    const task=select(form,'业务任务',Object.fromEntries(Object.entries(study.tasks).map(([k,v])=>[k,v.label])),'residual');
    const policy=select(form,'编排策略',study.policies,study.selected);
    const condition=select(form,'实验条件',study.conditions,'normal');
    function numberField(name,value,max){
      const l=add(form,'label');add(l,'span',name);const input=add(l,'input');input.type='number';input.min=1;input.max=max;
      input.step='1';input.required=true;input.value=value;input.setAttribute('aria-label',name);return input;
    }
    const start=offline?select(form,'起始时点',{'1':'1','5761':'5761','8737':'8737'},'1'):numberField('起始时点',1,study.periods);
    const length=offline?select(form,'窗口长度',{'24':'24'},'24'):numberField('窗口长度',Math.min(24,study.periods),Math.min(168,study.periods));
    const submit=add(form,'button',offline?'回放实验':'运行实验');submit.type='submit';
    const output=add(main,'div',undefined,'trial-output');output.setAttribute('aria-live','polite');
    form.oninput=()=>{sequence++;submit.disabled=false;output.replaceChildren();add(output,'p','参数已更改，运行后显示本次结果。')};
    form.onsubmit=async event=>{
      event.preventDefault();const kwargs={task:task.value,policy:policy.value,condition:condition.value,start:+start.value,length:+length.value};
      const id=++sequence;submit.disabled=true;
      try{
        if(kwargs.start+kwargs.length-1>study.periods)throw Error('窗口超过断面末时点');
        let result;
        if(offline)result=study.examples.find(r=>Object.entries(kwargs).every(([k,v])=>r[k]===v));
        else{
          const response=await fetch('/api/bos/section-trials/run',{method:'POST',credentials:'same-origin',
            headers:{'Content-Type':'application/json'},body:JSON.stringify(kwargs)});
          if(!response.ok)throw Error('本次运行失败（HTTP '+response.status+'）');
          result=await response.json();
          if(result.digest!==study.digest)throw Error('断面已更新，请重新生成该批对照结果。');
        }
        if(!result)throw Error('本机档案中没有该组合');
        if(id===sequence)renderResult(output,result);
      }catch(err){if(id===sequence)output.textContent=err.message}
      finally{if(id===sequence)submit.disabled=false}
    };
    const first=study.examples.find(r=>r.task==='residual'&&r.policy===study.selected&&r.condition==='normal'&&r.start===1);
    if(first)renderResult(output,first);
    directory(aside,id=>{
      task.value=id;
      task.dispatchEvent(new Event('input',{bubbles:true}));
      form.requestSubmit();
      main.scrollIntoView({block:'nearest'});
    });
    if(study.summary)comparison(aside);
    if(study.review)reviewSchedule(aside);
  }
  async function open(){
    if(study||loading)return;loading=true;
    try{
      if(offline){if(!embedded)throw Error('这份离线页没有附带同批策略实验，请重新导出。');study=JSON.parse(embedded.textContent)}
      else{const response=await fetch('/api/bos/section-trials',{credentials:'same-origin',cache:'no-store'});
        if(!response.ok)throw Error(response.status===409?'断面已更新，请重新运行策略对照。':'未能读取本批实验（HTTP '+response.status+'）');
        study=await response.json();}
      render();
    }catch(err){study=null;pane.textContent=err.message;const b=add(pane,'button','重新读取');b.onclick=open}
    finally{loading=false}
  }
  function switchView(view){
    const active=view==='study';chooser.value=view;pane.hidden=!active;
    for(const selector of ['.as-layout','.as-controls','#as-source'])host.querySelector(selector).hidden=active;
    if(active){window.dispatchEvent(new Event('study-open'));open()}
  }
  chooser.onchange=()=>{
    if(parent===window)history.pushState(null,'',chooser.value==='study'?'#experiments':'#actions');
    switchView(chooser.value);
  };
  window.addEventListener('model-change',e=>{if(e.detail==='actions')switchView(location.hash==='#experiments'?'study':'play')});
});
