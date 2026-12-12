import {useEffect, useRef, useState} from 'react';
import type {DragEvent, RefObject} from 'react';
import {assetCaption, uploadWorkspaceFile} from './workspace-files';
import type {UploadProgress, WorkspaceFile} from './workspace-files';

export type SelectedFile = WorkspaceFile & {notice?:string};
type PendingFile = {id:string;file:File;stage:'queued'|'error'|UploadProgress['phase'];percent:number|null;error?:string};
export function useComposerFiles(resetKey:number, refresh:()=>Promise<unknown>){
  const [selected,setSelected]=useState<SelectedFile[]>([]);
  const [pending,setPending]=useState<PendingFile[]>([]);
  const chain=useRef(Promise.resolve());
  const jobs=useRef(new Map<string,AbortController>());
  const refreshRef=useRef(refresh);
  refreshRef.current=refresh;
  useEffect(()=>{
    setSelected([]);setPending([]);
    return ()=>{
      for(const job of jobs.current.values())job.abort();
      jobs.current.clear();
      chain.current=Promise.resolve();
    };
  },[resetKey]);

  function add(asset: SelectedFile){
    setSelected(prev=>prev.some(x=>x.id===asset.id)?prev:[...prev,asset]);
  }
  function remove(id:string){setSelected(prev=>prev.filter(x=>x.id!==id));}
  function cancel(id:string){
    jobs.current.get(id)?.abort();
    jobs.current.delete(id);
    setPending(prev=>prev.filter(x=>x.id!==id));
  }
  function enqueue(file:File,id=crypto.randomUUID() as string){
    if(jobs.current.has(id))return;
    const controller=new AbortController();
    jobs.current.set(id,controller);
    const item:PendingFile={id,file,stage:'queued',percent:null};
    setPending(prev=>prev.some(x=>x.id===id)?prev.map(x=>x.id===id?item:x):[...prev,item]);
    const update=(patch:Partial<PendingFile>)=>{
      if(!controller.signal.aborted)setPending(prev=>prev.map(x=>x.id===id?{...x,...patch}:x));
    };
    chain.current=chain.current.then(async()=>{
      if(controller.signal.aborted)return;
      try{
        const {asset,notice}=await uploadWorkspaceFile(file,p=>update({stage:p.phase,percent:p.percent}),controller.signal);
        if(controller.signal.aborted)return;
        add({...asset,notice});
        setPending(prev=>prev.filter(x=>x.id!==id));
        void refreshRef.current().catch(()=>{});
      }catch(e){
        update({stage:'error',error:(e as Error).message});
      }finally{
        if(jobs.current.get(id)===controller)jobs.current.delete(id);
      }
    });
  }
  return {selected,pending,add,remove,cancel,enqueue,setSelected,
    uploading:pending.some(x=>x.stage!=='error')};
}

export function ComposerFileList({files,locked}:{files:ReturnType<typeof useComposerFiles>;locked:boolean}){
  if(!files.selected.length&&!files.pending.length)return null;
  return <ul className="composer-files" aria-label="本轮文件">
    {files.selected.map(a=><li key={a.id}>
      <div><a href={'/api/assets/'+encodeURIComponent(a.id)+'/download'} download={a.name} title={a.name}>{a.name}</a>
        <small title={a.notice}>{a.notice||assetCaption(a)}</small></div>
      <button type="button" aria-label={'移除 '+a.name} disabled={locked} onClick={()=>files.remove(a.id)}>×</button>
    </li>)}
    {files.pending.map(a=><li key={a.id}>
      <div><strong title={a.file.name}>{a.file.name}</strong>
      <small role="status">{a.stage==='error'?a.error:a.stage==='queued'?'等待上传':a.stage==='preparing'?'准备文件':a.stage==='confirming'?'100% · 等待服务确认':a.percent===null?'正在传输':a.percent+'% · 正在传输'}</small>
      {a.stage==='uploading'&&<progress aria-label={a.file.name+' 上传进度'} max={100} value={a.percent??undefined}/>}</div>
      {a.stage==='error'&&<button type="button" onClick={()=>files.enqueue(a.file,a.id)}>重试</button>}
      <button type="button" aria-label={'移除 '+a.file.name} onClick={()=>files.cancel(a.id)}>×</button>
    </li>)}
  </ul>;
}

export function useFileDrop(accept:(file:File)=>void,disabled:boolean){
  const [dragging,setDragging]=useState(false);
  const depth=useRef(0);
  const hasFiles=(e:DragEvent)=>e.dataTransfer.types.includes('Files');
  const props={
    onDragEnter(e:DragEvent){if(!hasFiles(e))return;e.preventDefault();depth.current++;if(!disabled)setDragging(true);},
    onDragOver(e:DragEvent){if(!hasFiles(e))return;e.preventDefault();e.dataTransfer.dropEffect=disabled?'none':'copy';},
    onDragLeave(e:DragEvent){if(!hasFiles(e))return;depth.current=Math.max(0,depth.current-1);if(!depth.current)setDragging(false);},
    onDrop(e:DragEvent){
      if(!hasFiles(e))return;e.preventDefault();depth.current=0;setDragging(false);
      if(!disabled)Array.from(e.dataTransfer.files).forEach(file=>accept(file));
    }
  };
  return {dragging,props};
}

export function ExistingFiles({dialog,assets,selected,add,remove}:{dialog:RefObject<HTMLDialogElement|null>;assets:WorkspaceFile[];selected:SelectedFile[];add:(a:WorkspaceFile)=>void;remove:(id:string)=>void}){
  const [query,setQuery]=useState('');
  const choices=assets.filter(a=>a.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  return <dialog ref={dialog} className="existing-files-dialog" aria-labelledby="existing-files-title" onClose={()=>setQuery('')}>
    <header><h2 id="existing-files-title">添加已存在的文件</h2><button type="button" aria-label="关闭文件选择" onClick={()=>dialog.current?.close()}>×</button></header>
    <input type="search" placeholder="搜索文件名" aria-label="搜索已有文件" value={query} onChange={e=>setQuery(e.target.value)}/>
    <div className="existing-files-scroll">{choices.map(a=><label key={a.id}>
      <input type="checkbox" checked={selected.some(f=>f.id===a.id)} onChange={e=>e.target.checked?add(a):remove(a.id)}/>
      <span>{a.name}<small>{assetCaption(a)}</small></span></label>)}
    {!choices.length&&<p>{query?'没有匹配文件。':'还没有已保存的文件。'}</p>}</div>
    <footer><button type="button" className="primary" onClick={()=>dialog.current?.close()}>完成</button></footer>
  </dialog>;
}
