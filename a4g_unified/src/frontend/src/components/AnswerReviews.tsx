import {useEffect,useState} from 'react';
type Verdict='supported'|'unsupported'|'unclear'|'';
type Row={id:string;question:string;claims:string[];sources:{document:string;text:string}[];review?:{faithfulness:number;verdicts:Verdict[];cause:string;note:string}};
type Request=(path:string,data?:unknown)=>Promise<any>;
function Review({row,request,retry}:{row:Row;request:Request;retry:(q:string)=>void}){
 const [reviewed,setReviewed]=useState(row.review?.faithfulness);
 const [votes,setVotes]=useState<Verdict[]>(row.review?.verdicts??row.claims.map(()=>''));
 const [cause,setCause]=useState(row.review?.cause??'无'),[note,setNote]=useState(row.review?.note??''),[status,setStatus]=useState(''),[saving,setSaving]=useState(false);
 async function save(){setSaving(true);try{const r=await request('/evaluation/answers/'+row.id+'/review',{verdicts:votes,cause,note});setReviewed(r.faithfulness);setStatus('已保存 · 忠实度 '+(100*r.faithfulness).toFixed(1)+'%')}catch(e){setStatus((e as Error).message)}finally{setSaving(false)}}
 return <details><summary>{row.question} · {reviewed!=null?(reviewed*100).toFixed(0)+'%':'待复核'}</summary>
 {row.sources.map((s,i)=><details key={i}><summary>[{i+1}] {s.document}</summary><p>{s.text}</p></details>)}
 {row.claims.map((c,i)=><label className="review-claim" key={i}>{c}<select aria-label={'第 '+(i+1)+' 条依据'} value={votes[i]} onChange={e=>setVotes(v=>v.map((old,j)=>i===j?e.target.value as Verdict:old))}><option value="">选择判定</option><option value="supported">有原文支持</option><option value="unsupported">缺乏支持或矛盾</option><option value="unclear">无法确定</option></select></label>)}
 <label>归因 <select value={cause} onChange={e=>setCause(e.target.value)}>{['无','缺少原文','检索排序','回答超出证据','引用错位'].map(c=><option key={c}>{c}</option>)}</select></label>
 <input aria-label="改进记录" placeholder="记录需要补充的资料或待调整之处" maxLength={500} value={note} onChange={e=>setNote(e.target.value)}/>
 <button className="secondary" onClick={save} disabled={saving||!votes.length||votes.some(v=>!v)}>保存复核</button> <button className="secondary" onClick={()=>retry(row.question)}>重新提问</button><p role="status">{status}</p></details>
}
export default function AnswerReviews({request,retry}:{request:Request;retry:(q:string)=>void}){
 const [rows,setRows]=useState<Row[]>([]),[error,setError]=useState('');
 useEffect(()=>{let live=true;request('/evaluation/answers').then(v=>{if(live)setRows(v)}).catch(e=>{if(live)setError(e.message)});return()=>{live=false}},[request]);
 return <section className="card review-panel"><h2>回答忠实度与归因</h2><p>对照当时引用的原文逐条复核。忠实度 = 有原文支持的陈述数 ÷ 已复核的全部陈述数。</p>
 {error?<p role="alert">{error}</p>:!rows.length?<p>完成一次带引用的资料问答后，可在这里复核。</p>:rows.map(row=><Review key={row.id} row={row} request={request} retry={retry}/>)}</section>
}
