type Snapshot={id:string;revision:number;status:string;knownCount:number};
type PlaybackOptions={
 advance:(id:string,revision:number)=>void;
 changed:()=>void;
 delayMs?:number;
};

// The server owns the knowledge and the search. The player releases the next
// request only when the iframe confirms that it displayed this full revision.
export class DemoPlayback {
 private run:Snapshot|null=null;
 private timer:ReturnType<typeof setTimeout>|null=null;
 private visible=true;
 private once=false;
 private readonly options:PlaybackOptions;
 automatic=false;
 inFlight=false;
 count:number|null=null;

 constructor(options:PlaybackOptions){this.options=options}
 get settled(){return this.run!==null&&this.count===this.run.knownCount}

 private cancelTimer(){
  if(this.timer!==null)clearTimeout(this.timer);
  this.timer=null;
 }
 private schedule(){
  if(this.timer!==null||!this.run||this.run.status!=='running'||!this.visible||
     this.inFlight||!this.settled||(!this.automatic&&!this.once))return;
  this.timer=setTimeout(()=>{
   this.timer=null;
   const current=this.run;
   if(!current)return;
   this.once=false;
   this.inFlight=true;
   this.options.changed();
   this.options.advance(current.id,current.revision);
  },this.options.delayMs??300);
 }
 setRun(next:Snapshot|null){
  if(next&&next.id===this.run?.id&&next.revision<=this.run.revision)return;
  this.cancelTimer();
  if(!next||next.id!==this.run?.id){
   this.automatic=false;
   this.once=false;
  }
  this.run=next;
  this.count=null;
  this.inFlight=false;
  if(next?.status!=='running'){this.automatic=false;this.once=false}
  this.options.changed();
 }
 acknowledge(id:string,revision:number,count:number){
  if(!this.run||this.run.id!==id||this.run.revision!==revision||
     !Number.isInteger(count)||count<0||count>this.run.knownCount||
     (this.count!==null&&count<=this.count))return;
  this.count=count;
  this.options.changed();
  this.schedule();
 }
 frameLoading(){
  this.cancelTimer();
  this.count=null;
  this.options.changed();
 }
 setVisible(visible:boolean){
  this.visible=visible;
  if(visible)this.schedule();
  else this.cancelTimer();
 }
 play(){
  if(this.run?.status!=='running')return;
  this.once=false;this.automatic=true;
  this.options.changed();
  this.schedule();
 }
 single(){
  if(this.run?.status!=='running'||this.automatic||this.inFlight||this.once)return;
  this.once=true;
  this.schedule();
 }
 pause(){
  this.cancelTimer();
  this.once=false;this.automatic=false;
  this.options.changed();
 }
 fail(){
  this.inFlight=false;
  this.pause();
 }
}
