import {useId, useMemo, useState} from 'react';

type Point = {u:number; v:number; h:number};
type XY = [number, number];
const gridSize=38;
const levels=['静态字段','实体状态','接口','实体指标','时 / 空聚合','时空聚合'];

function summit(u:number,v:number){
 const ridge=(x:number,y:number,a:number,b:number,w:number)=>Math.exp(-(a*x*x+b*y*y))*w;
 const x=u+.08, y=v+.01;
 const grain=.023*Math.sin(13*u+6*v)*Math.cos(7*v-2*u)+.013*Math.cos(17*v+3*u);
 const peaks=ridge(x+.38*y,y-.38*x,2.1,9,1.12)+ridge(u+.52,v-.35,12,15,.48)+ridge(u-.52,v+.42,10,8,.62);
 return Math.max(0,peaks+grain)*(1-u**4)*(1-v**4);
}
function point(u:number,v:number):Point {return {u,v,h:summit(u,v)};}
function project(p:Point):XY {return [332+151*p.u-126*p.v,292+52*p.u+61*p.v-76*p.h];}
function xy(p:XY){return p.map(n=>n.toFixed(1)).join(',');}
function line(points:XY[],closed=false){return 'M'+points.map(xy).join('L')+(closed?'Z':'');}
function flat(u:number,v:number,dy=0):XY{
 const [x,y]=project({u,v,h:0});return [x,y+dy];
}

// Each contour intersects the same height field as the shaded triangulation.
function makeSurface(){
 const rows=Array.from({length:gridSize+1},(_,i)=>Array.from({length:gridSize+1},(_,j)=>point(i*2/gridSize-1,j*2/gridSize-1)));
 const faces=Array.from({length:18},()=>[] as string[]);
 const contours=Array.from({length:21},()=>[] as string[]);
 const step=.062;
 function triangle(a:Point,b:Point,c:Point){
  const middleU=(a.u+b.u+c.u)/3,middleV=(a.v+b.v+c.v)/3;
  const gradientU=(summit(middleU+.011,middleV)-summit(middleU-.011,middleV))/.022;
  const gradientV=(summit(middleU,middleV+.011)-summit(middleU,middleV-.011))/.022;
  const luminance=(.69+.38*gradientV-.25*gradientU)/Math.sqrt(1+.49*(gradientU**2+gradientV**2));
  const shade=Math.max(0,Math.min(faces.length-1,Math.round((luminance+.21)*15)));
  faces[shade].push(line([project(a),project(b),project(c)],true));
  const corners=[a,b,c];
  const min=Math.min(a.h,b.h,c.h),max=Math.max(a.h,b.h,c.h);
  for(let level=Math.max(1,Math.ceil(min/step));level<=Math.min(contours.length-1,Math.floor(max/step));level++){
   const h=level*step,cut:XY[]=[];
   corners.forEach((p,i)=>{
    const q=corners[(i+1)%3];
    if((p.h<h)===(q.h<h))return;
    const f=(h-p.h)/(q.h-p.h);
    cut.push(project({u:p.u+(q.u-p.u)*f,v:p.v+(q.v-p.v)*f,h}));
   });
   if(cut.length===2)contours[level].push(line(cut));
  }
 }
 for(let i=0;i<gridSize;i++)for(let j=0;j<gridSize;j++){
  const a=rows[i][j],b=rows[i+1][j],c=rows[i+1][j+1],d=rows[i][j+1];
  triangle(a,b,c);triangle(a,c,d);
 }
 return {faces:faces.map(parts=>parts.join('')),contours:contours.map(parts=>parts.join(''))};
}
function blend(from:number[],to:number[],t:number){
 return 'rgb('+from.map((n,i)=>Math.round(n+(to[i]-n)*t)).join(',')+')';
}
const outline=line([flat(-1,-1),flat(1,-1),flat(1,1),flat(-1,1)],true);
const frontLeft=line([flat(-1,1),flat(1,1),flat(1,1,4),flat(-1,1,4)],true);
const frontRight=line([flat(1,1),flat(1,-1),flat(1,-1,4),flat(1,1,4)],true);
const wireGrid=Array.from({length:15},(_,i)=>{
 const a=(i-7)/8;
 return line([flat(-1,a),flat(1,a)])+line([flat(a,-1),flat(a,1)]);
}).join('');
const routeAnchors=[[-.72,.53],[-.37,.43],[-.04,.25],[.18,-.08],[.33,-.35],[.63,-.51]];
const routePoints=routeAnchors.flatMap(([u,v],i)=>{
 if(!i)return [project(point(u,v))];
 const [pu,pv]=routeAnchors[i-1];
 return Array.from({length:10},(_,k)=>project(point(pu+(u-pu)*(k+1)/10,pv+(v-pv)*(k+1)/10)));
});
const routePath=line(routePoints);

export default function TerrainSection({theme}:{theme:'dark'|'light'}){
 const [open,setOpen]=useState(false);
 const mesh=useMemo(makeSurface,[]);
 const id=useId();
 const warm=theme==='dark';
 const shadows=warm?[104,99,66]:[73,102,123];
 const highlights=warm?[246,238,199]:[240,246,247];
 return <figure className="survey-figure" aria-label="六层状态空间的交互式结构示意">
  <div className="survey-figure-bar"><span>状态空间剖面</span><div role="group" aria-label="剖面展示方式">
   <button type="button" aria-pressed={!open} onClick={()=>setOpen(false)}>地形总览</button>
   <button type="button" aria-pressed={open} onClick={()=>setOpen(true)}>展开六层</button>
  </div></div>
  <svg viewBox="0 0 670 446" className="survey-figure-svg" role="img" aria-labelledby={id} data-expanded={open}>
   <title id={id}>{open?'分层剖面，从静态字段、实体状态和接口，到实体指标、时间与空间聚合、时空聚合。':'一块带有等高线、样点和六层剖面的地形模型。示意图采用合成几何。'}</title>
   <g className="survey-paper-grid">
    {Array.from({length:17},(_,i)=><path key={'a'+i} d={line([flat(-1.25,(i-8)*.16,9),flat(1.23,(i-8)*.16,9)])}/>)}
    {Array.from({length:17},(_,i)=><path key={'b'+i} d={line([flat((i-8)*.16,-1.17,9),flat((i-8)*.16,1.25,9)])}/>)}
   </g>
   <g className="survey-register" aria-hidden="true">
    <path d="M20 24h12m-6-6v12M632 24h12m-6-6v12M20 411h12m-6-6v12M632 411h12m-6-6v12"/>
   </g>
   {levels.map((label,i)=>{
    const y=open?8-i*22:-i*6;
    return <g key={label} className="survey-sheet" style={{transform:'translateY('+y+'px)'}}>
     <path d={outline} className="survey-plate"/>
     {i===5?<>
      {mesh.faces.map((d,j)=><path key={j} d={d} fill={blend(shadows,highlights,j/(mesh.faces.length-1))} stroke={blend(shadows,highlights,j/(mesh.faces.length-1))} strokeWidth=".3"/>)}
      {mesh.contours.map((d,j)=><path className="survey-contour" key={j} d={d} strokeWidth={j%4===0?1.05:.55} opacity={j%4===0?.86:.66}/>)}
      <path className="survey-route-base" d={routePath}/><path className="survey-route" d={routePath}/>
      {[routeAnchors[0],routeAnchors[3],routeAnchors[5]].map(([u,v])=>{
       const [x,y]=project(point(u,v));return <g key={u} className="survey-pin" transform={'translate('+x+' '+y+')'}><circle r="5.4"/><circle r="1.6"/></g>;
      })}
     </>:<path className="survey-wire-grid" d={wireGrid}/>}
     <path className="survey-face-l" d={frontLeft}/><path className="survey-face-r" d={frontRight}/>
     <path className="survey-rim" d={outline}/>
    </g>;
   })}
   <g className="survey-callouts" aria-hidden="true" opacity={open?1:0}>
    {levels.map((label,i)=><g key={label} transform={'translate(0,'+(8-i*22)+')'}><path d="M590 289l12 -5h13"/><text x="620" y="287">L{i+1}</text></g>)}
   </g>
   <g className="survey-legend" aria-hidden="true"><path d="M29 390v-5m0 3h38m-19-2v4m19-5v5"/><text x="29" y="405">剖面示意</text></g>
  </svg>
  <figcaption>{open?<ol>{levels.map((name,i)=><li key={name}><b>L{i+1}</b> {name}</li>)}</ol>:<><span className="survey-line-key"/>等高线<span className="survey-sample-key"/>取样路径<span className="survey-figure-note">合成地形 · 结构示意</span></>}</figcaption>
 </figure>;
}
