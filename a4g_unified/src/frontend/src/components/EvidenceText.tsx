export default function EvidenceText({text,terms=[]}:{text:string;terms?:string[]}) {
  const words=[...new Set(terms.filter(Boolean))].sort((a,b)=>b.length-a.length);
  if(!words.length)return <>{text}</>;
  const expression=new RegExp('('+words.map(w=>w.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|')+')','gi');
  return <>{text.split(expression).map((part,i)=>i%2?<mark key={i}>{part}</mark>:part)}</>;
}
