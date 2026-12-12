import {useCallback,useEffect,useState,useRef,type ReactNode} from 'react';
import {readEventStream} from '../sse';
import './unified.css';
import TeachingOptimization from './TeachingOptimization';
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
type Tab='chat'|'history'|'node';
const tabs:[Tab,string][]=[['chat','对话'],['node','所选节点'],['history','记录与产物']];
type ToolPanel='business'|'playback'|'optimization';
const toolTitles:Record<ToolPanel,string>={business:'线路分析 · 教学快照',playback:'教学演示控制',optimization:'教学优化'};
function ToolDialog({panel,onClose,children}:{panel:ToolPanel;onClose:()=>void;children:ReactNode}){
 const dialog=useRef<HTMLDialogElement>(null);
 useEffect(()=>{
  const element=dialog.current;
  const previous=document.activeElement;
  element?.showModal();
  return ()=>{
   element?.close();
   const returnTo=previous instanceof HTMLElement&&previous!==document.body&&previous.isConnected&&!previous.matches(':disabled')
    ?previous:document.querySelector<HTMLElement>('.workspace-chat-page textarea');
   returnTo?.focus({preventScroll:true});
  };
 },[]);
 return <dialog ref={dialog} className="kes-confirmation workspace-tool-dialog" aria-labelledby="workspace-tool-title" onCancel={e=>{e.preventDefault();onClose()}}>
  <header><h2 id="workspace-tool-title">{toolTitles[panel]}</h2><button type="button" onClick={onClose} aria-label="关闭弹窗">×</button></header>
  {children}
 </dialog>;
}
function isSectionCommand(text:string){
 const input=text.trim().replace(/\s+/g,'');
 return /^(?:请)?(?:运行|开始|执行|演示|启动|用)?(?:断面KES|KES断面)(?:演示|计算)?(?:负荷(?:合计)?峰值|(?:时间|空间|时空)(?:或空间)?聚合(?:任一)?指标(?:大于|>)60[%％]|(?:同步机)?(?:有功)?出力占比(?:达到|≥)?60[%％])?[。！!]?$/i.test(input);
}
function EventMessage({text}:{text:string}){
 const [heading,...details]=text.split('\n');
 const [step,count]=heading.split(' ｜ ');
 return <><div className="event-heading"><strong>{step}</strong>{count&&<small>{count}</small>}</div>{details.length>0&&<details><summary>{details.some(line=>line.startsWith('选择原因'))?'输入输出与选择原因':'输入与输出'}</summary>{details.map((line,index)=><p key={index}>{line}</p>)}</details>}</>;
}
function SideConversation({mode,onGoal,onChanged,onDemo,demoLog,children,seed}:{children:ReactNode;seed:string;demoLog:{id:string;lines:string[]}|null;onDemo:(proposal:KesProposal)=>void;mode:'demo'|'live';onGoal:(q:string)=>void;onChanged:()=>void}){
 const [messages,setMessages]=useState<{role:string;text:string}[]>([]),[question,setQuestion]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[session,setSession]=useState('');
 const abort=useRef<AbortController|null>(null),end=useRef<HTMLDivElement>(null);
 useEffect(()=>{if(seed)setQuestion(seed)},[seed]);
 useEffect(()=>()=>abort.current?.abort(),[]);useEffect(()=>{end.current?.scrollIntoView({block:'nearest'})},[messages]);
 const logCounts=useRef(new Map<string,number>()),queue=useRef<string[]>([]);
 useEffect(()=>{
  if(!demoLog)return;
  const first=logCounts.current.get(demoLog.id)??0;
  queue.current.push(...demoLog.lines.slice(first));
  logCounts.current.set(demoLog.id,demoLog.lines.length);
 },[demoLog]);
 useEffect(()=>{const timer=setInterval(()=>{const text=queue.current.shift();if(text)setMessages(v=>[...v,{role:'event',text}])},325);return ()=>clearInterval(timer)},[]);
 async function send(){const q=question.trim();if(!q||busy)return;setQuestion('');
 if(isSectionCommand(q)){
  setMessages(v=>[...v,{role:'user',text:q}]);onGoal(q);return;
 }
 const demo=parseKesGoal(q);
 if(demo){
  onDemo(demo);
  setMessages(v=>[...v,{role:'user',text:q}]);
  return;
 }
 setBusy(true);setError('');setMessages(v=>[...v,{role:'user',text:q},{role:'assistant',text:''}]);const c=new AbortController();abort.current=c;
 try{await readEventStream('/chat/stream',{question:q,mode,session_id:session},c.signal,({event,data})=>{if(event==='session')setSession(data.session_id);if(event==='answer_delta')setMessages(v=>v.map((x,i)=>i===v.findLastIndex(m=>m.role==='assistant')?{...x,text:x.text+data.text}:x))})}catch(e){if(!c.signal.aborted)setError((e as Error).message)}finally{abort.current=null;setBusy(false);onChanged()}}
 function execute(){
  const q=question.trim();if(!q)return;
  setQuestion('');setMessages(v=>[...v,{role:'user',text:q}]);onGoal(q);
 }
 return <div className="side-conversation">
  <div className="side-messages" aria-label="工作台对话消息">{messages.length?messages.map((m,i)=>
   <div className={'side-msg '+m.role} key={i}>{m.role==='event'?<EventMessage text={m.text}/>:m.text||'处理中…'}</div>
  ):<div className="side-chat-empty"><h3>和状态空间对话</h3><p>查看节点可直接点图。输入目标，或选择下方指令开始执行。</p></div>}<div ref={end}/></div>
  {error&&<small className="unified-error" role="alert">{error}</small>}
  {children}
  <textarea placeholder="提问或输入执行目标…" aria-label="3D 工作台对话输入" maxLength={6000} value={question} onChange={e=>setQuestion(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void send()}}}/>
  <div className="side-chat-actions">
   <button className="secondary" disabled={busy||!question.trim()} onClick={execute}>执行指令</button>
   <button className="primary" disabled={!busy&&!question.trim()} onClick={()=>busy?abort.current?.abort():void send()}>{busy?'停止':'发送 ↑'}</button>
  </div>
 </div>
}
export default function UnifiedWorkspace({modelView,onSelectMode,onToggleTheme,guided,csvTask,context,seed,selectedRunId,selectedDemoId,selectionEpoch,theme,mode,onChanged,confirmedKes,onKesConsumed,onGuideEvent,guideHistoryRequest=0,guideRunId}:{modelView:'wave'|'stack'|'actions';onSelectMode:(mode:'wave'|'stack')=>void;onToggleTheme:()=>void;onGuideEvent?:(event:GuideEvent)=>void;guideHistoryRequest?:number;guideRunId?:string|null;confirmedKes?:KesRequest|null;onKesConsumed?:(sequence:number)=>void;guided:boolean;csvTask:{id:string;session_id:string;prompt:string;status:string;state:Record<string,any>;events?:{seq:number;title:string}[]}|null;context:{answer:string;session:string;field:string};seed:string;selectedRunId:string;selectedDemoId?:string;selectionEpoch:number;theme:'dark'|'light';mode:'live'|'demo';onChanged:()=>void}){
 const [tab,setTab]=useState<Tab>('chat'),[panelOpen,setPanelOpen]=useState(true);
 const [controlsHost,setControlsHost]=useState<HTMLDivElement|null>(null);
 const [tool,setTool]=useState<ToolPanel|null>(()=>new URLSearchParams(location.search).get('tab')==='optimization'?'optimization':null);
 const [sectionRequest,setSectionRequest]=useState('');
 const [sectionTask,setSectionTask]=useState<'current'|'goal'|'load_peak'|'output_ratio'>('current');
 const [sectionReady,setSectionReady]=useState(false);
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
 const previousTab=useRef<Tab>('chat');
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
 const sectionResult=useCallback((id:string,text:string)=>{
  setSectionRequest(current=>current===id?'':current);
  receiveDemo('section:'+id,[text]);
 },[receiveDemo]);
 const startSection=useCallback((task:'current'|'goal'|'load_peak'|'output_ratio'='current')=>{
  if(!sectionReady||sectionRequest)return;
  const id=crypto.randomUUID();
  setSectionTask(task);setSectionRequest(id);
  receiveDemo('command:'+id,[task==='load_peak'?'计算导出负荷合计峰值':'开始断面 KES · 读取图中选定的设备、时点和目标']);
 },[sectionReady,sectionRequest,receiveDemo]);
 function startConfirmed(goal:ConfirmedKesGoal){
  setProposal(null);
  setDemoPrompt({...goal,sequence:--localSequence.current});
 }
 const [prompt,setPrompt]=useState(seed||defaultPrompt),[strategy,setStrategy]=useState<'manual'|'special'>('special');
 const [version,setVersion]=useState<number>(),[runs,setRuns]=useState<Run[]>([]),[runsLoaded,setRunsLoaded]=useState(false),[run,setRun]=useState<Run|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{
  if(!seed)return;
  setPrompt(seed);setTab('chat');setPanelOpen(true);
  if(context.answer)setDemoLog({id:'intake:'+context.session+seed,lines:[context.answer]});
 },[seed,context]);
 useEffect(()=>{
  let active=true;
  get('/runs').then(rows=>{if(active){setRuns(rows);setRunsLoaded(true)}}).catch(e=>{if(active)setError(e.message)});
  return ()=>{active=false};
 },[]);
 useEffect(()=>{
  const id=selectedRunId||new URLSearchParams(location.search).get('run');
  if(!id)return;
  let active=true;
  get('/runs/'+encodeURIComponent(id)).then(r=>{if(active){setRun(r);openHistory()}}).catch(e=>{if(active)setError(e.message)});
  return ()=>{active=false};
 },[selectedRunId,selectionEpoch,openHistory]);
 useEffect(()=>{
  if(tool!=='optimization')return;
  let active=true;
  setVersion(undefined);
  get('/data').then(data=>{if(active)setVersion(data.version)}).catch(e=>{if(active)setError(e.message)});
  return ()=>{active=false};
 },[tool]);
 async function action(fn:()=>Promise<void>){setBusy(true);setError('');try{await fn()}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
 function putRun(r:Run){if(r.events.length)setDemoLog({id:r.id,lines:['线路分析 · 教学快照 v'+r.snapshot_version+' · '+r.prompt,...r.events.map(e=>e.label+' · '+(e.output.url?'已归档至文件与报告':e.observed_fields.length?e.observed_fields.map((f:any)=>f.key).join('、'):'已计算 '+r.metrics.length+' 条线路'))]});setRun(r);setRuns(v=>[r,...v.filter(x=>x.id!==r.id)].slice(0,30))}
 async function runToEnd(current:Run){
  for(let i=current.events.length;i<5&&current.status!=='complete';i++){
   current=await get('/runs/'+current.id+'/step',{expected_revision:current.events.length});
   putRun(current);
  }
 }
 async function create(){
  const text=prompt.trim();if(!text||busy)return;
  await action(async()=>{
   const result:Run=await get('/runs',{prompt:text,strategy,session_id:context.session});
   putRun(result);
   if(strategy==='special')await runToEnd(result);
   onChanged();
  });
 }
 function command(q:string){
  if(isSectionCommand(q)){
   if(sectionRequest)receiveDemo('section-busy:'+Date.now(),['断面 KES 正在运行，字段和结果将在此逐项显示。']);
   else if(sectionReady)startSection(q.includes('峰值')?'load_peak':q.includes('出力')?'output_ratio':'current');
   else receiveDemo('section-help:'+Date.now(),[modelView!=='actions'?'断面数据加载中，请稍后再执行。':'请打开三维浪潮后执行断面 KES。']);
   return;
  }
  const goal=parseKesGoal(q);if(goal){setProposal(goal);return}
  setPrompt(q);setTool('business');
 }
 async function advance(id?:string){if(!run)return;await action(async()=>{putRun(await get('/runs/'+run.id+'/step',{expected_revision:run.events.length,...(id?{action:id}:{})}));onChanged()})}
 async function finish(){if(!run)return;await action(async()=>{await runToEnd(run);onChanged()})}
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
 const historyEmpty=runsLoaded&&demoHistory?.length===0&&runs.length===0&&!run&&!demoLog?.lines.length&&
  !(csvTask?.session_id===context.session&&csvTask?.state.input_id);
 const artifact=(kind:string)=>'/api/unified/runs/'+run?.id+'/artifact/'+kind;
 return <section className={'unified immersive '+(modelView==='actions'?'':'model-workspace ')+(panelOpen?'':'panel-folded')}>

  {proposal&&<KesConfirmation proposal={proposal} onCancel={()=>setProposal(null)} onConfirm={startConfirmed}/>}
  <div className="immersive-body">
   <section className="radar-stage" data-guide="playback" aria-label="指标与状态空间">
    <WaveStage onSelectMode={onSelectMode} sectionRequest={sectionRequest} sectionTask={sectionTask} onSectionStart={startSection} onSectionReady={setSectionReady} onSectionResult={sectionResult} modelView={modelView} onToggleTheme={onToggleTheme} selectedDemoId={selectedDemoId} sessionId={context.session} controlsHost={controlsHost} field={context.field} confirmed={confirmedKes||demoPrompt} onConsumed={consumeGoal} theme={theme} trace={run?.id||''} onEvent={receiveDemo} onGuideEvent={handleGuideEvent} guideRunId={guideRunId}/>
    {!panelOpen&&<button className="stage-toggle" title={panelOpen?'折叠工作台':'展开工作台'} aria-label={panelOpen?'折叠工作台':'展开工作台'} aria-expanded={panelOpen} onClick={()=>setPanelOpen(v=>!v)}>打开工作台</button>}
   </section>
   <aside className="immersive-side" aria-label="执行工作台" hidden={!panelOpen}>
    <div className="side-heading"><strong>执行工作台</strong><button aria-label="折叠工作台" title="收起工作台" onClick={()=>setPanelOpen(false)}>收起</button></div>
    <nav className="side-tabs" aria-label="工作台卡片">{tabs.map(([key,label])=><button key={key} disabled={key==='node'&&!nodeName} data-guide={key==='history'?'history':undefined} aria-pressed={tab===key} className={tab===key?'chosen':''} onClick={key==='history'?openHistory:()=>setTab(key)}>{label}</button>)}</nav>
    {guided&&<p className="section-guide">{{node:'展开字段或上下游连接，点击关联节点可继续追踪。',chat:'可在对话中提出目标，确认后开始演示。',history:'展开一条记录，核对初始数据、执行步骤和产物。'}[tab]}</p>}
    {error&&!tool&&<div className="unified-error" role="alert">{error}</div>}
    <div className="side-content">
      <WaveInspector visible={tab==='node'} onSelect={inspectNode}/>
      <div className="workspace-chat-page" hidden={tab!=='chat'}>
       <SideConversation demoLog={demoLog} seed={seed} mode={mode} onDemo={setProposal} onChanged={onChanged} onGoal={command}>
        <div className="conversation-tools">
         {modelView!=='actions'&&<button type="button" className="secondary" disabled={!sectionReady||!!sectionRequest} onClick={()=>startSection()}>{sectionRequest?'断面 KES 运行中…':'运行断面 KES'}</button>}
         <details><summary>更多指令</summary><div className="conversation-tool-options">
          <button type="button" onClick={()=>setTool('business')}>线路分析 · 教学快照</button>
          <button type="button" onClick={()=>setTool('playback')}>教学演示控制</button>
          <button type="button" onClick={()=>setTool('optimization')}>教学优化</button>
         </div></details>
        </div>
       </SideConversation>
      </div>
      {tool&&<ToolDialog panel={tool} onClose={()=>setTool(null)}>
       {error&&<p className="unified-error" role="alert">{error}</p>}
       {tool==='playback'&&<div className="planning-pane" ref={setControlsHost}/>}
       {tool==='optimization'&&<TeachingOptimization version={version} dirty={false}/>}
       {tool==='business'&&<>
        <article className="unified-panel"><p>读取教学快照的线路有功与限值，计算比值并生成图表和 PDF。</p><label>任务目标<textarea value={prompt} onChange={e=>setPrompt(e.target.value)} maxLength={1000}/></label>
         <label>执行方式<select value={strategy} onChange={e=>setStrategy(e.target.value as Run['strategy'])}><option value="special">自动执行五步并生成报告</option><option value="manual">手动选择每一步</option></select></label>
         <button className="primary" disabled={busy||!prompt.trim()||prompt.length>1000} onClick={()=>void create()}>{busy?'执行中…':'执行线路分析'}</button>
        </article>
        {run&&<article className="unified-panel"><h3>执行进度</h3><div className="uni-status"><div><strong>{run.status==='complete'?'已完成':'待推进'}</strong> · {run.strategy==='special'?'特殊算法':'手动模式'}</div><span>任务快照 v{run.snapshot_version} · {run.completed.length}/5</span></div>{run.stale&&<div className="uni-warn">数据库已更新为 v{run.current_version}。当前任务继续引用冻结的旧快照。</div>}<div className="uni-stages">{Object.entries(names).map(([id,name])=><div className={run.completed.includes(id)?'done':run.available.some(a=>a.id===id)?'ready':''} key={id}><i/>{name}</div>)}</div>
    <div className="uni-actions">{run.status!=='complete'&&(run.strategy==='manual'?run.available.map(a=><button key={a.id} className="secondary" disabled={busy} onClick={()=>advance(a.id)}>{a.label}</button>):<><button className="primary" disabled={busy} onClick={()=>advance()}>搜索并推进一次</button><button className="secondary" disabled={busy} onClick={finish}>运行至结束</button></>)}</div>
    <ol className="uni-events">{run.events.map(e=><li key={e.seq}><span>{e.seq}</span><div><strong>{e.label}</strong><small><RecordTime value={e.time}/> · {e.observed_fields.length?'获取 '+e.observed_fields.map((f:any)=>f.key).join('、'):e.operation==='calculate'?e.output.over_limit_count+' 项超过给定限值':'产物已生成'}</small></div></li>)}</ol></article>}
       </>}
      </ToolDialog>}
      <div hidden={tab!=='history'||!run}><article className="unified-panel"><h2>本次产物</h2>{run?.metrics.length?<><p>共 {run.metrics.length} 条线路；<strong>{run.metrics.filter(x=>x.over_limit).length} 条</strong>超过给定有功限值。结果来自任务快照 v{run.snapshot_version} 的程序计算，并非真实潮流。</p><div className="uni-table"><table><thead><tr><th>线路</th><th>有功/限值 (%)</th><th>状态</th></tr></thead><tbody>{run.metrics.map(x=><tr key={x.line_id}><td>{x.line_id}</td><td>{x.loading_percent.toFixed(2)}</td><td className={x.over_limit?'uni-over':''}>{x.over_limit?'超过':'未超过'}</td></tr>)}</tbody></table></div></>:<p>等待计算工具。数值结果、图表和 PDF 共用同一数据。</p>}{run?.completed.includes('chart')&&<><img className="uni-chart" alt="线路有功限值比值图" src={artifact('chart')}/><a className="secondary uni-download" href={artifact('chart')} download="线路比值图.png">下载图表 PNG</a></>}{run?.completed.includes('pdf')&&<a className="primary uni-download" href={artifact('pdf')} download="演示线路分析.pdf">下载图文 PDF</a>}</article></div>

      <div hidden={tab!=='history'}><article className="unified-panel"><h2>调用记录</h2><details className="wave-event-log"><summary>图中推进记录</summary><ol data-wave-event-log=""/></details>{csvTask?.session_id===context.session&&csvTask?.state.input_id&&<details open><summary>{csvTask.prompt}</summary><p>CSV 输入 · {csvTask.state.input_id}</p><p>执行状态 · {csvTask.status}</p><ol>{csvTask.events?.map(e=><li key={e.seq}>{e.title}</li>)}</ol>{csvTask.state.report_id&&<a href={'/api/assets/'+csvTask.state.report_id+'/download'} download>下载分析报告</a>}</details>}{run&&<details open key={run.id}><summary>{run.prompt}</summary><p>起始快照 v{run.snapshot_version}</p>{run.initial_rows?.map(r=><small className="uni-field" key={r.line_id}>{r.line_id} · {r.active_power_mw} MW / {r.limit_mw} MW</small>)}<ol>{run.events.map(e=><li key={e.seq}><RecordTime value={e.time}/> · {e.label}</li>)}</ol></details>}{demoHistory?.map(r=><details key={r.id} onToggle={event=>openStoredRecord(r,event.currentTarget.open)}><summary ref={r.id===guideRunId?guidedSummary:undefined} data-guide-record={r.id}><RecordTime value={r.created}/> · {{all:'全部',time:'时间',space:'空间',spacetime:'时空'}[r.target as ConfirmedKesGoal['target']]}指标</summary><p>{r.planner==='kes'?'KES 目标':'目标'}：{r.threshold!=null?r.axis+' '+comparisonSymbol[(r.op||'gte') as ConfirmedKesGoal['op']]+' '+r.threshold+'%':'取得所选指标'} · {goalResult(r)||r.status}</p>{r.goal_text&&<p>原始目标：{r.goal_text}</p>}<p>起始数据：{Object.entries(r.initial).map(([k,v])=>k+' = '+v).join('、')}</p><ol>{r.events.map((e:any)=><li key={e.seq}>{e.label} · K {e.before} → {e.after}<small className="uni-field">{Object.keys(e.outputs).join('、')}</small></li>)}</ol></details>)}{runs.map(r=><button className={'uni-run '+(r.id===run?.id?'selected':'')} key={r.id} disabled={busy} onClick={()=>action(async()=>{putRun(await get('/runs/'+r.id));setTab('history')})}><span>{r.prompt}</span><small>v{r.snapshot_version} · {r.completed.length}/5</small></button>)}{historyEmpty&&<p>创建任务后自动保存轨迹。</p>}</article></div>
    </div>

   </aside>
  </div>
 </section>
}
