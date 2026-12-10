import cues from '../../../../data/composer-intent.json';
import {parseKesGoal} from './kes-goal';

type Mode='chat'|'upstream'|'unified';
const modeNames:Record<string,Mode>={聊天:'chat',资料检索:'upstream',资料问答:'upstream',工作:'unified'};
const sourceRequest=/(?:根据|依据|参照|按照|参考|对照|结合|查询|检索|搜索|查一下|只用).{0,24}(?:资料|文档|附件|规范|手册|论文|知识库|原文)|(?:资料|文档|附件|论文|规范|报告|手册)(?:里|中|第.{0,3}页|怎么写|是怎么|写了|提到|规定)|(?:从|在).{0,9}(?:文档|资料|附件|知识库)|(?:引用|找出|查找|标出|摘录).{0,12}(?:原文|出处|来源|条款|片段)|原文|知识库|刚才那份|这份(?:资料|文档|附件|论文)|(?:according to|based on) (?:the |this )?(?:file|document|attachment)/;
const publicSearch=/(?:联网|上网|网上|网页|互联网上|公开网站).{0,10}(?:搜|查|核实|核查|检索|找)|(?:查|搜|找).{0,12}(?:网页|公开消息|公开新闻|公开资料)|search (?:the )?web/;
const explanation=/^(?:解释|科普|聊聊|谈谈|讲讲|讲个|讲一个|什么是|什么叫|为什么|为啥|怎么理解|如何理解|怎样理解|如何|怎样|怎么)|(?:是什么|是什么意思|有什么区别|有何区别|有什么用|的原理|怎么理解|如何理解)[呢吗啊?？。！!\s]*$/;
const social=/^(?:你好(?:呀|啊)?|您好|早上好|下午好|晚上好|谢谢(?:你)?|辛苦了|hi|hello|thanks)[啊呀!！。,.，\s]*$/;
const workflow=/(?:生成|导出|出具|制作|绘制|画出|创建|输出|写一份).{0,14}(?:报告|图表|曲线|pdf)|(?:开始|运行|启动|执行|播放).{0,12}(?:演示|编排|业务|任务|仿真|潮流计算|kes)|(?:分析|统计|检查|校验|计算|筛选|评估).{0,16}(?:线路|断面|csv|越限|负载率)|(?:查询|读取|录入|更新).{0,12}(?:bos|设备状态)|(?:生成|开始|执行).{0,6}指令规划|(?:generate|export) (?:a |the )?(?:report|chart|pdf)/;
const continuation=/^(?:(?:那|那么)[，,\s]*)?(?:它|其中|上一个|上一轮|刚才的|上面的|前面那个|接着|继续|然后呢|再说说|还有呢|再举个例子)|^(?:为什么呢|还有吗|再详细点|再详细一点)[?？。！!\s]*$/;

const patterns=Object.fromEntries(Object.entries(cues).map(([k,v])=>[k,new RegExp(v,k==='neg'?'gi':'i')]));
export function actionMode(text:string):Mode|null {
 const positive=text.normalize('NFKC').split(/(?:正文|原文|内容)\s*[:：]/,1)[0].replace(patterns.neg,'');
 const clauses=positive.split(/[，,。；;！!\n]|(?:而是|但请|然后请)/).filter(s=>!patterns.concept.test(s));
 const q=clauses.join('，');
 if(patterns.document.test(q)||patterns.drive.test(q)||/\$[a-z0-9][a-z0-9-]*/i.test(q))return 'unified';
 if(patterns.database.test(q))return 'upstream';
 return null;
}
export function predictDraft(text:string,hasDocument=false,hasDataset=false,previous:Mode='chat'){
 const mode=inferMode(text,hasDocument,hasDataset,previous),q=text.trim();
 if(!q || /^(?:请|请问|帮我|帮我查|给我|我想|把|根据|查询?|生成|导出|保存到?)$/.test(q))
    return {mode,confidence:'pending',reason:'继续输入后判断'};
 if(mode==='upstream')return {mode,confidence:'likely',reason:actionMode(q)==='upstream'?'查询后端记录':'查找资料依据'};
 if(mode==='unified')return {mode,confidence:'likely',reason:'执行操作或生成文件'};
 return {mode,confidence:explanation.test(q)||social.test(q)?'likely':'tentative',reason:explanation.test(q)||social.test(q)?'交流或解释概念':'暂按普通对话'};
}

/** Decide each new turn independently. Only an unresolved follow-up borrows the prior route. */
export function inferMode(text:string, hasDocument=false, hasDataset=false, previous:Mode='chat'):Mode{
 const normalized=text.normalize('NFKC').trim().toLowerCase();
 // A user can abandon a topic without detaching older files from the conversation.
 const q=normalized.replace(/^.*(?:换个话题|换一个话题|先不(?:用|看|查)(?:这些|这份)?(?:资料|文档|附件))[，,。:：\s]*/,'')
  .replace(/^(?:请问|麻烦你|请|帮我|给我)\s*/,'');
 const switchTo=q.match(/^(?:(?:切换(?:到|成|为)?|换到|改用|进入|转到|用)\s*(聊天|资料检索|资料问答|工作)(?:模式)?(?=[，,：:\s]|回答|$)|(聊天|资料检索|资料问答|工作)模式(?=[，,：:\s]|$))/);
 if(switchTo)return modeNames[switchTo[1]||switchTo[2]];
 const topic=q.replace(patterns.neg,'').replace(/^(?:继续|接着)[，,。:\s]*/,'');
 if(/^(?:什么是(?:知识库|资料检索|原文引用)|(?:知识库|资料检索|原文引用)(?:是什么|是什么意思))[?？。!！\s]*$/.test(topic))return 'chat';
 const action=actionMode(topic);if(action)return action;
 // Explicitly searching public material belongs to web chat. Keep document-scoped questions with their files.
 if(sourceRequest.test(topic)){
  const publicLookup = /^(?:请|帮我|麻烦|再|先|在|去|到|用)*(?:联网|上网|网上|公开网[页站]|互联网上?).{0,10}(?:搜|查|核实|核查|检索|找)|(?:查|搜|找).{0,4}公开(?:网页|资料|新闻)/.test(topic);
  if(!publicLookup || /附件|知识库|本地文档|所选文件|这份(?:资料|文档|论文)/.test(topic))return 'upstream';
  return 'chat';
 }
 if(/^(?:它|其中|该(?:条|项|段)|这个(?:结果|数值)|这(?:个|一)?(?:规定|条款)).{0,20}(?:是什么意思|是什么|是多少|怎么算|为什么)[?？。!！\s]*$/.test(q))return previous;
 if(publicSearch.test(topic)||explanation.test(topic)||social.test(topic))return 'chat';
 if(workflow.test(topic))return 'unified';
 if(/(?:规划|目标|达到|聚合|至少|至多|控制在|提高到|降低到|不超过|(?:限值比|占比).{0,20}(?:%|百分之)|运行|用\s*kes|run\s*demo)/.test(topic)&&parseKesGoal(topic))return 'unified';
 if(hasDataset&&/分析|检查|报告|计算|画图|统计|汇总/.test(topic))return 'unified';
 if(/^(?:再查一次|再查一遍|更新后呢|现在呢)[?？。!！\s]*$/.test(q))return previous==='chat'?'chat':'upstream';
 if(continuation.test(q))return previous;
 if(hasDocument&&/概括|总结|摘录|提炼|主要观点|主要内容|出处|条款|作者|在哪一页|(?:限值|比例|额度|上限|阈值|金额|编号|期限|要求|条件|单位)(?:是|有)?(?:多少|什么|哪些)|(?:本合同|本规范|本项目|示例线路|单位制度)/.test(topic))return 'upstream';
 return 'chat';
}
