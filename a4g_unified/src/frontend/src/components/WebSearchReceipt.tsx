type SearchStep = {stage?:string; title?:string; status?:string; query?:string};
type ProviderAttempt = {provider:string; status?:string; count?:number; reason?:string};
type WebResult = {title?:string; document?:string; url?:string; snippet?:string; text?:string; publisher?:string; published?:string};

export function WebSearchReceipt({steps=[], enabled, status, onOpen}:{
  steps?:SearchStep[]; enabled?:boolean; status?:string; onOpen:()=>void;
}) {
  const search = steps.filter(step=>step.stage==='web_search');
  const latest = search.at(-1);
  if (!latest) {
    return enabled && status==='complete' ? <span className="web-search-skipped">本轮未发起网页搜索</span> : null;
  }
  const query = search.filter(step=>step.query).at(-1)?.query;
  const interrupted = latest.status==='running' && (status==='error' || status==='stopped');
  const synthesis = steps.filter(step=>step.stage==='web_synthesis').at(-1);
  const label = interrupted ? '联网检索未完成' : (synthesis?.status==='insufficient' && synthesis.title) || latest.title || '查看联网检索记录';
  return <button type="button" className="web-search-receipt" onClick={onOpen}>
    {label}{query && !label.includes(query) && <span> · {query}</span>}
  </button>;
}

export function WebResultItem({source, index}:{source:WebResult; index:number}) {
  let url:URL|undefined;
  try {
    const candidate = new URL(source.url || '');
    if (['https:', 'http:'].includes(candidate.protocol) && !candidate.username && !candidate.password) url=candidate;
  } catch { /* An unusable link still has a readable title and excerpt. */ }
  return <details className="source-item">
    <summary><span>{index+1}</span><div><strong>{source.title || source.document || url?.hostname || '网页结果'}</strong>
      <small>{[source.publisher || url?.hostname, source.published].filter(Boolean).join(' · ')}</small></div></summary>
    {(source.snippet || source.text) && <p>{source.snippet || source.text}</p>}
    {url && <a href={url.href} target="_blank" rel="noopener noreferrer">打开原网页 ↗</a>}
  </details>;
}

export function ProviderAttempts({attempts}:{attempts?:ProviderAttempt[]}) {
  if (!attempts?.length) return null;
  return <ul className="web-provider-attempts">{attempts.map(attempt=>{
    let outcome='服务不可用';
    if (attempt.status==='ok') outcome=`返回 ${attempt.count ?? 0} 条结果`;
    else if (attempt.status==='empty') outcome='没有匹配结果';
    else if (attempt.reason && /^(?:请求超时|网络连接失败|响应格式异常|HTTP [1-5]\d\d)$/.test(attempt.reason)) outcome=attempt.reason;
    return <li key={attempt.provider}>{attempt.provider} · {outcome}</li>;
  })}</ul>;
}
