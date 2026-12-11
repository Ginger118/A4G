'use strict';
const OCEAN_LEVELS=['BOS+ 智能体载体','学习沉淀','物理模型','计算引擎','业务模型及 skills','人机交互','业务场景'];
const OCEAN_INK={read:'#007f92',write:'#b56b14',metric:'#704eb5',relation:'#6c8290'};

class OceanGraph {
  constructor(svg,choose,inspect,caption){
    this.svg=svg;this.choose=choose;this.inspect=inspect;this.caption=caption;this.yaw=-.15;this.pitch=.32;this.state=null;
    this.shell=this.el('g',svg,{'aria-hidden':'true'});
    this.links=this.el('g',svg,{'aria-label':'事件连线'});
    this.points=this.el('g',svg,{'aria-label':'分层数据节点'});
    const defs=this.el('defs',svg);
    for(const [key,color] of Object.entries(OCEAN_INK)){
      const marker=this.el('marker',defs,{id:'arrow-'+key,viewBox:'0 0 10 10',refX:9,refY:5,markerWidth:5,markerHeight:5,orient:'auto'});
      this.el('path',marker,{d:'M0 1 L9 5 L0 9 Z',fill:color});
    }
    const surface=this.el('linearGradient',defs,{id:'water-color',x1:0,y1:0,x2:1,y2:1,gradientUnits:'objectBoundingBox'});
    for(const [offset,c] of [['0%','#d4edef'],['54%','#a6d6dd'],['100%','#e3f1ef']])this.el('stop',surface,{offset,'stop-color':c});
    let drag;
    svg.onpointerdown=e=>{
      if(e.target.closest('[data-node],[data-sample]'))return;
      drag=[e.clientX,e.clientY,this.yaw,this.pitch];svg.setPointerCapture(e.pointerId);
    };
    svg.onpointermove=e=>{
      if(!drag)return;
      this.yaw=Math.max(-.67,Math.min(.67,drag[2]+(e.clientX-drag[0])*.003));
      this.pitch=Math.max(.16,Math.min(.52,drag[3]+(e.clientY-drag[1])*.002));this.draw();
    };
    svg.onpointerup=svg.onpointercancel=()=>drag=null;
    svg.addEventListener('keydown',e=>{
      if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key))return;
      e.preventDefault();this.yaw=Math.max(-.67,Math.min(.67,this.yaw+({ArrowLeft:-.07,ArrowRight:.07}[e.key]||0)));
      this.pitch=Math.max(.16,Math.min(.52,this.pitch+({ArrowUp:.04,ArrowDown:-.04}[e.key]||0)));this.draw();
    });
  }
  el(name,parent,attrs={},text){
    const element=document.createElementNS('http://www.w3.org/2000/svg',name);
    for(const [k,v] of Object.entries(attrs))element.setAttribute(k,v);
    if(text!=null)element.textContent=text;parent.append(element);return element;
  }
  project(layer,u,v){
    const angle=this.yaw,x=u*Math.cos(angle)+v*Math.sin(angle),z=v*Math.cos(angle)-u*Math.sin(angle);
    const ripple=8*Math.sin(u/97+v/66+layer*.65)+4*Math.cos(u/65-v/54);
    return [575+x,68+(7-layer)*94+z*this.pitch-ripple];
  }
  outline(layer){
    const path=(points,close=false)=>points.map(([u,v],i)=>(i?'L':'M')+this.project(layer,u,v).map(x=>x.toFixed(1)).join(' ')).join(' ')+(close?' Z':'');
    const xs=Array.from({length:35},(_,i)=>-362+i*724/34);
    const zs=Array.from({length:11},(_,i)=>-62+i*12.4);
    const rim=[...xs.map(x=>[x,-62]),...zs.map(z=>[362,z]),...xs.slice().reverse().map(x=>[x,62]),...zs.slice().reverse().map(z=>[-362,z])];
    this.el('path',this.shell,{d:path(rim,true),fill:'url(#water-color)','fill-opacity':.60,stroke:'#8abac1','stroke-width':1});
    const mesh=[...zs.map(z=>path(xs.map(x=>[x,z]))),...xs.filter((_,i)=>!(i%2)).map(x=>path(zs.map(z=>[x,z])))].join(' ');
    this.el('path',this.shell,{d:mesh,fill:'none',stroke:'#76aeb6','stroke-width':.65,opacity:.62});
    const y=68+(7-layer)*94;
    this.el('text',this.shell,{x:17,y:y-5,class:'level-no'},'L'+layer);
    this.el('text',this.shell,{x:17,y:y+14,class:'level-name'},OCEAN_LEVELS[layer-1]);
    this.el('path',this.shell,{d:'M145 '+y+' H183',stroke:'#aec8ce','stroke-dasharray':'3 4'});
  }
  reset(){this.yaw=-.15;this.pitch=.32;this.draw()}
  set(state){this.state=state;this.draw()}
  draw(){
    if(!this.state)return;
    const {nodes,edges,selected}=this.state;
    this.shell.replaceChildren();this.points.replaceChildren();this.links.replaceChildren();
    for(let l=7;l>0;l--)this.outline(l);
    const coords=new Map();
    for(let l=1;l<=7;l++){
      const row=nodes.filter(n=>n.level===l);
      row.forEach((n,i)=>{
        const spread=row.length>3?655:560;
        const u=row.length===1?15:(i/(row.length-1)-.5)*spread;
        coords.set(n.id,this.project(l,u,(i%2?1:-1)*14));
      });
    }
    for(const edge of edges){
      const a=coords.get(edge.from),b=coords.get(edge.to);
      if(!a||!b)continue;
      const same=Math.abs(a[1]-b[1])<58;
      const up=b[1]<a[1],ay=a[1]+(same?-21:up?-23:18),by=b[1]+(same?-21:up?19:-24);
      const mid=(ay+by)/2;
      const detour=Math.abs(ay-by)>126&&Math.abs(a[0]-b[0])<50?(a[0]>575?92:-92):0;
      const path=same?'M'+a[0]+' '+ay+' Q'+(a[0]+b[0])/2+' '+(Math.min(ay,by)-54)+' '+b[0]+' '+by:
        'M'+a[0]+' '+ay+' C'+(a[0]+detour)+' '+mid+' '+(b[0]+detour)+' '+mid+' '+b[0]+' '+by;
      const p=this.el('path',this.links,{d:path,fill:'none',stroke:OCEAN_INK[edge.kind],
        'data-from':edge.from,'data-to':edge.to,'data-kind':edge.kind,'marker-end':'url(#arrow-'+edge.kind+')',
        class:edge.active?'link active':'link',opacity:edge.active?1:.6,'stroke-width':edge.active?3:1.6});
      this.el('title',p,{},edge.label||edge.kind);
    }
    for(const node of nodes){
      const [x,y]=coords.get(node.id),many=nodes.filter(n=>n.level===node.level).length>3;
      const w=many?142:174;
      const group=this.el('g',this.points,{transform:'translate('+x+' '+y+')',role:'button',tabindex:'0',
        'data-node':node.id,'aria-label':node.title+'，'+node.value,class:'water-node'+(node.id===selected?' chosen':'')});
      const color=OCEAN_INK[node.kind||'read'];
      this.el('rect',group,{x:-w/2,y:-23,width:w,height:44,rx:7,fill:'#fcfefe','fill-opacity':.96,stroke:node.id===selected?color:'#9bbfc5','stroke-width':node.id===selected?2.3:1});
      this.el('circle',group,{cx:-w/2+10,cy:-9,r:3.1,fill:color});
      const clip=(s,n)=>String(s).length>n?String(s).slice(0,n-1)+'…':String(s);
      this.el('text',group,{x:-w/2+19,y:-4,class:'node-name'},clip(node.title,many?9:13));
      this.el('text',group,{x:-w/2+10,y:13,class:'node-value',fill:color},clip(node.value,many?16:22));
      this.el('title',group,{},node.title+' · '+node.value);
      if(node.samples?.length){
        const values=node.samples.map(s=>s.value).filter(Number.isFinite);
        const lo=Math.min(...values),hi=Math.max(...values);
        const columns=Math.min(12,node.samples.length);
        node.samples.forEach((s,i)=>{
          const ratio=!Number.isFinite(s.value)||hi===lo?0:(s.value-lo)/(hi-lo);
          const cx=x+(i%columns-(columns-1)/2)*10.5,cy=y+31+Math.floor(i/columns)*10;
          const dot=this.el('g',this.points,{'data-sample':node.id+'-'+s.ref.ri,
            'aria-label':s.label,role:'button',tabindex:'-1',class:'sample-dot'});
          this.el('circle',dot,{cx,cy,r:5.3,fill:'transparent'});
          this.el('circle',dot,{cx,cy,r:2.2+ratio*2.0,fill:s.value==null?'#fff':Number.isFinite(s.value)?'#097b86':'#829aa4',
            stroke:s.ref.ri===node.ref.ri?'#a85e15':'#668e94','stroke-width':s.ref.ri===node.ref.ri?1.6:.55});
          this.el('title',dot,{},s.label);
          dot.onpointerenter=()=>this.caption(s.label);
          dot.onclick=()=>this.inspect(s.ref);
        });
      }
      group.onclick=()=>this.choose(node.id);
      group.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();this.choose(node.id)}};
    }
    const center=coords.get(this.state.expanded),axes=this.state.axes||[];
    if(center&&axes.length>=2){
      const x=Math.min(932,Math.max(110,center[0]+82)),y=Math.max(67,center[1]-36);
      const radar=this.el('g',this.points,{transform:'translate('+x+' '+y+')','pointer-events':'none','data-node-radar':this.state.expanded});
      this.el('circle',radar,{r:42,fill:'#fff',stroke:'#a1c5c9'});
      const at=(i,r)=>{const a=-Math.PI/2+(axes.length===2?i*Math.PI/2:i*2*Math.PI/axes.length);return [Math.cos(a)*r,Math.sin(a)*r]};
      const shape=r=>[...(axes.length===2?[[0,0]]:[]),...axes.map((a,i)=>at(i,r(a)))].map(p=>p.join(',')).join(' ');
      this.el('polygon',radar,{points:shape(()=>29),fill:'none',stroke:'#a1c5c9'});
      axes.forEach((a,i)=>{const [x,y]=at(i,29);this.el('line',radar,{x1:0,y1:0,x2:x,y2:y,stroke:'#afcdd1'});const [tx,ty]=at(i,36);this.el('text',radar,{x:tx,y:ty+3,'text-anchor':'middle','font-size':9},String(i+1))});
      this.el('polygon',radar,{points:shape(a=>a.max?29*Math.abs(a.value)/a.max:0),fill:'#188b9255',stroke:'#087982'});
    }
  }
}
