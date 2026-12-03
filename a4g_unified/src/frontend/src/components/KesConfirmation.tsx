import {useEffect,useId,useRef,useState} from 'react';
import {axisLabels,opLabels,targetLabels} from './kes-goal';
import type {ConfirmedKesGoal,KesAxis,KesOp,KesProposal,KesTarget} from './kes-goal';
import './kes-confirmation.css';

type Props={proposal:KesProposal;onCancel:()=>void;onConfirm:(goal:ConfirmedKesGoal)=>void};
export default function KesConfirmation(props:Props){
 return <GoalDialog key={JSON.stringify(props.proposal)} {...props}/>;
}

function GoalDialog({proposal,onCancel,onConfirm}:Props){
 const dialog=useRef<HTMLDialogElement>(null);
 const submitted=useRef(false);
 const heading=useId();
 const [target,setTarget]=useState<KesTarget|''>(proposal.target??'');
 const [axis,setAxis]=useState<KesAxis|''>(proposal.axis??'');
 const [op,setOp]=useState<KesOp|''>(proposal.op??'');
 const hasThreshold=proposal.threshold!==null;
 const valid=!proposal.issue&&Boolean(target)&&(!hasThreshold||Boolean(axis&&op));
 useEffect(()=>{
  const el=dialog.current;
  const previous=document.activeElement;
  el?.showModal();
  return ()=>{
   el?.close();
   if(previous instanceof HTMLElement&&previous.isConnected)previous.focus({preventScroll:true});
  };
 },[]);
 function confirm(){
  if(!valid||!target||submitted.current)return;
  submitted.current=true;
  onConfirm({text:proposal.text,target,axis:axis||'平均限值比',op:op||'gte',threshold:proposal.threshold});
 }
 return <dialog ref={dialog} className="kes-confirmation" aria-labelledby={heading}
   onCancel={e=>{e.preventDefault();onCancel()}}>
   <header><h2 id={heading}>确认编排目标</h2><button type="button" aria-label="关闭确认" onClick={onCancel}>×</button></header>
   <blockquote>{proposal.text}</blockquote>
   {proposal.issue?<p className="kes-issue" role="status">{proposal.issue}</p>:<>
    <fieldset><legend>规划方式</legend>
     <label><input type="radio" name={heading+'-planner'} checked readOnly/> KES 规划</label>
     <label><input type="radio" name={heading+'-planner'} disabled/> AI 规划（暂不可用）</label>
    </fieldset>
    <div className="kes-grid">
     <label>聚合范围
      <select value={target} onChange={e=>setTarget(e.target.value as KesTarget)}>
       <option value="" disabled>请选择范围</option>
       {Object.entries(targetLabels).map(([id,text])=><option value={id} key={id}>{text}</option>)}
      </select>
     </label>
     <label>指标轴
      <select value={axis} onChange={e=>setAxis(e.target.value as KesAxis|'')}>
       <option value="" disabled={hasThreshold}>{hasThreshold?'请选择指标轴':'计算各轴'}</option>
       {axisLabels.map(id=><option key={id}>{id}</option>)}
      </select>
     </label>
     {hasThreshold&&<><label>判定方向
      <select value={op} onChange={e=>setOp(e.target.value as KesOp)}>
       <option value="" disabled>请选择方向</option>
       {Object.entries(opLabels).map(([id,text])=><option value={id} key={id}>{text}</option>)}
      </select>
     </label><label>目标百分比<output>{proposal.threshold}%</output></label></>}
    </div>
    <p className="kes-note">{hasThreshold?'KES 逐步取得本地快照中的数据，计算实际值并判断是否达到目标。':'KES 将从本地快照计算所选聚合。本次仅取值。'}</p>
   </>}
   <footer><button type="button" className="secondary" data-guide="revise" onClick={onCancel}>{proposal.issue?'返回修改':'取消'}</button>
    {!proposal.issue&&<button type="button" className="primary" data-guide="confirm" disabled={!valid} onClick={confirm}>确认并开始</button>}
   </footer>
 </dialog>;
}
