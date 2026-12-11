// Verify the graph and derived radars against the installed workbook snapshot.
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const {gunzipSync}=require('node:zlib');
const app=path.resolve(__dirname,'..');
const read=name=>JSON.parse(fs.readFileSync(path.join(app,'data/private',name+'.json')));
const raw=read('sections'), catalog=read('system-catalog'), model=read('modeling-catalog');
const context=vm.createContext({Blob,Response,DecompressionStream,Uint8Array,atob});
for(const file of ['ocean-data','layer-source','layer-network']){
  vm.runInContext(fs.readFileSync(path.join(app,'wave',file+'.js'),'utf8'),context);
}
const Source=vm.runInContext('LayerSource',context), Network=vm.runInContext('LayerNetwork',context);
const source=new Source(raw,catalog);
const network=new Network(source,catalog,model,{devices:[],fields:[]});

async function verify(){
  const generators=source.entities.filter(e=>e.family==='syn');
  assert.deepEqual([...generators].map(e=>e.name).sort(),['syn1','syn2','syn6','syn8','syn9']);
  const fields=['最大限值比','平均限值比','越限占比'];
  for(const [name,parameter] of [['syn1','100000'],['syn2','6060']]){
    const e=generators.find(r=>r.name===name), station=source.stations.find(s=>s.id===e.props.stationId);
    const branch=network.branch(e,station);
    assert.deepEqual([...new Set(branch.nodes.map(n=>n.layer))].sort(),[1,2,3,4,5,6,7]);
    assert(branch.nodes.every(n=>!n.e||n.e===e||n.e===station));
    const apis=branch.nodes.filter(n=>n.layer===4);
    assert.deepEqual([...apis].map(n=>n.role).sort(),['dynamic','identity','state','static','trading']);
    for(const n of apis){
      assert(source.rpc.some(r=>r[0]===n.method));
      const refs=source.refs(e,[n.role]);
      assert(refs.every(r=>branch.edges.some(([from,to])=>from==='record/'+r.ti+'/'+r.ri&&to===n.id)));
      assert(branch.edges.some(([from,to])=>from===n.id&&to==='field/'+e.key));
    }
    const m=branch.nodes.find(n=>n.kind==='module'&&source.tables[n.ref.ti].label==='六阶同步机');
    const reading=await source.recordReading(m.ref,1);
    assert.equal(reading.axes.find(a=>a.label.trim()==='T_J').value,parameter);
    assert(branch.edges.some(([from,to])=>from==='record/'+m.ref.ti+'/'+m.ref.ri&&to===m.id));
    const state=source.refs(e,['state'])[0];
    const fi=source.tables[state.ti].fields.findIndex(f=>f.key==='p');
    const result=await source.limitReading({...state,fi},1,'time');
    assert.deepEqual([...result.axes].map(a=>a.label),fields);
    const t=raw.tables[state.ti],rec=t.records[state.ri];
    const src=raw.series[rec.series.find(r=>r[0]===fi)[2]];
    const values=src.gzip?JSON.parse(gunzipSync(Buffer.from(src.gzip,'base64'))):Array(t.periods).fill(src.constant);
    const st=raw.tables.find(t=>t.source==='static'&&t.family==='syn');
    const limit=st.records.find(r=>r.id===e.id).values[st.fields.findIndex(f=>f.key==='pGmax')];
    const ratios=values.slice(0,24).map(v=>100*Math.abs(v)/limit);
    const expected=[Math.max(...ratios),ratios.reduce((a,b)=>a+b,0)/ratios.length,
      100*ratios.filter(v=>v>100).length/ratios.length];
    expected.forEach((v,i)=>assert(Math.abs(v-result.axes[i].value)<1e-6));
    assert.equal(result.rows.length,24);
    const all=await source.limitReading({...state,fi},8760,'both');
    assert.equal(all.rows.length,generators.length);
    console.log(name,'T_J',parameter,'24 时点三轴',result.axes.map(a=>a.value).join(', '));
  }
  const system=source.entities.find(e=>source.refs(e,['system']).length);
  assert(system.unmatched);
  const systemBranch=network.branch(system);
  assert(systemBranch.nodes.some(n=>n.role==='system'&&n.method==='get_data_on_demand.GetDataOnDemandService.QueryStateOnDemand'));
  assert(systemBranch.edges.some(([from,to])=>from==='system-api'&&to==='metric/'+system.key));
  const load=source.entities.find(e=>e.name==='L26'&&e.family==='pq_load');
  const r=source.refs(load,['state'])[0];
  const ref={...r,fi:source.tables[r.ti].fields.findIndex(f=>f.key==='p')};
  const missing=await source.limitReading(ref,8760,'time');
  assert(missing.axes.every(a=>a.value===null));
  assert.equal(missing.rows[0].value,74.97414621);
  console.log('七层设备链、机型参数、时间统计、最后时点与缺限值回退均通过');
}
verify().catch(e=>{console.error(e);process.exitCode=1});
