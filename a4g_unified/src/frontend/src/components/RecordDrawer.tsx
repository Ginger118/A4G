import {useState,useEffect,useRef} from 'react';
import './record-drawer.css';
type RecordItem={key:string;title:string;kind:string;id:string;time:string;raw?:any};
type Group={id:string;name:string;record_keys:string[]};
type Layout={revision:number;groups:Group[]};
const api=async(path:string,body?:any)=>{const r=await fetch('/api/unified/'+path,{method:body===undefined?'GET':'POST',headers:body===undefined?{}:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});if(!r.ok){const e=await r.json();throw Error(typeof e.detail==='string'?e.detail:'保存未完成')}return r.json()};
export default function RecordDrawer({tasks,upstream,onOpen,onClose,onNew,onAll}:{tasks:any[];upstream:any[];onOpen:(r:RecordItem)=>void;onClose:()=>void;onNew:()=>void;onAll:()=>void}){
 const [runs,setRuns]=useState<any[]>([]),[layout,setLayout]=useState<Layout>({revision:0,groups:[]}),[search,setSearch]=useState(''),[name,setName]=useState(''),[adding,setAdding]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false),[ready,setReady]=useState(false);
 useEffect(()=>{let active=true;Promise.all([api('runs'),api('project-layout')]).then(([r,l])=>{if(active){setRuns(r);setLayout(l);setReady(true)}}).catch(e=>{if(active)setError(e.message)});const timer=window.setInterval(()=>api('runs').then(r=>{if(active)setRuns(r)}).catch(()=>{}),5000);return()=>{active=false;clearInterval(timer)}},[]);
 const items:RecordItem[]=[...tasks.map(t=>({key:'task:'+t.id,id:t.id,title:t.prompt,kind:t.state?.task_type==='chat'?'对话':'分析',time:t.updated})),...upstream.map(t=>({key:'upstream:'+t.id,id:t.id,title:t.question,kind:'意图',time:t.created,raw:t})),...runs.map(t=>({key:'run:'+t.id,id:t.id,title:t.prompt,kind:'编排',time:t.created}))].sort((a,b)=>String(b.time).localeCompare(String(a.time)));
 const [organizing,setOrganizing]=useState('');
 const addButton=useRef<HTMLButtonElement>(null);
 const recordButton=useRef<HTMLButtonElement|null>(null);
 const searchInput=useRef<HTMLInputElement>(null);
 const term=search.trim().toLowerCase();
 const matches=(r:RecordItem)=>String(r.title??'').toLowerCase().includes(term);
 const filtered=items.filter(matches);
 const map=new Map(items.map(r=>[r.key,r]));
 async function save(groups:Group[]){
  if(busy||!ready)return false;
  setBusy(true);setError('');
  try{setLayout(await api('project-layout',{revision:layout.revision,groups}));return true;}
  catch(e){
   setError((e as Error).message);
   // Refresh the revision so a conflicting edit can be reviewed and retried.
   try{setLayout(await api('project-layout'));}catch{/* Keep the original save error visible. */}
   return false;
  }finally{setBusy(false);}
 }
 async function create(){
  const title=name.trim();if(!title)return;
  if(await save([...layout.groups,{id:crypto.randomUUID(),name:title,record_keys:[]}])){
   setName('');setAdding(false);addButton.current?.focus();
  }
 }
 function closeOrganize(){
  setOrganizing('');
  requestAnimationFrame(()=>{
   if(recordButton.current?.isConnected)recordButton.current.focus();else searchInput.current?.focus();
  });
 }
 async function assign(key:string,group:string){
  const groups=layout.groups.map(g=>({...g,record_keys:[...g.record_keys.filter(k=>k!==key),...(g.id===group?[key]:[])]}));
  if(await save(groups))closeOrganize();
 }
 function renderRecord(r:RecordItem,section:string){
  const current=layout.groups.find(g=>g.record_keys.includes(r.key));
  const row=section+'/'+r.key;
  const editing=organizing===row;
  return <div key={r.key} className="drawer-entry">
   <div className="record-row">
    <button className="record-open" title={r.title} onClick={()=>onOpen(r)}><span>{r.title}</span><small>{r.kind}</small></button>
    {layout.groups.length>0&&<button className="drawer-organize" aria-label={'归类：'+r.title} aria-expanded={editing} disabled={busy||!ready}
     onClick={e=>{recordButton.current=e.currentTarget;setOrganizing(editing?'':row);}}>归类</button>}
   </div>
   {editing&&<div className="drawer-move" onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();closeOrganize();}}}>
    <label>所属项目<select autoFocus aria-label={'将记录移至项目：'+r.title} disabled={busy} value={current?.id||''} onChange={e=>void assign(r.key,e.target.value)}>
     <option value="">未归类</option>{layout.groups.map(g=><option key={g.id} value={g.id}>{g.name}</option>)}
    </select></label>
    <button type="button" onClick={closeOrganize}>收起</button>
   </div>}
  </div>;
 }
 return <aside className="record-drawer" aria-label="项目与执行记录">
  <div className="record-head"><strong>记录库</strong><button title="关闭记录库" aria-label="关闭记录库" onClick={onClose}>×</button></div>
  <button className="record-new" onClick={onNew}><span aria-hidden="true">＋</span> 新建任务</button>
  <input ref={searchInput} className="record-search" type="search" aria-label="搜索记录" placeholder="搜索记录" value={search} onChange={e=>{setSearch(e.target.value);setOrganizing('');}}/>
  {error&&<small role="alert" className="record-error">{error}</small>}
  <div className="record-scroll">
   <section className="drawer-projects" aria-label="项目">
    <div className="drawer-section-head"><h3>项目</h3><button ref={addButton} type="button" disabled={!ready||busy} aria-expanded={adding} onClick={()=>{setError('');setAdding(!adding);}}>新建项目</button></div>
    {adding&&<form className="record-create" onSubmit={e=>{e.preventDefault();void create();}} onKeyDown={e=>{if(e.key==='Escape'){setAdding(false);addButton.current?.focus();}}}>
     <input autoFocus aria-label="项目名称" placeholder="项目名称" maxLength={60} value={name} onChange={e=>setName(e.target.value)}/>
     <button type="submit" disabled={busy||!name.trim()}>创建</button>
    </form>}
    {layout.groups.map(g=><details className="record-project" key={g.id} open>
     <summary>{g.name}<small>{g.record_keys.length}</small></summary>
     {g.record_keys.map(k=>map.get(k)).filter((r):r is RecordItem=>!!r&&matches(r)).map(r=>renderRecord(r,g.id))}
    </details>)}
   </section>
   <details open className="drawer-recent"><summary>最近记录 <small>{filtered.length}</small></summary>
    {filtered.slice(0,60).map(r=>renderRecord(r,'recent'))}
    {!filtered.length&&<p>{term?'没有匹配的记录':'暂无记录'}</p>}
   </details>
  </div>
  <button className="record-all" onClick={onAll}>全部执行记录</button>
 </aside>;
}
