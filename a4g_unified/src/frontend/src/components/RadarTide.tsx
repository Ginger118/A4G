import { useEffect, useRef, useState } from 'react';
import fixture from '../../../../data/left_graph_demo.json';

const {entities, observed_at: ticks, time_entity: timeEntity} = fixture;
const ratios = entities.map(e => e.power_mw.map(p => 100 * Math.abs(p) / e.limit_mw));
const axes = ['最大限值比', '平均限值比', '越限占比'];
const fullScale = [150, 150, 100];
function profile(samples: number[]) {
  return [Math.max(...samples), samples.reduce((sum, n) => sum + n, 0) / samples.length,
    100 * samples.filter(n => n > 100).length / samples.length];
}
const layers = ['静态参数', '断面状态', '计算接口', '实体指标', '聚合指标', '时空指标'];
type TideNode = {id:string; layer:number; angle:number; label:string; values?:number[]; observedProfile?:number[]};
const nodes:TideNode[] = [];
const links:[string,string][] = [];
const focusIds = ['space','time','spacetime',...entities.map(e => e.id)];
entities.forEach((e,i) => {
  const angle = i * Math.PI * 2 / entities.length;
  nodes.push({id:'limit'+e.id,layer:0,angle,label:e.id+' 限值'},
    {id:'power'+e.id,layer:1,angle,label:e.id+' 有功',observedProfile:ratios[i].map(v=>v/150)},
    {id:e.id,layer:3,angle,label:e.id+' 线路指标',values:profile(ratios[i])});
  links.push(['limit'+e.id,'calc'],['power'+e.id,'calc'],['calc',e.id],[e.id,'space']);
  if(e.id===timeEntity) links.push([e.id,'time']);
});
nodes.push({id:'calc',layer:2,angle:0,label:'线路指标计算'},
  {id:'space',layer:4,angle:.32,label:'空间聚合',values:profile(ratios.map(row => row[row.length-1]))},
  {id:'time',layer:4,angle:.32+Math.PI,label:'时间聚合',values:profile(ratios[entities.findIndex(e=>e.id===timeEntity)])},
  {id:'spacetime',layer:5,angle:0,label:'时空聚合',values:profile(ratios.flat())});
links.push(['space','spacetime'],['time','spacetime']);
const indexById = new Map(nodes.map((node,i) => [node.id,i]));
const edges = links.map(([a,b]) => [indexById.get(a)!,indexById.get(b)!]);
const focus = focusIds.map(id => indexById.get(id)!);
const assembly = 1.7, hold = 2, unfold = .18;
const bound = (n:number) => Math.min(1,Math.max(0,n));
function polygon(values:number[], radius:number) {
  return values.map((v,i) => {
    const a = i * 2 * Math.PI / 3 - Math.PI / 2;
    return [Math.cos(a)*radius*v, Math.sin(a)*radius*v].join(',');
  }).join(' ');
}
function draw(svg:SVGSVGElement, elapsed:number, selection:number) {
  const progress = bound(elapsed / 1.15);
  const ease = 1 - (1-progress)**3;
  const yaw = .55 + 2.7*(1-ease) + Math.max(0,elapsed-1.15)*.105;
  const current = elapsed >= assembly ? focus[selection] : -1;
  const spread = bound((elapsed-assembly) % (hold+unfold) / unfold);
  const points = nodes.map((node,i) => {
    const radius = [150,134,0,125,94,0][node.layer];
    const a = node.angle + yaw;
    const depth = Math.sin(a)*radius;
    const scale = 660/(690-depth*.5);
    const scatter = i*2.39996;
    const x = Math.cos(a)*radius*scale;
    const y = (2.5-node.layer)*39 + depth*.25 + Math.sin(a*2+elapsed*.6)*2;
    return {x:255+x*ease+(1-ease)*Math.cos(scatter+yaw)*170,
      y:145+y*ease+(1-ease)*Math.sin(scatter+yaw)*95,scale};
  });
  // Each level has one open wave surface. Near and far edges move together.
  svg.querySelectorAll<SVGPathElement>('.tide-swell').forEach((path,layer)=>{
    const h = 145 + (2.5-layer)*39;
    const edge = (x:number,z:number) => h + z*.15 + 3.8*Math.sin(x*.017+elapsed*.65+layer*.72+z*.018);
    const strand = (z:number) => Array.from({length:19},(_,k)=>{
      const x=86+k*20;
      return (k?' L':'M')+(x+z*.32)+' '+edge(x,z);
    }).join('');
    let lines=strand(-34)+strand(34);
    for(let x=86;x<=446;x+=60) lines+=' M'+(x-10.88)+' '+edge(x,-34)+' L'+(x+10.88)+' '+edge(x,34);
    path.setAttribute('d',lines);
    path.style.opacity=String(ease*.72);
  });
  const paths = svg.querySelectorAll<SVGPathElement>('.tide-edge');
  edges.forEach(([a,b],i) => {
    const p=points[a], q=points[b], line=paths[i];
    line.setAttribute('d', 'M'+p.x+' '+p.y+' L'+q.x+' '+q.y);
    line.style.strokeDashoffset = String(1-bound((elapsed-.8-i*.012)/.47));
    line.classList.toggle('tracked',a===current || b===current);
  });
  svg.querySelectorAll<SVGGElement>('.tide-node').forEach((g,i) => {
    const p=points[i], selected=i===current;
    g.setAttribute('transform','translate('+p.x+' '+p.y+') scale('+(selected ? 1+spread*2.25 : p.scale)+')');
    g.classList.toggle('open',selected);
  });
  // Paint the expanded profile above crossing wires and other markers.
  const halo=svg.querySelector<SVGUseElement>('.tide-front')!;
  if(current>=0) halo.setAttribute('href','#tide-node-'+current);
  halo.style.display = current<0?'none':'';
}
export default function RadarTide(){
  const svg = useRef<SVGSVGElement>(null);
  const clock = useRef(0);
  const [paused,setPaused] = useState(()=>window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [active,setActive] = useState(-1);
  useEffect(()=>{
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const changed = () => setPaused(preference.matches);
    preference.addEventListener('change',changed);
    return ()=>preference.removeEventListener('change',changed);
  },[]);
  useEffect(()=>{
    const root=svg.current!;
    let raf=0, last=0, visible=true, previousSlot=-2;
    if(paused && clock.current<assembly) clock.current=assembly+unfold;
    function render(){
      const t=clock.current;
      const slot=t<assembly ? -1 : Math.floor((t-assembly)/(hold+unfold))%focus.length;
      if(previousSlot!==slot){previousSlot=slot;setActive(slot)}
      draw(root,t,Math.max(0,slot));
    }
    function frame(now:number) {
      if(!last || now-last >= 1000/30){
        if(last) clock.current+=Math.min((now-last)/1000,.1);
        last=now; render();
      }
      raf=requestAnimationFrame(frame);
    }
    function sync(){
      cancelAnimationFrame(raf); last=0;
      if(visible && !document.hidden && !paused) raf=requestAnimationFrame(frame);
    }
    const observer=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;sync()});
    observer.observe(root); document.addEventListener('visibilitychange',sync);
    render();sync();
    return ()=>{cancelAnimationFrame(raf);observer.disconnect();document.removeEventListener('visibilitychange',sync)};
  },[paused]);
  const node=active<0 ? null : nodes[focus[active]];
  function next(){
    const slot = (active+1)%focus.length;
    clock.current=assembly+slot*(hold+unfold)+unfold;
    setPaused(true);setActive(slot);draw(svg.current!,clock.current,slot);
  }
  return <figure className="radar-tide" aria-label="六层雷达潮汐，公开合成线路样例">
    <header><span>状态空间 <b>/</b> RADAR TIDE</span><div>
      <button type="button" onClick={()=>setPaused(!paused)}>{paused?'播放':'暂停'}</button>
      <button type="button" onClick={next}>下一指标 →</button></div></header>
    <svg ref={svg} viewBox="0 0 480 290" aria-label="静态参数与断面观测作为计算输入，线路指标向上汇聚到空间、时间和时空指标" role="img">
      <g className="tide-ruler">{layers.map((name,i)=><g key={name} transform={'translate(8 '+(145+(2.5-i)*39)+')'}><path d="M0 0h7"/><text x="12" y="3">L{i+1}</text><text className="tide-layer-name" x="36" y="3">{name}</text></g>)}</g>
      <g aria-hidden="true">{layers.map(name=><path key={name} className="tide-swell"/>)}</g>
      <g>{edges.map(([a,b])=><path className="tide-edge" pathLength="1" strokeDasharray="1" key={a+'-'+b}/>)}</g>
      {nodes.map((n,i)=><g className="tide-node" id={'tide-node-'+i} key={n.id}>
        {(n.values || n.observedProfile)?<><polygon className="tide-outline" points={polygon([1,1,1],12)}/>
          <path className="tide-spokes" d="M0 -12V0l10.39 6M0 0l-10.39 6"/>
          <polygon className="tide-profile" points={polygon(n.observedProfile ?? n.values!.map((v,j)=>v/fullScale[j]),12)}/></>
          :n.layer===2?<rect x="-6" y="-6" width="12" height="12"/>:n.layer===0?<circle r="3"/>:<path d="M0 -5 5 0 0 5 -5 0Z"/>}
      </g>)}<use className="tide-front" aria-hidden="true"/>
    </svg>
    <figcaption><div className="tide-reading"><strong>{node?.label??'正在整理观测'}</strong><small>合成样例 · {entities.length} 条线路 × {ticks.length} 个时刻</small></div>
      <dl>{axes.map((axis,i)=><div key={axis}><dt>{axis}</dt><dd>{node?.values?node.values[i].toFixed(1)+'%':'—'}</dd></div>)}</dl>
    </figcaption>
  </figure>;
}
