'use strict';

// The backend commits an operation atomically. This display advances separately,
// once per newly received key, without changing the run or feeding the planner.
class KnownFieldArrivals {
 constructor({render,fly}){
  this.render=render;
  this.fly=fly;
  this.id=null;
  this.revision=-1;
  this.visible=new Set();
  this.pending=new Map();
 }

 sync(run){
  const pending=[...this.pending.values()];
  this.pending.clear();
  for(const ticket of pending)ticket.cancel?.();
  this.id=run?.id??null;
  this.revision=run?.revision??-1;
  this.visible=new Set(Object.keys(run?.known??{}));
  this.render(this.visible,Boolean(run));
 }

 update(run,animate=true){
  if(!run){this.sync(null);return}
  if(run.id===this.id&&run.revision<this.revision)return;
  if(!animate||run.id!==this.id||run.revision>this.revision+1||run.status==='cancelled'){
   this.sync(run);return;
  }
  if(run.revision===this.revision)return;
  const fresh=Object.keys(run.known).filter(key=>!this.visible.has(key)&&!this.pending.has(key));
  const event=run.events.at(-1);
  if(this.visible.size+this.pending.size+fresh.length!==Object.keys(run.known).length||
     fresh.some(key=>!Object.hasOwn(event?.outputs??{},key))){
   this.sync(run);return;
  }
  this.revision=run.revision;
  fresh.forEach((key,index)=>{
   const ticket={cancel:null};
   this.pending.set(key,ticket);
   ticket.cancel=this.fly(key,event,()=>{
    if(this.pending.get(key)!==ticket)return;
    this.pending.delete(key);
    this.visible.add(key);
    this.render(this.visible,true);
   },index);
  });
 }
}

// Screen coordinates let the field leave the canvas and enter the real toolbar.
function launchKnownField({key,label,index,origin,counter,arrive}){
 const svgNS='http://www.w3.org/2000/svg';
 const layer=document.createElementNS(svgNS,'svg');
 layer.classList.add('known-field-flight');
 layer.dataset.fieldKey=key;
 layer.setAttribute('aria-hidden','true');
 function shape(name,attrs){
  const el=document.createElementNS(svgNS,name);
  for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v);
  layer.append(el);
  return el;
 }
 const trail=shape('path',{class:'flight-trail',fill:'none'});
 const halo=shape('circle',{class:'flight-glow',r:11});
 const bead=shape('circle',{class:'flight-dot',r:5});
 const caption=shape('text',{class:'flight-label'});
 caption.textContent='+1 · '+label;
 let frame=0,start;
 const delay=index*140, duration=540;
 function tick(now){
  if(start===undefined)start=now;
  const elapsed=now-start-delay;
  if(elapsed>=0){
   if(!layer.isConnected)document.body.append(layer);
   const rect=counter.getBoundingClientRect(),end={x:rect.left+rect.width*.57,y:rect.top+rect.height*.5};
   const t=Math.min(1,elapsed/duration), u=t*t*(3-2*t), v=1-u;
   const bendX=origin.x+.48*(end.x-origin.x)-index*20;
   const bendY=Math.max(10,Math.min(origin.y,end.y)+Math.abs(end.y-origin.y)*.13-index*12);
   const x=v*v*origin.x+2*v*u*bendX+u*u*end.x;
   const y=v*v*origin.y+2*v*u*bendY+u*u*end.y;
   trail.setAttribute('d','M'+origin.x+' '+origin.y+' Q'+bendX+' '+bendY+' '+end.x+' '+end.y);
   for(const dot of [halo,bead]){dot.setAttribute('cx',x);dot.setAttribute('cy',y)}
   const alignEnd=x>innerWidth*.6;
   caption.setAttribute('text-anchor',alignEnd?'end':'start');
   caption.setAttribute('x',x+(alignEnd?-10:10));caption.setAttribute('y',Math.max(13,y-10));
   if(t===1){
    layer.remove();arrive();
    counter.animate?.([{color:'var(--map-field)'},{color:getComputedStyle(counter).color}],{duration:220});
    return;
   }
  }
  frame=requestAnimationFrame(tick);
 }
 frame=requestAnimationFrame(tick);
 return ()=>{cancelAnimationFrame(frame);layer.remove()};
}
