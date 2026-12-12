import {useCallback,useEffect,useRef,useState, type FormEvent} from 'react';
import './bos.css';
import dictionarySkin from './dictionary-skin.css?inline';
import interfaceSkin from './interface-dictionary.css?inline';

type Scalar=string|number|boolean;
type Field={key:string;label:string;aliases:string[];value_type:'number'|'integer'|'text'|'boolean'|'structured';unit:string|null;requires_unit:boolean;states:Record<string,Scalar>;requires_state_map:boolean;description:string;source?:string;id?:string;device_type?:string;category?:string;schema?:string;json_path?:string;go_type?:string;state_class?:string;metadata_status?:string;origin?:string;observation_count?:number;read_only?:boolean};
const empty:Field={key:'',label:'',aliases:[],value_type:'number',unit:null,requires_unit:false,states:{},requires_state_map:false,description:''};
const typeLabels={number:'数值',integer:'整数',text:'文本',boolean:'布尔',structured:'结构化（只读）'};
const classLabels:Record<string,string>={B:'B · 静态模型',X:'X · 动态状态',I:'I · 派生指标',pending:'待业务分类'};

async function request<T>(path:string,body?:unknown,signal?:AbortSignal):Promise<T>{
 const r=await fetch('/api/bos/'+path,{credentials:'same-origin',signal,method:body===undefined?'GET':'POST',headers:body===undefined?{}:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
 const data=await r.json();if(!r.ok)throw Error(typeof data.detail==='string'?data.detail:data.detail?.[0]?.msg||'请求失败');return data;
}
const tabs=['数据模型','接口模型','额外字段录入','全部字段'];
export default function BosWorkspace({theme,guided}:{theme:'light'|'dark';guided:boolean}){
 const [tab,setTab]=useState(0);
 return <div className="bos-index"><nav aria-label="BOS 数据库栏目">{tabs.map((label,i)=><button key={label} className="secondary" aria-pressed={i===tab} onClick={()=>setTab(i)}>{label}</button>)}</nav>
 {guided&&<p className="section-guide">{['选择实体或层级，展开目录即可查看字段及原始文件。','展开业务目录，选择 RPC 查看输入、输出及字段映射。','先检查字段键与类型，保存后可到全部字段中查找。','输入字段键或名称，核对实体、类型、单位和来源。'][tab]}</p>}
 {tab<2?<DictionaryFrame key={tab} tab={tab} theme={theme}/>:tab===2?<FieldIntake/>:<FieldInventory/>}</div>
}

function DictionaryFrame({tab,theme}:{tab:number;theme:string}){
 const frame=useRef<HTMLIFrameElement>(null);
 const applyTheme=useCallback(()=>{
  const doc=frame.current?.contentDocument;
  if(!doc?.head)return;
  const host=getComputedStyle(document.documentElement);
  for(const name of ['surface-page','surface-card','surface-nav','surface-raised','surface-hover','fg','fg-soft','fg-muted','stroke','stroke-strong','accent','accent-strong','accent-fill','on-accent','accent-soft','accent-border','purple','purple-soft','purple-border','folder','sem-l1','sem-l1-bg','sem-l1-border','sem-l2','sem-l2-bg','sem-l2-border','sem-l3','sem-l3-bg','sem-l3-border','sem-aux','sem-aux-bg','sem-aux-border','ef-cyan','ef-magenta','ef-accent-yellow','ef-radius-card','ef-radius-control','ef-radius-badge','ef-shadow-card','ef-inner-edge','font-sans','font-mono']){
   doc.documentElement.style.setProperty('--'+name,host.getPropertyValue('--'+name));
  }
  doc.documentElement.style.colorScheme=theme;
  doc.documentElement.dataset.theme=theme;
  // Both the original protocol atlas and the public sample can be opened
  // from field links inside the iframe, independently of the parent tab.
  const isProtocol=Boolean(doc.getElementById('domain-nav'))||doc.body?.dataset.mode==='rpc';
  doc.documentElement.dataset.dictionary=isProtocol?'interfaces':'domain';
  if(!doc.getElementById('bos-skin')){
   if(isProtocol){
    const toolbar=doc.querySelector('.topbar');
    const brand=toolbar?.querySelector('.brand');
    const heading=doc.querySelector('.main>.pageheading');
    // Move the original heading and controls so their listeners remain attached.
    if(brand&&heading){
     const title=heading.querySelector('h1');
     if(title && doc.body?.dataset.mode==='rpc')title.textContent='接口目录';
     brand.replaceWith(heading);
    }
   }
   const style=doc.createElement('style');style.id='bos-skin';style.textContent=isProtocol?dictionarySkin+'\n'+interfaceSkin:dictionarySkin;doc.head.append(style);
  }
 },[theme]);
 useEffect(applyTheme,[applyTheme]);
 return <iframe ref={frame} title={tabs[tab]} onLoad={applyTheme} src={'/api/reference/'+(tab?'bos_protocol_atlas':'bos_domain_dictionary')+'/index.html'}/>;
}

function FieldInventory(){
 const [fields,setFields]=useState<Field[]>([]),[query,setQuery]=useState(''),[page,setPage]=useState(0);
 const [error,setError]=useState(''),[loading,setLoading]=useState(true),[revision,setRevision]=useState(0);
 useEffect(()=>{
  const controller=new AbortController();
  setLoading(true);setError('');
  request<{fields:Field[]}>('catalog',undefined,controller.signal).then(data=>{if(!controller.signal.aborted)setFields(data.fields.map(f=>f.key==='interplantACLine.Indicator.activePowerLimitRatio'?{...f,label:f.label.replaceAll('教学','演示'),source:f.source?.replaceAll('教学','演示')}:f))}).catch(e=>{if(!controller.signal.aborted)setError(e.message)}).finally(()=>{if(!controller.signal.aborted)setLoading(false)});
  return ()=>controller.abort();
 },[revision]);
 const term=query.trim().toLowerCase();
 const matches=fields.filter(f=>!term||[f.key,f.label,f.device_type,...f.aliases].join(' ').toLowerCase().includes(term));
 const pages=Math.max(1,Math.ceil(matches.length/50)),current=Math.min(page,pages-1);
 return <section className="bos-inventory"><header><h2>全部字段</h2><span>{loading?'读取中…':error?'':fields.length+' 个数据库字段'}</span><button className="secondary" onClick={()=>setRevision(r=>r+1)} disabled={loading}>刷新</button></header>
 <input type="search" aria-label="搜索数据库字段" placeholder="搜索字段键、名称、别名或实体" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}/>
 {error?<p role="alert">{error}</p>:!loading&&<><div className="bos-table-area"><table><thead><tr><th>字段名称 / 字段键</th><th>实体</th><th>类型</th><th>单位</th><th>来源</th></tr></thead><tbody>{matches.slice(current*50,(current+1)*50).map(f=><tr key={f.key}><td>{f.label}<code>{f.key}</code></td><td>{f.device_type||'—'}</td><td>{typeLabels[f.value_type]}</td><td>{f.unit||'—'}</td><td>{f.source||'—'}</td></tr>)}</tbody></table>{!matches.length&&<p>没有匹配字段</p>}</div>
 <footer><span>{matches.length} 项 · {current+1} / {pages} 页</span><button className="secondary" disabled={!current} onClick={()=>setPage(current-1)}>上一页</button><button className="secondary" disabled={current+1===pages} onClick={()=>setPage(current+1)}>下一页</button></footer></>}</section>
}
function FieldIntake(){
 const [field,setField]=useState<Field>(empty),[editing,setEditing]=useState(false),[aliases,setAliases]=useState(''),[states,setStates]=useState('');
 const [status,setStatus]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 function edit(item:Field){setEditing(Boolean(item.key));setField(item);setAliases(item.aliases.join('、'));setStates(Object.keys(item.states).length?JSON.stringify(item.states):'');}
 async function saveField(e:FormEvent){
  e.preventDefault();if(busy||field.read_only||field.value_type==='structured')return;setBusy(true);setError('');setStatus('');
  try{const parsed=states.trim()?JSON.parse(states):{};if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw Error('状态映射必须为 JSON 对象');
   // Only editable contract fields, never submit raw source identity/derived metadata.
   const form={key:field.key,label:field.label,value_type:field.value_type,unit:field.unit?.trim()||null,requires_unit:field.requires_unit,requires_state_map:field.requires_state_map,description:field.description,aliases:aliases.split(/[，,、]/).map(v=>v.trim()).filter(Boolean),states:parsed};
   const saved=await request<Field>('fields'+(editing?'':'/new'),form);edit(saved);setStatus('字段已保存到统一数据库，3D 目录会同步刷新。')
  }catch(e){setError((e as Error).message)}finally{setBusy(false)}
 }
 const locked=field.read_only||field.value_type==='structured';
 return <section className="bos-intake">{error&&<p role="alert">{error}</p>}{status&&<p role="status">{status}</p>}
   <form className="bos-card" onSubmit={saveField}><a href="/api/reference/bos_domain_dictionary/index.html" target="_blank" rel="noreferrer">查原始分层字段 ↗</a><h2>{editing?'字段详情与元数据':'增加本地字段'}</h2>
    {editing&&<><div className="bos-meta"><strong>{classLabels[field.state_class||'pending']}</strong> · {field.metadata_status||'local'}<br/>{field.id}<br/>{field.schema} · {field.go_type}</div><small>结构化字段与派生指标只读。原始定义保持可追溯。</small></>}
    <label>字段键<input required value={field.key} readOnly={editing} maxLength={140} placeholder="类型.State.字段名" onChange={e=>setField({...field,key:e.target.value})}/></label>
    <label>字段名称<input required value={field.label} disabled={locked} maxLength={100} onChange={e=>setField({...field,label:e.target.value})}/></label>
    <label>别名<input value={aliases} disabled={locked} onChange={e=>setAliases(e.target.value)} placeholder="多个别名用顿号分隔"/></label>
    <div className="bos-inline"><label>值类型<select value={field.value_type} disabled={editing} onChange={e=>setField({...field,value_type:e.target.value as Field['value_type'],unit:null})}>{Object.entries(typeLabels).filter(([k])=>k!=='structured'||field.value_type==='structured').map(([k,v])=><option value={k} key={k}>{v}</option>)}</select></label>{['number','integer'].includes(field.value_type)&&<label>单位<input disabled={locked} value={field.unit||''} maxLength={20} placeholder={field.requires_unit?'待确认':'可留空'} onChange={e=>setField({...field,unit:e.target.value||null})}/></label>}</div>
    <label>状态映射<input value={states} disabled={locked} onChange={e=>setStates(e.target.value)} placeholder='JSON 字典'/></label>
    <label>字段说明<textarea rows={3} disabled={locked} maxLength={500} value={field.description} onChange={e=>setField({...field,description:e.target.value})}/></label>
    {field.source&&<small className="bos-source">{field.source}</small>}
    <div className="bos-actions"><button className="primary" disabled={busy||locked}>保存字段</button>{editing&&<button className="secondary" type="button" onClick={()=>edit(empty)} disabled={busy}>增加本地字段</button>}</div>
   </form>
</section>
}
