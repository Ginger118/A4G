import GuideOverlay from './GuideOverlay';
import type {GuideState} from './guide-state';

type Props={
 state:GuideState;page:string;onBegin:()=>void;onExit:()=>void;onExample:()=>void;
 onWorkspace:()=>void;onUnified:()=>void;onHistory:()=>void;onRetry:()=>void;
};
export default function ProductGuide(p:Props){
 const {phase,id,reason}=p.state;
 if(phase==='off')return null;
 const action=(label:string,fn:()=>void)=><button className="primary" type="button" onClick={fn}>{label}</button>;
 if(phase==='welcome')return <GuideOverlay target={null} modal title="欢迎来到序流" step="新手引导"
  body="在序流，你可以用一句话提出业务目标，沿着 BOS 字段与接口追溯计算结果。一起用本地线路快照完成一次规划，再到记录里核对它。"
  actions={action('开始引导',p.onBegin)} onExit={p.onExit} exitLabel="跳过引导"/>;
 const chat=['compose','write','send','confirm'].includes(phase);
 if(p.page!==(chat?'workspace':'unified')){
  return <GuideOverlay target={null} step="新手引导" title={chat?'回到工作台继续':'回到三维状态空间'}
   body={chat?'目标从首页的聊天输入框发送。':'本轮规划及调用记录都在统合编排中。'}
   actions={action(chat?'返回工作台':'返回统合编排',chat?p.onWorkspace:p.onUnified)} onExit={p.onExit}/>;
 }
 switch(phase){
  case 'compose':
  case 'write':return <GuideOverlay target="[data-guide=composer]" step="1 / 5 · 提出目标" title="在这里写下你要判断的指标"
   body="可以填写聚合范围、指标名、判定方向和百分比，也可以先填入示例，再修改数字。"
   actions={action('填入示例目标',p.onExample)} onExit={p.onExit}/>;
  case 'send':return <GuideOverlay target="[data-guide=send]" step="1 / 5 · 提出目标" title="发送这条目标"
   body="点击发送或按 Enter。序流会先让你核对识别出的目标和规划方式。"
   actions={action('改用示例目标',p.onExample)} onExit={p.onExit}/>;
  case 'confirm':return <GuideOverlay target={reason?'[data-guide=revise]':'[data-guide=confirm]'} step="2 / 5 · 确认规划方式"
   title={reason?'这个目标需要修改':'核对条件，再开始 KES 规划'}
   body={reason||'检查范围、指标轴和百分比。选择 KES 后，点击「确认并开始」进入三维状态空间。'} onExit={p.onExit}/>;
  case 'starting':
  case 'watch':return <GuideOverlay target="[data-guide=playback]" step="3 / 5 · 观察运行" title={phase==='starting'?'正在创建本次运行':'看新字段怎样进入 K'}
   body="在同一张图里，字段抵达后 K 会增加，KES 随后搜索下一次调用。可以暂停、单步或继续，结果会随本次运行返回。"
   onExit={p.onExit}/>;
  case 'history':return <GuideOverlay target="[data-guide=history]" step="4 / 5 · 查看输出" title="打开「记录与产物」"
   body={reason||'本次运行已结束。打开右侧工作台，核对本次计算的实际结果。'}
   actions={action('查看记录与产物',p.onHistory)} onExit={p.onExit}/>;
  case 'record':return <GuideOverlay target={'[data-guide-record="'+CSS.escape(id||'')+'"]'} step="5 / 5 · 核对本次记录"
   title="展开这次运行" body="点击高亮的记录，查看这次的目标、初始字段、每次调用和计算结果。"
   actions={action('定位本次记录',p.onHistory)} onExit={p.onExit}/>;
  case 'done':return <GuideOverlay target={'[data-guide-record="'+CSS.escape(id||'')+'"]'} step="新手引导已完成"
   title="你已核对本次运行" body={reason||'本次运行的实际输出和调用步骤保存在这条记录里。'} onExit={p.onExit} exitLabel="完成引导"/>;
  case 'error':return <GuideOverlay target="[data-guide=playback]" step="本次引导" title="本次演示尚未完成"
   body={reason||'可以查看当前运行，或返回输入框调整目标。'} actions={action('返回修改目标',p.onRetry)} onExit={p.onExit}/>;
 }
}
