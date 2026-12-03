const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const ts=require('typescript');
const source=readFileSync(join(__dirname,'../src/components/guide-state.ts'),'utf8');
const {outputText}=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2023}});
const guide=import('data:text/javascript;base64,'+Buffer.from(outputText).toString('base64'));

test('skip applies to this login, restart returns to welcome, drafts and cancellation stay editable',async()=>{
 const {guideReducer:move,restoreGuide,saveGuide}=await guide;
 let state=restoreGuide(null);
 assert.equal(state.phase,'welcome');
 state=move(state,{type:'exit'});
 assert.equal(restoreGuide(saveGuide(state)).phase,'off');
 state=move(state,{type:'invite'});
 state=move(state,{type:'begin'});
 assert.equal(state.phase,'compose');
 state=move(state,{type:'composer-focused'});
 assert.equal(state.phase,'write');
 state=move(state,{type:'draft-changed',value:'一个目标'});
 assert.equal(state.phase,'send');
 state=move(state,{type:'draft-changed',value:''});
 assert.equal(state.phase,'write');
 state=move(state,{type:'proposal-opened',issue:'需要明确指标'});
 assert.equal(move(state,{type:'confirmed',sequence:1}),state);
 assert.equal(move(state,{type:'back-to-input'}).phase,'write');
});

test('only the confirmed request, its completed run and its persisted record finish the guide',async()=>{
 const {guideReducer:move}=await guide;
 let state=move({phase:'send'},{type:'proposal-opened'});
 state=move(state,{type:'confirmed',sequence:7});
 assert.equal(move(state,{type:'run-started',sequence:6,id:'old'}),state);
 state=move(state,{type:'run-started',sequence:7,id:'A'});
 assert.equal(state.phase,'watch');
 assert.equal(move(state,{type:'run-finished',id:'B',reason:'已完成'}),state);
 assert.equal(move(state,{type:'record-opened',id:'A',reason:'提前打开'}),state);
 state=move(state,{type:'run-finished',id:'A',reason:'实测 97.5556% · 未满足 ≤ 60%'});
 assert.equal(state.phase,'history');
 state=move(state,{type:'history-opened'});
 assert.equal(move(state,{type:'record-opened',id:'B',reason:'另一任务的结果'}),state);
 state=move(state,{type:'record-opened',id:'A',reason:'实测 97.5556% · 未满足 ≤ 60%'});
 assert.deepEqual(state,{id:'A',phase:'done',reason:'实测 97.5556% · 未满足 ≤ 60%'});
});

test('an unsuccessful start or cleared run allows editing, skipping preserves the active business run',async()=>{
 const {guideReducer:move,saveGuide,restoreGuide}=await guide;
 const starting={phase:'starting',sequence:3};
 assert.equal(move(starting,{type:'run-failed',sequence:2,reason:'旧异常'}),starting);
 const failed=move(starting,{type:'run-failed',sequence:3,reason:'已有演示，请继续播放'});
 assert.equal(failed.phase,'error');
 assert.equal(move(failed,{type:'back-to-input'}).phase,'write');
 const watching={phase:'watch',id:'demo-a'};
 assert.equal(move(watching,{type:'run-cleared',id:'demo-b'}),watching);
 assert.equal(move(watching,{type:'run-cleared',id:'demo-a'}).phase,'error');
 const skipped=move(watching,{type:'exit'});
 assert.equal(move(skipped,{type:'run-finished',id:'demo-a',reason:'已满足'}),skipped);
 assert.equal(move(skipped,{type:'record-opened',id:'demo-a',reason:'完成'}),skipped);
 assert.deepEqual(restoreGuide(saveGuide(watching)),watching);
 assert.deepEqual(restoreGuide(saveGuide({phase:'record',id:'demo-a'})),{phase:'history',id:'demo-a'});
 assert.deepEqual(restoreGuide('{"bad"'),{phase:'welcome'});
});
