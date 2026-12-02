import {useLayoutEffect,useRef} from 'react';
import './wave-inspector.css';

export default function WaveInspector({visible,onSelect}:{
 visible:boolean;
 onSelect:(name:string)=>void;
}){
 const host=useRef<HTMLDivElement>(null);
 useLayoutEffect(()=>{
  const target=host.current;
  if(!target)return;
  const selection=(event:Event)=>{
   const {id,name}=(event as CustomEvent<{id:string|null;name:string}>).detail;
   onSelect(id?name:'');
   if(id){const scroller=target.closest('.side-content');if(scroller)scroller.scrollTop=0;}
  };
  target.addEventListener('wave-node-selected',selection);
  return ()=>target.removeEventListener('wave-node-selected',selection);
 },[onSelect]);
 return <div hidden={!visible} aria-label="节点详情" className="workspace-wave-inspector">
  <div ref={host} data-wave-details=""/>
 </div>;
}
