// Reproduce using the installed read-only SQL store. No workbook data is written.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const assert=require('node:assert/strict'), child=require('node:child_process');
process.chdir(path.join(__dirname,'..'));
for(const f of ['ocean-data','layer-source','section-model'])vm.runInThisContext(fs.readFileSync('wave/'+f+'.js','utf8'),{filename:f+'.js'});
const db=JSON.parse(child.execFileSync('python3',['-B','-c',[
 "import sys;sys.path.insert(0,'src/backend')",
 "from app.bos.section_store import section_bytes",
 "sys.stdout.buffer.write(section_bytes('data/private/sections.sqlite3'))"
].join('\n')],{maxBuffer:64<<20}));
const ct={...JSON.parse(fs.readFileSync('data/private/system-catalog.json')),...JSON.parse(fs.readFileSync('data/private/modeling-catalog.json'))};
const {Model,Exploration,validate,registerScore}=SectionModel;
async function main(){
 const m=new Model(db,ct);
 assert.equal(db.tables.length,47);assert.equal(new Set(db.tables.map(t=>t.table)).size,45);
 assert.equal(db.sources.length,6);
 const syn=m.roots.filter(e=>e.family==='syn');
 assert.deepEqual(syn.map(e=>e.name),['syn1','syn2','syn6','syn8','syn9']);
 const [a,b]=syn;
 assert.equal(m.station(a).name,'G1');assert.equal(m.station(b).name,'G2');
 assert.deepEqual([m.bus(a)[0].name,m.bus(b)[0].name],['bus39','bus31']);
 for(const e of syn){
  const mods=m.modules(e);
  assert.equal(mods.length,3);assert.equal(new Set(mods.map(v=>v.key)).size,3);
  for(const v of mods)assert.equal(m.db.tables[v.ti].records[v.ri].id,e.id);
  const config=await m.config(e);
  assert.ok(config.rows.every(r=>!m.db.tables[r.ref.ti].periods));
  assert.ok(config.rows.some(r=>r.label==='pGmax'));
  const dyn=await m.dynamic(e,1);
  assert.equal(dyn.axes.length,4);assert.ok(dyn.axes.slice(1).every(a=>a.pending));
  assert.ok(dyn.rows.every(r=>m.db.tables[r.ref.ti].periods));
  assert.equal(dyn.rows.filter(r=>r.label==='p').length,1);
 }
 const inertia=async e=>Number((await m.config(e,m.modules(e)[0])).rows.find(a=>a.label.trim()==='T_J').value);
 const readP=async(e,t)=>(await m.dynamic(e,t)).rows.find(r=>r.label==='p');
 assert.deepEqual(await Promise.all(syn.map(inertia)),[100000,6060,6960,4860,6900]);
 assert.equal((await readP(b,1)).value,0);
 assert.ok((await readP(a,1)).value>0);assert.equal((await readP(b,1)).sourceRow,67);
 assert.equal((await readP(b,8760)).sourceRow,67);
 const assessment=await m.metric(b,1,'assessment');
 assert.deepEqual(new Set(assessment.fields),new Set(['shortCircuitRatio','stabilitySign','staticPowerAngleStabilityReserveFactor','settlementAmount']));
 const scope=await m.metric(b,1);
 assert.equal(scope.fields.length,6);
 const results={};
 for(const [name,count] of [['time',96],['space',20],['spacetime',480]]){
   const run=new Exploration(scope,name,60);
   assert.ok(!run.reached);assert.equal(run.search().id,'bind');
   assert.throws(()=>run.step(run.actions[1]));
   while(run.search())run.step(run.search());
   assert.ok(run.reached);assert.equal(run.known.size,count);
   assert.equal(run.log.length,5);assert.equal(run.reading.score,4/6);
   assert.equal(run.search(),null);
   results[name]={K:count,score:run.reading.score,steps:run.log.length};
 }
 const exact=new Exploration(scope,'time',50);
 while(exact.search())exact.step(exact.search());
 assert.equal(exact.reading.score,.5);assert.equal(exact.known.size,72);
 assert.equal((await m.metric(a,8760)).samples.time.length,scope.fields.length);
 for(const t of [0,-1,8761,1.5])await assert.rejects(()=>m.metric(b,t));
 assert.throws(()=>new Exploration(scope,'time',0));
 for(const f of m.businesses)assert.ok(f.methods.length>=2);
 assert.ok(m.businesses.find(f=>f.id==='flow').methods.some(v=>v.name==='CommitPowerFlow'));
 const data=await m.metric(a,1,'simulation');
 const unreachable=new Exploration(data,'time',100);
 while(unreachable.search())unreachable.step(unreachable.search());
 assert.equal(unreachable.reached,false);assert.equal(unreachable.reading.score,6/9);
 assert.ok(unreachable.reading.axes.slice(-3).every(a=>a.pending));
 const mod=m.modules(a)[0];
 const trace={entity:a.key,modelId:mod.id,sheet:mod.sheet,kind:'仿真',unit:'pu',run:'test-only',field:'testSignal',values:Array(8760).fill(null)};
 trace.values[0]=0;trace.values[1]=3;
 const batch=m.batch;
 assert.throws(()=>m.attach({batch:'wrong',traces:[trace]}));
 assert.throws(()=>m.attach({batch,traces:[trace,trace]}));
 assert.throws(()=>m.attach({batch,traces:[{...trace,values:[2]}]}));
 assert.throws(()=>m.attach({batch,traces:[{...trace,modelId:'wrong'}]}));
 m.attach({batch,traces:[trace]});
 assert.equal((await m.dynamic(a,1)).axes[1].r,1);
 assert.equal((await m.dynamic(a,2)).axes[1].rows[0].value,3);
 assert.equal((await m.dynamic(a,3)).axes[1].r,0);
 assert.equal((await m.dynamic(b,1)).axes[1].pending,true);
 assert.equal((await m.metric(a,1,'simulation')).read('entity').score,7/9);
 assert.throws(()=>validate(db,'wrong'));
 assert.throws(()=>validate({...db,tables:[db.tables[0],db.tables[0]]}));
 registerScore('quarter',{label:'测试',score:()=>.25});
 const custom=await m.metric(b,1,'state','quarter');
 assert.equal(custom.read('time').score,.25);
 assert.equal(scope.read('time').score,1);
 const families=[];
 for(const k of m.families){
  const e=m.roots.find(r=>r.family===k);
  const cfg=await m.config(e),d=await m.dynamic(e,1),v=await m.metric(e,1);
  assert.ok(cfg.rows.length);assert.equal(d.axes.length,1+m.modules(e).length);
  families.push({type:k,instances:m.siblings(e).length,axes:v.fields.length});
 }
 console.log(JSON.stringify({sources:db.sources.length,worksheets:db.tables.length,entities:m.roots.length,families,results,
  boundary:'50% equality stops; simulation with no component traces cannot reach 100%',
  overlay:'mock trace validated, zero retained, isolation verified',protocolGroups:m.businesses.map(r=>[r.label,r.methods.length])},null,2));
}
main().catch(e=>{console.error(e);process.exitCode=1});
