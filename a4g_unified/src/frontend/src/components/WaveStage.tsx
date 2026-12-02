import {useCallback,useEffect,useRef,useState} from 'react';


const targetNames={all:'全部指标',space:'空间',time:'时间',spacetime:'时空'} as const;
export type DemoTarget=keyof typeof targetNames;
type Axis={name:string;value:number|null;scale:number;formula:string};
type Metric={axes:Axis[];samples:number;exceeded:number;sources:string[];action:string};
type Known=Record<string,string|string[]|number|Metric>;
type Action={id:string;name:string;inputs:string[];outputs:string[]};
type Event={seq:number;action:string;label:string;reason:string;inputs:string[];outputs:Known;before:number;after:number};
type Binding={input:string;domain_field:string;layer:string;link:string};
type Run={id:string;status:'idle'|'running'|'complete'|'blocked'|'cancelled';origin:'manual'|'local_intent'|'ai_tool';
 target:DemoTarget;goals:string[];reason:string;revision:number;known:Known;events:Event[];
 scene:{version:string;sha256:string;observed_at:string[];time_entity:string};
 entities:{id:string;name:string;limit_mw:number}[];actions:Action[];bindings:Binding[]};

const path='/api/unified/local-demo';
const automaticStepDelayMs=1000;
const time=(value:string)=>value.slice(11,16);
async function request<T>(route:string,payload?:object):Promise<T>{
 const response=await fetch(path+route,payload===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
 const content=await response.json();
 if(!response.ok)throw Error(typeof content.detail==='string'?content.detail:'演示请求参数无效');
 return content;
}

export function localDemoIntent(input:string):DemoTarget|null{
 if(!/^(请)?(开始|启动|运行|播放|展示).{0,16}演示[。！!\s]*$|^(start|run) (local )?demo[.!\s]*$/i.test(input.trim()))return null;
 if(/时空/.test(input))return 'spacetime';
 if(/时间/.test(input))return 'time';
 if(/空间/.test(input))return 'space';
 return 'all';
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

export default function WaveStage({field,goalText,promptStart,theme,trace,onEvent}:{field:string;goalText:string;promptStart:{target:DemoTarget;sequence:number}|null;theme:string;trace:string;onEvent:(id:string,lines:string[])=>void}){
 const frame=useRef<HTMLIFrameElement>(null);
 const [ready,setReady]=useState(0);
 const [displayDemo,setDisplayDemo]=useState(false);
 const [preview,setPreview]=useState<Run|null>(null);
 const [run,setRun]=useState<Run|null>(null);
 const [threshold,setThreshold]=useState('');
 const [axis,setAxis]=useState('平均限值比');
 const [target,setTarget]=useState<DemoTarget>('all');
 const [playing,setPlaying]=useState(false);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 useEffect(()=>{
  if(!/(时空|时间|空间)/.test(goalText))return;
  setTarget(/时空/.test(goalText)?'spacetime':/空间/.test(goalText)?'space':'time');
  const threshold=goalText.match(/(\d+(?:\.\d+)?)\s*[%％]/);
  setThreshold(threshold?.[1]||'');
  setAxis(/越限占比/.test(goalText)?'越限占比':/最大|峰值/.test(goalText)?'最大限值比':'平均限值比');
 },[goalText]);
 const lock=useRef(false);
 const seen=useRef('');
 const lastPrompt=useRef(0);
 const mounted=useRef(false);

 useEffect(()=>{
  mounted.current=true;
  request<Run>('/scene').then(p=>{if(mounted.current)setPreview(p)}).catch(e=>{if(mounted.current)setError(e.message)});
  return ()=>{mounted.current=false};
 },[]);
 const accept=useCallback((value:Run,auto:boolean)=>{
  seen.current=value.id;
  setRun(value);
  setDisplayDemo(true);
  setTarget(value.target);

  setPlaying(auto&&value.status==='running');
 },[]);
 useEffect(()=>{
  let done=false;
  async function refresh(){
   if(lock.current)return;
   try{
    const latest=await request<Run|null>('/latest');
    if(!done&&!lock.current&&latest&&latest.status==='running'&&latest.id!==seen.current){
     const toolStarted=latest.origin==='ai_tool'&&latest.status==='running';
     accept(latest,toolStarted);

    }
   }catch{/* The scene fetch and action requests surface connection errors. */}
  }
  void refresh();
  const timer=setInterval(refresh,1400);
  return ()=>{done=true;clearInterval(timer)};
 },[accept]);
 const operation=useCallback(async (fn:()=>Promise<void>)=>{
  if(lock.current)return;
  lock.current=true;
  setBusy(true);
  setError('');
  try{await fn()}catch(e){
   if(mounted.current){
    setError((e as Error).message);
    setPlaying(false);
    try{
     const latest=await request<Run|null>('/latest');
     if(mounted.current&&latest)accept(latest,false);
    }catch{/* Preserve the original error. */}
   }
  }finally{
   lock.current=false;
   if(mounted.current)setBusy(false);
  }
 },[accept]);
 const start=useCallback((goal:DemoTarget,origin:Run['origin'])=>operation(async()=>{
  const result=await request<Run>('/start',{scene_id:'line-loading',target:goal,origin,axis,threshold:threshold===''?null:Number(threshold)});
  if(mounted.current)accept(result,true);
 }),[operation,accept,axis,threshold]);
 useEffect(()=>{
  if(!promptStart||promptStart.sequence===lastPrompt.current||busy)return;
  lastPrompt.current=promptStart.sequence;
  void start(promptStart.target,'local_intent');
 },[promptStart,busy,start]);
 const step=useCallback(()=>operation(async()=>{
  if(!run||run.status!=='running')return;
  const result=await request<Run>('/'+run.id+'/step',{revision:run.revision});
  if(!mounted.current)return;
  setRun(result);
  if(result.status!=='running')setPlaying(false);
 }),[operation,run]);
 useEffect(()=>{
  if(!playing||busy||run?.status!=='running')return;
  const timer=setTimeout(()=>void step(),automaticStepDelayMs);
  return ()=>clearTimeout(timer);
 },[playing,busy,run,step]);
 function reset(){
  setPlaying(false);
  void operation(async()=>{
   if(run?.status==='running')await request('/'+run.id+'/cancel',{revision:run.revision});
   if(!mounted.current)return;
   setRun(null);setDisplayDemo(false);
  });
 }
 const data=run||preview;

 const demo=displayDemo&&!!run;
 const src='/wave/?embed=1&theme='+theme+'&ui=bos-align-1'+(trace?'&run='+encodeURIComponent(trace):'');
 useEffect(()=>{setDisplayDemo(false);setPlaying(false)},[trace]);
 useEffect(()=>{
  function receive(event:MessageEvent){
   if(event.origin===location.origin&&event.source===frame.current?.contentWindow&&event.data?.type==='wave-ready')setReady(n=>n+1);
  }
  window.addEventListener('message',receive);return ()=>window.removeEventListener('message',receive);
 },[]);
 useEffect(()=>{if(demo||!trace)frame.current?.contentWindow?.postMessage({type:'demo-state',run:demo?run:null},location.origin)},[ready,run,demo,trace]);
 useEffect(()=>{if(ready&&field)frame.current?.contentWindow?.postMessage({type:'locate-field',field},location.origin)},[ready,field]);
 useEffect(()=>{
  if(!demo||!run)return;
  const lines=['开始'+targetNames[run.target]+'演示 · 初始 K = 4',...run.events.map(e=>{
   const outputs=Object.entries(e.outputs).map(([key,value])=>{
    const label=describe(key,run);
    if(typeof value==='number')return label+' '+value+' MW';
    if(key.startsWith('samples:'))return key.split(':')[1]+' 断面指标 '+Object.values(value as object).map(n=>Number(n).toFixed(1)+'%').join('、');
    if(value&&typeof value==='object'&&'axes' in value)return label+' · '+value.axes.map(a=>a.name+' '+a.value?.toFixed(1)+'%').join('、');
    return label;
   });
   return e.seq+' · '+e.label+' ｜ K '+e.before+' → '+e.after+'\n输入 '+e.inputs.map(k=>describe(k,run)).join('、')+'\n输出 '+outputs.join('、');
  })];
  if(run.status==='complete'||run.status==='blocked')lines.push(run.reason+' · 共 '+run.events.length+' 步');
  onEvent(run.id,lines);
 },[run,demo,onEvent]);
 const running=run?.status==='running';
 return <>
 <iframe ref={frame} className="radar-frame visible" title="三维雷达海与数据流向" src={src}/>
 <div className="wave-playbar"><select aria-label="演示目标" value={target} disabled={running||busy} onChange={e=>setTarget(e.target.value as DemoTarget)}>{Object.entries(targetNames).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select>
 <details className="wave-goal"><summary>{threshold?axis+' ≥ '+threshold+'%':'目标条件'}</summary><label>指标轴<select value={axis} disabled={running} onChange={e=>setAxis(e.target.value)}>{['平均限值比','最大限值比','越限占比'].map(a=><option key={a}>{a}</option>)}</select></label><label>演示判定阈值（≥，%）<input type="number" min="0" max="150" placeholder="仅计算" disabled={running} value={threshold} onChange={e=>setThreshold(e.target.value)}/></label>{axis==='越限占比'&&<small>占比越高，超过限值的样本越多。</small>}</details>
 {running?<button onClick={()=>{setDisplayDemo(true);setPlaying(!playing)}}>{playing?'暂停':'继续演示'}</button>:<button disabled={busy||!data} onClick={()=>void start(target,'manual')}>开始演示</button>}
 {running&&<button disabled={playing||busy} onClick={()=>void step()}>单步</button>}
 {demo&&<button disabled={busy} onClick={reset}>清除轨迹</button>}
 {error&&<small role="alert">{error}</small>}</div>
 </>;
}
