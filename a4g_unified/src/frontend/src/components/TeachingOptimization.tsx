import {useEffect,useState} from 'react';

const path='/api/unified/optimization';
const percent=(value:number)=>value.toFixed(2)+'%';
const mw=(value:number)=>value.toFixed(2);

type Reference={link:string};
type Result={
 id:string;snapshot_version:number;before_percent:number;after_percent:number;
 before_over_limit:number;after_over_limit:number;target_met:boolean;target_percent:number;max_shift_mw:number;
 rows:{line_id:string;limit_mw:number;before_mw:number;after_mw:number;delta_mw:number;before_percent:number;after_percent:number}[];
 bindings:(Reference&{input:string;domain_field:string;layer:string;unit:string})[];
 rpc_references:(Reference&{id:string})[];
 steps:string[];
};

export function DictionaryLinks(){
 return <div className="uni-actions">
  <a className="secondary uni-download" href="/api/reference/bos_action_dictionary/index.html" target="_blank" rel="noreferrer">动作字典与字段映射 ↗</a>
  <a className="secondary uni-download" href="/api/reference/bos_domain_dictionary/index.html" target="_blank" rel="noreferrer">Domain 三层数据字典 ↗</a>
 </div>;
}

export default function TeachingOptimization({version,dirty}:{version?:number;dirty:boolean}){
 const [shift,setShift]=useState('20');
 const [target,setTarget]=useState('100');
 const [result,setResult]=useState<Result|null>(null);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 useEffect(()=>{
  const controller=new AbortController();
  fetch(path+'/latest',{signal:controller.signal})
   .then(async response=>{
    if(!response.ok)throw Error('无法读取最近一次优化记录');
    const saved:Result|null=await response.json();
    setResult(current=>current??saved);
   })
   .catch(e=>{if(!controller.signal.aborted)setError(e.message)});
  return ()=>controller.abort();
 },[]);
 async function execute(event:React.FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(!version||dirty||busy)return;
  setBusy(true);
  setError('');
  try{
   const response=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({expected_version:version,max_shift_mw:Number(shift),target_percent:Number(target)})});
   const payload=await response.json();
   if(!response.ok)throw Error(typeof payload.detail==='string'?payload.detail:'检查目标百分比和单线调节上限');
   setResult(payload);
  }catch(e){setError((e as Error).message)}finally{setBusy(false)}
 }
 return <article className="unified-panel">
  <h2>有功限值比优化</h2>
  <p>演示场景假设同方向线路之间可以重新分配有功。优化保持各方向总量和单线调节上限，以最低的最大有功限值比为目标。</p>
  <form onSubmit={execute}>
   <div className="uni-opt-inputs">
    <label>单线调节上限（MW）<input type="number" required min="0" max="1000" step="any" value={shift} onChange={e=>setShift(e.target.value)} disabled={busy}/></label>
    <label>目标上限（%）<input type="number" required min="0.01" max="100" step="any" value={target} onChange={e=>setTarget(e.target.value)} disabled={busy}/></label>
   </div>
   <button className="primary" type="submit" disabled={busy||!version||dirty}>{busy?'计算中…':'运行自主优化'}</button>
   <p>输入快照 v{version??'–'}{dirty?' · 请先保存或关闭数据编辑':''}。计算结果单独保存为演示方案。</p>
  </form>
  {error&&<p role="alert" className="unified-error">{error}</p>}
  {result&&<div className="uni-opt-result" aria-live="polite">
   <h3>最大有功限值比</h3>
   <div className="uni-opt-score"><strong>{percent(result.before_percent)}</strong><span>→</span><strong>{percent(result.after_percent)}</strong></div>
   <p>超过给定限值 {result.before_over_limit} → {result.after_over_limit} 条 · {result.target_met?'达到':'未达到'} {percent(result.target_percent)} 目标</p>
   <small>方案 {result.id} · 来源 v{result.snapshot_version} · 单线调节上限 {mw(result.max_shift_mw)} MW</small>
   {version!==undefined&&version!==result.snapshot_version&&<p className="uni-warn">此方案使用旧快照。可对当前版本重新运行。</p>}
   <div className="uni-table"><table><thead><tr><th>线路</th><th>优化前 MW</th><th>优化后 MW</th><th>调整 MW</th><th>优化后比值</th></tr></thead>
    <tbody>{result.rows.map(r=><tr key={r.line_id}><td>{r.line_id}</td><td>{mw(r.before_mw)}</td><td>{mw(r.after_mw)}</td><td>{mw(r.delta_mw)}</td><td>{percent(r.after_percent)}</td></tr>)}</tbody>
   </table></div>
   <details><summary>约束核对与字段来源</summary>
    <ol>{result.steps.map(step=><li key={step}>{step}</li>)}</ol>
    {result.bindings.map(b=><p key={b.input}><code>{b.input}</code> → <a href={b.link} target="_blank" rel="noreferrer">{b.layer} {b.domain_field}</a> · 演示 {b.unit}</p>)}
    <p>协议参考</p>
    {result.rpc_references.map(r=><p key={r.id}><a href={r.link} target="_blank" rel="noreferrer">{r.id}</a></p>)}
   </details>
  </div>}
 </article>;
}
