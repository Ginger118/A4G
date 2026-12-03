import type {ReactNode} from 'react';

const tokens = /(`[^`]*`|\*\*[^\n]*?\*\*|\[[^\]\n]+\]\(https?:\/\/(?:[^()\s<>]|\([^()\s<>]*\))+\))/gi;
const webLink = /^\[([^\]\n]+)\]\((https?:\/\/.+)\)$/i;

export function inlineMarkdown(text:string):ReactNode[] {
  return text.split(tokens).map((part,index)=>{
    if(part.startsWith('`')&&part.endsWith('`')&&part.length>=2)
      return <code key={index}>{part.slice(1,-1)}</code>;
    if(part.startsWith('**')&&part.endsWith('**')&&part.length>=4)
      return <strong key={index}>{inlineMarkdown(part.slice(2,-2))}</strong>;
    const link=part.match(webLink);
    if(link){
      try{
        const url=new URL(link[2]);
        if(['https:','http:'].includes(url.protocol)&&url.hostname)
          return <a className="answer-web-link" key={index} href={url.href} target="_blank" rel="noopener noreferrer">{link[1]}</a>;
      }catch{/* Render malformed destinations as text. */}
    }
    return part;
  });
}
