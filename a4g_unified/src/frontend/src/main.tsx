import {inlineMarkdown as inline} from './components/InlineMarkdown';
import AnswerReviews from './components/AnswerReviews';
import EvidenceText from './components/EvidenceText';
import {ModelPicker} from './components/ComposerControls';
import {DictionaryLinks} from './components/TeachingOptimization';
import React, {useEffect, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import './style.css';
import HarnessPanel from './components/HarnessPanel';
import SoftwareAssets from './components/SoftwareAssets';
import ChatWorkspace, {type ComposerMode} from './components/ChatWorkspace';
import {parseKesGoal, type ConfirmedKesGoal, type KesProposal} from './components/kes-goal';
import KesConfirmation from './components/KesConfirmation';
import ProductGuide from './components/ProductGuide';
import {guideReducer,restoreGuide,saveGuide} from './components/guide-state';
import {uploadWorkspaceFile} from './components/workspace-files';
import {useTheme,ThemeToggle} from './theme';
import './theme.css';
import AccountPanel from './components/AccountPanel';
import {useIdentity,HumanCheck,Providers,authApi,AccountLinks} from './components/IdentityControls';
import RetrievalDemo from './components/RetrievalDemo';
import {ConversationArtifacts} from './components/ConversationArtifacts';
import BosWorkspace from './components/BosWorkspace';
import UnifiedWorkspace from './components/UnifiedWorkspace';
import BrandMark from './components/BrandMark';
import ProductLanding from './components/ProductLanding';
import AccessMap from './components/AccessMap';
import './components/access.css';
import RecordDrawer, {sessionKindLabel,type SessionRecord} from './components/RecordDrawer';
import MemoryPanel from './components/MemoryPanel';
import './product.css';
import './motion.css';
import {MotionPresence} from './components/MotionPresence';

type User = {id:string;username:string;role:string};
type Asset = {id:string;name:string;kind:string;created:string;metadata:Record<string,any>;content?:string};
type TraceEvent = {seq:number;type:string;title:string;payload:Record<string,any>;created:string};
type Task = {id:string;session_id:string;prompt:string;mode:string;status:string;created:string;updated:string;result:string;error:string;state:Record<string,any>;events?:TraceEvent[]};
type Settings = {model_preferences?:boolean;live_available:boolean;model:string;vision_model:string;provider_host:string;embedding:string;retrieval:string;version:string;framework:string;framework_version:string;splitter:string;vector_store:string;object_store:string;chunk_size:number;chunk_overlap:number;max_steps:number;tool_timeout:number;tools:any[]};
type Page = 'workspace'|'knowledge'|'files'|'history'|'settings'|'bos'|'unified'|'harness'|'assets';
type IconName = 'home'|'more'|'grid'|'book'|'file'|'history'|'settings'|'plus'|'arrow'|'chevron'|'spark'|'upload'|'check'|'close'|'image'|'download'|'logout'|'play'|'clock'|'search'|'shield'|'menu'|'report'|'link'|'stop';

const paths:Record<IconName,string> = {
 home:'M3 10.5 12 3l9 7.5 M5 9v11h5v-6h4v6h5V9',
 more:'M5 12h.01M12 12h.01M19 12h.01',
 grid:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
 book:'M12 5c-3-2-6-2-9-1v15c3-1 6-1 9 1 3-2 6-2 9-1V4c-3-1-6-1-9 1Zm0 0v15',
 file:'M14 2H5a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V9Zm0 0v7h7M7 13h10M7 17h7',
 history:'M3 11a9 9 0 1 1 2 7M3 4v7h7M12 7v5l3 2', settings:'m12 3 2 3 4-.2.8 3.7 2.7 2.5-2.7 2.5L18 18l-4-.2-2 3-2-3-4 .2-.8-3.5L2.5 12l2.7-2.5L6 5.8l4 .2Zm0 6a3 3 0 1 0 0 6 3 3 0 0 0 0-6',
 plus:'M12 5v14M5 12h14',arrow:'M5 12h14m-5-5 5 5-5 5',chevron:'m9 5 7 7-7 7',
 spark:'m12 2 2.8 7.2L22 12l-7.2 2.8L12 22l-2.8-7.2L2 12l7.2-2.8Zm7 0v4m-2-2h4',
 upload:'M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5', check:'m5 12 4 4L19 6', close:'m6 6 12 12M6 18 18 6',
 image:'M3 3h18v18H3z M3 17l6-6 5 5 3-3 4 4M16 7h.01',download:'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',
 logout:'M9 3H3v18h6M9 12h12m-5-5 5 5-5 5',play:'m8 4 13 8-13 8z',clock:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18m0 4v5l3 2',
 search:'M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14m5 12 6 6',shield:'m12 2 9 4v6c0 5-9 10-9 10S3 17 3 12V6Zm-4 10 3 3 5-6',
 menu:'M4 6h16M4 12h16M4 18h16',report:'M5 3h14v18H5zM8 8h8M8 12h8M8 16h5',link:'m10 13 4-4M8 16l-1 1a4 4 0 0 1-6-6l5-5a4 4 0 0 1 6 0m0 2 1-1a4 4 0 0 1 6 6l-5 5a4 4 0 0 1-6 0',stop:'M6 6h12v12H6z',
};
function Icon({name,size=18,...props}:{name:IconName;size?:number;className?:string}) {return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}><path d={paths[name]}/></svg>}
function Brand(){return <div className="brand"><div className="brand-mark"><span/><span/><span/></div><span>序流<span className="brand-en">AGENT WORKSPACE</span></span></div>}
async function api<T=any>(path:string, data?:unknown):Promise<T>{
 const response=await fetch('/api'+path,{credentials:'include',method:data===undefined?'GET':'POST',headers:data===undefined?{}:{'Content-Type':'application/json'},body:data===undefined?undefined:JSON.stringify(data)});
 if(!response.ok){const error=await response.json().catch(()=>({detail:'服务暂时不可用'}));throw new Error(typeof error.detail==='string'?error.detail:'输入内容不符合要求，请检查后重试');}
 return response.json();
}
function dateText(value:string){return new Date(value).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});}
const statusText:Record<string,string>={pending:'等待执行',running:'执行中',succeeded:'已完成',failed:'未完成',waiting_input:'待补充',cancelled:'已取消',interrupted:'已中断'};
const steps=[['inspect_power_data','读取线路数据','检查字段、单位和线路编号'],['analyze_line_loading','计算负载比值','由代码计算比值与越限结果'],['search_knowledge','检索电力知识','查找说明与引用依据'],['generate_power_report','生成辅助报告','汇总统计、来源与建议']];

function Markdown({text}:{text:string}){
 const lines=text.split('\n'); const output:React.ReactNode[]=[];

 for(let i=0;i<lines.length;i++){
   const line=lines[i];
   if(line.startsWith('```')){const code=[];const language=line.slice(3).trim();i++;while(i<lines.length&&!lines[i].startsWith('```')){code.push(lines[i]);i++;}output.push(<pre className="chat-code" key={i}><span>{language||'code'}</span><code>{code.join('\n')}</code></pre>);}
   else if(line.startsWith('|')&&lines[i+1]?.includes('---')){
     const heads=line.split('|').slice(1,-1);i+=2;const rows=[];
     while(i<lines.length&&lines[i].startsWith('|')){rows.push(lines[i].split('|').slice(1,-1));i++;}i--;
     output.push(<div className="table-scroll" key={i}><table><thead><tr>{heads.map((v,k)=><th key={k}>{inline(v.trim())}</th>)}</tr></thead><tbody>{rows.map((r,k)=><tr key={k}>{r.map((v,j)=><td key={j}>{inline(v.trim())}</td>)}</tr>)}</tbody></table></div>);
   }else if(line.startsWith('### '))output.push(<h3 key={i}>{inline(line.slice(4))}</h3>);
   else if(line.startsWith('## '))output.push(<h2 key={i}>{inline(line.slice(3))}</h2>);
   else if(line.startsWith('# '))output.push(<h1 key={i}>{inline(line.slice(2))}</h1>);
   else if(line.startsWith('> '))output.push(<blockquote key={i}>{inline(line.slice(2))}</blockquote>);
   else if(line.startsWith('- '))output.push(<div className="md-bullet" key={i}>• <span>{inline(line.slice(2))}</span></div>);
   else if(line.trim())output.push(<p key={i}>{inline(line)}</p>);
 }
 return <div className="markdown">{output}</div>;
}

type Theme = 'dark'|'light';
type AuthMode = 'phone'|'register'|'teaching';
const authChangeKey = 'a4g-auth-change';

function AuthScreen({theme,toggleTheme,onLogin,onBack}:{theme:Theme;toggleTheme:()=>void;onLogin:(user:User)=>void;onBack:()=>void}) {
 const [mode,setMode]=useState<AuthMode>('phone');
 const [identifier,setIdentifier]=useState('');
 const [password,setPassword]=useState('');
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState(new URLSearchParams(location.search).get('auth')==='failed'?'第三方授权未完成，请重新登录。':'');
 const [notice,setNotice]=useState('');
 const registering=mode==='register', teaching=mode==='teaching';
 const identity=useIdentity(!teaching);
 async function socialLogin(provider:string){
  if(identity.answer.trim().length!==6){setError('请先填写图形验证码');return;}
  setBusy(true);setError('');
  try{const result=await authApi<{url:string}>('oauth/'+provider+'/start',identity.proof);location.assign(result.url);}
  catch(e){setError((e as Error).message);void identity.refresh();setBusy(false);}
 }

 function choose(next:AuthMode) {
  setMode(next);
  if (teaching || next==='teaching') setIdentifier(next==='teaching'?'demo':'');
  setPassword(next==='teaching'?'Agent2026!':'');
  setError('');
  setNotice('');
 }

 async function submit(e:React.FormEvent<HTMLFormElement>) {
  e.preventDefault();
  if (busy) return;
  setBusy(true);
  setError('');
  setNotice('');
  try {
   const value=identifier.trim();
   if (registering) {
    await api('/auth/register',{identifier:value,password,...identity.proof});
    void identity.refresh();
    choose('phone');
    setNotice('注册成功，请用刚才的账号与密码登录。');
   } else {
    const credentials=teaching?{username:value}:{identifier:value,...identity.proof};
    onLogin(await api<User>('/auth/login',{...credentials,password}));
   }
  } catch (e) {
   setError(e instanceof Error?e.message:'操作未完成，请重试');
   if(!teaching)void identity.refresh();
  } finally {
   setBusy(false);
  }
 }

 return <div className="access-page">
  <header className="access-head"><button className="access-back" onClick={onBack}><Icon name="arrow" size={16}/>返回序流</button><ThemeToggle theme={theme} onToggle={toggleTheme}/></header>
  <main className="access-spread">
   <section className="access-art"><header><span>序流 / A4G</span><h1>电力指令<br/>规划工作台</h1></header><AccessMap/></section>
   <section className="access-card"><form className="access-form" onSubmit={submit}>
    <h2 key={mode}>{registering?'注册账号':teaching?'演示账号登录':'登录序流'}</h2>
    <label>{teaching?'用户名':'邮箱或手机号'}
     <input type="text" name="username" value={identifier} onChange={e=>setIdentifier(e.target.value)}
      required maxLength={teaching?60:254} autoComplete="username" placeholder={teaching?'请输入演示账号':'邮箱或手机号（境外请加区号）'} disabled={busy}/>
    </label>
    <label>密码<input type="password" name="password" value={password} onChange={e=>setPassword(e.target.value)}
     required minLength={registering?15:1} maxLength={200} autoComplete={registering?'new-password':'current-password'}
     placeholder={registering?'至少 15 个字符，可使用多个词':'请输入密码'} disabled={busy}/></label>
    {!teaching&&<HumanCheck identity={identity} busy={busy}/>}
    {error&&<p className="access-error" role="alert">{error}</p>}
    {notice&&<p className="access-notice" role="status">{notice}</p>}
    {teaching&&<small className="access-notice">已填入本地演示账号，可直接登录。</small>}
    <button className="access-submit" disabled={busy}>{busy?'请稍候…':registering?'注册':'登录'}<Icon name="arrow"/></button>
    <div className="access-links">
     {mode!=='phone'&&<button type="button" disabled={busy} onClick={()=>choose('phone')}>账号登录</button>}
     {!registering&&<button type="button" disabled={busy} onClick={()=>choose('register')}>注册账号</button>}
     {!teaching&&identity.options.teaching&&<button type="button" disabled={busy} onClick={()=>choose('teaching')}>演示账号登录</button>}
    </div>
    {!teaching&&!registering&&<Providers identity={identity} choose={socialLogin} busy={busy}/>}
   </form></section>
  </main>
 </div>;
}

function AuthRoot(){
 const [theme,toggleTheme]=useTheme();
 const [user,setUser]=useState<User|null>(null);
 const [checking,setChecking]=useState(true);
 const result=new URLSearchParams(location.search).get('auth');
 const [showLogin,setShowLogin]=useState(result==='failed');
 const [feedback,setFeedback]=useState(result==='linked'?'第三方账号绑定成功':result==='failed'?'第三方授权未完成，请重新尝试。':'');
 const [productPreview,setProductPreview]=useState(()=>new URLSearchParams(location.search).get('view')==='product');
 function enterProduct(){
  if(!user){setShowLogin(true);return;}
  history.replaceState(null,'',location.pathname);
  setProductPreview(false);
 }
 useEffect(()=>{
  let current=true;
  api<User>('/auth/me').then(value=>{if(current)setUser(value);}).catch(()=>{}).finally(()=>{if(current)setChecking(false);});
  const reload=(event:StorageEvent)=>{if(event.key===authChangeKey)window.location.reload();};
  window.addEventListener('storage',reload);
  return ()=>{current=false;window.removeEventListener('storage',reload);};
 },[]);

 function updateUser(next:User|null){
  if(next){sessionStorage.removeItem("a4g-guide-"+next.id);if(!['assets','harness','knowledge','bos','unified'].includes(new URLSearchParams(location.search).get('view')||''))history.replaceState(null,'',location.pathname);setShowLogin(false);setProductPreview(false)}else setShowLogin(false);
  setUser(next);
  try {localStorage.setItem(authChangeKey,crypto.randomUUID());}catch{/* The active tab can still switch. */}
 }

 if(checking)return <div className="loading-screen"><Brand/><span className="spinner"/></div>;
 if(!user && showLogin)return <AuthScreen theme={theme} toggleTheme={toggleTheme} onLogin={updateUser} onBack={()=>setShowLogin(false)}/>;
 if(!user || productPreview)return <ProductLanding onStart={enterProduct} theme={theme} toggleTheme={toggleTheme}/>;
 return <><App key={user.id} user={user} theme={theme} toggleTheme={toggleTheme} onLogout={()=>updateUser(null)}/>{feedback&&<button className="auth-feedback" role="status" onClick={()=>{setFeedback('');history.replaceState(null,'','/?view=harness');}}>{feedback} · 关闭</button>}</>;
}

function App({user,theme,toggleTheme,onLogout}:{user:User;theme:Theme;toggleTheme:()=>void;onLogout:()=>void}){
 const [accountOpen,setAccountOpen]=useState(false),[memoryOpen,setMemoryOpen]=useState(false);
 const initialView=new URLSearchParams(location.search).get('model');
 const [modelView,setModelView]=useState<'wave'|'stack'|'actions'>(initialView==='actions'||initialView==='stack'?initialView:'wave');
 const chooseProjection=(mode:'wave'|'stack')=>{
  setModelView(mode);
  const url=new URL(location.href);
  url.searchParams.set('view','unified');url.searchParams.set('model',mode);
  history.replaceState(history.state,'',url);
 };

 const [unifiedSeed,setUnifiedSeed]=useState('');
 const [composerMode,setComposerMode]=useState<ComposerMode>('chat');
 const [proposal,setProposal]=useState<KesProposal|null>(null);
 const [confirmedKes,setConfirmedKes]=useState<(ConfirmedKesGoal & {sequence:number})|null>(null);
 const nextKes=useRef(0);
 const kesSession=useRef('');
 function offerKes(text:string,sid:string){
  const intent=parseKesGoal(text);
  if(!intent)return false;
  kesSession.current=sid;
  setProposal(intent);
  guideEvent({type:'proposal-opened',issue:intent.issue});
  return true;
 }
 function confirmKes(goal:ConfirmedKesGoal){
  setProposal(null);
  setUnifiedRunId('');
  setUnifiedSeed('');
  setPlanContext({answer:'',session:kesSession.current,field:''});
  const sequence=++nextKes.current;
  guideEvent({type:'confirmed',sequence});
  setConfirmedKes({...goal,sequence});
  setRecordsOpen(false);
  setMobileNav(false);
  setModelView('wave');setPage('unified');
 }
 const consumeKes=React.useCallback((sequence:number)=>{
  setConfirmedKes(current=>current?.sequence===sequence?null:current);
 },[]);
 const [planContext,setPlanContext]=useState({answer:'',session:'',field:''});
 const [unifiedRunId,setUnifiedRunId]=useState(''),[unifiedSelectEpoch,setUnifiedSelectEpoch]=useState(0),[recordsOpen,setRecordsOpen]=useState(false);
 const [moreOpen,setMoreOpen]=useState(false);
 const moreGroup=useRef<HTMLDivElement|null>(null);
 const moreTrigger=useRef<HTMLButtonElement|null>(null);
 useEffect(()=>{if(!moreOpen)return;const outside=(e:PointerEvent)=>{if(!moreGroup.current?.contains(e.target as Node))setMoreOpen(false)};const esc=(e:KeyboardEvent)=>{if(e.key==='Escape'){setMoreOpen(false);moreTrigger.current?.focus()}};document.addEventListener('pointerdown',outside);document.addEventListener('keydown',esc);return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',esc)}},[moreOpen]);
 const accountTrigger=useRef<HTMLElement|null>(null);
 function openAccount(e:React.MouseEvent<HTMLButtonElement>){accountTrigger.current=e.currentTarget;setAccountOpen(v=>!v);}
 function closeAccount(restore=false){setAccountOpen(false);if(restore)accountTrigger.current?.focus();}
 const [isNarrow,setIsNarrow]=useState(window.innerWidth<=760);
 useEffect(()=>{const resize=()=>setIsNarrow(window.innerWidth<=760);window.addEventListener('resize',resize);return()=>window.removeEventListener('resize',resize);},[]);
 const [sidebarCollapsed,setSidebarCollapsed]=useState(false),[workspaceEpoch,setWorkspaceEpoch]=useState(0),[workspaceSelection,setWorkspaceSelection]=useState<any>(null),[workspaceSeed,setWorkspaceSeed]=useState('');
 const [page,setPage]=useState<Page>(new URLSearchParams(window.location.search).get('view')==='assets'?'assets':new URLSearchParams(window.location.search).get('view')==='harness'?'harness':new URLSearchParams(window.location.search).get('view')==='knowledge'?'knowledge':new URLSearchParams(window.location.search).get('view')==='bos'?'bos':new URLSearchParams(window.location.search).get('view')==='unified'?'unified':'workspace'),[settings,setSettings]=useState<Settings|null>(null);
 const pageSurface=useRef<HTMLElement>(null);
 React.useLayoutEffect(()=>{
  if(window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
  const animation=pageSurface.current?.animate([{opacity:.48,transform:'translateY(5px)'},{opacity:1,transform:'translateY(0)'}],{duration:195,easing:'cubic-bezier(.2,.82,.25,1)'});
  return ()=>animation?.cancel();
 },[page]);

 const [sessions,setSessions]=useState<SessionRecord[]>([]),[recordsNotice,setRecordsNotice]=useState('');
 const sessionRefresh=useRef(0);
 const refreshSessions=async()=>{
  const request=++sessionRefresh.current;
  try{
   const rows=await api<SessionRecord[]>('/sessions');
   if(request===sessionRefresh.current){setSessions(rows);setRecordsNotice('');}
  }catch(e){
   if(request===sessionRefresh.current)setRecordsNotice('未能载入对话记录。请检查连接；刚更新工作台时，请重启本机 A4G 服务后刷新。');
   throw e;
  }
 };
 const [assets,setAssets]=useState<Asset[]>([]),[tasks,setTasks]=useState<Task[]>([]),[task,setTask]=useState<Task|null>(null);
 const [taskType,setTaskType]=useState<'chat'|'analysis'|'upstream'>('chat');
 const [upstream,setUpstream]=useState<any>(null),[upstreamStages,setUpstreamStages]=useState<string[]>([]),[upstreamAnswer,setUpstreamAnswer]=useState(''),[upstreamBusy,setUpstreamBusy]=useState(false),[upstreamSources,setUpstreamSources]=useState<any[]>([]);
 const [sceneRef,setSceneRef]=useState(''),[snapshotRef,setSnapshotRef]=useState('');
 const upstreamAbort=useRef<AbortController|null>(null);
 useEffect(()=>()=>upstreamAbort.current?.abort(),[]);
 const [chatHistory,setChatHistory]=useState<{role:string;content:string}[]>([]);
 const [prompt,setPrompt]=useState(''),[dataset,setDataset]=useState(''),[mode,setMode]=useState<'live'|'demo'>('live');
 const [busy,setBusy]=useState(false),[toast,setToast]=useState(''),[error,setError]=useState('');
 const [session,setSession]=useState(''),[report,setReport]=useState<Asset|null>(null),[preview,setPreview]=useState<Asset|null>(null);
 const [mobileNav,setMobileNav]=useState(false),[eventOpen,setEventOpen]=useState<number|null>(null);
 const [tour,guideEvent]=React.useReducer(guideReducer,user.id,id=>{
  try{return restoreGuide(sessionStorage.getItem('a4g-guide-'+id))}catch{return restoreGuide(null)}
 });
 const [guideExample,setGuideExample]=useState(0),[guideHistory,setGuideHistory]=useState(0);
 const guided=tour.phase!=='off'&&tour.phase!=='welcome';
 useEffect(()=>{try{sessionStorage.setItem('a4g-guide-'+user.id,saveGuide(tour))}catch{/* Optional session preference. */}},[user.id,tour]);
 const [question,setQuestion]=useState(''),[answer,setAnswer]=useState<any>(null),[asking,setAsking]=useState(false);
 const [visionOpen,setVisionOpen]=useState(false),[visionImage,setVisionImage]=useState(''),[visionResult,setVisionResult]=useState<any>(null),[visionBusy,setVisionBusy]=useState(false);
 const [fileSearch,setFileSearch]=useState('');
 const [showEvaluation,setShowEvaluation]=useState(location.hash==='#retrieval-demo');
 const filesInput=useRef<HTMLInputElement>(null),datasetInput=useRef<HTMLInputElement>(null),knowledgeInput=useRef<HTMLInputElement>(null),imageInput=useRef<HTMLInputElement>(null);
 const textarea=useRef<HTMLTextAreaElement>(null);
 const active=upstreamBusy||task?.status==='running'||task?.status==='pending';
 const isChat=task?task.state.task_type==='chat':taskType==='chat';
 const displaySteps=taskType==='upstream'?[['intention_parse','理解意图','确认本轮目的'],['clarify_check','检查条件','缺条件先澄清'],['recall','检索资料','查找用户拥有的材料'],['validate_contract','校验草案','不自动执行计划']]:isChat?[['chat_context','准备对话上下文','读取当前账号的最近会话'],['chat_model','LangChain 模型回答','真实模型生成当前回复']]:steps;
 const datasets=assets.filter(a=>a.kind==='dataset'&&a.metadata.domain==='power'),knowledge=assets.filter(a=>a.kind==='knowledge');
 const announce=(message:string)=>{setToast(message);window.setTimeout(()=>setToast(''),4200);};
 const fail=(e:unknown)=>{setError(e instanceof Error?e.message:'操作未完成，请重试');};
 async function refresh(){const [a,t]=await Promise.all([api<Asset[]>('/assets'),api<Task[]>('/tasks')]);setAssets(a);setTasks(t);await refreshSessions().catch(()=>{});return a;}
 useEffect(()=>{Promise.all([api<Settings>('/settings'),refresh()]).then(([s,a])=>{setSettings(s);setMode(s.live_available?'live':'demo');if(a.some(x=>x.kind==='dataset'&&x.metadata.domain==='power'))setDataset(a.find(x=>x.kind==='dataset'&&x.metadata.domain==='power')!.id);}).catch(fail);},[user.id]);
 useEffect(()=>{if(!task)return;let disposed=false;const poll=async()=>{try{const t=await api<Task>('/tasks/'+task.id);if(disposed)return;setTask(t);if(!['pending','running'].includes(t.status))refresh().catch(fail);}catch(e){if(!disposed)fail(e);}};
  if(!active)return;const interval=window.setInterval(poll,1500);poll();return()=>{disposed=true;clearInterval(interval);};},[task?.id,active]);
 useEffect(()=>{setReport(null);const id=task?.state.report_id;if(id)api<Asset>('/assets/'+id).then(setReport).catch(fail);},[task?.state.report_id]);
 useEffect(()=>{window.scrollTo(0,0);},[page,task?.id]);
 useEffect(()=>{if(task?.state.task_type==='chat')api<{role:string;content:string}[]>('/conversations/'+task.session_id).then(setChatHistory).catch(fail);else setChatHistory([]);},[task?.id,task?.status]);
 function chooseGuide(active:boolean){guideEvent({type:active?'invite':'exit'})}
 function guideWorkspace(){
  setPage('workspace');setRecordsOpen(false);setMobileNav(false);
 }
 function startGuide(){
  guideEvent({type:'begin'});setGuideHistory(0);guideWorkspace();setComposerMode('chat');
  requestAnimationFrame(()=>document.querySelector<HTMLTextAreaElement>('[data-guide=composer]')?.focus({preventScroll:true}));
 }
 function editGuideGoal(){
  guideEvent({type:'back-to-input'});guideWorkspace();
  requestAnimationFrame(()=>{
   const field=document.querySelector<HTMLTextAreaElement>('[data-guide=composer]');
   field?.focus();if(field)guideEvent({type:'draft-changed',value:field.value});
  });
 }
 const [modelChoice,setModelChoice]=useState(()=>document.cookie.match(/(?:^|; )a4g_model=([^;]+)/)?.[1]||'');
 const [effort,setEffort]=useState(()=>document.cookie.match(/(?:^|; )a4g_effort=([^;]+)/)?.[1]||'off');
 function preference(key:string,value:string){document.cookie=key+'='+value+'; Path=/; SameSite=Strict';}
 function modelPicker(below=false){
  return <ModelPicker guided={guided} below={below} model={modelChoice} defaultModel={settings?.model||''} effort={effort}
    enabled={!!settings?.model_preferences&&settings.live_available}
    onChange={(m,e)=>{if(m!==(modelChoice||settings?.model))announce('当前底层模型 · '+m);setModelChoice(m);setEffort(e);preference('a4g_model',m);preference('a4g_effort',e);}}/>;
 }
 async function logout(){
  try{
   await api('/auth/logout',{});
   onLogout();
  }catch(e){fail(e);}
 }
 async function seed(){setBusy(true);try{const a=await api<Asset[]>('/demo/seed',{});await refresh();setDataset(a.find(x=>x.kind==='dataset')?.id||'');announce('线路样例与电力知识已加入工作空间');}catch(e){fail(e);}finally{setBusy(false);}}
 const [uploadStatus,setUploadStatus]=useState('');
 const [failedFiles,setFailedFiles]=useState<File[]>([]);
 const [uploadPage,setUploadPage]=useState<'knowledge'|'files'>('knowledge');
 const [knowledgeFilter,setKnowledgeFilter]=useState('');
 const matchingKnowledge=knowledge.filter(a=>a.name.toLowerCase().includes(knowledgeFilter.trim().toLowerCase()));
 async function storeFile(file:File,kind:'dataset'|'knowledge'){
 let a:Asset;if(kind==='knowledge'&&file.name.toLowerCase().endsWith('.pdf')){if(file.size>10_000_000)throw new Error('PDF 请控制在 10MB 内');const encoded=await new Promise<string>((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve((r.result as string).split(',')[1]);r.onerror=()=>reject(new Error('读取失败'));r.readAsDataURL(file);});a=await api<Asset>('/documents/pdf',{name:file.name,content_base64:encoded});}else{if(file.size>2_000_000)throw new Error('文本请控制在 2MB 内');const content=await file.text();a=await api<Asset>('/assets',{name:file.name,kind,content});}return a;
 }
 async function upload(file:File|undefined,kind:'dataset'|'knowledge'){
  if(!file)return;setBusy(true);
  try{const asset=await storeFile(file,kind);await refresh();if(kind==='dataset')setDataset(asset.id);announce('文件已导入');}catch(e){fail(e)}finally{setBusy(false)}
 }
 async function uploadFiles(files:File[],destination:'knowledge'|'files'){
  if(!files.length||busy)return;
  setBusy(true);setUploadPage(destination);setError('');setFailedFiles([]);
  const retry:File[]=[];const messages:string[]=[];
  let archived=0,parsed=0;
  try{
   for(const [i,file] of files.entries()){
    const label=(i+1)+' / '+files.length+' · '+file.name;
    setUploadStatus(label);
    try{
     const {asset,notice}=await uploadWorkspaceFile(file,progress=>{
      const status=progress.phase==='confirming'?'100% · 处理中':progress.percent===null?'准备中':progress.percent+'%';
      setUploadStatus(label+' · '+status);
     },undefined,{knowledgeOnly:destination==='knowledge'});
     if(asset.kind==='attachment')archived++;else parsed++;
     if(asset.kind==='dataset')setDataset(asset.id);
     if(notice)messages.push(file.name+' · '+notice);
    }catch(e){retry.push(file);messages.push(file.name+' · '+(e as Error).message);}
   }
   await refresh();
  }catch(e){fail(e);}
  finally{
   setBusy(false);setFailedFiles(retry);
   setUploadStatus(['已解析 '+parsed+' 份','原件归档 '+archived+' 份',...(retry.length?['上传失败 '+retry.length+' 份']:[]),...messages].join(' · '));
  }
 }
 const uploadFeedback=(destination:'knowledge'|'files')=>uploadPage===destination&&uploadStatus&&<div className="import-status" role="status">{uploadStatus}{failedFiles.length>0&&<button className="secondary" disabled={busy} onClick={()=>uploadFiles(failedFiles,destination)}>重试失败文件</button>}</div>;
 const searchDialog=useRef<HTMLDialogElement>(null);
 const [findMode,setFindMode]=useState<'similar'|'literal'|'web'>('similar');
 const [sourceId,setSourceId]=useState('');
 const [citationTarget,setCitationTarget]=useState<{id:string;chunk:number}|null>(null);
 useEffect(()=>{
  if(!preview||citationTarget?.id!==preview.id)return;
  const entry=document.getElementById('source-chunk-'+citationTarget.chunk) as HTMLDetailsElement|null;
  if(entry){entry.open=true;entry.scrollIntoView({block:'center'});entry.querySelector('summary')?.focus({preventScroll:true});}
  setCitationTarget(null);
 },[preview,citationTarget]);
 async function removeDocument(a:Asset){
  if(!window.confirm('从当前知识库移除《'+a.name+'》？以后的检索将不再返回这份文档。'))return;
  try{const r=await fetch('/api/documents/'+encodeURIComponent(a.id),{method:'DELETE',credentials:'include'});
   if(!r.ok)throw new Error('移除失败，请刷新后重试');setPreview(null);setAnswer(null);if(sourceId===a.id)setSourceId('');await refresh();announce('已从知识库移除')
  }catch(e){fail(e)}
 }
 async function openCitation(hit:{document_id:string;chunk_id:number}){
  try{const asset=await api<Asset>('/assets/'+hit.document_id);setCitationTarget({id:asset.id,chunk:hit.chunk_id});setPreview(asset);}catch(e){fail(e);}
 }
 async function searchPassages(){
  if(findMode==='web'){
   setAsking(true);setAnswer(null);
   try{const r=await api('/knowledge/web-search',{query:question.trim()});setAnswer({answer:r.provider+' · '+r.results.length+' 条公开网页结果',citations:r.results.map((v:any)=>({document:v.title,text:v.snippet,url:v.url}))})}
   catch(e){fail(e)}finally{setAsking(false)}return;
  }
  if(findMode==='literal'){
   const needle=question.trim().toLowerCase();
   if(!needle)return;
   const hits=[];let total=0;
   for(const asset of knowledge){
    if(sourceId&&sourceId!==asset.id)continue;
    for(const c of asset.metadata.chunks||[]){
     if(!c.text.toLowerCase().includes(needle))continue;
     total++;
     if(hits.length<40)hits.push({document:asset.name,document_id:asset.id,chunk_id:c.id,text:c.text,page:c.page});
    }
   }
   setAnswer({answer:total?'找到 '+total+' 个匹配片段'+(total>40?'，显示前 40 个。':'。'):'所选范围内没有逐字匹配的片段。',citations:hits});return;
  }
  setAsking(true);try{setAnswer(await api('/knowledge/ask',{question,mode:'demo'}))}catch(e){fail(e)}finally{setAsking(false)}
 }
 async function submitUpstream(){
  if(!prompt.trim()||upstreamBusy)return;
  setError('');setUpstream(null);setUpstreamStages([]);setUpstreamAnswer('');setUpstreamSources([]);setUpstreamBusy(true);
  const controller=new AbortController();upstreamAbort.current=controller;
  try{
   const response=await fetch('/api/upstream/stream',{method:'POST',credentials:'include',signal:controller.signal,headers:{'Content-Type':'application/json'},body:JSON.stringify({question:prompt,mode,session_id:session,dataset_id:dataset||null,scene_ref:sceneRef||null,snapshot_ref:snapshotRef||null})});
   if(!response.ok){const e=await response.json();throw new Error(typeof e.detail==='string'?e.detail:'输入不符合要求');}
   const reader=response.body!.getReader(),decoder=new TextDecoder();let buffer='',done=false,failed=false;
   const consume=(block:string)=>{const lines=block.split('\n'),name=lines.find(l=>l.startsWith('event:'))?.slice(6).trim();const raw=lines.filter(l=>l.startsWith('data:')).map(l=>l.slice(5).trimStart()).join('\n');if(!raw)return;const d=JSON.parse(raw);
    if(name==='session')setSession(d.session_id);
    if(name==='step')setUpstreamStages(v=>[...v,d.stage]);
    if(name==='source')setUpstreamSources(v=>[...v,d]);
    if(name==='answer_delta')setUpstreamAnswer(v=>v+d.text);
    if(name==='plan')setUpstream(d);
    if(name==='error'){failed=true;throw new Error(d.message);}
    if(name==='done')done=true;
   };
   while(true){const {value,done:closed}=await reader.read();buffer+=decoder.decode(value,{stream:!closed}).replace(/\r\n/g,'\n');let i;while((i=buffer.indexOf('\n\n'))>=0){consume(buffer.slice(0,i));buffer=buffer.slice(i+2);}if(closed)break;}
   if(!done&&!failed)throw new Error('连接提前结束，本轮未完成，请重试');await refresh();
  }catch(e){if((e as Error).name==='AbortError'){setError('本轮已停止，未执行计划');}else fail(e);}finally{setUpstreamBusy(false);upstreamAbort.current=null;}
 }
 async function submit(){if(taskType==='upstream'){await submitUpstream();return;}if(!prompt.trim()||busy||active)return;setBusy(true);setError('');try{const t=await api<Task>('/tasks',{prompt,dataset_id:dataset||null,session_id:session,mode,task_type:taskType});setTask(t);setSession(t.session_id);setPage('workspace');setPrompt('');setReport(null);await refresh();}catch(e){fail(e);}finally{setBusy(false);}}
 function openSession(item:SessionRecord,empty=false){
  if(active){announce('请先停止当前生成');return;}
  setWorkspaceSelection({session_id:item.id,sessionRecord:item,newSession:empty,projectId:item.project_id});
  setWorkspaceEpoch(v=>v+1);setWorkspaceSeed('');setTask(null);setSession(item.id);
  setPage('workspace');setMobileNav(false);if(isNarrow)setRecordsOpen(false);
 }
 function openRun(id:string){
  setModelView('wave');setUnifiedRunId(id);setUnifiedSelectEpoch(v=>v+1);setPlanContext({answer:'',session,field:''});setPage('unified');
 }
 function newTask(){if(active){announce('当前任务仍在运行，可查看进度或取消后新建');return;}setWorkspaceSelection(null);setWorkspaceSeed('');setWorkspaceEpoch(v=>v+1);setTask(null);setReport(null);setSession('');setUpstream(null);setUpstreamAnswer('');setUpstreamStages([]);setUpstreamSources([]);setChatHistory([]);setPrompt('');setPage('workspace');setMobileNav(false);setTimeout(()=>textarea.current?.focus(),50);}
 async function cancel(){if(upstreamBusy){upstreamAbort.current?.abort();return;}if(!task)return;try{await api('/tasks/'+task.id+'/cancel',{});setTask(await api('/tasks/'+task.id));await refresh();}catch(e){fail(e);}}
 function askKnowledge(q:string){if(!q.trim())return;setComposerMode('upstream');setWorkspaceSelection(null);setWorkspaceSeed(q);setWorkspaceEpoch(v=>v+1);setTask(null);setPage('workspace');}
 async function imageSelected(file:File|undefined){if(!file)return;if(file.size>4_000_000){fail(new Error('图片请控制在 4MB 内'));return;}const reader=new FileReader();reader.onload=()=>{setVisionImage(reader.result as string);setVisionResult(null);};reader.readAsDataURL(file);}
 async function analyzeImage(){setVisionBusy(true);try{setVisionResult(await api('/vision',{image_base64:visionImage.split(',')[1],prompt:'请用中文提取图片中的电力资料或图表中的可见信息。区分可见事实与推测，给出需要人工核对的事项。'}));}catch(e){fail(e);}finally{setVisionBusy(false);}}
 const moreItems:[Page,IconName,string][]=[['harness','settings','智能体工作台'],['assets','grid','软件资产'],['files','file','文件与报告'],['settings','settings','模型与工具']];
 const activeRail=moreOpen?'more':page==='workspace'||page==='history'?'home':moreItems.some(([key])=>key===page)?'more':page;
 const titles:Record<Page,string>={assets:'软件资产',harness:'智能体工作台',workspace:'工作台',knowledge:'电力知识库',bos:'BOS 数据库',unified:'统合编排',files:'文件与报告',history:'执行记录',settings:'模型与工具'};
 const usage=task?.events?.filter(e=>e.type==='planner_decision'||e.type==='model_completed').reduce((n,e)=>n+(e.payload.usage?.total_tokens||0),0)||0;
 const allUsage=task?.events?.filter(e=>e.type==='tool_completed').reduce((n,e)=>{const u=e.payload.output?.usage;if(Array.isArray(u))return n+u.reduce((a:number,v:any)=>a+(v.total_tokens||0),0);return n+(u?.total_tokens||0);},usage)||usage;
 const taskDuration=task?Math.max(0,(new Date(task.updated).getTime()-new Date(task.created).getTime())/1000):0;
 const download=(path:string)=>window.open('/api'+path,'_blank','noopener');

 return <div className={'app-shell product-shell '+(recordsOpen?'records-open':'')}>
  {memoryOpen&&<MemoryPanel onClose={()=>setMemoryOpen(false)}/>}
  <MotionPresence>{accountOpen&&<AccountPanel theme={theme} toggleTheme={toggleTheme} name={user.username==='demo'?'体验用户':user.username} avatarText={user.username.slice(0,1).toUpperCase()} workspaceLabel={user.role==='admin'?'管理员':'个人工作空间'} model={modelChoice||settings?.model||''} mode={mode} liveAvailable={!!settings?.live_available} busy={!!active} compact={true} onMode={setMode} onGuide={()=>{closeAccount();chooseGuide(true);}} onMemory={()=>{closeAccount();setMemoryOpen(true);}} onSettings={()=>{closeAccount();setPage('settings');setMobileNav(false);}} onLogout={()=>{closeAccount();logout();}} onClose={closeAccount}/>}</MotionPresence>
  <aside className="product-rail" aria-label="主导航">
   <a className="rail-logo" href="?view=product" aria-label="返回序流产品首页" title="返回产品首页"><BrandMark/></a>
   <div className="rail-divider"/>
   <button className={'rail-button '+(activeRail==='home'?'active':'')} title="首页与项目记录" aria-label="首页与项目记录" aria-expanded={recordsOpen} onClick={()=>{setMoreOpen(false);if(page!=='workspace'){setPage('workspace');setRecordsOpen(true)}else setRecordsOpen(v=>!v);setMobileNav(false)}}><Icon name="home"/></button>
   <button className={'rail-button '+(activeRail==='knowledge'?'active':'')} title="电力知识库" aria-label="电力知识库" onClick={()=>{setMoreOpen(false);setPage('knowledge');setMobileNav(false)}}><Icon name="book"/></button>
   <nav className="rail-modeling" aria-label="建模视图">{([['wave','三维浪潮','spark'],['stack','三维链路','link']] as const).map(([key,label,icon])=><button key={key} className={'rail-button '+(activeRail==='unified'&&modelView===key?'active':'')} title={label} aria-label={label} aria-pressed={page==='unified'&&modelView===key} onClick={()=>{setMoreOpen(false);setPage('unified');chooseProjection(key);setMobileNav(false)}}><Icon name={icon}/></button>)}</nav>
   <nav className="rail-modeling rail-orchestration" aria-label="指令编排工具栏"><button className={'rail-button '+(activeRail==='unified'&&modelView==='actions'?'active':'')} title="指令编排" aria-label="指令编排" onClick={()=>{setMoreOpen(false);setPage('unified');setModelView('actions');setMobileNav(false)}}><Icon name="play"/></button></nav>
   <button className={'rail-button '+(activeRail==='bos'?'active':'')} title="BOS 数据库" aria-label="BOS 数据库" onClick={()=>{setMoreOpen(false);setPage('bos');setMobileNav(false)}}><Icon name="shield"/></button>
   <div className="rail-more-group" ref={moreGroup}>
    <button ref={moreTrigger} className={'rail-button '+(activeRail==='more'?'active':'')} title="更多功能" aria-label="更多功能" aria-expanded={moreOpen} aria-controls="rail-more-menu" onClick={()=>setMoreOpen(v=>!v)}><Icon name="more"/></button>
    <MotionPresence>{moreOpen&&<nav id="rail-more-menu" className="rail-more-menu" aria-label="更多功能"><div className="rail-more-heading">更多功能</div>{moreItems.map(([key,icon,label])=><button key={key} className={page===key?'selected':''} title={label} onClick={()=>{setPage(key);setMoreOpen(false);setMobileNav(false)}}><Icon name={icon} size={17}/><span>{label}</span></button>)}</nav>}</MotionPresence>
   </div>
   <div className="rail-spacer"/>
   <button type="button" data-account-trigger className="rail-avatar" title="用户菜单" aria-label="打开用户菜单" aria-expanded={accountOpen} onClick={openAccount}>{user.username.slice(0,1).toUpperCase()}</button>
  </aside>
  <MotionPresence>{recordsOpen&&<RecordDrawer notice={recordsNotice} sessions={sessions} activeId={session} locked={Boolean(active)} refresh={refreshSessions}
    onClose={()=>setRecordsOpen(false)} onNew={()=>{newTask();if(isNarrow)setRecordsOpen(false)}} onAll={()=>{setPage('history');if(isNarrow)setRecordsOpen(false)}}
    onOpen={openSession} onDeleted={id=>{if(session===id)newTask();setTasks(list=>list.filter(t=>t.session_id!==id));}}/>}</MotionPresence>
  <div className="main-shell product-main"><header className="topbar product-topbar"><button className="record-toggle icon-button" title="项目与执行记录" aria-label="展开或折叠记录库" aria-expanded={recordsOpen} onClick={()=>setRecordsOpen(v=>!v)}><Icon name="menu"/></button><div className="breadcrumb"><span>序流</span><span className="slash">/</span><strong>{page==='unified'?{wave:'三维浪潮',stack:'三维链路',actions:'指令编排'}[modelView]:titles[page]}</strong></div>{page!=='workspace'&&page!=='unified'&&modelPicker(true)}{page!=='unified'&&<div className="product-mode" title={settings?.live_available&&mode==='live'?'在线模式 · '+(modelChoice||settings.model):'本地演示模式'}><span className={settings?.live_available&&mode==='live'?'mode-live':''}/>{settings?.live_available&&mode==='live'?'在线':'本地演示'}</div>}</header>
  <ProductGuide state={tour} page={page} onBegin={startGuide} onExit={()=>chooseGuide(false)}
   onExample={()=>{setComposerMode('chat');setGuideExample(n=>n+1)}} onWorkspace={guideWorkspace}
   onUnified={()=>{setModelView('wave');setPage('unified')}} onHistory={()=>setGuideHistory(n=>n+1)} onRetry={editGuideGoal}/>
  <main ref={pageSurface} className={'page-content '+(page==='workspace'?'workspace-page':page==='unified'?'unified-page':page==='bos'?'bos-content':page==='knowledge'?'knowledge-page':'')}>
   {error&&<div className="error-banner" role="alert"><span>{error}</span><button onClick={()=>setError('')} aria-label="关闭错误"><Icon name="close" size={15}/></button></div>}
   {<div className="workspace-host" hidden={page!=='workspace'}><ChatWorkspace welcomeVisible={page==='workspace'&&tour.phase!=='welcome'} guideExample={guideExample} guideListening={['compose','write','send'].includes(tour.phase)} onGuideEvent={guideEvent} intentMode={composerMode} onIntentMode={setComposerMode} sessionTitle={sessions.find(item=>item.id===session)?.title} onBosGoal={offerKes} onOpenRun={openRun} onSessionChange={setSession} active={page==='workspace'} picker={modelPicker()} guided={guided} assets={assets} mode={mode} resetKey={workspaceEpoch} selection={workspaceSelection} seed={workspaceSeed} onBusy={setUpstreamBusy} onRefresh={refresh} onTask={setTask} onUpload={kind=>(kind==='knowledge'?knowledgeInput:datasetInput).current?.click()} onImage={()=>{setVisionOpen(true);setVisionResult(null);}} onSeed={seed} onPlan={(q,answer='',session='',field='')=>{setUnifiedRunId('');setPlanContext({answer,session,field});setUnifiedSeed(q);setPage('unified');setMobileNav(false)}} renderMarkdown={text=><Markdown text={text}/>}/></div>}
   {page==='knowledge'&&<><div className="page-heading"><div><div className="eyebrow">KNOWLEDGE BASE</div><h1>知识库</h1><p>导入文档，按问题或 BOS 字段检索原文。</p></div><div className="retrieval-demo-actions"><button className="secondary" onClick={()=>searchDialog.current?.showModal()}>检索工具</button><button className="primary" disabled={busy} onClick={()=>knowledgeInput.current?.click()}><Icon name="upload" size={16}/>批量导入</button></div></div>{uploadFeedback('knowledge')}<div className="knowledge-library"><section className="card knowledge-docs" aria-label="知识文档" tabIndex={0} onDragOver={e=>{if(e.dataTransfer.types.includes('Files')){e.preventDefault();e.dataTransfer.dropEffect=busy?'none':'copy';}}} onDrop={e=>{e.preventDefault();void uploadFiles(Array.from(e.dataTransfer.files),'knowledge');}}><div className="card-top"><span className="section-title">知识文档 <span className="count">{knowledge.length}</span></span><span className="small-label">TXT、MD、PDF 可检索，其他文件按原件保存</span></div>{knowledge.length>0&&<input className="knowledge-filter" aria-label="筛选知识文档" placeholder="按文件名筛选…" type="search" value={knowledgeFilter} onChange={e=>setKnowledgeFilter(e.target.value)}/>}<div className="knowledge-entries">{!knowledge.length?<div className="empty-state"><span className="large-icon"><Icon name="book" size={28}/></span><h3>添加第一份电力知识</h3><p>上传电力术语、数据说明或课程笔记。<br/>导入后即可检索，无需额外操作。</p><button className="secondary" onClick={seed} disabled={busy}>载入示例规范<Icon name="arrow" size={14}/></button></div>:!matchingKnowledge.length?<p className="field-help">没有匹配的文档。</p>:matchingKnowledge.map(a=><article className="knowledge-entry" key={a.id}>
  <span className="file-icon green"><Icon name="book" size={18}/></span>
  <div className="knowledge-name"><strong>{a.name}</strong><small>{a.metadata.chunk_count??0} 个知识片段 · {dateText(a.created)}</small></div>
  <div className="knowledge-actions"><button className="secondary" onClick={()=>api<Asset>('/assets/'+a.id).then(setPreview).catch(fail)}>预览</button><a className="secondary" href={'/api/assets/'+encodeURIComponent(a.id)+'/download'} download={a.name}>下载</a><button className="secondary" onClick={()=>removeDocument(a)}>删除</button></div>
 </article>)}</div><div className="document-foot"><Icon name="shield" size={14}/>仅检索当前账号拥有的知识文档</div></section><dialog ref={searchDialog} className="knowledge-tools"><div className="modal-heading"><h2>检索工具</h2><button className="secondary" onClick={()=>searchDialog.current?.close()}>关闭</button></div><label className="sr-only" htmlFor="knowledge-question">知识问题</label><textarea id="knowledge-question" maxLength={findMode==='web'?400:undefined} placeholder="例如：线路功率为负值时，应该如何计算比值？" value={question} onChange={e=>setQuestion(e.target.value)}/>{findMode==='web'&&<p className="section-guide">仅将此问题发送给网页搜索服务，最多 400 字。</p>}{guided&&findMode!=='web'&&<p className="section-guide">{findMode==='literal'?'输入字段键，再选文档范围；展开结果可定位对应的原文片段。':'输入自然语言问题并点「检索原文」。查找特定字段时可切换到「逐字查找」。'}</p>}<div className="search-control-row"><label>检索方式 <select value={findMode} disabled={asking} onChange={e=>{setFindMode(e.target.value as 'similar'|'literal'|'web');setAnswer(null);}}><option value="similar">相关片段</option><option value="literal">逐字查找</option><option value="web">联网检索</option></select></label>{findMode==='literal'&&<label>文档范围 <select value={sourceId} onChange={e=>{setSourceId(e.target.value);setAnswer(null);}}><option value="">全部文档</option>{knowledge.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}</div><div className="qa-submit"><button className="secondary" disabled={asking||question.trim().length<(findMode==='literal'?1:2)||(findMode==='web'&&question.trim().length>400)} onClick={searchPassages}>{findMode==='web'?'联网搜索此问题':'检索原文'}</button></div>{answer&&<div className="qa-answer"><Markdown text={answer.answer}/><div className="citations"><span className="small-label">本次检索来源 · {answer.citations.length} 个片段</span>{answer.citations.map((h:any,i:number)=><details key={i}><summary><span className="citation-number">{i+1}</span>{h.document}<small>{h.url?'网页':'片段 '+h.chunk_id}{h.page?` · 第 ${h.page} 页`:""}</small></summary><p><EvidenceText text={h.text} terms={h.highlights??(findMode==='literal'?[question.trim()]:[])}/></p>{h.url&&<a href={h.url} target="_blank" rel="noreferrer">打开网页 ↗</a>}{h.document_id&&<button className="secondary" onClick={()=>{searchDialog.current?.close();void openCitation(h)}}>定位原文</button>}</details>)}</div></div>}</dialog></div><div className="info-line"><Icon name="link" size={15}/>{settings?.retrieval} · 不足以证明答案正确时，应以原始文档为准。</div><details className="evaluation-fold" open={showEvaluation} onToggle={e=>setShowEvaluation(e.currentTarget.open)}><summary>检索评估与回答复核</summary>{showEvaluation&&<RetrievalDemo key={user.id} request={api} onImported={refresh} knowledgeKey={knowledge.map(a=>a.id+':'+a.metadata.sha256).join('|')} onQuestion={askKnowledge}/>}{showEvaluation&&<AnswerReviews request={api} retry={q=>{setComposerMode('upstream');setWorkspaceSelection(null);setWorkspaceSeed(q);setWorkspaceEpoch(v=>v+1);setPage('workspace')}}/>}</details></>}
   {page==='assets'&&<SoftwareAssets/>}
   {page==='harness'&&<HarnessPanel mode={mode} assets={assets} refresh={refresh}/>}
   {page==='bos'&&<BosWorkspace theme={theme} guided={guided}/>}
   {page==='unified'&&<UnifiedWorkspace onSelectMode={chooseProjection} modelView={modelView} onToggleTheme={toggleTheme} onGuideEvent={guideEvent} guideRunId={tour.id} guideHistoryRequest={['history','record','done'].includes(tour.phase)?guideHistory:0} confirmedKes={confirmedKes} onKesConsumed={consumeKes} guided={guided} csvTask={task} context={planContext} seed={unifiedSeed} selectedRunId={unifiedRunId.startsWith('demo_')?'':unifiedRunId} selectedDemoId={unifiedRunId.startsWith('demo_')?unifiedRunId:undefined} selectionEpoch={unifiedSelectEpoch} theme={theme} mode={mode} onChanged={()=>refresh().catch(fail)} />}
   {page==='files'&&<><div className="page-heading"><div><div className="eyebrow">FILES & ARTIFACTS</div><h1>文件与报告</h1><p>上传业务数据，查看知识文档与任务生成的报告。</p></div><button className="primary" disabled={busy} onClick={()=>filesInput.current?.click()}><Icon name="upload" size={16}/>上传文件</button></div>{uploadFeedback('files')}<section className="card files-card"><div className="files-toolbar"><span className="section-title">全部文件 <span className="count">{assets.length}</span></span><div className="search-input"><Icon name="search" size={15}/><input placeholder="搜索文件名称" value={fileSearch} onChange={e=>setFileSearch(e.target.value)}/></div></div>{!assets.length?<div className="empty-state"><span className="large-icon"><Icon name="file" size={28}/></span><h3>工作空间还没有文件</h3><p>上传线路运行 CSV，或载入示例材料开始体验。</p><button className="secondary" onClick={seed} disabled={busy}>载入示例材料<Icon name="arrow" size={14}/></button></div>:<div className="table-scroll"><table className="file-table"><thead><tr><th>文件名称</th><th>类型</th><th>内容</th><th>创建时间</th><th>操作</th></tr></thead><tbody>{assets.filter(a=>a.name.toLowerCase().includes(fileSearch.toLowerCase())).map(a=><tr key={a.id}><td><button className="file-name" onClick={()=>api<Asset>('/assets/'+a.id).then(setPreview).catch(fail)}><span className={'file-icon '+(a.kind==='knowledge'?'green':a.kind==='report'?'purple':'blue')}><Icon name={a.kind==='knowledge'?'book':a.kind==='report'?'report':'file'} size={17}/></span><strong>{a.name}</strong></button></td><td><span className={'file-type '+a.kind}>{a.kind==='dataset'?'业务数据':a.kind==='knowledge'?'知识文档':a.kind==='attachment'?'原件附件':'分析报告'}</span></td><td>{a.metadata.row_count?`${a.metadata.row_count} 条记录`:a.metadata.chunk_count?`${a.metadata.chunk_count} 个片段`:a.kind==='attachment'?a.metadata.size_bytes+' B · 已归档':'Markdown'}</td><td className="muted">{dateText(a.created)}</td><td><button className="icon-button" aria-label={'下载 '+a.name} onClick={()=>download('/assets/'+a.id+'/download')}><Icon name="download" size={16}/></button></td></tr>)}</tbody></table></div>}</section><ConversationArtifacts tasks={tasks}/><div className="schema-guide"><Icon name="file" size={18}/><div><strong>线路数据格式</strong><p>CSV 包含 line_id、active_power_mw、limit_mw 三列。计算功率绝对值与限值的比值，单次最多 500 条；不涉及实际调度。</p></div></div></>}
   {page==='history'&&<><div className="page-heading"><h1>对话记录</h1><button className="primary" onClick={newTask}><Icon name="plus" size={16}/>新建任务</button></div><section className="card"><div className="card-top"><span className="section-title">全部对话 <span className="count">{sessions.length}</span></span></div>
    {recordsNotice&&<p role="status">{recordsNotice}</p>}{!recordsNotice&&sessions.length===0?<div className="empty-state"><h3>暂无对话</h3><button className="secondary" onClick={newTask}>前往工作台</button></div>:sessions.map(item=><button className="history-row" key={item.id} onClick={()=>openSession(item)}><span className="file-icon"><Icon name={item.latest_kind==='retrieval'?'book':item.latest_kind==='work'?'spark':'history'}/></span><div><strong>{item.title}</strong><span>{dateText(item.updated)}{item.latest_kind?' · '+sessionKindLabel[item.latest_kind]:''}</span></div><Icon name="chevron" size={15}/></button>)}</section></>}
   {page==='settings'&&<><div className="page-heading"><div><div className="eyebrow">SYSTEM // CONTRACT</div><h1>模型与工具</h1><p>查看模型配置、工具契约与执行约束。</p></div><div className="retrieval-demo-actions"><button className="secondary" onClick={()=>chooseGuide(!guided)}>{guided?"结束引导":"开启使用引导"}</button><span className="version-tag">v{settings?.version}</span></div></div><AccountLinks/><div className="settings-grid"><section className="card"><div className="card-top"><span className="section-title"><Icon name="spark"/>模型服务</span><span className={'status-badge '+(settings?.live_available?'succeeded':'waiting_input')}>{settings?.live_available?'已配置':'待配置'}</span></div><dl className="settings-list"><div><dt>应用框架</dt><dd>{settings?.framework} {settings?.framework_version} + LangGraph</dd></div><div><dt>模型适配</dt><dd>ChatDeepSeek</dd></div><div><dt>文档切分</dt><dd>{settings?.splitter}<br/>{settings?.chunk_size} 字符 / 重叠 {settings?.chunk_overlap}</dd></div><div><dt>向量检索</dt><dd>{settings?.vector_store}</dd></div><div><dt>原件存储</dt><dd>{settings?.object_store}</dd></div><div><dt>文本模型</dt><dd>{settings?.model}</dd></div><div><dt>视觉模型</dt><dd>{settings?.vision_model}</dd></div><div><dt>服务地址</dt><dd>{settings?.provider_host}</dd></div><div><dt>知识检索</dt><dd>{settings?.embedding}</dd></div></dl><div className="settings-note">密钥仅从后端环境配置读取，浏览器不接收密钥。修改配置后需重启后端。</div></section><section className="card"><div className="card-top"><span className="section-title"><Icon name="shield"/>执行边界</span></div><dl className="settings-list"><div><dt>最大工具调用</dt><dd>{settings?.max_steps} 次 / 任务</dd></div><div><dt>单次工具超时</dt><dd>{settings?.tool_timeout} 秒</dd></div><div><dt>执行权限</dt><dd>用户资源隔离</dd></div><div><dt>任务恢复</dt><dd>重启后标记中断，手动重试</dd></div></dl><div className="settings-note">当前工具只读取数据、产生派生文件，不提供删除文件、发送消息或执行任意代码的能力。</div></section></div><section className="card tools-card"><details className="tool-detail"><summary><div><strong>高级选项 · BOS 接口与数据</strong><p>按业务或协议领域查看 RPC、请求响应和 Domain 字段。</p></div><Icon name="chevron" size={15}/></summary><DictionaryLinks/></details></section><section className="card tools-card"><div className="card-top"><span className="section-title">已注册工具 <span className="count">{settings?.tools.length}</span></span><span className="small-label">统一注册 · 参数校验 · 执行留痕</span></div>{settings?.tools.map((t,i)=><details className="tool-detail" key={t.id}><summary><span className="tool-number">0{i+1}</span><div><strong>{t.name}<code>{t.id}</code></strong><p>{t.description}</p></div><Icon name="chevron" size={15}/></summary><pre>{JSON.stringify({input_schema:t.input_schema,output_schema:t.output_schema,timeout:t.timeout,version:t.version,preconditions:t.preconditions,effects:t.effects},null,2)}</pre></details>)}</section></>}
  </main></div>
  <input ref={filesInput} className="hidden-input" type="file" multiple onChange={e=>{void uploadFiles(Array.from(e.target.files||[]),'files');e.target.value='';}}/>
  <input ref={datasetInput} className="hidden-input" type="file" accept=".csv" onChange={e=>{upload(e.target.files?.[0],'dataset');e.target.value='';}}/>
  <input ref={knowledgeInput} className="hidden-input" type="file" multiple onChange={e=>{void uploadFiles(Array.from(e.target.files||[]),'knowledge');e.target.value='';}}/>
  <input ref={imageInput} className="hidden-input" type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{imageSelected(e.target.files?.[0]);e.target.value='';}}/>
  {proposal&&<KesConfirmation proposal={proposal} onCancel={()=>{setProposal(null);if(tour.phase==='confirm')editGuideGoal()}} onConfirm={confirmKes}/>}
  <MotionPresence>{!!toast&&<div className="toast" role="status"><span className="toast-check"><Icon name="check" size={14}/></span>{toast}</div>}</MotionPresence>
  <MotionPresence>{preview&&<div className="modal-backdrop" onClick={()=>setPreview(null)}><section className="modal preview-modal" onClick={e=>e.stopPropagation()} role="dialog" aria-modal="true" aria-label={preview.name}><div className="modal-heading"><h2>{preview.name}</h2><button className="icon-button" onClick={()=>setPreview(null)} aria-label="关闭预览"><Icon name="close"/></button></div><div className="modal-body">{preview.kind==='attachment'?<p>原件已归档 · {preview.metadata.size_bytes} 字节。可下载原件查看。</p>:preview.kind==='dataset'?<pre className="csv-preview">{preview.content}</pre>:<><Markdown text={preview.content||''}/>{preview.kind==='knowledge'&&<div className="citations"><span className="section-title">切分片段预览</span><p className="settings-note">{preview.metadata.splitter||'历史切分器'} · 上限 {preview.metadata.chunk_size} 字符 · 目标重叠 {preview.metadata.overlap} 字符</p>{preview.metadata.chunks?.map((c:any)=><details key={c.id} id={'source-chunk-'+c.id}><summary>片段 {c.id} · {c.text.length} 字符 · 起始位置 {c.offset}{c.page?` · 第 ${c.page} 页`:""}</summary><p>{c.text}</p></details>)}</div>}</>}</div><div className="modal-footer"><span>仅当前账号可访问</span>{preview.kind==='knowledge'&&<button className="secondary" onClick={()=>removeDocument(preview)}>移除文档</button>}{preview.metadata.original_key?.endsWith('.pdf')&&<button className="secondary" onClick={()=>download('/documents/'+preview.id+'/markdown')}>下载 Markdown</button>}{preview.metadata.original_key&&<button className="secondary" onClick={()=>download('/documents/'+preview.id+'/original')}>下载原文件</button>}<button className="secondary" onClick={()=>download('/assets/'+preview.id+'/download')}><Icon name="download" size={15}/>下载文件</button></div></section></div>}</MotionPresence>

  <MotionPresence>{visionOpen&&<div className="modal-backdrop" onClick={()=>{if(!visionBusy)setVisionOpen(false);}}><section className="modal vision-modal" onClick={e=>e.stopPropagation()} role="dialog" aria-modal="true" aria-label="图片理解"><div className="modal-heading"><div><h2>从图片中，读取业务信息</h2><p>真实视觉模型处理 · PNG / JPEG / WebP · 最大 4MB</p></div><button className="icon-button" onClick={()=>setVisionOpen(false)} aria-label="关闭图片理解" disabled={visionBusy}><Icon name="close"/></button></div><div className="modal-body"><button className={'image-drop '+(visionImage?'has-image':'')} onClick={()=>imageInput.current?.click()} disabled={visionBusy}>{visionImage?<img src={visionImage} alt="待分析的图片"/>:<><span className="large-icon"><Icon name="image" size={30}/></span><strong>选择一张图片</strong><span>上传课程截图、告警截图或业务图表</span></>}</button>{error&&<div className="inline-error" style={{marginTop:16}} role="alert">{error}</div>}{visionResult&&<div className="vision-result"><div className="vision-result-title"><span className="status-dot"/>真实模型处理结果<span>{visionResult.model}</span></div><Markdown text={visionResult.answer||''}/></div>}{!settings?.live_available&&<p className="inline-error">图片理解需要配置真实模型，不提供伪造演示结果。</p>}</div><div className="modal-footer"><span>图片仅在本次请求中处理</span><button className="primary" disabled={!visionImage||visionBusy||!settings?.live_available} onClick={analyzeImage}>{visionBusy?<span className="spinner"/>:<Icon name="spark" size={15}/>}开始识别</button></div></section></div>}</MotionPresence>
 </div>;
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><AuthRoot/></React.StrictMode>);
