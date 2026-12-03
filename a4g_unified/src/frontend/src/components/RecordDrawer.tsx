import {useEffect,useRef,useState} from 'react';
import type {DragEvent} from 'react';
import './record-drawer.css';

export type SessionKind='chat'|'retrieval'|'work';
export const sessionKindLabel:Record<SessionKind,string>={chat:'聊天',retrieval:'资料检索',work:'工作'};
export type SessionRecord={id:string;title:string;created:string;updated:string;project_id:string|null;example:boolean;kinds:SessionKind[];latest_kind:SessionKind|null};
type Group={id:string;name:string;record_keys:string[]};
type Layout={revision:number;groups:Group[]};
type Props={
 sessions:SessionRecord[];activeId:string;locked:boolean;notice?:string;
 onClose:()=>void;onNew:()=>void;onAll:()=>void;
 onOpen:(session:SessionRecord,empty?:boolean)=>void;onDeleted:(id:string)=>void;refresh:()=>Promise<void>;
};
const dragType='application/x-a4g-session';
async function request<T>(path:string,method='GET',body?:unknown):Promise<T>{
 const response=await fetch('/api/'+path,{method,credentials:'same-origin',headers:body===undefined?{}:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
 if(!response.ok){const e=await response.json().catch(()=>({}));throw Error(typeof e.detail==='string'?e.detail:'操作未完成，请重试');}
 return response.json();
}
export default function RecordDrawer({sessions,activeId,locked,notice,onOpen,onClose,onNew,onAll,onDeleted,refresh}:Props){
 const [layout,setLayout]=useState<Layout>({revision:0,groups:[]}),[ready,setReady]=useState(false);
 const [search,setSearch]=useState(''),[name,setName]=useState(''),[adding,setAdding]=useState(false);
 const [editing,setEditing]=useState<SessionRecord|null>(null),[title,setTitle]=useState(''),[removing,setRemoving]=useState(false);
 const [error,setError]=useState(''),[busy,setBusy]=useState(false),[dropTarget,setDropTarget]=useState('');
 const dialog=useRef<HTMLDialogElement>(null),operation=useRef(false);
 useEffect(()=>{let mounted=true;
  request<Layout>('unified/project-layout').then(value=>{if(mounted){setLayout(value);setReady(true);}}).catch(e=>{if(mounted)setError(e.message);});
  return()=>{mounted=false;};
 },[]);
 useEffect(()=>{if(editing)dialog.current?.showModal();else dialog.current?.close();},[editing]);
 async function act(change:()=>Promise<void>){
  if(operation.current)return;
  operation.current=true;setBusy(true);setError('');
  try{await change();}catch(e){setError((e as Error).message);}finally{operation.current=false;setBusy(false);}
 }
 async function createProject(){
  const label=name.trim();if(!label||!ready)return;
  await act(async()=>{
   try{setLayout(await request<Layout>('unified/project-layout','POST',{revision:layout.revision,groups:[...layout.groups,{id:crypto.randomUUID(),name:label,record_keys:[]}]}));}
   catch(e){setLayout(await request<Layout>('unified/project-layout'));throw e;}
   setName('');setAdding(false);
  });
 }
 async function save(id:string,changes:{title?:string;project_id?:string|null}){
  await act(async()=>{await request('sessions/'+encodeURIComponent(id),'PATCH',changes);await refresh();setEditing(null);});
 }
 function onDrop(event:DragEvent,projectId:string|null){
  if(!event.dataTransfer.types.includes(dragType))return;
  event.preventDefault();setDropTarget('');
  const session=sessions.find(s=>s.id===event.dataTransfer.getData(dragType));
  if(session&&session.project_id!==projectId)void save(session.id,{project_id:projectId});
 }
 function dropEvents(id:string|null){
  return {onDragOver:(e:DragEvent)=>{if(e.dataTransfer.types.includes(dragType)&&!busy){e.preventDefault();e.dataTransfer.dropEffect='move';setDropTarget(id||'unfiled');}},
   onDragLeave:(e:DragEvent)=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setDropTarget('');},
   onDrop:(e:DragEvent)=>onDrop(e,id)};
 }
 function openEditor(item:SessionRecord){setError('');setTitle(item.title);setRemoving(false);setEditing(item);}
 function createChat(projectId:string){void act(async()=>{
  const item=await request<SessionRecord>('sessions','POST',{project_id:projectId});
  await refresh();onOpen(item,true);
 });}
 function openExample(){void act(async()=>{
  const item=await request<SessionRecord>('sessions/routing-example','POST',{});
  await refresh();onOpen(item);
 });}
 const term=search.trim().toLocaleLowerCase(),filtered=sessions.filter(s=>s.title.toLocaleLowerCase().includes(term));
 function renderRecord(item:SessionRecord){
  return <div className={'record-row'+(item.id===activeId?' is-current':'')} key={item.id} draggable={!busy}
   onDragStart={e=>{e.dataTransfer.effectAllowed='move';e.dataTransfer.setData(dragType,item.id);}} onDragEnd={()=>setDropTarget('')}>
   <button className="record-open" title={item.title} disabled={locked} aria-current={item.id===activeId?'page':undefined} onClick={()=>onOpen(item)}>
    <span>{item.title}</span>{item.latest_kind&&<small data-kind={item.latest_kind} title="最近一轮类型">{sessionKindLabel[item.latest_kind]}</small>}
   </button>
   <button className="drawer-organize" title="对话操作" aria-label={'管理对话：'+item.title} onClick={()=>openEditor(item)} disabled={busy}>···</button>
  </div>;
 }
 return <aside className="record-drawer" aria-label="项目与对话记录">
  <div className="record-head"><strong>记录库</strong><button aria-label="关闭记录库" onClick={onClose}>×</button></div>
  <button className="record-new" disabled={locked} onClick={onNew}><span aria-hidden="true">＋</span> 新建任务</button>
  <input className="record-search" type="search" aria-label="搜索对话" placeholder="搜索对话" value={search} onChange={e=>setSearch(e.target.value)}/>
  {notice&&<small role="status" className="record-error">{notice}</small>}
  {error&&!editing&&<small role="alert" className="record-error">{error}</small>}
  <div className="record-scroll">
   <section className="drawer-projects" aria-label="项目">
    <div className="drawer-section-head"><h3>项目</h3><button disabled={!ready||busy} aria-expanded={adding} onClick={()=>setAdding(!adding)}>新建项目</button></div>
    {adding&&<form className="record-create" onSubmit={e=>{e.preventDefault();void createProject();}} onKeyDown={e=>{if(e.key==='Escape')setAdding(false);}}>
     <input autoFocus aria-label="项目名称" placeholder="项目名称" maxLength={60} value={name} onChange={e=>setName(e.target.value)}/><button disabled={busy||!name.trim()}>创建</button></form>}
    {layout.groups.map(g=><details className={'record-project'+(dropTarget===g.id?' drag-target':'')} key={g.id} open {...dropEvents(g.id)}>
     <summary title="将对话拖到此项目">{g.name}<small>{sessions.filter(s=>s.project_id===g.id).length}</small></summary>
     <button type="button" className="project-new-chat" disabled={busy||locked} onClick={()=>createChat(g.id)}>＋ 在项目中新建对话</button>
     {filtered.filter(s=>s.project_id===g.id).map(renderRecord)}
    </details>)}
   </section>
   <details open className={'drawer-recent'+(dropTarget==='unfiled'?' drag-target':'')} {...dropEvents(null)}>
    <summary title="将对话拖到这里可移出项目">未归入项目 <small>{filtered.filter(s=>!s.project_id).length}</small></summary>
    {filtered.filter(s=>!s.project_id).map(renderRecord)}
    {!notice&&!filtered.length&&<p>{term?'没有匹配的对话':'暂无对话'}</p>}
   </details>
  </div>
  <button className="record-all" disabled={busy||locked} onClick={openExample}>打开路由测试对话</button>
  <button className="record-all" onClick={onAll}>全部对话记录</button>
  <dialog ref={dialog} className="record-editor" aria-label="对话操作" onCancel={e=>{e.preventDefault();if(!busy)setEditing(null);}}>
  {editing&&<><header><strong>{removing?'删除对话':'管理对话'}</strong><button aria-label="关闭对话操作" disabled={busy} onClick={()=>setEditing(null)}>×</button></header>
   {error&&<p role="alert" className="record-error">{error}</p>}
   {removing?<><p>确定删除「{editing.title}」的对话记录吗？删除后无法从记录库恢复。</p><div className="record-editor-actions">
    <button className="secondary" disabled={busy} onClick={()=>setRemoving(false)}>取消</button><button className="secondary record-danger" disabled={busy} onClick={()=>void act(async()=>{
     await request('sessions/'+encodeURIComponent(editing.id),'DELETE');onDeleted(editing.id);setEditing(null);await refresh();
    })}>确认删除</button></div></>
   :<><form onSubmit={e=>{e.preventDefault();if(title.trim())void save(editing.id,{title:title.trim()});}}>
   <label>对话名称<input autoFocus maxLength={120} value={title} onChange={e=>setTitle(e.target.value)}/></label><button className="secondary" disabled={busy||!title.trim()||title.trim()===editing.title}>保存名称</button></form>
   <label>移动到项目<select disabled={busy||!ready} value={editing.project_id||''} onChange={e=>void save(editing.id,{project_id:e.target.value||null})}><option value="">未归入项目</option>{layout.groups.map(g=><option key={g.id} value={g.id}>{g.name}</option>)}</select></label>
   <button className="secondary record-danger" disabled={busy||(locked&&editing.id===activeId)} onClick={()=>setRemoving(true)}>删除对话…</button></>}
  </>}</dialog>
 </aside>;
}
