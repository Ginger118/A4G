export const guideExampleText='用 KES 让 BOS 空间聚合的平均限值比达到 60%';
export type GuidePhase='off'|'welcome'|'compose'|'write'|'send'|'confirm'|'starting'|'watch'|'history'|'record'|'done'|'error';
export type GuideState={phase:GuidePhase;sequence?:number;id?:string;reason?:string};
export function restoreGuide(raw:string|null):GuideState{
 if(raw==='off')return {phase:'off'};
 if(raw?.startsWith('{')){
  try{
   const saved=JSON.parse(raw);
   if(typeof saved.id==='string'&&['watch','history','record','done'].includes(saved.phase)){
    return {phase:saved.phase==='watch'?'watch':'history',id:saved.id};
   }
  }catch{/* A stale guide preference can be restarted from its welcome screen. */}
 }
 return {phase:'welcome'};
}
export function saveGuide(state:GuideState):string{
 if(state.phase==='off')return 'off';
 return state.id?JSON.stringify({phase:state.phase,id:state.id}):'welcome';
}
export type GuideEvent=
 |{type:'invite'|'begin'|'exit'|'composer-focused'|'back-to-input'|'history-opened'}
 |{type:'draft-changed';value:string}
 |{type:'proposal-opened';issue?:string|null}
 |{type:'confirmed';sequence:number}
 |{type:'run-started';sequence:number;id:string}
 |{type:'run-failed';sequence:number;reason:string}
 |{type:'run-cleared';id:string}
 |{type:'run-finished'|'record-opened';id:string;reason:string};

export function guideReducer(state:GuideState,event:GuideEvent):GuideState{
 const phase=state.phase;
 const editing=phase==='compose'||phase==='write'||phase==='send';
 switch(event.type){
  case 'invite':return {phase:'welcome'};
  case 'exit':return {phase:'off'};
  case 'begin':return phase==='welcome'?{phase:'compose'}:state;
  case 'composer-focused':return phase==='compose'?{phase:'write'}:state;
  case 'draft-changed':
   if(!editing)return state;
   if(event.value.trim())return phase==='send'?state:{phase:'send'};
   return phase==='send'?{phase:'write'}:state;
  case 'proposal-opened':return editing?{phase:'confirm',reason:event.issue||undefined}:state;
  case 'back-to-input':return phase==='confirm'||phase==='error'?{phase:'write'}:state;
  case 'confirmed':return phase==='confirm'&&!state.reason?{phase:'starting',sequence:event.sequence}:state;
  case 'run-started':
   return phase==='starting'&&event.sequence===state.sequence?{phase:'watch',id:event.id}:state;
  case 'run-failed':
   return phase==='starting'&&event.sequence===state.sequence?{phase:'error',reason:event.reason}:state;
  case 'run-cleared':
   return ['watch','history','record'].includes(phase)&&event.id===state.id
    ?{phase:'error',reason:'本次演示已清除或已移出最近记录。可以重新确认目标。'}:state;
  case 'run-finished':
   return phase==='watch'&&event.id===state.id?{phase:'history',id:event.id,reason:event.reason}:state;
  case 'history-opened':return phase==='history'?{...state,phase:'record'}:state;
  case 'record-opened':
   return (phase==='record'||phase==='history')&&event.id===state.id?{phase:'done',id:event.id,reason:event.reason}:state;
 }
}
