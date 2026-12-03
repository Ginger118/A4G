import {useCallback,useEffect,useState,useRef} from 'react';
import {readEventStream} from '../sse';
import './unified.css';
import TeachingOptimization,{DictionaryLinks} from './TeachingOptimization';
import WaveStage,{comparisonSymbol,goalResult} from './WaveStage';
import type {KesRequest} from './WaveStage';
import type {GuideEvent} from './guide-state';
import KesConfirmation from './KesConfirmation';
import {parseKesGoal} from './kes-goal';
import type {KesProposal,ConfirmedKesGoal} from './kes-goal';
import WaveInspector from './WaveInspector';
type Row={line_id:string;active_power_mw:number;limit_mw:number};
type Run={id:string,prompt:string,strategy:'manual'|'special',status:string,initial_rows:Row[],snapshot_version:number,current_version:number,stale:boolean,completed:string[],events:any[],metrics:any[],available:any[]};
const defaultPrompt='分析当前线路有功与给定限值的比值，生成图表和 PDF 报告';
const get=async(path:string,body?:unknown)=>{
 const r=await fetch('/api/unified'+path,{method:body===undefined?'GET':'POST',headers:body===undefined?{}:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
 if(!r.ok){const j=await r.json();throw Error(typeof j.detail==='string'?j.detail:'输入或范围不符合演示契约');}return r.json();
};
const names:Record<string,string>={read_power:'读取有功',read_limit:'读取限值',calculate:'计算结果',chart:'图表',pdf:'PDF'};
const recordDate=new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'long',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
function RecordTime({value}:{value:string}){
 const date=new Date(value);
 if(!Number.isFinite(date.getTime()))return <>{value||'时间未记录'}</>;
 return <time dateTime={value} title={value}>{recordDate.format(date)}</time>;
}
type Tab='chat'|'planning'|'data'|'history'|'node';
const tabs:[Tab,string][]=[['chat','对话'],['planning','指令规划'],['data','数据'],['history','记录与产物']];
function EventMessage({text}:{text:string}){
 const [heading,...details]=text.split('\n');
 const [step,count]=heading.split(' ｜ ');
 return <><div className="event-heading"><strong>{step}</strong>{count&&<small>{count}</small>}</div>{details.length>0&&<details><summary>{details.some(line=>line.startsWith('选择原因'))?'输入输出与选择原因':'输入与输出'}</summary>{details.map((line,index)=><p key={index}>{line}</p>)}</details>}</>;
}
function SideConversation({mode,onGoal,onChanged,onDemo,demoLog}:{demoLog:{id:string;lines:string[]}|null;onDemo:(proposal:KesProposal)=>void;mode:'demo'|'live';onGoal:(q:string)=>void;onChanged:()=>void}){
 const [messages,setMessages]=useState<{role:string;text:string}[]>([]),[question,setQuestion]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[session,setSession]=useState('');
 const abort=useRef<AbortController|null>(null),end=useRef<HTMLDivElement>(null);
 useEffect(()=>()=>abort.current?.abort(),[]);useEffect(()=>{end.current?.scrollIntoView({block:'nearest'})},[messages]);
 const logged=useRef({id:'',count:0}),queue=useRef<string[]>([]);
 useEffect(()=>{
  if(!demoLog)return;
  if(logged.current.id!==demoLog.id)queue.current=[];
  const first=logged.current.id===demoLog.id?logged.current.count:0;
  queue.current.push(...demoLog.lines.slice(first));
  logged.current={id:demoLog.id,count:demoLog.lines.length};
 },[demoLog]);
 useEffect(()=>{const timer=setInterval(()=>{const text=queue.current.shift();if(text)setMessages(v=>[...v,{role:'event',text}])},325);return ()=>clearInterval(timer)},[]);
 async function send(){const q=question.trim();if(!q||busy)return;setQuestion('');
 const demo=parseKesGoal(q);
 if(demo){
  onDemo(demo);
  setMessages(v=>[...v,{role:'user',text:q}]);
  return;
 }
 setBusy(true);setError('');setMessages(v=>[...v,{role:'user',text:q},{role:'assistant',text:''}]);const c=new AbortController();abort.current=c;
 try{await readEventStream('/chat/stream',{question:q,mode,session_id:session},c.signal,({event,data})=>{if(event==='session')setSession(data.session_id);if(event==='answer_delta')setMessages(v=>v.map((x,i)=>i===v.findLastIndex(m=>m.role==='assistant')?{...x,text:x.text+data.text}:x))})}catch(e){if(!c.signal.aborted)setError((e as Error).message)}finally{abort.current=null;setBusy(false);onChanged()}}
 return <div className="side-conversation"><div className="side-chat-meta"><small>{mode==='live'?'当前模型':'演示'}</small></div><div className="side-messages">{messages.length?messages.map((m,i)=><div className={'side-msg '+m.role} key={i}>{m.role==='event'?<EventMessage text={m.text}/>:m.text||'处理中…'}{m.role==='user'&&<button onClick={()=>onGoal(m.text)}>作为任务目标 →</button>}</div>):<div className="side-chat-empty"><span>✧</span><h3>和状态空间对话</h3><p>询问知识、梳理任务，或把当前问题送到编排入口。</p></div>}<div ref={end}/></div>{error&&<small className="unified-error" role="alert">{error}</small>}<textarea placeholder="向序流提问…" aria-label="3D 工作台对话输入" maxLength={6000} value={question} onChange={e=>setQuestion(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();send()}}}/><div className="side-chat-actions"><button className="secondary" disabled={!question.trim()} onClick={()=>onGoal(question)}>转为目标</button><button className="primary" disabled={!busy&&!question.trim()} onClick={()=>busy?abort.current?.abort():send()}>{busy?'停止':'发送 ↑'}</button></div></div>
}
export default function UnifiedWorkspace({guided,csvTask,context,seed,selectedRunId,selectedDemoId,selectionEpoch,theme,mode,onChanged,confirmedKes,onKesConsumed,onGuideEvent,guideHistoryRequest=0,guideRunId}:{onGuideEvent?:(event:GuideEvent)=>void;guideHistoryRequest?:number;guideRunId?:string|null;confirmedKes?:KesRequest|null;onKesConsumed?:(sequence:number)=>void;guided:boolean;csvTask:{id:string;session_id:string;prompt:string;status:string;state:Record<string,any>;events?:{seq:number;title:string}[]}|null;context:{answer:string;session:string;field:string};seed:string;selectedRunId:string;selectedDemoId?:string;selectionEpoch:number;theme:'dark'|'light';mode:'live'|'demo';onChanged:()=>void}){
 const [tab,setTab]=useState<Tab>('planning'),[panelOpen,setPanelOpen]=useState(true);
 const [controlsHost,setControlsHost]=useState<HTMLDivElement|null>(null);
 const [businessOpen,setBusinessOpen]=useState(Boolean(seed||selectedRunId||new URLSearchParams(location.search).has('run')));
 const sessionGuideRun=useRef<string|null>(null);
 const handleGuideEvent=useCallback((event:GuideEvent)=>{
  if(event.type==='run-started')sessionGuideRun.current=event.id;
  if(event.type==='run-cleared'&&sessionGuideRun.current===event.id)sessionGuideRun.current=null;
  onGuideEvent?.(event);
 },[onGuideEvent]);
 const [historyVisit,setHistoryVisit]=useState(0);
 const reportedVisit=useRef(0);
 const openHistory=useCallback(()=>{
  setPanelOpen(true);
  setTab('history');
  setHistoryVisit(n=>n+1);
 },[]);
 const lastHistoryRequest=useRef(0);
 useEffect(()=>{
  if(guideHistoryRequest&&guideHistoryRequest!==lastHistoryRequest.current){
   lastHistoryRequest.current=guideHistoryRequest;
   openHistory();
  }
 },[guideHistoryRequest,openHistory]);
 useEffect(()=>{
  if(tab==='history'&&panelOpen&&historyVisit>reportedVisit.current){
   reportedVisit.current=historyVisit;
   onGuideEvent?.({type:'history-opened'});
  }
 },[tab,panelOpen,historyVisit,onGuideEvent]);
 function openStoredRecord(record:Parameters<typeof goalResult>[0]&{id:string},open:boolean){
  if(!open||!panelOpen||tab!=='history'||record.id!==(guideRunId??sessionGuideRun.current))return;
  if((record.status==='complete'||record.status==='blocked')&&record.reason){
   onGuideEvent?.({type:'record-opened',id:record.id,reason:goalResult(record)});
  }
 }
 const [nodeName,setNodeName]=useState('');
 const previousTab=useRef<Tab>('planning');
 useEffect(()=>{if(tab!=='node')previousTab.current=tab},[tab]);
 const inspectNode=useCallback((name:string,reveal=true)=>{
  setNodeName(name);
  if(name){if(reveal){setTab('node');setPanelOpen(true)}}
  else setTab(active=>active==='node'?previousTab.current:active);
 },[]);
 const [proposal,setProposal]=useState<KesProposal|null>(null);
 const [demoPrompt,setDemoPrompt]=useState<KesRequest|null>(null);
 const localSequence=useRef(0);
 const consumeGoal=useCallback((sequence:number)=>{
  setDemoPrompt(current=>current?.sequence===sequence?null:current);
  onKesConsumed?.(sequence);
 },[onKesConsumed]);
 const [demoLog,setDemoLog]=useState<{id:string;lines:string[]}|null>(null);
 const receiveDemo=useCallback((id:string,lines:string[])=>{
  setDemoLog(old=>{if(old?.id===id&&old.lines.length===lines.length)return old;return {id,lines}});
 },[]);
 const visibleRun=useRef('');
 useEffect(()=>{
  if(!demoLog||visibleRun.current===demoLog.id)return;
  visibleRun.current=demoLog.id;
  if(!demoLog.id.startsWith('join')){
   setTab(active=>active==='history'&&demoLog.id===guideRunId?active:demoLog.id.startsWith('intake:')?'chat':'planning');
   setPanelOpen(true);
  }
 },[demoLog,guideRunId]);
 function startConfirmed(goal:ConfirmedKesGoal){
  setProposal(null);
  setDemoPrompt({...goal,sequence:--localSequence.current});
 }
 const [prompt,setPrompt]=useState(seed||defaultPrompt),[strategy,setStrategy]=useState<'manual'|'special'>('special');
 const [data,setData]=useState<{version:number,rows:Row[],created:string}|null>(null),[model,setModel]=useState<any>(null),[runs,setRuns]=useState<Run[]>([]),[run,setRun]=useState<Run|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[edit,setEdit]=useState(false);
 useEffect(()=>{if(seed){setPrompt(seed);setBusinessOpen(true);setTab(context.answer?'chat':'planning');setPanelOpen(true);
 if(context.answer)setDemoLog({id:'intake:'+context.session+seed,lines:[seed,context.answer]});
 }},[seed,context]);
 useEffect(()=>{if(selectedRunId){get('/runs/'+selectedRunId).then(r=>{putRun(r);setBusinessOpen(true);setTab('planning');setPanelOpen(true)}).catch(e=>setError(e.message))}},[selectedRunId,selectionEpoch]);
 useEffect(()=>{Promise.all([get('/model'),get('/data'),get('/runs')]).then(([m,d,r])=>{setModel(m);setData(d);setRuns(r);const id=selectedRunId||new URLSearchParams(location.search).get('run');setRun(r.find((x:Run)=>x.id===id)||null)}).catch(e=>setError(e.message))},[]);
 async function action(fn:()=>Promise<void>){setBusy(true);setError('');try{await fn()}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
 function putRun(r:Run){if(r.events.length)setDemoLog({id:r.id,lines:[r.prompt,...r.events.map(e=>e.label+' · '+(e.output.url?'已归档至文件与报告':e.observed_fields.length?e.observed_fields.map((f:any)=>f.key).join('、'):'已计算 '+r.metrics.length+' 条线路'))]});setRun(r);setRuns(v=>[r,...v.filter(x=>x.id!==r.id)].slice(0,30))}
 async function create(){const goal=parseKesGoal(prompt);if(goal){setProposal(goal);return}await action(async()=>{putRun(await get('/runs',{prompt,strategy,session_id:context.session}));setBusinessOpen(true);setTab('planning')})}
 async function advance(id?:string){if(!run)return;await action(async()=>{putRun(await get('/runs/'+run.id+'/step',{expected_revision:run.events.length,...(id?{action:id}:{})}))})}
 async function finish(){if(!run)return;await action(async()=>{let r=run;for(let i=0;i<5&&r.status!=='complete';i++){r=await get('/runs/'+r.id+'/step',{expected_revision:r.events.length});putRun(r)}})}
 async function saveData(){if(!data)return;await action(async()=>{setData(await get('/data',{expected_version:data.version,rows:data.rows}));setEdit(false);if(run)putRun(await get('/runs/'+run.id))})}
 const [demoHistory,setDemoHistory]=useState<any[]|null>(null);
 const guidedSummary=useRef<HTMLElement|null>(null);
 const hasGuideRecord=!!guideRunId&&demoHistory?.some(record=>record.id===guideRunId);
 useEffect(()=>{
  if(tab!=='history'||!panelOpen||!hasGuideRecord||!guidedSummary.current)return;
  guidedSummary.current.focus({preventScroll:true});
  guidedSummary.current.scrollIntoView({block:'nearest',inline:'nearest'});
 },[tab,panelOpen,hasGuideRecord,guideRunId,historyVisit]);
 useEffect(()=>{
  if(tab!=='history'||!panelOpen)return;
  let current=true;
  get('/local-demo/history').then(rows=>{if(current)setDemoHistory(rows)}).catch(e=>{if(current)setError(e.message)});
  return ()=>{current=false};
 },[tab,panelOpen,demoLog,historyVisit]);
 const historyEmpty=Boolean(model)&&demoHistory?.length===0&&runs.length===0&&!run&&!demoLog?.lines.length&&
  !(csvTask?.session_id===context.session&&csvTask?.state.input_id);
 const artifact=(kind:string)=>'/api/unified/runs/'+run?.id+'/artifact/'+kind;
 return <section className={'unified immersive '+(panelOpen?'':'panel-folded')}>

  {proposal&&<KesConfirmation proposal={proposal} onCancel={()=>setProposal(null)} onConfirm={startConfirmed}/>}
  <div className="immersive-body">
   <section className="radar-stage" aria-label="左侧指标与状态空间">
    <WaveStage selectedDemoId={selectedDemoId} sessionId={context.session} controlsHost={controlsHost} field={context.field} confirmed={confirmedKes||demoPrompt} onConsumed={consumeGoal} theme={theme} trace={run?.id||''} onEvent={receiveDemo} onGuideEvent={handleGuideEvent} guideRunId={guideRunId}/>
    {!panelOpen&&<button className="stage-toggle" title={panelOpen?'折叠右侧面板':'展开右侧面板'} aria-label={panelOpen?'折叠右侧面板':'展开右侧面板'} aria-expanded={panelOpen} onClick={()=>setPanelOpen(v=>!v)}>打开工作台</button>}
   </section>
   <aside className="immersive-side" aria-label="编排任务面板" hidden={!panelOpen}>
    <div className="side-heading"><strong>执行工作台</strong><button aria-label="折叠右侧面板" title="收起工作台" onClick={()=>setPanelOpen(false)}>收起</button></div>
    <nav className="side-tabs" aria-label="工作台卡片">{tabs.map(([key,label])=><button key={key} data-guide={key==='history'?'history':undefined} aria-pressed={tab===key} className={tab===key?'chosen':''} onClick={key==='history'?openHistory:()=>setTab(key)}>{label}</button>)}</nav>
    {nodeName&&tab!=='node'&&<button type="button" className="wave-return-node" onClick={()=>setTab('node')}>查看所选节点 · {nodeName}</button>}
    {guided&&<p className="section-guide">{{node:'展开字段或上下游连接，点击关联节点可继续追踪。',chat:'可在对话中提出目标，确认后开始演示。',planning:'选择指标和目标条件，可连续演示或单步推进。',data:'在此确认线路和限值，再回到任务创建运行。',history:'展开一条记录，核对初始数据、执行步骤和产物。'}[tab]}</p>}
    {error&&<div className="unified-error" role="alert">{error}</div>}
    <div className="side-content">
      <WaveInspector visible={tab==='node'} onSelect={inspectNode}/>
      <div hidden={tab!=='chat'}><SideConversation demoLog={demoLog} mode={mode} onDemo={setProposal} onChanged={onChanged} onGoal={q=>{setPrompt(q);setBusinessOpen(true);setTab('planning')}}/></div>
      <div hidden={tab!=='planning'} className="planning-pane">
       <div ref={setControlsHost}/>
       <details className="planning-group" open={businessOpen} onToggle={e=>setBusinessOpen(e.currentTarget.open)}><summary>业务任务与执行</summary><article className="unified-panel"><h2>任务入口</h2><label>业务目标<textarea value={prompt} onChange={e=>setPrompt(e.target.value)} maxLength={1000}/></label><div className="uni-options"><button className={strategy==='manual'?'chosen':''} onClick={()=>setStrategy('manual')}>手动模式<small>选择合法动作</small></button><button className={strategy==='special'?'chosen':''} onClick={()=>setStrategy('special')}>特殊算法<small>逐步寻路 · 解锁前提</small></button><button disabled title="保留接口">AI 规划<small>接口预留</small></button></div><div className="uni-actions"><button className="primary" disabled={busy||!prompt.trim()} onClick={create}>开始业务任务</button></div></article>
      <article className="unified-panel"><div className="uni-row"><h2>业务排序与反馈</h2>{run&&<a className="uni-link" href={'/wave/?run='+encodeURIComponent(run.id)+'&theme='+theme} target="_blank" rel="noreferrer">独立打开 ↗</a>}</div>{!run?<div className="uni-placeholder">创建任务即可查看候选动作、工具返回和进度。</div>:<><div className="uni-status"><div><strong>{run.status==='complete'?'已完成':'待推进'}</strong> · {run.strategy==='special'?'特殊算法':'手动模式'}</div><span>任务快照 v{run.snapshot_version} · {run.completed.length}/5</span></div>{run.stale&&<div className="uni-warn">数据库已更新为 v{run.current_version}。当前任务继续引用冻结的旧快照。</div>}<div className="uni-stages">{Object.entries(names).map(([id,name])=><div className={run.completed.includes(id)?'done':run.available.some(a=>a.id===id)?'ready':''} key={id}><i/>{name}</div>)}</div>
    <div className="uni-actions">{run.status!=='complete'&&(run.strategy==='manual'?run.available.map(a=><button key={a.id} className="secondary" disabled={busy} onClick={()=>advance(a.id)}>{a.label}</button>):<><button className="primary" disabled={busy} onClick={()=>advance()}>搜索并推进一次</button><button className="secondary" disabled={busy} onClick={finish}>运行至结束</button></>)}</div>
    <ol className="uni-events">{run.events.map(e=><li key={e.seq}><span>{e.seq}</span><div><strong>{e.label}</strong><small><RecordTime value={e.time}/> · {e.observed_fields.length?'获取 '+e.observed_fields.map((f:any)=>f.key).join('、'):e.operation==='calculate'?e.output.over_limit_count+' 项超过给定限值':'产物已生成'}</small></div></li>)}</ol></>}</article></details>
       <details className="planning-group" open={new URLSearchParams(location.search).get('tab')==='optimization'}><summary>优化</summary><TeachingOptimization version={data?.version} dirty={edit}/></details>
      </div>
      <div hidden={tab!=='data'}><article className="unified-panel"><h2>业务数据库 <span className="uni-badge">v{data?.version??'–'}</span></h2><p>统一数据库的演示快照。BOS 字段页及 3D 可读回同一观测；新增版本不会改变旧任务。</p><div className="uni-table"><table><thead><tr><th>线路</th><th>有功 MW</th><th>给定限值 MW</th></tr></thead><tbody>{data?.rows.map((r,i)=><tr key={r.line_id}><td>{r.line_id}</td>{(['active_power_mw','limit_mw'] as const).map(k=><td key={k}>{edit?<input aria-label={r.line_id+' '+k} type="number" value={r[k]} onChange={e=>setData(d=>d?{...d,rows:d.rows.map((x,j)=>j===i?{...x,[k]:e.target.value===''?NaN:Number(e.target.value)}:x)}:d)}/>:r[k]}</td>)}</tr>)}</tbody></table></div>{edit?<button className="primary" onClick={saveData} disabled={busy}>保存新快照</button>:<button className="secondary" onClick={()=>setEdit(true)}>修改演示数据</button>}<details><summary>数据契约与字段映射</summary>{model?.fields?.map((f:any)=><div className="uni-field" key={f.id}><strong>{f.label.replaceAll('教学','演示')}</strong><code>{f.id}</code><span>{f.unit} · {f.range.min} 至 {f.range.max} · 演示假定</span></div>)}<DictionaryLinks/></details></article></div>
      <div hidden={tab!=='history'||!run}><article className="unified-panel"><h2>本次产物</h2>{run?.metrics.length?<><p>共 {run.metrics.length} 条线路；<strong>{run.metrics.filter(x=>x.over_limit).length} 条</strong>超过给定有功限值。结果来自任务快照 v{run.snapshot_version} 的程序计算，并非真实潮流。</p><div className="uni-table"><table><thead><tr><th>线路</th><th>有功/限值 (%)</th><th>状态</th></tr></thead><tbody>{run.metrics.map(x=><tr key={x.line_id}><td>{x.line_id}</td><td>{x.loading_percent.toFixed(2)}</td><td className={x.over_limit?'uni-over':''}>{x.over_limit?'超过':'未超过'}</td></tr>)}</tbody></table></div></>:<p>等待计算工具。数值结果、图表和 PDF 共用同一数据。</p>}{run?.completed.includes('chart')&&<><img className="uni-chart" alt="线路有功限值比值图" src={artifact('chart')}/><a className="secondary uni-download" href={artifact('chart')} download="线路比值图.png">下载图表 PNG</a></>}{run?.completed.includes('pdf')&&<a className="primary uni-download" href={artifact('pdf')} download="演示线路分析.pdf">下载图文 PDF</a>}</article></div>

      <div hidden={tab!=='history'}><article className="unified-panel"><h2>调用记录</h2><details className="wave-event-log"><summary>图中推进记录</summary><ol data-wave-event-log=""/></details>{csvTask?.session_id===context.session&&csvTask?.state.input_id&&<details open><summary>{csvTask.prompt}</summary><p>CSV 输入 · {csvTask.state.input_id}</p><p>执行状态 · {csvTask.status}</p><ol>{csvTask.events?.map(e=><li key={e.seq}>{e.title}</li>)}</ol>{csvTask.state.report_id&&<a href={'/api/assets/'+csvTask.state.report_id+'/download'} download>下载分析报告</a>}</details>}{run&&<details open key={run.id}><summary>{run.prompt}</summary><p>起始快照 v{run.snapshot_version}</p>{run.initial_rows?.map(r=><small className="uni-field" key={r.line_id}>{r.line_id} · {r.active_power_mw} MW / {r.limit_mw} MW</small>)}<ol>{run.events.map(e=><li key={e.seq}><RecordTime value={e.time}/> · {e.label}</li>)}</ol></details>}{demoHistory?.map(r=><details key={r.id} onToggle={event=>openStoredRecord(r,event.currentTarget.open)}><summary ref={r.id===guideRunId?guidedSummary:undefined} data-guide-record={r.id}><RecordTime value={r.created}/> · {{all:'全部',time:'时间',space:'空间',spacetime:'时空'}[r.target as ConfirmedKesGoal['target']]}指标</summary><p>{r.planner==='kes'?'KES 目标':'目标'}：{r.threshold!=null?r.axis+' '+comparisonSymbol[(r.op||'gte') as ConfirmedKesGoal['op']]+' '+r.threshold+'%':'取得所选指标'} · {goalResult(r)||r.status}</p>{r.goal_text&&<p>原始目标：{r.goal_text}</p>}<p>起始数据：{Object.entries(r.initial).map(([k,v])=>k+' = '+v).join('、')}</p><ol>{r.events.map((e:any)=><li key={e.seq}>{e.label} · K {e.before} → {e.after}<small className="uni-field">{Object.keys(e.outputs).join('、')}</small></li>)}</ol></details>)}{runs.map(r=><button className={'uni-run '+(r.id===run?.id?'selected':'')} key={r.id} disabled={busy} onClick={()=>action(async()=>{putRun(await get('/runs/'+r.id));setTab('history')})}><span>{r.prompt}</span><small>v{r.snapshot_version} · {r.completed.length}/5</small></button>)}{historyEmpty&&<p>创建任务后自动保存轨迹。</p>}</article></div>
    </div>
    <footer className="side-foot"><span/> 本地快照 · 非生产 BOS</footer>
   </aside>
  </div>
 </section>
}
