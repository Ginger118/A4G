import {MotionPresence} from './MotionPresence';
import {inferMode,predictDraft,actionMode} from './rag-intent';
import DocumentCards from './DocumentCards';
import EvidenceText from './EvidenceText';
import {WebResultItem,WebSearchReceipt,ProviderAttempts} from './WebSearchReceipt';
import {ComposerMenu,Dictation} from './ComposerControls';
import {ComposerFileList,ExistingFiles,useComposerFiles,useFileDrop} from './ComposerFiles';
import {assetCaption} from './workspace-files';
import {guideExampleText,type GuideEvent} from './guide-state';
import type {WorkspaceFile} from './workspace-files';
import {useEffect,useRef,useState} from 'react';
import type {ReactNode} from 'react';
import {readEventStream} from '../sse';
import './chat.css';

export type ComposerMode='chat'|'upstream'|'unified';
const modeNames:Record<ComposerMode,string>={chat:'聊天',upstream:'资料检索',unified:'工作'};
type BusinessKind='chat'|'retrieval'|'work';
const kindMode:Record<BusinessKind,ComposerMode>={chat:'chat',retrieval:'upstream',work:'unified'};
const modeKind:Record<ComposerMode,BusinessKind>={chat:'chat',upstream:'retrieval',unified:'work'};
type Turn={web_enabled?:boolean;artifacts?:Record<string,string>;drive_receipts?:Record<string,{label:string;status:string;name:string}>;kind?:BusinessKind;expected_kind?:BusinessKind;example?:boolean;run_id?:string;run_type?:'kes'|'unified';id:string;role:'user'|'assistant';content:string;status?:'streaming'|'complete'|'error'|'stopped';sources?:any[];contract?:any;steps?:any[];error?:string;taskId?:string;files?:WorkspaceFile[]};
type Props={welcomeVisible:boolean;guideExample?:number;guideListening?:boolean;onGuideEvent?:(event:GuideEvent)=>void;picker:ReactNode;active:boolean;guided:boolean;assets:WorkspaceFile[];intentMode:ComposerMode;onIntentMode:(mode:ComposerMode)=>void;sessionTitle?:string;onSessionChange:(sid:string)=>void;onOpenRun:(id:string)=>void;onBosGoal:(q:string,sid:string)=>boolean;mode:'live'|'demo';resetKey:number;selection:any;seed:string;onBusy:(busy:boolean)=>void;onRefresh:()=>Promise<any>;onTask:(task:any)=>void;onUpload:(kind:'dataset'|'knowledge')=>void;onImage:()=>void;onSeed:()=>Promise<void>;onPlan:(q:string,answer?:string,session?:string,field?:string)=>void;renderMarkdown:(text:string)=>ReactNode};
const glyphs:Record<string,string>={globe:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM3.5 12h17M12 3c4.7 5.1 4.7 12.9 0 18-4.7-5.1-4.7-12.9 0-18Z',panel:'M3 4h18v16H3zM15 4v16',left:'M3 4h18v16H3zM9 4v16',send:'M12 19V5m-6 6 6-6 6 6',stop:'M7 7h10v10H7z',plus:'M12 5v14M5 12h14',close:'m6 6 12 12M6 18 18 6',down:'M12 4v16m-5-5 5 5 5-5',file:'M5 3h9l5 5v13H5zM14 3v6h5',copy:'M9 9h11v11H9zM5 15H3V3h12v2',link:'m10 13 4-4M8 16l-1 1a4 4 0 0 1-6-6l5-5a4 4 0 0 1 6 0m0 2 1-1a4 4 0 0 1 6 6l-5 5a4 4 0 0 1-6 0',check:'m5 12 4 4L19 6',image:'M3 3h18v18H3z M3 17l6-6 5 5 3-3 4 4',clock:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 7v5l3 2'};
function G({name,size=18}:{name:string;size?:number}){return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={glyphs[name]||glyphs.file}/></svg>}
async function api(path:string,body?:unknown,signal?:AbortSignal){const r=await fetch('/api'+path,{signal,method:body===undefined?'GET':'POST',credentials:'include',headers:body===undefined?{}:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});if(!r.ok){const e=await r.json();throw new Error(typeof e.detail==='string'?e.detail:'请求失败');}return r.json();}
const stageNames:Record<string,string>={intention_parse:'理解问题',entity_confirm:'确认材料',clarify_check:'检查条件',clarification:'整理补充问题',recall:'检索资料',result_fusion:'组织回答',validate_contract:'校验任务草案',model:'生成回答',web_search:'正在检索网页',web_synthesis:'根据网页来源整理回答',tool_started:'正在调用工具',tool_completed:'工具已返回',planner_started:'选择下一步',planner_decision:'已确定下一步',task_completed:'任务已完成'};
const contractStatus:Record<string,string>={answered:'已回答',needs_clarification:'待补充条件',needs_evidence:'待补充依据',ready_for_planner:'草案待规划器检查',target_parsed:'已解析字段目标',observed:'已读本地观测',no_observation:'暂无观测'};
function TypedText({text,delay=0}:{text:string;delay?:number}){
 return <span className="typed-copy"><span className="typed-accessible">{text}</span><span aria-hidden="true">{Array.from(text,(ch,i)=><span key={i} style={{animationDelay:(delay+i*75)+'ms'}}>{ch}</span>)}</span></span>;
}
function historyTurn(t:any):Turn {
 const failed=t.status==='failed', stopped=t.status==='interrupted'||t.status==='cancelled';
 return {...t,taskId:t.task_id,status:failed?'error':stopped?'stopped':'complete'};
}
export default function ChatWorkspace(p:Props){
 const [turns,setTurns]=useState<Turn[]>([]),[question,setQuestion]=useState(''),[busy,setBusy]=useState(false);
 const [session,setSession]=useState(''),[pickedDataset,setPickedDataset]=useState(''),[scene,setScene]=useState(''),[snapshot,setSnapshot]=useState('');
 const [open,setOpen]=useState(()=>{try{return localStorage.getItem('a4g-inspector')==='open'&&window.innerWidth>1100;}catch{return false;}}),[tab,setTab]=useState<'task'|'sources'|'plan'|'materials'>('task'),[inspected,setInspected]=useState('');
 const [error,setError]=useState(''),[copied,setCopied]=useState(''),[atBottom,setAtBottom]=useState(true);
 const scroll=useRef<HTMLDivElement>(null),input=useRef<HTMLTextAreaElement>(null),abort=useRef<AbortController|null>(null),liveTask=useRef(''),stick=useRef(true),busyRef=useRef(false),loadVersion=useRef(0);
 const [manualMode,setManualMode]=useState(false),[composing,setComposing]=useState(false);
 const returningFromWork=useRef(false),workOffscreen=useRef(false);
 const [tested,setTested]=useState(false),[loading,setLoading]=useState(false);
 const [webEnabled,setWebEnabled]=useState(false);
 const workMode=p.intentMode,setWorkMode=p.onIntentMode;

 const localFiles=useRef<HTMLInputElement>(null),existingFiles=useRef<HTMLDialogElement>(null);
 const files=useComposerFiles(p.resetKey,p.onRefresh);
 const drop=useFileDrop(files.enqueue,busy);
 const docs=files.selected.filter(a=>a.kind==='knowledge').map(a=>a.id);
 const tables=files.selected.filter(a=>a.kind==='dataset');
 const dataset=tables.length===1?tables[0].id:tables.find(a=>a.id===pickedDataset)?.id||'';
 function showExisting(){existingFiles.current?.showModal();void p.onRefresh().catch(()=>{});}

 const priorMode=useRef<ComposerMode>('chat');
 const prediction=predictDraft(question,docs.length>0,tables.length>0,priorMode.current);
 useEffect(()=>{if(!composing&&!manualMode&&question.trim()&&prediction.confidence!=='pending')setWorkMode(prediction.mode)},[question,prediction.mode,prediction.confidence,manualMode,composing,setWorkMode]);
 const latest=turns.filter(t=>t.role==='assistant').at(-1),detail=turns.find(t=>t.id===inspected)||latest;
 const update=(id:string,fn:(t:Turn)=>Turn)=>setTurns(v=>v.map(t=>t.id===id?fn(t):t));
 const panel=(value:boolean)=>{setOpen(value);try{localStorage.setItem('a4g-inspector',value?'open':'closed');}catch{}};

 useEffect(()=>{if(scroll.current&&stick.current)scroll.current.scrollTop=scroll.current.scrollHeight;},[turns]);
 const previousExample=useRef(p.guideExample||0);
 useEffect(()=>{
  if(!p.guideExample||p.guideExample===previousExample.current)return;
  previousExample.current=p.guideExample;
  setQuestion(guideExampleText);input.current?.focus();
 },[p.guideExample]);
 useEffect(()=>{
  if(p.active&&p.guideListening)p.onGuideEvent?.({type:'draft-changed',value:question});
 },[p.active,p.guideListening,p.onGuideEvent,question]);
 useEffect(()=>{if(input.current){input.current.style.height='auto';input.current.style.height=Math.min(180,Math.max(48,input.current.scrollHeight))+'px';}},[question]);
 useEffect(()=>()=>{abort.current?.abort();},[]);
 useEffect(()=>{const media=window.matchMedia('(max-width:1000px)');const changed=()=>{if(media.matches)setOpen(false);};media.addEventListener('change',changed);return()=>media.removeEventListener('change',changed);},[]);
 useEffect(()=>{
  returningFromWork.current=false;
  const version=++loadVersion.current;abort.current?.abort();setWebEnabled(false);setError('');setQuestion(p.seed||'');setTurns([]);setInspected('');setPickedDataset('');setScene('');setSnapshot('');stick.current=true;setAtBottom(true);
  const selected=p.selection;
  setManualMode(Boolean(p.seed));
  priorMode.current='chat';setWorkMode(p.seed?'upstream':'chat');setTested(false);setLoading(false);
  const selectedSession=selected?.upstreamRecord?.session_id||selected?.session_id||'';
  setSession(selectedSession);
  if(!selectedSession||selected?.newSession)return;
  if(selected.state?.input_id){
   const asset=p.assets.find(a=>a.id===selected.state.input_id);
   if(asset)files.add(asset);
   else api('/assets/'+encodeURIComponent(selected.state.input_id)).then(a=>{if(loadVersion.current===version)files.add(a)}).catch(()=>{});
  }
  const controller=new AbortController();setLoading(true);
  api('/sessions/'+encodeURIComponent(selectedSession)+'/turns',undefined,controller.signal).then(({turns:history})=>{
   if(loadVersion.current!==version)return;
   const items:Turn[]=history.map(historyTurn);
   setTurns(items);
   const previous=items.filter(t=>t.role==='user').at(-1)?.kind;
   priorMode.current=previous?kindMode[previous]:'chat';
  }).catch(e=>{if(!controller.signal.aborted)setError(e.message);})
    .finally(()=>{if(loadVersion.current===version)setLoading(false)});
  return ()=>controller.abort();
 },[p.resetKey]);
 useEffect(()=>{
  if(!p.active){workOffscreen.current=true;return;}
  if(!workOffscreen.current||!returningFromWork.current||!session||busy)return;
  workOffscreen.current=false;
  returningFromWork.current=false;
  const controller=new AbortController(),version=loadVersion.current;
  api('/sessions/'+encodeURIComponent(session)+'/turns',undefined,controller.signal).then(({turns:history})=>{
   if(loadVersion.current!==version || busyRef.current || !history.length)return;
   setTurns(history.map(historyTurn));
   const last=history.filter((t:Turn)=>t.role==='user').at(-1);
   if(last?.kind)priorMode.current=kindMode[last.kind as BusinessKind];
   if(last?.run_type==='kes')setQuestion(previous=>previous.trim()===last.content?'':previous);
  }).catch(()=>{});
  return ()=>controller.abort();
 },[p.active,session,busy]);
 function routeExamples(){
  let previous:ComposerMode='chat';
  return turns.filter(t=>t.role==='user'&&t.example&&t.expected_kind).map(t=>{
   previous=inferMode(t.content,false,false,previous);
   return {question:t.content,expected:modeNames[kindMode[t.expected_kind!]],actual:modeNames[previous],ok:t.expected_kind===modeKind[previous]};
  });
 }
 async function send(){
  const q=question.trim();
  if(!q||busyRef.current||files.uploading||loading)return;
  if(files.pending.length){setError('请重试或移除上传失败的文件。');return;}
  const consultSkills=!manualMode || actionMode(q)===workMode;
  const route=manualMode?workMode:inferMode(q,docs.length>0,tables.length>0,priorMode.current);

  if(route==='upstream'&&docs.length>8){setError('资料问答每轮最多选择 8 份知识文档。');return;}
  if(route!=='chat'&&tables.length>1&&!dataset){setError('请选择本轮使用的 CSV。');return;}
  const sid=session||crypto.randomUUID();
  setSession(sid);p.onSessionChange(sid);
  setManualMode(false);priorMode.current=route;setWorkMode(route);

  busyRef.current=true;setBusy(true);p.onBusy(true);setError('');setQuestion('');stick.current=true;setAtBottom(true);
  const id=crypto.randomUUID(),controller=new AbortController();abort.current=controller;liveTask.current='';
  setTurns(v=>[...v,{id:id+'u',role:'user',kind:modeKind[route],content:q,files:files.selected},{id,role:'assistant',kind:modeKind[route],content:'',status:'streaming',sources:[],steps:[]}]);setInspected(id);
  const receive=({event,data}:{event:string;data:any})=>{
   if(event==='session'){setSession(data.session_id);if(data.task_id)liveTask.current=data.task_id;}
   if(event==='answer_delta')update(id,t=>({...t,content:t.content+data.text}));
   if(event==='answer_final')update(id,t=>({...t,content:data.text}));
   if(event==='source_final')update(id,t=>({...t,sources:data.sources}));
   if(event==='source')update(id,t=>({...t,sources:[...(t.sources||[]),data]}));
   if(event==='plan')update(id,t=>({...t,contract:data}));
   if(event==='step')update(id,t=>({...t,steps:[...(t.steps||[]),data],sources:data.stage==='tool_completed'&&Array.isArray(data.payload?.output?.hits)?data.payload.output.hits:t.sources}));
   if(event==='done'){const st=data.state||{};const artifacts={...(st.generated_files||{})};if(st.report_id&&!Object.keys(artifacts).length)artifacts[st.report_id]='分析报告.md';update(id,t=>({...t,status:'complete',artifacts,drive_receipts:st.drive_receipts,taskId:data.task_id||liveTask.current||undefined}));}
  };
  try{
   const matched=consultSkills?await api('/harness/resolve',{prompt:q,mode:p.mode,session_id:sid,file_ids:files.selected.map(f=>f.id)},controller.signal):null;
   if((matched?.skill || matched?.file_action) && (!manualMode || (matched.mode==='retrieval'?'upstream':'unified')===route)){
    const resolvedMode=matched.mode==='retrieval'?'upstream':'unified';setWorkMode(resolvedMode);priorMode.current=resolvedMode;
    setTurns(v=>v.map(t=>t.id===id||t.id===id+'u'?{...t,kind:modeKind[resolvedMode]}:t));
    const job=await api('/harness/runs',{prompt:q,mode:p.mode,session_id:sid,skill_hint:matched.skill||null,file_ids:files.selected.map(f=>f.id),web_enabled:webEnabled},controller.signal);
    liveTask.current=job.id;
    await readEventStream('/tasks/'+job.id+'/events',undefined,controller.signal,receive);
   }else if(route==='unified'&&p.onBosGoal(q,sid)){
    setTurns(v=>v.filter(t=>t.id!==id&&t.id!==id+'u'));
    setQuestion(q);priorMode.current='unified';returningFromWork.current=true;workOffscreen.current=false;
   }else if(route==='unified'){
    returningFromWork.current=true;workOffscreen.current=false;
    const resolved=await api('/intake/resolve',{text:q,scope:{scene,snapshot},document_selected:false,session_id:sid},controller.signal);
    if(resolved.contract){
     setSession(resolved.session_id);p.onPlan(q,resolved.answer,resolved.session_id,resolved.contract.goal?.field_key);
     update(id,t=>({...t,status:'complete',content:resolved.answer,contract:resolved.contract}));
     return;
    }
    if(!dataset){
     const handoff=await api('/sessions/'+encodeURIComponent(sid)+'/work-handoff',{question:q},controller.signal);
     p.onPlan(q,undefined,sid);
     update(id,t=>({...t,status:'complete',content:handoff.answer}));
     return;
    }
    const task=await api('/tasks',{prompt:q,mode:p.mode,dataset_id:dataset,session_id:sid,task_type:'analysis'});liveTask.current=task.id;setSession(task.session_id);p.onTask(task);p.onPlan(q,'已使用所选线路 CSV 创建分析任务。',task.session_id);
    await readEventStream('/tasks/'+task.id+'/events',undefined,controller.signal,receive);p.onTask(await api('/tasks/'+task.id));
   }else{
    const upstream=route==='upstream';
    if(!upstream && webEnabled)update(id,t=>({...t,web_enabled:true}));
    await readEventStream(upstream?'/upstream/stream':'/chat/stream',{question:q,mode:p.mode,session_id:sid,...(upstream?{evidence_only:true,dataset_id:dataset||null,document_ids:docs,scene_ref:scene||null,snapshot_ref:snapshot||null}:{web_enabled:webEnabled})},controller.signal,receive);
   }
  }catch(e){const stopped=(e as Error).name==='AbortError';update(id,t=>({...t,status:stopped?'stopped':'error',error:stopped?'已停止生成，部分内容未作为完整答案保存。':(e as Error).message}));}
  finally{abort.current=null;liveTask.current='';busyRef.current=false;setBusy(false);p.onBusy(false);p.onRefresh().catch(()=>{});input.current?.focus();}
 }
 async function stop(){abort.current?.abort();if(liveTask.current){try{await api('/tasks/'+liveTask.current+'/cancel',{});}catch{/* Streaming chat cancellation is owned by the disconnected generator. */}}}
 async function copy(t:Turn){try{await navigator.clipboard.writeText(t.content);setCopied(t.id);setTimeout(()=>setCopied(''),1600);}catch{setError('复制失败，请直接选择文本复制');}}
 const show=(turn:Turn,target:'task'|'sources'|'plan')=>{setInspected(turn.id);setTab(target);panel(true);};
 return <div className={'chat-layout '+(open?'has-inspector':'')}>
  <section className="conversation" aria-label="对话工作区">
   <header className="conversation-header"><div><strong>序流</strong><span>{p.sessionTitle||p.selection?.sessionRecord?.title||(session?'当前对话':'新对话')}</span></div><button className={'quiet-button '+(open?'selected':'')} aria-label={open?'收起任务面板':'展开任务面板'} aria-expanded={open} onClick={()=>panel(!open)}><G name="panel"/><span>详情</span></button></header>
   <div className="chat-scroll" ref={scroll} onScroll={()=>{const s=scroll.current;if(s){stick.current=s.scrollHeight-s.scrollTop-s.clientHeight<100;setAtBottom(stick.current);}}}>
    {p.selection?.sessionRecord?.example&&turns.some(t=>t.example)&&<div className="route-example-check"><button type="button" onClick={()=>setTested(v=>!v)} aria-expanded={tested}>{tested?'收起验证结果':'验证这段对话的路由'}</button>{tested&&<RouteResults rows={routeExamples()}/>}</div>}
    {loading?<p role="status" className="route-example-check">正在读取对话…</p>:!turns.length?<div className="chat-welcome" key={String(p.resetKey)+p.welcomeVisible} data-typing={p.welcomeVisible}>
     <h1><TypedText text="有什么可以帮你的？"/></h1><div className="prompt-suggestions">{[['解释线路负载比值','chat','用通俗的话解释线路负载比值，并给一个简单例子。'],['根据资料回答','upstream','资料中蓝槐线路的演示复核编号是什么？请给出引用。'],['规划线路分析','unified','分析所选线路 CSV 的有功与限值，并生成报告。']].map(([label,mode,q],index)=><button key={label} onClick={()=>{setManualMode(true);setWorkMode(mode as ComposerMode);setQuestion(q);input.current?.focus();}}><TypedText text={label} delay={780+index*420}/><G name="plus" size={14}/></button>)}</div></div>:<div className="chat-transcript" role="log" aria-label="聊天记录" aria-live="off">{turns.map(t=><article key={t.id} className={'chat-message '+t.role}>
     {t.role==='user'?<div className="user-bubble">{t.content}{!!t.files?.length&&<ul className="sent-file-list">{t.files.map(file=><li key={file.id}><a href={'/api/assets/'+encodeURIComponent(file.id)+'/download'} download={file.name}>{file.name}</a><small>{assetCaption(file)}</small></li>)}</ul>}</div>:<><div className="assistant-label"><span>序</span>序流{t.kind&&<small className="turn-kind">{modeNames[kindMode[t.kind]]}</small>}{t.status==='streaming'&&<small role="status">{t.steps?.at(-1)?.title||stageNames[t.steps?.at(-1)?.stage]||'正在生成'}</small>}</div><div className="chat-answer" aria-busy={t.status==='streaming'}>{t.content?p.renderMarkdown(t.content):t.status==='streaming'?<div className="thinking-indicator"><i/><i/><i/><span>{t.steps?.length?stageNames[t.steps.at(-1).stage]||'正在处理':'正在连接'}</span></div>:null}{t.status==='streaming'&&t.content&&<span className="stream-cursor"/>}</div>{t.artifacts&&Object.keys(t.artifacts).length>0&&<DocumentCards files={t.artifacts} receipts={t.drive_receipts}/>} {t.error&&<div className={'message-note '+(t.status==='error'?'error':'')}><G name="clock" size={14}/>{t.error}</div>}<div className="message-actions"><WebSearchReceipt steps={t.steps} enabled={t.web_enabled} status={t.status} onOpen={()=>show(t,'task')}/>{t.content&&<button aria-label="复制回答" title="复制回答" onClick={()=>copy(t)}><G name={copied===t.id?'check':'copy'} size={15}/></button>}{!!t.sources?.length&&<button onClick={()=>show(t,'sources')}><G name="link" size={14}/>{t.sources.length} {t.sources.every(s=>s.url)?'条网页结果':'个来源'}</button>}{t.run_id&&<button onClick={()=>p.onOpenRun(t.run_id!)}>查看执行记录 ↗</button>}{t.contract&&<button onClick={()=>show(t,'plan')}>{contractStatus[t.contract.status]||'任务草案'}</button>}{t.contract?.status==='ready_for_planner'&&t.contract.goal?.description&&<button onClick={()=>p.onPlan(t.contract.goal.description,undefined,session)}>送入统合编排 ↗</button>}{(t.taskId||!!t.steps?.length)&&<button title="查看任务详情" aria-label="查看任务详情" onClick={()=>show(t,'task')}><G name="panel" size={15}/></button>}</div></>}
    </article>)}</div>}
   </div>
   {!atBottom&&<button className="jump-latest" aria-label="跳到最新消息" onClick={()=>{stick.current=true;setAtBottom(true);if(scroll.current)scroll.current.scrollTop=scroll.current.scrollHeight;}}><G name="down"/></button>}
   <footer className="chat-input-dock">
    <div className="composer-modes" data-mode={workMode} role="group" aria-label="对话模式">{(Object.entries(modeNames) as [ComposerMode,string][]).map(([value,label])=><button type="button" key={value} aria-pressed={workMode===value} disabled={busy} onClick={()=>{setManualMode(true);setWorkMode(value);setError('');}}>{label}</button>)}</div>
    {(question.trim()||manualMode)&&<div className="intent-preview" role="status" aria-live="polite">{manualMode?<><span>手动选择 · {modeNames[workMode]}</span><button type="button" onClick={()=>setManualMode(false)}>恢复自动识别</button></>:composing||prediction.confidence==='pending'?<span>正在判断意图…</span>:<span>{prediction.confidence==='likely'?'预计':'暂定'}{modeNames[prediction.mode]} · {prediction.reason}</span>}</div>}
    <div className={'input-shell'+(drop.dragging?' dragging-files':'')} {...drop.props}>
    {drop.dragging&&<div className="file-drop-hint">松开即可添加文件</div>}
    <ComposerFileList files={files} locked={busy}/>
    {tables.length>1&&workMode!=='chat'&&<label className="composer-table-choice">本轮 CSV <select value={dataset} onChange={e=>setPickedDataset(e.target.value)}><option value="">请选择</option>{tables.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}
    {files.selected.length>0&&workMode==='chat'&&<small className="composer-file-hint">用「资料检索」引用知识文档，用「工作」分析 CSV。</small>}
    <textarea ref={input} onCompositionStart={()=>setComposing(true)} onCompositionEnd={()=>setComposing(false)} data-guide="composer" onFocus={()=>{if(p.guideListening)p.onGuideEvent?.({type:'composer-focused'})}} aria-label="发送消息" placeholder="给序流发送消息…" value={question} maxLength={6000} onChange={e=>setQuestion(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!composing&&!e.nativeEvent.isComposing&&e.nativeEvent.keyCode!==229){e.preventDefault();send();}}}/><div className="input-toolbar"><div className="input-tools"><ComposerMenu align="left" label="添加附件与工具" disabled={busy} trigger={<G name="plus" size={21}/>}>
    {close=><><button type="button" className="composer-action" onClick={()=>{close();localFiles.current?.click()}}>上传本地文件</button><button type="button" className="composer-action" onClick={()=>{close();showExisting()}}>添加已存在的文件</button></>}
    </ComposerMenu>{workMode==='chat'&&<button type="button" className="web-search-toggle" aria-label="联网搜索" aria-pressed={webEnabled} disabled={busy} title={webEnabled?'已开启，可按需检索公开网页':'点击允许本轮对话检索公开网页'} onClick={()=>setWebEnabled(v=>!v)}><G name="globe" size={15}/><span>{webEnabled?'联网已开启':'联网搜索'}</span></button>}<input type="file" ref={localFiles} hidden multiple onChange={e=>{const list=Array.from(e.target.files||[]);e.target.value='';list.forEach(file=>files.enqueue(file));}}/></div><div className="composer-right">{p.picker}
    {p.active&&!busy&&<Dictation key={p.resetKey} input={input} insert={text=>{
      const field=input.current;if(!field)return;
      const start=field.selectionStart,end=field.selectionEnd;
      const addition=text.slice(0,Math.max(0,6000-field.value.length+end-start));
      setQuestion(field.value.slice(0,start)+addition+field.value.slice(end));
      requestAnimationFrame(()=>{field.focus();field.setSelectionRange(start+addition.length,start+addition.length);});
    }}/>}
    {busy?<button className="send-round" aria-label="停止生成" title="停止生成" onClick={stop}><G name="stop" size={18}/></button>:<button className="send-round" data-guide="send" aria-label="发送消息" title="发送消息（Enter）" onClick={send} disabled={!question.trim()||files.uploading||loading}><G name="send" size={19}/></button>}</div></div></div>{error&&<div className="composer-error" role="alert">{error}<button onClick={()=>setError('')} aria-label="关闭提示">×</button></div>}<p className="input-footnote">{p.mode==='demo'?'本地规则演示 · 未调用 AI 模型':'请核对关键数据。'}<span>{p.guided?'＋ 添加材料 · 点击模型调整推理强度':'Shift + Enter 换行'}</span></p></footer>
   <ExistingFiles dialog={existingFiles} assets={p.assets} selected={files.selected} add={files.add} remove={files.remove}/>
  </section>
  <MotionPresence>{open&&<aside className="chat-inspector" aria-label="任务详情面板"><header><div><G name="panel"/><strong>对话详情</strong></div><button aria-label="关闭任务面板" className="quiet-button" onClick={()=>panel(false)}><G name="close"/></button></header><nav className="inspector-tabs" aria-label="详情分类">{([['task','任务'],['sources','来源'],['plan','草案'],['materials','材料']] as const).map(([key,label])=><button key={key} aria-selected={tab===key} onClick={()=>setTab(key)}>{label}{key==='sources'&&!!detail?.sources?.length&&<small>{detail.sources.length}</small>}</button>)}</nav><div key={tab} className="inspector-scroll">
   {tab==='task'&&<><div className="inspector-section"><span className="inspector-eyebrow">当前状态</span><h3>{busy?'正在处理':detail?.status==='error'?'本轮未完成':detail?.status==='stopped'?'已停止':detail?'已返回':'准备就绪'}</h3><p>{detail?.contract?contractStatus[detail.contract.status]:workMode==='chat'?'连续对话，逐步生成回答。':'根据任务选择工具或整理草案。'}</p></div><div className="inspector-section"><h4>处理过程</h4>{detail?.steps?.length?detail.steps.filter((s:any)=>s.stage!=='answer_delta').map((s:any,i:number)=><div className="inspector-step" key={i}><span/><div><strong>{s.title||stageNames[s.stage]||s.stage}</strong>{s.payload?.tool_id&&<small>{s.payload.tool_id}</small>}{s.stage==='web_search'&&<ProviderAttempts attempts={s.attempts}/>}</div></div>):<p className="inspector-empty">开始对话后，在这里查看实际处理过程。</p>}</div>{detail?.taskId&&<div className="inspector-section"><a className="inspector-link" href={'/api/tasks/'+detail.taskId+'/trace'} target="_blank" rel="noreferrer"><G name="file" size={15}/>下载执行轨迹</a></div>}</>}
   {tab==='sources'&&<div className="inspector-section"><h3>{detail?.sources?.some(s=>s.url)?'本轮检索结果':'引用来源'}</h3>{detail?.sources?.length?detail.sources.map((h:any,i:number)=>h.url?<WebResultItem key={i} source={h} index={i}/>:<details className="source-item" key={i}><summary><span>{i+1}</span><div><strong>{h.document}</strong><small>{h.page?`第 ${h.page} 页 · `:''}片段 {h.chunk_id}</small></div></summary><p><EvidenceText text={h.text} terms={h.highlights}/></p>{h.page&&<a target="_blank" rel="noreferrer" href={'/api/documents/'+h.document_id+'/original#page='+h.page}>查看原 PDF ↗</a>}</details>):<p className="inspector-empty">本轮没有可展示的来源。</p>}</div>}
   {tab==='plan'&&<div className="inspector-section"><span className="inspector-eyebrow">任务理解</span><h3>{detail?.contract?contractStatus[detail.contract.status]:'还没有任务草案'}</h3>{detail?.contract?<><p>{detail.contract.goal?.description||detail.contract.goal?.field_key}</p>{detail.contract.missing_fields?.length>0&&<div className="clarification-list"><h4>需要补充</h4>{detail.contract.missing_fields.map((m:string)=><p key={m}>• {m}</p>)}</div>}{detail.contract.plan_steps?.map((s:any,i:number)=><div className="plan-step" key={s.step_id}><span>{i+1}</span><div><strong>{s.purpose}</strong><small>{s.capability_id}</small></div></div>)}<div className="scope-note">{detail.contract.schema_version==='bos.intent.v1'?'字段目标与本地观测分别记录。':'此处为只读草案，未授予执行权限；下游规划器尚未接入。'}</div><details className="contract-json"><summary>查看结构化契约</summary><pre>{JSON.stringify(detail.contract,null,2)}</pre></details></>:<p className="inspector-empty">选择“工作模式”可提交业务目标并进入编排。</p>}</div>}
   {tab==='materials'&&<><div className="inspector-section"><span className="inspector-eyebrow">本轮材料</span><h3>数据与知识</h3>{files.selected.length?<ul className="inspector-materials">{files.selected.map(a=><li key={a.id}><a href={'/api/assets/'+encodeURIComponent(a.id)+'/download'} download={a.name}>{a.name}</a><small>{assetCaption(a)}</small></li>)}</ul>:<p className="inspector-empty">尚未添加本轮文件。</p>}<div className="material-buttons"><button disabled={busy} onClick={showExisting}>添加已有文件</button><button disabled={busy} onClick={p.onImage}>识别图片</button></div><p className="field-help">「资料问答」使用选中的知识文档；未选择时检索当前账号的知识库。</p><button className="inspector-link" disabled={busy} onClick={p.onSeed}>载入演示示例</button></div><details className="inspector-section advanced-scope"><summary>BOS 数据范围（可选）</summary><label className="inspector-field">场景<input aria-label="BOS 场景" value={scene} disabled={busy} onChange={e=>setScene(e.target.value)}/></label><label className="inspector-field">断面 / 快照<input aria-label="BOS 断面" value={snapshot} disabled={busy} onChange={e=>setSnapshot(e.target.value)}/></label><p className="field-help">项目和设备可在指令中填写，例如“项目 P1，设备 G1”。在工作模式下可查询本地观测与字段目标。</p></details></>}
  </div></aside>}</MotionPresence>
 </div>;
}

function RouteResults({rows}:{rows:{question:string;expected:string;actual:string;ok:boolean}[]}) {
 return <div aria-live="polite"><strong>路由验证 {rows.filter(row=>row.ok).length} / {rows.length} 通过</strong>
  <ol>{rows.map(row=><li key={row.question}><span>{row.question}</span><small>预期 {row.expected} · 实际 {row.actual} · {row.ok?'通过':'待核对'}</small></li>)}</ol></div>;
}
