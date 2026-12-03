import {useEffect,useState} from 'react';
type Archive={id:string;session:string;prompt:string;created:string;artifacts:{label:string;url:string}[]};
type Task = {id:string;session_id:string;prompt:string;created:string;state:Record<string,any>};
export function ConversationArtifacts({tasks}:{tasks:Task[]}){
 const [entries,setEntries]=useState<Archive[]>([]),[error,setError]=useState('');
 useEffect(()=>{const c=new AbortController();fetch('/api/unified/artifacts',{signal:c.signal}).then(r=>{if(!r.ok)throw Error('编排产物读取失败');return r.json()}).then(setEntries).catch(e=>{if(!c.signal.aborted)setError(e.message)});return ()=>c.abort()},[]);
 const csvReports=tasks.filter(t=>t.state.report_id).map(t=>({
  id:t.id,session:t.session_id,prompt:t.prompt,created:t.created,
  artifacts:[{label:'分析报告',url:'/api/assets/'+encodeURIComponent(t.state.report_id)+'/download'}]
 }));
 const sessions=new Map<string,Archive[]>();for(const r of [...entries,...csvReports].sort((a,b)=>b.created.localeCompare(a.created)))sessions.set(r.session,[...(sessions.get(r.session)||[]),r]);
 const sessionList=Array.from(sessions);
 return <section className="card artifacts-card">
  <div className="card-top">
   <span className="section-title">对话与编排产物 <span className="count">{sessionList.length}</span></span>
   <span className="small-label">按会话归档 · 展开下载图表与报告</span>
  </div>
  {error&&<p className="inline-error" style={{margin:'12px 20px'}} role="alert">{error}</p>}
  {!sessionList.length&&!error?<p className="artifacts-empty">暂无对话或编排生成的产物。</p>:<div className="artifacts-list">{sessionList.map(([id,items])=><details key={id}>
   <summary><span>{items.at(-1)?.prompt}</span><span className="artifact-count">{items.reduce((n,r)=>n+r.artifacts.length,0)} 份产物</span></summary>
   <div className="artifact-body">{items.map(r=><div className="artifact-entry" key={r.id}><p>{r.created} · {r.prompt}</p><div className="artifact-links">{r.artifacts.map(a=><a className="secondary uni-download" href={a.url} key={a.url} download>{a.label}</a>)}</div></div>)}</div>
  </details>)}</div>}
 </section>;
}
