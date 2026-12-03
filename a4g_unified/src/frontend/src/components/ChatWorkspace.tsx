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
const modeNames:Record<ComposerMode,string>={chat:'聊天',upstream:'资料问答',unified:'工作模式'};
type Turn={id:string;role:'user'|'assistant';content:string;status?:'streaming'|'complete'|'error'|'stopped';sources?:any[];contract?:any;steps?:any[];error?:string;taskId?:string;files?:WorkspaceFile[]};
type Props={guideExample?:number;guideListening?:boolean;onGuideEvent?:(event:GuideEvent)=>void;picker:ReactNode;active:boolean;guided:boolean;assets:WorkspaceFile[];intentMode:ComposerMode;onIntentMode:(mode:ComposerMode)=>void;onBosGoal:(q:string)=>boolean;mode:'live'|'demo';resetKey:number;selection:any;seed:string;onBusy:(busy:boolean)=>void;onRefresh:()=>Promise<any>;onTask:(task:any)=>void;onUpload:(kind:'dataset'|'knowledge')=>void;onImage:()=>void;onSeed:()=>Promise<void>;onPlan:(q:string,answer?:string,session?:string,field?:string)=>void;renderMarkdown:(text:string)=>ReactNode};
const glyphs:Record<string,string>={panel:'M3 4h18v16H3zM15 4v16',left:'M3 4h18v16H3zM9 4v16',send:'M12 19V5m-6 6 6-6 6 6',stop:'M7 7h10v10H7z',plus:'M12 5v14M5 12h14',close:'m6 6 12 12M6 18 18 6',down:'M12 4v16m-5-5 5 5 5-5',file:'M5 3h9l5 5v13H5zM14 3v6h5',copy:'M9 9h11v11H9zM5 15H3V3h12v2',link:'m10 13 4-4M8 16l-1 1a4 4 0 0 1-6-6l5-5a4 4 0 0 1 6 0m0 2 1-1a4 4 0 0 1 6 6l-5 5a4 4 0 0 1-6 0',check:'m5 12 4 4L19 6',image:'M3 3h18v18H3z M3 17l6-6 5 5 3-3 4 4',clock:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 7v5l3 2'};
function G({name,size=18}:{name:string;size?:number}){return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={glyphs[name]||glyphs.file}/></svg>}
async function api(path:string,body?:unknown,signal?:AbortSignal){const r=await fetch('/api'+path,{signal,method:body===undefined?'GET':'POST',credentials:'include',headers:body===undefined?{}:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});if(!r.ok){const e=await r.json();throw new Error(typeof e.detail==='string'?e.detail:'请求失败');}return r.json();}
const stageNames:Record<string,string>={intention_parse:'理解问题',entity_confirm:'确认材料',clarify_check:'检查条件',clarification:'整理补充问题',recall:'检索资料',result_fusion:'组织回答',validate_contract:'校验任务草案',model:'生成回答',tool_started:'正在调用工具',tool_completed:'工具已返回',planner_started:'选择下一步',planner_decision:'已确定下一步',task_completed:'任务已完成'};
const contractStatus:Record<string,string>={answered:'已回答',needs_clarification:'待补充条件',needs_evidence:'待补充依据',ready_for_planner:'草案待规划器检查',target_parsed:'已解析字段目标',observed:'已读本地观测',no_observation:'暂无观测'};
export default function ChatWorkspace(p:Props){
 const [turns,setTurns]=useState<Turn[]>([]),[question,setQuestion]=useState(''),[busy,setBusy]=useState(false);
 const [session,setSession]=useState(''),[pickedDataset,setPickedDataset]=useState(''),[scene,setScene]=useState(''),[snapshot,setSnapshot]=useState('');
 const [open,setOpen]=useState(()=>{try{return localStorage.getItem('a4g-inspector')==='open'&&window.innerWidth>1100;}catch{return false;}}),[tab,setTab]=useState<'task'|'sources'|'plan'|'materials'>('task'),[inspected,setInspected]=useState('');
 const [error,setError]=useState(''),[copied,setCopied]=useState(''),[atBottom,setAtBottom]=useState(true);
 const scroll=useRef<HTMLDivElement>(null),input=useRef<HTMLTextAreaElement>(null),abort=useRef<AbortController|null>(null),liveTask=useRef(''),stick=useRef(true),busyRef=useRef(false),loadVersion=useRef(0);
 const workMode=p.intentMode,setWorkMode=p.onIntentMode;
 const localFiles=useRef<HTMLInputElement>(null),existingFiles=useRef<HTMLDialogElement>(null);
 const files=useComposerFiles(p.resetKey,p.onRefresh);
 const drop=useFileDrop(files.enqueue,busy);
 const docs=files.selected.filter(a=>a.kind==='knowledge').map(a=>a.id);
 const tables=files.selected.filter(a=>a.kind==='dataset');
 const dataset=tables.length===1?tables[0].id:tables.find(a=>a.id===pickedDataset)?.id||'';
 function showExisting(){existingFiles.current?.showModal();void p.onRefresh().catch(()=>{});}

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
  const version=++loadVersion.current;abort.current?.abort();setError('');setQuestion(p.seed||'');setTurns([]);setInspected('');setPickedDataset('');setScene('');setSnapshot('');stick.current=true;setAtBottom(true);
  const selected=p.selection;
  if(!selected){setSession('');if(p.seed)setWorkMode('upstream');return;}
  const h=selected.upstreamRecord,selectedSession=h?.session_id||selected.session_id;
  setSession(selectedSession);setWorkMode(h?.response?.contract?.schema_version==='bos.intent.v1'?'unified':h?'upstream':selected.state?.task_type==='chat'?'chat':'unified');
  if(!h&&selected.state?.input_id){
   const asset=p.assets.find(a=>a.id===selected.state.input_id);
   if(asset)files.add(asset);
   else api('/assets/'+encodeURIComponent(selected.state.input_id)).then(a=>{if(loadVersion.current===version)files.add(a)}).catch(()=>{});
  }
  Promise.all([api('/conversations/'+selectedSession),api('/upstream/sessions')]).then(async([messages,history])=>{
   if(loadVersion.current!==version)return;
   const items:any[]=messages.map((m:any,i:number)=>({...m,id:'history-'+i,order:m.created,status:'complete'}));
   for(const row of history.filter((x:any)=>x.session_id===selectedSession)){
    items.push({id:row.id+'u',role:'user',content:row.question,order:row.created+'a'});
    items.push({id:row.id,role:'assistant',content:row.response.answer,contract:row.response.contract,sources:row.response.sources,status:'complete',order:row.created+'b'});
   }
   if(!items.length&&h){items.push({id:h.id+'u',role:'user',content:h.question,order:h.created},{id:h.id,role:'assistant',content:h.response.answer,contract:h.response.contract,sources:h.response.sources,status:'complete',order:h.created+'b'});}
   if(!h&&selected.state?.task_type!=='chat'){
    let content=selected.result||selected.error||'任务仍在处理。';
    if(selected.state?.report_id){const report=await api('/assets/'+selected.state.report_id);content=report.content;}
    if(loadVersion.current!==version)return;
    setTurns([{id:selected.id+'u',role:'user',content:selected.prompt},{id:selected.id,role:'assistant',content,status:['failed','cancelled','interrupted'].includes(selected.status)?'error':'complete',error:selected.error,taskId:selected.id,steps:selected.events||[]}]);return;
   }
   if(!h&&['failed','cancelled','interrupted'].includes(selected.status))items.push({id:selected.id+'partial',role:'assistant',content:selected.result||'',status:selected.status==='failed'?'error':'stopped',error:selected.error||'本轮未完成',taskId:selected.id,order:selected.updated});
   setTurns(items.sort((a,b)=>a.order.localeCompare(b.order)));
  }).catch(e=>{if(loadVersion.current===version)setError(e.message);});
 },[p.resetKey]);
 async function send(){
  const q=question.trim();
  if(!q||busyRef.current||files.uploading)return;
  if(files.pending.length){setError('请重试或移除上传失败的文件。');return;}
  if(workMode!=='upstream'&&p.onBosGoal(q))return;
  if(workMode==='upstream'&&docs.length>8){setError('资料问答每轮最多选择 8 份知识文档。');return;}
  if(workMode!=='chat'&&tables.length>1&&!dataset){setError('请选择本轮使用的 CSV。');return;}
  busyRef.current=true;setBusy(true);p.onBusy(true);setError('');setQuestion('');stick.current=true;setAtBottom(true);
  const id=crypto.randomUUID(),controller=new AbortController();abort.current=controller;liveTask.current='';
  setTurns(v=>[...v,{id:id+'u',role:'user',content:q,files:files.selected},{id,role:'assistant',content:'',status:'streaming',sources:[],steps:[]}]);setInspected(id);
  const receive=({event,data}:{event:string;data:any})=>{
   if(event==='session'){setSession(data.session_id);if(data.task_id)liveTask.current=data.task_id;}
   if(event==='answer_delta')update(id,t=>({...t,content:t.content+data.text}));
   if(event==='answer_final')update(id,t=>({...t,content:data.text}));
   if(event==='source')update(id,t=>({...t,sources:[...(t.sources||[]),data]}));
   if(event==='plan')update(id,t=>({...t,contract:data}));
   if(event==='step')update(id,t=>({...t,steps:[...(t.steps||[]),data],sources:data.stage==='tool_completed'&&Array.isArray(data.payload?.output?.hits)?data.payload.output.hits:t.sources}));
   if(event==='done')update(id,t=>({...t,status:'complete',taskId:data.task_id||liveTask.current||undefined}));
  };
  try{
   if(workMode==='unified'){
    const resolved=await api('/intake/resolve',{text:q,scope:{scene,snapshot},document_selected:false,session_id:session},controller.signal);
    if(resolved.contract){
     setSession(resolved.session_id);p.onPlan(q,resolved.answer,resolved.session_id,resolved.contract.goal?.field_key);
     update(id,t=>({...t,status:'complete',content:resolved.answer,contract:resolved.contract}));
     return;
    }
    if(!dataset){
     const sid=session||crypto.randomUUID();
     setSession(sid);p.onPlan(q,undefined,sid);
     update(id,t=>({...t,status:'complete',content:'已进入业务编排。'}));
     return;
    }
    const task=await api('/tasks',{prompt:q,mode:p.mode,dataset_id:dataset,session_id:session,task_type:'analysis'});liveTask.current=task.id;setSession(task.session_id);p.onTask(task);p.onPlan(q,'已使用所选线路 CSV 创建分析任务。',task.session_id);
    await readEventStream('/tasks/'+task.id+'/events',undefined,controller.signal,receive);p.onTask(await api('/tasks/'+task.id));
   }else{
    const upstream=workMode==='upstream';
    await readEventStream(upstream?'/upstream/stream':'/chat/stream',{question:q,mode:p.mode,session_id:session,...(upstream?{dataset_id:dataset||null,document_ids:docs,scene_ref:scene||null,snapshot_ref:snapshot||null}:{})},controller.signal,receive);
   }
  }catch(e){const stopped=(e as Error).name==='AbortError';update(id,t=>({...t,status:stopped?'stopped':'error',error:stopped?'已停止生成，部分内容未作为完整答案保存。':(e as Error).message}));}
  finally{abort.current=null;liveTask.current='';busyRef.current=false;setBusy(false);p.onBusy(false);p.onRefresh().catch(()=>{});input.current?.focus();}
 }
 async function stop(){abort.current?.abort();if(liveTask.current){try{await api('/tasks/'+liveTask.current+'/cancel',{});}catch{/* Streaming chat cancellation is owned by the disconnected generator. */}}}
 async function copy(t:Turn){try{await navigator.clipboard.writeText(t.content);setCopied(t.id);setTimeout(()=>setCopied(''),1600);}catch{setError('复制失败，请直接选择文本复制');}}
 const show=(turn:Turn,target:'task'|'sources'|'plan')=>{setInspected(turn.id);setTab(target);panel(true);};
 return <div className={'chat-layout '+(open?'has-inspector':'')}>
  <section className="conversation" aria-label="对话工作区">
   <header className="conversation-header"><div><strong>序流</strong><span>{session?'当前对话':'新对话'}</span></div><button className={'quiet-button '+(open?'selected':'')} aria-label={open?'收起任务面板':'展开任务面板'} aria-expanded={open} onClick={()=>panel(!open)}><G name="panel"/><span>详情</span></button></header>
   <div className="chat-scroll" ref={scroll} onScroll={()=>{const s=scroll.current;if(s){stick.current=s.scrollHeight-s.scrollTop-s.clientHeight<100;setAtBottom(stick.current);}}}>
    {!turns.length?<div className="chat-welcome" key={p.resetKey}><h1><span className="welcome-type">有什么可以帮你？</span></h1><div className="prompt-suggestions">{[['解释线路负载比值','chat','用通俗的话解释线路负载比值，并给一个简单例子。'],['根据资料回答','upstream','资料中蓝槐线路的演示复核编号是什么？请给出引用。'],['梳理分析步骤','upstream','为已选线路 CSV 制定给定有功限值检查与报告的分析步骤。']].map(([label,mode,q])=><button key={label} onClick={()=>{setWorkMode(mode as ComposerMode);setQuestion(q);input.current?.focus();}}><span className="welcome-type" style={{animationTimingFunction:`steps(${label.length},end)`}}>{label}</span><G name="plus" size={14}/></button>)}</div></div>:<div className="chat-transcript" role="log" aria-label="聊天记录" aria-live="off">{turns.map(t=><article key={t.id} className={'chat-message '+t.role}>
     {t.role==='user'?<div className="user-bubble">{t.content}{!!t.files?.length&&<ul className="sent-file-list">{t.files.map(file=><li key={file.id}><a href={'/api/assets/'+encodeURIComponent(file.id)+'/download'} download={file.name}>{file.name}</a><small>{assetCaption(file)}</small></li>)}</ul>}</div>:<><div className="assistant-label"><span>序</span>序流{t.status==='streaming'&&<small>正在生成</small>}</div><div className="chat-answer" aria-busy={t.status==='streaming'}>{t.content?p.renderMarkdown(t.content):t.status==='streaming'?<div className="thinking-indicator"><i/><i/><i/><span>{t.steps?.length?stageNames[t.steps.at(-1).stage]||'正在处理':'正在连接'}</span></div>:null}{t.status==='streaming'&&t.content&&<span className="stream-cursor"/>}</div>{t.error&&<div className={'message-note '+(t.status==='error'?'error':'')}><G name="clock" size={14}/>{t.error}</div>}<div className="message-actions">{t.content&&<button aria-label="复制回答" title="复制回答" onClick={()=>copy(t)}><G name={copied===t.id?'check':'copy'} size={15}/></button>}{!!t.sources?.length&&<button onClick={()=>show(t,'sources')}><G name="link" size={14}/>{t.sources.length} 个来源</button>}{t.contract&&<button onClick={()=>show(t,'plan')}>{contractStatus[t.contract.status]||'任务草案'}</button>}{t.contract?.status==='ready_for_planner'&&t.contract.goal?.description&&<button onClick={()=>p.onPlan(t.contract.goal.description)}>送入统合编排 ↗</button>}{(t.taskId||!!t.steps?.length)&&<button title="查看任务详情" aria-label="查看任务详情" onClick={()=>show(t,'task')}><G name="panel" size={15}/></button>}</div></>}
    </article>)}</div>}
   </div>
   {!atBottom&&<button className="jump-latest" aria-label="跳到最新消息" onClick={()=>{stick.current=true;setAtBottom(true);if(scroll.current)scroll.current.scrollTop=scroll.current.scrollHeight;}}><G name="down"/></button>}
   <footer className="chat-input-dock">
    <div className="composer-modes" role="group" aria-label="对话模式">{(Object.entries(modeNames) as [ComposerMode,string][]).map(([value,label])=><button type="button" key={value} aria-pressed={workMode===value} disabled={busy} onClick={()=>{setWorkMode(value);setError('');}}>{label}</button>)}</div>
    <div className={'input-shell'+(drop.dragging?' dragging-files':'')} {...drop.props}>
    {drop.dragging&&<div className="file-drop-hint">松开即可添加文件</div>}
    <ComposerFileList files={files} locked={busy}/>
    {tables.length>1&&workMode!=='chat'&&<label className="composer-table-choice">本轮 CSV <select value={dataset} onChange={e=>setPickedDataset(e.target.value)}><option value="">请选择</option>{tables.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}
    {files.selected.length>0&&workMode==='chat'&&<small className="composer-file-hint">用「资料问答」引用知识文档，用「工作模式」分析 CSV。</small>}
    <textarea ref={input} data-guide="composer" onFocus={()=>{if(p.guideListening)p.onGuideEvent?.({type:'composer-focused'})}} aria-label="发送消息" placeholder="给序流发送消息…" value={question} maxLength={6000} onChange={e=>setQuestion(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();send();}}}/><div className="input-toolbar"><div className="input-tools"><ComposerMenu align="left" label="添加附件与工具" disabled={busy} trigger={<G name="plus" size={21}/>}>
    {close=><><button type="button" className="composer-action" onClick={()=>{close();localFiles.current?.click()}}>上传本地文件</button><button type="button" className="composer-action" onClick={()=>{close();showExisting()}}>添加已存在的文件</button></>}
    </ComposerMenu><input type="file" ref={localFiles} hidden multiple onChange={e=>{const list=Array.from(e.target.files||[]);e.target.value='';list.forEach(file=>files.enqueue(file));}}/></div><div className="composer-right">{p.picker}
    {p.active&&!busy&&<Dictation key={p.resetKey} input={input} insert={text=>{
      const field=input.current;if(!field)return;
      const start=field.selectionStart,end=field.selectionEnd;
      const addition=text.slice(0,Math.max(0,6000-field.value.length+end-start));
      setQuestion(field.value.slice(0,start)+addition+field.value.slice(end));
      requestAnimationFrame(()=>{field.focus();field.setSelectionRange(start+addition.length,start+addition.length);});
    }}/>}
    {busy?<button className="send-round" aria-label="停止生成" title="停止生成" onClick={stop}><G name="stop" size={18}/></button>:<button className="send-round" data-guide="send" aria-label="发送消息" title="发送消息（Enter）" onClick={send} disabled={!question.trim()||files.uploading}><G name="send" size={19}/></button>}</div></div></div>{error&&<div className="composer-error" role="alert">{error}<button onClick={()=>setError('')} aria-label="关闭提示">×</button></div>}<p className="input-footnote">{p.mode==='demo'?'本地规则演示 · 未调用 AI 模型':'请核对关键数据。'}<span>{p.guided?'＋ 添加材料 · 点击模型调整推理强度':'Shift + Enter 换行'}</span></p></footer>
   <ExistingFiles dialog={existingFiles} assets={p.assets} selected={files.selected} add={files.add} remove={files.remove}/>
  </section>
  {open&&<aside className="chat-inspector" aria-label="任务详情面板"><header><div><G name="panel"/><strong>对话详情</strong></div><button aria-label="关闭任务面板" className="quiet-button" onClick={()=>panel(false)}><G name="close"/></button></header><nav className="inspector-tabs" aria-label="详情分类">{([['task','任务'],['sources','来源'],['plan','草案'],['materials','材料']] as const).map(([key,label])=><button key={key} aria-selected={tab===key} onClick={()=>setTab(key)}>{label}{key==='sources'&&!!detail?.sources?.length&&<small>{detail.sources.length}</small>}</button>)}</nav><div className="inspector-scroll">
   {tab==='task'&&<><div className="inspector-section"><span className="inspector-eyebrow">当前状态</span><h3>{busy?'正在处理':detail?.status==='error'?'本轮未完成':detail?.status==='stopped'?'已停止':detail?'已返回':'准备就绪'}</h3><p>{detail?.contract?contractStatus[detail.contract.status]:workMode==='chat'?'连续对话，逐步生成回答。':'根据任务选择工具或整理草案。'}</p></div><div className="inspector-section"><h4>处理过程</h4>{detail?.steps?.length?detail.steps.filter((s:any)=>s.stage!=='answer_delta').map((s:any,i:number)=><div className="inspector-step" key={i}><span/><div><strong>{s.title||stageNames[s.stage]||s.stage}</strong>{s.payload?.tool_id&&<small>{s.payload.tool_id}</small>}</div></div>):<p className="inspector-empty">开始对话后，在这里查看实际处理过程。</p>}</div>{detail?.taskId&&<div className="inspector-section"><a className="inspector-link" href={'/api/tasks/'+detail.taskId+'/trace'} target="_blank" rel="noreferrer"><G name="file" size={15}/>下载执行轨迹</a></div>}</>}
   {tab==='sources'&&<div className="inspector-section"><span className="inspector-eyebrow">回答依据</span><h3>引用来源</h3>{detail?.sources?.length?detail.sources.map((h:any,i:number)=><details className="source-item" key={i}><summary><span>{i+1}</span><div><strong>{h.document}</strong><small>{h.page?`第 ${h.page} 页 · `:''}片段 {h.chunk_id}</small></div></summary><p>{h.text}</p>{h.page&&<a target="_blank" rel="noreferrer" href={'/api/documents/'+h.document_id+'/original#page='+h.page}>查看原 PDF ↗</a>}</details>):<p className="inspector-empty">普通对话不会自动检索资料。选择“资料问答”后，实际引用会显示在这里。</p>}</div>}
   {tab==='plan'&&<div className="inspector-section"><span className="inspector-eyebrow">任务理解</span><h3>{detail?.contract?contractStatus[detail.contract.status]:'还没有任务草案'}</h3>{detail?.contract?<><p>{detail.contract.goal?.description||detail.contract.goal?.field_key}</p>{detail.contract.missing_fields?.length>0&&<div className="clarification-list"><h4>需要补充</h4>{detail.contract.missing_fields.map((m:string)=><p key={m}>• {m}</p>)}</div>}{detail.contract.plan_steps?.map((s:any,i:number)=><div className="plan-step" key={s.step_id}><span>{i+1}</span><div><strong>{s.purpose}</strong><small>{s.capability_id}</small></div></div>)}<div className="scope-note">{detail.contract.schema_version==='bos.intent.v1'?'字段目标与本地观测分别记录。':'此处为只读草案，未授予执行权限；下游规划器尚未接入。'}</div><details className="contract-json"><summary>查看结构化契约</summary><pre>{JSON.stringify(detail.contract,null,2)}</pre></details></>:<p className="inspector-empty">在输入框选择“资料问答”，描述目标，即可确认条件和后续步骤。</p>}</div>}
   {tab==='materials'&&<><div className="inspector-section"><span className="inspector-eyebrow">本轮材料</span><h3>数据与知识</h3>{files.selected.length?<ul className="inspector-materials">{files.selected.map(a=><li key={a.id}><a href={'/api/assets/'+encodeURIComponent(a.id)+'/download'} download={a.name}>{a.name}</a><small>{assetCaption(a)}</small></li>)}</ul>:<p className="inspector-empty">尚未添加本轮文件。</p>}<div className="material-buttons"><button disabled={busy} onClick={showExisting}>添加已有文件</button><button disabled={busy} onClick={p.onImage}>识别图片</button></div><p className="field-help">「资料问答」使用选中的知识文档；未选择时检索当前账号的知识库。</p><button className="inspector-link" disabled={busy} onClick={p.onSeed}>载入演示示例</button></div><details className="inspector-section advanced-scope"><summary>BOS 数据范围（可选）</summary><label className="inspector-field">场景<input aria-label="BOS 场景" value={scene} disabled={busy} onChange={e=>setScene(e.target.value)}/></label><label className="inspector-field">断面 / 快照<input aria-label="BOS 断面" value={snapshot} disabled={busy} onChange={e=>setSnapshot(e.target.value)}/></label><p className="field-help">项目和设备可在指令中填写，例如“项目 P1，设备 G1”。在工作模式下可查询本地观测与字段目标。</p></details></>}
  </div></aside>}
 </div>;
}
