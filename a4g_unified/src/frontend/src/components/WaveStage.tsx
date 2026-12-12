import {createPortal} from 'react-dom';
import {useCallback,useEffect,useRef,useState} from 'react';
import type {ConfirmedKesGoal} from './kes-goal';
import type {GuideEvent} from './guide-state';
import {DemoPlayback} from './demo-playback';

export type KesRequest=ConfirmedKesGoal & {sequence:number};
export const comparisonSymbol={gte:'≥',lte:'≤',gt:'>',lt:'<',eq:'='} as const;

const targetNames={all:'全部指标',space:'空间',time:'时间',spacetime:'时空'} as const;
export type DemoTarget=keyof typeof targetNames;
type Axis={name:string;value:number|null;scale:number;formula:string};
type Metric={axes:Axis[];samples:number;exceeded:number;sources:string[];action:string};
type Known=Record<string,string|string[]|number|Metric>;
type Action={id:string;name:string;inputs:string[];outputs:string[]};
type Event={seq:number;action:string;label:string;reason:string;inputs:string[];outputs:Known;before:number;after:number;search?:{plan:string[]}};
type Binding={input:string;domain_field:string;layer:string;link:string};
type Run={id:string;status:'idle'|'running'|'complete'|'blocked'|'cancelled';origin:'manual'|'local_intent'|'ai_tool';
 target:DemoTarget;goals:string[];reason:string;revision:number;known:Known;events:Event[];
 evaluation?:{met:boolean};
 planner?:string;goal_text?:string;op?:ConfirmedKesGoal['op'];axis?:ConfirmedKesGoal['axis'];threshold?:number|null;
 scene:{version:string;sha256:string;observed_at:string[];time_entity:string};
 entities:{id:string;name:string;limit_mw:number}[];actions:Action[];bindings:Binding[]};

export function goalResult(run:Pick<Run,'status'|'reason'|'known'|'goals'|'axis'|'evaluation'>){
 if(run.evaluation||!run.axis||!['complete','blocked'].includes(run.status))return run.reason;
 const readings:string[]=[];
 for(const key of run.goals||[]){
  const metric=run.known?.[key];
  if(!metric||typeof metric!=='object'||!('axes' in metric))continue;
  const value=metric.axes.find(a=>a.name===run.axis)?.value;
  const scope=targetNames[key.split(':')[1] as DemoTarget];
  if(scope&&typeof value==='number'&&Number.isFinite(value))readings.push(scope+' '+Number(value.toPrecision(6))+'%');
 }
 return readings.length?run.reason+' · '+run.axis+' · '+readings.join('、'):run.reason;
}

const path='/api/unified/local-demo';
const time=(value:string)=>value.slice(11,16);
async function request<T>(route:string,payload?:object):Promise<T>{
 const response=await fetch(path+route,payload===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
 const content=await response.json();
 if(!response.ok){
  const issues=Array.isArray(content.detail)?content.detail:[];
  const olderService=issues.some((issue:{type?:string;loc?:string[]})=>issue.type==='extra_forbidden'&&issue.loc?.some(key=>['planner','goal_text','op'].includes(key)));
  if(olderService)throw Error('当前服务还在使用旧版目标接口。请用项目启动命令重启本机服务后，再次确认目标。');
  throw Error(typeof content.detail==='string'?content.detail:'演示请求参数无效');
 }
 return content;
}

function describe(key:string,run:Run){
 if(key==='scene')return '演示场景';
 if(key==='window')return '观测断面列表';
 const [kind,entity,index]=key.split(':');
 if(kind==='metric')return targetNames[entity as DemoTarget]+'指标';
 if(kind==='limit')return entity+' 静态限值';
 if(kind==='power')return entity+' 有功 '+time(run.scene.observed_at[Number(index)]);
 return key;
}

type StageProps={
 sectionRequest:string;
 onSectionReady:(ready:boolean)=>void;
 onSectionResult:(runId:string,text:string)=>void;
 modelView:'wave'|'stack'|'actions';
 onToggleTheme:()=>void;
 sessionId:string;
 selectedDemoId?:string;
 controlsHost:HTMLDivElement|null;
 field:string;
 confirmed:KesRequest|null;
 onConsumed:(sequence:number)=>void;
 theme:string;
 trace:string;
 onEvent:(id:string,lines:string[])=>void;
 onGuideEvent?:(event:GuideEvent)=>void;
 guideRunId?:string|null;
};
export default function WaveStage({sectionRequest,onSectionReady,onSectionResult,modelView,onToggleTheme,sessionId,selectedDemoId,controlsHost,field,confirmed,onConsumed,theme,trace,onEvent,onGuideEvent,guideRunId}:StageProps){
 const frame=useRef<HTMLIFrameElement>(null);
 const [ready,setReady]=useState(0);
 const [viewReady,setViewReady]=useState(false);
 const [showExports,setShowExports]=useState(false);
 const exportView=showExports&&modelView!=='actions';
 const exportKey=useRef('');
 const sentSection=useRef('');
 useEffect(()=>{onSectionReady(viewReady&&modelView==='wave')},[viewReady,modelView,onSectionReady]);
 useEffect(()=>{
  if(!sectionRequest){sentSection.current='';return}
  if(modelView!=='wave'){
   onSectionResult(sectionRequest,'已离开三维浪潮，断面 KES 演示已结束。');
   return;
  }
  if(sentSection.current===sectionRequest)return;
  if(!exportView){setViewReady(false);setShowExports(true);return}
  if(!viewReady)return;
  sentSection.current=sectionRequest;
  frame.current?.contentWindow?.postMessage({type:'layer-run-kes',runId:sectionRequest},location.origin);
 },[sectionRequest,viewReady,exportView,modelView,onSectionResult]);
 const [displayDemo,setDisplayDemo]=useState(false);
 const [preview,setPreview]=useState<Run|null>(null);
 const [run,setRun]=useState<Run|null>(null);
 const [threshold,setThreshold]=useState('');
 const [axis,setAxis]=useState<ConfirmedKesGoal['axis']>('平均限值比');
 const [op,setOp]=useState<ConfirmedKesGoal['op']>('gte');
 const [target,setTarget]=useState<DemoTarget>('all');
 const [busy,setBusy]=useState(false);
 const [resetQueued,setResetQueued]=useState(false);
 const [error,setError]=useState('');
 const lock=useRef(false);
 const clearing=useRef(false);
 const seen=useRef('');
 const shownRevision=useRef(-1);
 const lastPrompt=useRef<number|null>(null);
 const confirmedRun=useRef<string|null>(guideRunId??null);
 const finishedGuideRun=useRef<string|null>(null);
 const mounted=useRef(false);
 const advance=useRef<(id:string,revision:number)=>void>(()=>{});
 const [,setPlaybackVersion]=useState(0);
 const [player]=useState(()=>new DemoPlayback({
  advance:(id,revision)=>advance.current(id,revision),
  changed:()=>{if(mounted.current)setPlaybackVersion(v=>v+1)},
 }));
 const storeRun=useCallback((value:Run)=>{
  shownRevision.current=value.revision;
  player.setRun({id:value.id,revision:value.revision,status:value.status,knownCount:Object.keys(value.known).length});
  setRun(value);
 },[player]);

 useEffect(()=>{
  mounted.current=true;
  request<Run>('/scene').then(p=>{if(mounted.current)setPreview(p)}).catch(e=>{if(mounted.current)setError(e.message)});
  function visibility(){player.setVisible(!document.hidden)}
  visibility();
  document.addEventListener('visibilitychange',visibility);
  return ()=>{mounted.current=false;player.setVisible(false);document.removeEventListener('visibilitychange',visibility)};
 },[player]);
 const accept=useCallback((value:Run,auto:boolean)=>{
  seen.current=value.id;
  storeRun(value);
  setDisplayDemo(true);
  setTarget(value.target);
  setAxis(value.axis||'平均限值比');
  setOp(value.op||'gte');
  setThreshold(value.threshold==null?'':String(value.threshold));
  if(auto)player.play();else player.pause();
 },[player,storeRun]);
 useEffect(()=>{
  let done=false,fetching=false;
  let restoreId=selectedDemoId || (seen.current?'':guideRunId);
  async function refresh(){
   if(lock.current||fetching)return;
   fetching=true;
   try{
    const latest=await request<Run|null>('/latest');
    if(done||lock.current)return;
    if(restoreId){
     const stored=latest?.id===restoreId?latest:await request<Run>('/'+encodeURIComponent(restoreId));
     if(done||lock.current)return;
     const recoveredId=restoreId;
     restoreId=null;
     if(stored&&(selectedDemoId||['running','complete','blocked'].includes(stored.status))){
      if(!selectedDemoId || stored.id===guideRunId)confirmedRun.current=stored.id;
      setError('');
      accept(stored,false);
      return;
     }
     confirmedRun.current=null;
     setError('当前引导关联的演示已清除或不在最近记录中。可以返回对话重新确认目标。');
     onGuideEvent?.({type:'run-cleared',id:recoveredId});
     return;
    }
    if(!latest || selectedDemoId && latest.id!==selectedDemoId)return;
    if(guideRunId&&confirmedRun.current===guideRunId&&seen.current===guideRunId){
     if(latest.id===guideRunId&&latest.revision>shownRevision.current){
      accept(latest,false);
      if(latest.status==='cancelled')onGuideEvent?.({type:'run-cleared',id:guideRunId});
     }
     return;
    }
    if(latest.status==='running'&&latest.id!==seen.current)accept(latest,latest.origin==='ai_tool');
   }catch(error){
    if(!done&&restoreId&&!lock.current)setError('暂时无法读取已保存的演示，将自动重试。'+(error as Error).message);
   }
   finally{fetching=false}
  }
  void refresh();
  const timer=setInterval(refresh,1400);
  return ()=>{done=true;clearInterval(timer)};
 },[accept,guideRunId,onGuideEvent,selectedDemoId]);
 const operation=useCallback(async (fn:()=>Promise<void>)=>{
  if(lock.current)return;
  lock.current=true;
  setBusy(true);
  setError('');
  try{await fn()}catch(e){
   if(mounted.current){
    setError((e as Error).message);
    player.fail();
    try{
     const latest=await request<Run|null>('/latest');
     if(mounted.current&&latest&&(latest.status==='running'||seen.current===latest.id))accept(latest,false);
    }catch{/* Preserve the original error. */}
   }
  }finally{
   lock.current=false;
   if(mounted.current)setBusy(false);
  }
 },[accept,player]);
 const start=useCallback((goal:DemoTarget,origin:Run['origin'],confirmedGoal?:KesRequest,auto=true)=>operation(async()=>{
  const options=confirmedGoal
   ? {axis:confirmedGoal.axis,threshold:confirmedGoal.threshold,op:confirmedGoal.op,planner:'kes',goal_text:confirmedGoal.text}
   : {axis,threshold:threshold===''?null:Number(threshold),op,planner:'kes'};
  let result:Run;
  try{
   result=await request<Run>('/start',{scene_id:'line-loading',target:goal,origin,...(sessionId?{session_id:sessionId}:{}),...options});
  }catch(error){
   if(mounted.current&&confirmedGoal){
    onGuideEvent?.({type:'run-failed',sequence:confirmedGoal.sequence,reason:(error as Error).message});
   }
   throw error;
  }
  if(!mounted.current)return;
  if(confirmedGoal){
   confirmedRun.current=result.id;
   finishedGuideRun.current=null;
   onGuideEvent?.({type:'run-started',sequence:confirmedGoal.sequence,id:result.id});
  }
  accept(result,auto);
  if(!auto)player.single();
 }),[operation,accept,axis,op,threshold,player,onGuideEvent,sessionId]);
 useEffect(()=>{
  if(!confirmed||lastPrompt.current===confirmed.sequence||busy||lock.current)return;
  lastPrompt.current=confirmed.sequence;
  void start(confirmed.target,'local_intent',confirmed);
  onConsumed(confirmed.sequence);
 },[confirmed,busy,start,onConsumed]);
 useEffect(()=>{
  advance.current=(id,revision)=>{
   if(document.hidden||lock.current){player.fail();return}
   void operation(async()=>{
    const result=await request<Run>('/'+id+'/step',{revision,planner:'kes'});
    if(mounted.current)storeRun(result);
   });
  };
 },[operation,player,storeRun]);
 function reset(){
  player.pause();
  setResetQueued(true);
 }
 useEffect(()=>{
  if(!resetQueued||busy||lock.current||clearing.current)return;
  clearing.current=true;
  void operation(async()=>{
   if(run?.status==='running')await request('/'+run.id+'/cancel',{revision:run.revision});
   if(!mounted.current)return;
   player.setRun(null);setRun(null);setDisplayDemo(false);
   if(run&&run.id===confirmedRun.current){
    confirmedRun.current=null;
    onGuideEvent?.({type:'run-cleared',id:run.id});
   }
  }).finally(()=>{
   clearing.current=false;
   if(mounted.current)setResetQueued(false);
  });
 },[resetQueued,busy,run,operation,player,onGuideEvent]);
 const data=run||preview;

 const demo=displayDemo&&!!run;
 const src=exportView?'/wave/layers.html?embed=1':'/wave/model.html?embed=1&toolbar='+(modelView==='actions'?'actions':'prototype')+'&theme='+theme+(trace?'&run='+encodeURIComponent(trace):'')+(modelView==='actions'?'#actions':'');
 useEffect(()=>{frame.current?.contentWindow?.postMessage({type:'layer-mode',mode:modelView},location.origin)},[ready,modelView]);
 useEffect(()=>{frame.current?.contentWindow?.postMessage({type:'layer-theme',theme},location.origin)},[ready,theme]);
 const previousTrace=useRef(trace);
 useEffect(()=>{
  if(previousTrace.current===trace)return;
  previousTrace.current=trace;
  if(guideRunId&&seen.current===guideRunId)return;
  setDisplayDemo(false);
  player.pause();
 },[player,trace,guideRunId]);
 useEffect(()=>{player.frameLoading();setViewReady(false)},[player,src]);
 useEffect(()=>{
  function receive(event:MessageEvent){
   if(event.origin!==location.origin||event.source!==frame.current?.contentWindow)return;
   if(event.data?.type==='wave-inspect-exports'&&!sectionRequest){exportKey.current=typeof event.data.key==='string'?event.data.key:'';setViewReady(false);setShowExports(true)}
   if(event.data?.type==='wave-return-model'&&!sectionRequest){setViewReady(false);setShowExports(false)}
   if(event.data?.type==='wave-play-demo'&&!busy&&!lock.current){
    if(run?.status==='running'){setDisplayDemo(true);player.play()}else void start('all','manual');
   }
   if(event.data?.type==='layer-theme-toggle')onToggleTheme();
   if(event.data?.type==='wave-ready'){player.frameLoading();setReady(n=>n+1);setViewReady(true);if(exportView&&exportKey.current){frame.current?.contentWindow?.postMessage({type:'locate-export-node',id:exportKey.current},location.origin);exportKey.current=''}}
   if(event.data?.type==='layer-kes-result'){
    const {runId,text}=event.data;
    if(typeof runId==='string'&&typeof text==='string'&&runId===sentSection.current)onSectionResult(runId,text);
   }
   if(event.data?.type==='demo-field-progress'){
    const {id,revision,count}=event.data;
    player.acknowledge(id,revision,count);
   }
  }
  window.addEventListener('message',receive);return ()=>window.removeEventListener('message',receive);
 },[player,onToggleTheme,onSectionResult,src,exportView,sectionRequest,busy,run?.status,start]);
 useEffect(()=>{frame.current?.contentWindow?.postMessage({type:'demo-state',run:demo?run:null},location.origin)},[ready,run,demo,trace]);
 useEffect(()=>{if(ready&&field)frame.current?.contentWindow?.postMessage({type:'locate-field',field},location.origin)},[ready,field]);
 const focusGoal=demo&&run?.planner==='kes'&&run.origin!=='manual'?run.target:null;
 const focusRunId=focusGoal?run?.id:null;
 useEffect(()=>{
  if(ready&&focusRunId&&focusGoal){
   frame.current?.contentWindow?.postMessage({type:'locate-metric',target:focusGoal},location.origin);
  }
 },[ready,focusRunId,focusGoal]);
 useEffect(()=>{
  if(!demo||!run)return;
  const heading=run.planner==='kes'?'KES · '+(run.target==='all'?'全部聚合':targetNames[run.target]+'聚合')+' · '+(run.threshold==null?'计算指标':run.axis+' '+comparisonSymbol[run.op||'gte']+' '+run.threshold+'%'):'开始'+targetNames[run.target]+'演示';
  const lines=[heading+' · 初始 K = 4',...run.events.map(e=>{
   const outputs=Object.entries(e.outputs).map(([key,value])=>{
    const label=describe(key,run);
    if(typeof value==='number')return label+' '+value+' MW';
    if(key.startsWith('samples:'))return key.split(':')[1]+' 断面指标 '+Object.values(value as object).map(n=>Number(n).toFixed(1)+'%').join('、');
    if(value&&typeof value==='object'&&'axes' in value)return label+' · '+value.axes.map(a=>a.name+' '+a.value?.toFixed(1)+'%').join('、');
    return label;
   });
   return e.seq+' · '+e.label+' ｜ K '+e.before+' → '+e.after+'\n输入 '+e.inputs.map(k=>describe(k,run)).join('、')+'\n输出 '+outputs.join('、')+(run.planner==='kes'?'\n选择原因 '+e.reason:'');
  })];
  if(run.status==='complete'||run.status==='blocked')lines.push(run.reason+' · 共 '+run.events.length+' 步');
  onEvent(run.id,lines);
 },[run,demo,onEvent]);
 const running=run?.status==='running';
 const last=run?.events.at(-1);
 const presenting=Boolean(demo&&run&&!player.settled);
 useEffect(()=>{
  if(!demo||!run||presenting||run.id!==confirmedRun.current||run.id===finishedGuideRun.current)return;
  if(run.status!=='complete'&&run.status!=='blocked')return;
  finishedGuideRun.current=run.id;
  onGuideEvent?.({type:'run-finished',id:run.id,reason:goalResult(run)});
 },[demo,run,presenting,onGuideEvent]);
 const candidate=last?.search?.plan[1];
 const candidateName=run?.actions.find(a=>a.id===candidate)?.name;
 const nextNumber=(last?.seq||0)+1;
 let phase='';
 if(demo&&run){
  if(resetQueued)phase='当前请求返回后清除轨迹';
  else if(player.inFlight)phase='第 '+nextNumber+' 次搜索 · 正在选取并执行调用';
  else if(presenting&&last){
   const arrived=Math.max(0,(player.count??last.before)-last.before);
   phase='第 '+last.seq+' 次 · '+last.label+' · 字段 '+arrived+'/'+(last.after-last.before);
  }else if(presenting)phase='正在载入初始字段';
  else if(running)phase=(player.automatic?'即将开始':'等待')+'第 '+nextNumber+' 次搜索'+(candidateName?' · 当前候选 '+candidateName:'');
  else phase=run.reason||'演示结束';
 }
 return <>
 <iframe ref={frame} className="radar-frame visible" title="三维雷达海与数据流向" src={src}/>
 {error&&!controlsHost&&<small role="alert">{error}</small>}
 {controlsHost&&createPortal(<div className="wave-playbar" tabIndex={-1} aria-label="演示控制与字段到达进度"><small>宿主教学回放</small><select aria-label="演示目标" value={target} disabled={running||busy} onChange={e=>setTarget(e.target.value as DemoTarget)}>{Object.entries(targetNames).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select>
 <details className="wave-goal"><summary>{threshold?axis+' '+comparisonSymbol[op]+' '+threshold+'%':'目标条件'}</summary><label>指标轴<select value={axis} disabled={running} onChange={e=>setAxis(e.target.value as ConfirmedKesGoal['axis'])}>{['平均限值比','最大限值比','越限占比'].map(a=><option key={a}>{a}</option>)}</select></label><label>判断方向<select value={op} disabled={running} onChange={e=>setOp(e.target.value as ConfirmedKesGoal['op'])}>{Object.entries(comparisonSymbol).map(([value,symbol])=><option key={value} value={value}>{symbol}</option>)}</select></label><label>判定阈值（%）<input type="number" min="0" max="150" placeholder="仅计算" disabled={running} value={threshold} onChange={e=>setThreshold(e.target.value)}/></label>{axis==='越限占比'&&<small>占比越高，超过限值的样本越多。</small>}</details>
 {running?<button disabled={resetQueued} onClick={()=>{setDisplayDemo(true);if(player.automatic)player.pause();else player.play()}}>{player.automatic?'暂停':'继续演示'}</button>:<button disabled={busy||!data||presenting||resetQueued} onClick={()=>void start(target,'manual')}>连续演示</button>}
 <button disabled={busy||!data||player.automatic||presenting||resetQueued} onClick={()=>{if(running){setDisplayDemo(true);player.single()}else void start(target,'manual',undefined,false)}}>单步</button>
 {demo&&<button disabled={resetQueued} onClick={reset}>清除轨迹</button>}
 {phase&&<small className="wave-play-phase" role="status">{phase}</small>}
 {error&&<small role="alert">{error}</small>}</div>,controlsHost)}
 </>;
}
