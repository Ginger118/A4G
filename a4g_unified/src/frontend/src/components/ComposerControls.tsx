import {useEffect, useRef, useState} from 'react';
import type {ReactNode, RefObject} from 'react';
import './composer-controls.css';
import {MotionPresence} from './MotionPresence';

export function ComposerMenu({label, trigger, children, align='right', below=false, disabled=false}:{
  label:string; trigger:ReactNode; children:(close:()=>void)=>ReactNode; align?:'left'|'right'; below?:boolean; disabled?:boolean;
}){
  const root=useRef<HTMLDivElement>(null);
  const button=useRef<HTMLButtonElement>(null);
  const [open,setOpen]=useState(false);
  function close(){setOpen(false);button.current?.focus();}
  useEffect(()=>{
    if(!open)return;
    const outside=(e:PointerEvent)=>{if(!root.current?.contains(e.target as Node))setOpen(false);};
    const key=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.preventDefault();close();}};
    document.addEventListener('pointerdown',outside);
    document.addEventListener('keydown',key);
    return ()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',key);};
  },[open]);
  return <div ref={root} className={'composer-menu-wrap '+align+(below?' below':'')} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setOpen(false);}}>
    <button ref={button} type="button" className="composer-trigger" aria-label={label} aria-expanded={open} disabled={disabled} onClick={()=>setOpen(!open)}>{trigger}</button>
    <MotionPresence>{open&&<div className="composer-pop" role="group" aria-label={label}>{children(close)}</div>}</MotionPresence>
  </div>;
}
const models=[['deepseek-flash','DeepSeek Flash'],['deepseek-v4-pro','DeepSeek Pro']] as const;
const levels=[['off','关闭'],['low','低'],['high','高'],['max','最高']] as const;
export function ModelPicker({model,defaultModel,effort,onChange,enabled,guided,below=false}:{
  model:string;defaultModel:string;effort:string;enabled:boolean;guided:boolean;below?:boolean;onChange:(model:string,effort:string)=>void;
}){
  const current=model||defaultModel;
  const caption=models.find(([key])=>key===current)?.[1]||current||'默认模型';
  const level=Math.max(0,levels.findIndex(([key])=>key===effort));
  return <ComposerMenu label="模型与推理强度" below={below} trigger={<>{caption}<small>{levels[level][1]}</small><span aria-hidden="true">⌄</span></>}>
    {()=> <><div className="picker-heading"><strong>{level===0?'关闭推理':levels[level][1]+'推理'}</strong><button title="恢复默认设置" aria-label="恢复默认设置" disabled={!enabled} onClick={()=>onChange('','off')}>↺</button></div>
    <details className="picker-model"><summary aria-label="选择模型">{caption} <span aria-hidden="true">›</span></summary>
      <div className="picker-list">{[['','默认模型'],...models].map(([key,name])=><button key={key} disabled={!enabled} aria-pressed={model===key}
        onClick={e=>{onChange(key,effort);const details=e.currentTarget.closest('details');if(details){details.open=false;details.querySelector('summary')?.focus();}}}>
        {name}<span aria-hidden="true">{model===key?'✓':''}</span></button>)}</div>
    </details>
    <input className="effort-range" style={{background:'linear-gradient(to right,var(--purple-fill) '+level*100/3+'%,var(--stroke) '+level*100/3+'%)'}} aria-label="推理强度" aria-valuetext={levels[level][1]} type="range" disabled={!enabled} value={level} min="0" max="3" step="1" onChange={e=>onChange(model,levels[Number(e.target.value)][0])}/>
    <div className="effort-levels">{levels.map(([key,name],i)=><button aria-pressed={level===i} disabled={!enabled} onClick={()=>onChange(model,key)} key={key}>{name}</button>)}</div>
    {enabled&&guided&&<small className="picker-note">点模型名称切换 Flash 或 Pro，拖动滑杆设置下一条消息的推理强度。</small>}{!enabled&&<small className="picker-note">当前服务未开启在线模型选择。</small>}</>}
  </ComposerMenu>;
}

type Recognition={
  processLocally:boolean;lang:string; interimResults:boolean;continuous:boolean;
  onresult:((e:{results:ArrayLike<ArrayLike<{transcript:string}>>})=>void)|null;
  onend:(()=>void)|null;onerror:((e:{error:string})=>void)|null;
  start():void;stop():void;abort():void;
};
type Recognizer={new():Recognition;available?:(opts:{langs:string[];processLocally:boolean})=>Promise<string>};
export function Dictation({input,insert}:{
  input:RefObject<HTMLTextAreaElement|null>; insert:(text:string)=>void;
}){
  const active=useRef<Recognition|null>(null);
  const [status,setStatus]=useState<'idle'|'checking'|'listening'>('idle');
  const [hint,setHint]=useState('');
  useEffect(()=>()=>{if(active.current){active.current.onend=null;active.current.onerror=null;active.current.onresult=null;active.current.abort();active.current=null;}},[]);
  async function toggle(){
    if(active.current){active.current.stop();return;}
    input.current?.focus();
    const w=window as Window & {SpeechRecognition?:Recognizer;webkitSpeechRecognition?:Recognizer};
    const Speech=w.SpeechRecognition||w.webkitSpeechRecognition;
    const fallback=navigator.platform.includes('Mac')?'请按 Mac 键盘上的麦克风键，或使用「系统设置 → 键盘 → 听写」中的快捷键。':'请使用系统键盘的语音输入。';
    if(!Speech?.available){setHint(fallback);return;}
    const rec=new Speech();
    if(!('processLocally' in rec)){setHint(fallback);return;}
    active.current=rec;setStatus('checking');setHint('');
    try{
      const ready=await Speech.available({langs:['zh-CN'],processLocally:true});
      if(active.current!==rec)return;
      if(ready!=='available'){active.current=null;setStatus('idle');setHint(fallback);return;}
      rec.lang='zh-CN';rec.processLocally=true;rec.continuous=false;rec.interimResults=false;
      rec.onresult=e=>{const text=Array.from(e.results,r=>r[0].transcript).join('');if(text)insert(text);};
      rec.onerror=e=>setHint(e.error==='not-allowed'?'麦克风权限未开启。'+fallback:e.error==='no-speech'?'未听到语音，请再试一次。':fallback);
      rec.onend=()=>{active.current=null;setStatus('idle');};
      rec.start();setStatus('listening');
    }catch{if(active.current===rec){active.current=null;setStatus('idle');setHint(fallback);}}
  }
  return <div className="dictation"><button className="composer-trigger" aria-label={status==='listening'?'结束听写':'语音输入'} title="中文听写" disabled={status==='checking'} aria-pressed={status==='listening'} onClick={toggle}><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v5m-4 0h8"/></svg></button>
  {(hint||status==='listening')&&<div className="speech-hint" role="status">{hint||'正在听写…'}{hint&&<button aria-label="关闭听写提示" onClick={()=>setHint('')}>×</button>}</div>}</div>;
}
