import {useEffect,useRef} from 'react';

function RadarSea(){
 const canvas=useRef<HTMLCanvasElement>(null);
 useEffect(()=>{
  const c=canvas.current!,g=c.getContext('2d')!;let w=0,h=0,frame=0;
  const cursor={x:0,y:0},target={x:0,y:0};const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
  const resize=()=>{const r=c.getBoundingClientRect(),d=Math.min(devicePixelRatio,2);w=r.width;h=r.height;c.width=Math.round(w*d);c.height=Math.round(h*d);g.setTransform(d,0,0,d,0,0)};
  const onMove=(e:PointerEvent)=>{target.x=(e.clientX/innerWidth-.5)*2;target.y=(e.clientY/innerHeight-.5)*2};
  const onLeave=()=>{target.x=target.y=0};
  const ros=new ResizeObserver(resize);ros.observe(c);resize();
  if(!reduced){window.addEventListener('pointermove',onMove);document.addEventListener('pointerleave',onLeave)}
  const draw=(ms:number)=>{
   const time=reduced?0:ms*.001;cursor.x+=(target.x-cursor.x)*.035;cursor.y+=(target.y-cursor.y)*.035;g.clearRect(0,0,w,h);
   const horizon=h*.43,center=w*.63+cursor.x*w*.035;
   const project=(i:number,j:number)=>{const depth=j/15;let x=center+(i-11)*(w*.058)*(0.18+depth*1.8);let y=horizon+depth*depth*h*.63;const wave=(Math.sin(i*.65+j*.66+time*.6)+Math.cos(j*.58-i*.45-time*.7))*(2+depth*15);return[x+cursor.x*depth*26,y+wave+cursor.y*depth*17]};
   for(let j=0;j<16;j++){g.beginPath();for(let i=0;i<23;i++){const[x,y]=project(i,j);i?g.lineTo(x,y):g.moveTo(x,y)}g.strokeStyle='rgba(176,139,226,'+(.09+j/15*.19)+')';g.lineWidth=1;g.stroke()}
   for(let i=0;i<23;i++){g.beginPath();for(let j=0;j<16;j++){const[x,y]=project(i,j);j?g.lineTo(x,y):g.moveTo(x,y)}g.strokeStyle='rgba(159,116,211,.19)';g.stroke()}
   const glyphs=[[8,4],[15,5],[12,8],[18,10],[9,12],[16,13],[4,11]];
   glyphs.forEach(([i,j],k)=>{const[x,y]=project(i,j),r=10+j*2.65,sides=5+(k%2);g.save();g.translate(x,y-2);g.scale(1,.7);g.strokeStyle=k%2?'rgba(212,180,255,.76)':'rgba(174,133,240,.78)';g.fillStyle=k%2?'rgba(170,116,240,.16)':'rgba(137,77,203,.16)';
    for(let f=1;f>=.38;f-=.31){g.beginPath();for(let a=0;a<sides;a++){const q=a*Math.PI*2/sides-Math.PI/2;const p=r*f*(1+(f===1?Math.sin(k+a*2+time*.45)*.13:0));a?g.lineTo(Math.cos(q)*p,Math.sin(q)*p):g.moveTo(Math.cos(q)*p,Math.sin(q)*p)}g.closePath();g.fill();g.stroke()}g.restore()});
   if(!reduced && !document.hidden){
    const phase=(time*.33)%1;
    const route=[[8,4],[12,8],[9,12],[16,13]], segment=Math.min(2,Math.floor(phase*3)), t=phase*3-segment;
    const a=project(...route[segment] as [number,number]),b=project(...route[segment+1] as [number,number]);
    g.beginPath();g.moveTo(a[0],a[1]);g.lineTo(b[0],b[1]);g.strokeStyle='rgba(204,180,246,.27)';g.stroke();
    g.beginPath();g.arc(a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,3,0,Math.PI*2);g.fillStyle='#d3c0ef';g.fill();
    frame=requestAnimationFrame(draw);
   }
  };const resume=()=>{cancelAnimationFrame(frame);if(!document.hidden)frame=requestAnimationFrame(draw);};document.addEventListener('visibilitychange',resume);resume();
  return()=>{document.removeEventListener('visibilitychange',resume);cancelAnimationFrame(frame);ros.disconnect();window.removeEventListener('pointermove',onMove);document.removeEventListener('pointerleave',onLeave)}
 },[]);
 return <canvas ref={canvas} className="landing-sea" aria-hidden="true"/>;
}
function LandingMark(){
 const mark=useRef<HTMLSpanElement>(null);
 useEffect(()=>{
  const motion=matchMedia('(prefers-reduced-motion: reduce)');
  let animations:Animation[]=[];
  function play(){
   animations.forEach(animation=>animation.cancel());
   animations=[];
   if(motion.matches || !mark.current) return;
   const cycle=6000;
   Array.from(mark.current.children).forEach((bar,index)=>{
    const enter=140+index*130, exit=4150+(2-index)*125;
    const at=(ms:number,translate:string,opacity:number,easing='ease-out')=>({
     offset:ms/cycle,translate,opacity,easing
    });
    animations.push(bar.animate([
     at(0,'-27px -26px',0),
     at(enter,'-27px -26px',0,'cubic-bezier(.15,.68,.24,1)'),
     at(enter+255,'2px 3px',1),
     at(enter+380,'0 -1px',1),
     at(enter+465,'0 0',1),
     at(exit,'0 0',1,'ease-in'),
     at(exit+230,'-29px 24px',0),
     at(cycle,'-29px 24px',0)
    ],{duration:cycle,iterations:Infinity}));
   });
  }
  play();
  motion.addEventListener('change',play);
  return ()=>{motion.removeEventListener('change',play);animations.forEach(animation=>animation.cancel());};
 },[]);
 return <span ref={mark} className="brand-mark" aria-hidden="true"><span/><span/><span/></span>;
}

export default function ProductLanding({onStart}:{onStart:()=>void}){
 return <div className="product-landing">
  <RadarSea/>
  <header className="landing-nav"><div className="product-wordmark"><LandingMark/><strong>序流 <small>A4G</small></strong></div></header>
  <main className="landing-main"><div className="landing-copy"><h1>序流工作台</h1><p>查阅电力知识，在三维状态空间中编排任务、验证结果。</p><button className="landing-start" onClick={onStart}>进入工作台 <span>→</span></button></div>
  </main>
 </div>
}
