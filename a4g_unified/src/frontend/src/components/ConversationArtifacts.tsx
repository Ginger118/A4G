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
 return <section className="card unified-panel"><h2>对话与编排产物</h2>{error&&<p role="alert">{error}</p>}{Array.from(sessions,([id,items])=><details key={id}><summary>{items.at(-1)?.prompt} · {items.reduce((n,r)=>n+r.artifacts.length,0)} 份产物</summary>{items.map(r=><div key={r.id}><p>{r.created} · {r.prompt}</p>{r.artifacts.map(a=><a className="secondary uni-download" href={a.url} key={a.url} download>{a.label}</a>)}</div>)}</details>)}</section>;
}
