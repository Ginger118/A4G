export type KesTarget='space'|'time'|'spacetime'|'all';
export type KesAxis='平均限值比'|'最大限值比'|'越限占比';
export type KesOp='gte'|'lte'|'gt'|'lt'|'eq';

export type KesProposal={
 text:string;
 target:KesTarget|null;
 axis:KesAxis|null;
 op:KesOp|null;
 threshold:number|null;
 issue:string|null;
};
export type ConfirmedKesGoal={
 text:string;
 target:KesTarget;
 axis:KesAxis;
 op:KesOp;
 threshold:number|null;
};

export const targetLabels:Record<KesTarget,string>={space:'空间聚合',time:'时间聚合',spacetime:'时空聚合',all:'全部三个聚合'};
export const axisLabels:KesAxis[]=['平均限值比','最大限值比','越限占比'];
export const opLabels:Record<KesOp,string>={gte:'≥ 至少',lte:'≤ 至多',gt:'> 大于',lt:'< 小于',eq:'= 等于'};
const aliases:Record<KesAxis,RegExp>={
 '平均限值比':/(?:平均(?:有功)?(?:限值|极限)比(?:值)?|(?:有功)?限值比(?:值)?(?:的)?(?:平均值|均值)|平均值|均值)/g,
 '最大限值比':/(?:最大(?:有功)?(?:限值|极限)比(?:值)?|(?:有功)?限值比(?:值)?(?:的)?(?:最大值|峰值)|最大值|峰值)/g,
 '越限占比':/(?:越限|超限)(?:样本)?(?:的)?(?:占比|比例|率)/g,
};
const comparatorPattern=/大于等于|小于等于|不大于|不小于|不低于|不高于|不超过|不少于|不多于|不能超过|至少|至多|最多|以上|以下|以内|及以上|及以下|控制在|保持在|升(?:高)?[到至]|提高[到至]|提升[到至]|增加[到至]|增长[到至]|降(?:低)?[到至]|下调[到至]|减少[到至]|减小[到至]|压(?:低)?[到至]|达到|超过|高于|大于|小于|低于|等于|设为|调整[到至]|>=|<=|==|≥|≤|>|<|=/g;
function comparator(term:string):KesOp|null{
 if(term==='控制在'||term==='保持在')return null;
 if(/^(?:小于等于|不大于|不高于|不超过|不能超过|不多于|至多|最多|及以下|以下|以内|降|下调|减少|减小|压|<=|≤)/.test(term))return 'lte';
 if(/^(?:大于等于|不小于|不低于|不少于|至少|及以上|以上|升|提高|提升|增加|增长|达到|>=|≥)/.test(term))return 'gte';
 if(/^(?:小于|低于|<)$/.test(term))return 'lt';
 if(/^(?:大于|高于|超过|>)$/.test(term))return 'gt';
 return 'eq';
}
// Only the local fixture's aggregate scopes, axes and absolute percentages are executable.
export function parseKesGoal(text:string):KesProposal|null{
 const input=text.normalize('NFKC').replace(/\s+/g,'').replace(/百分之([+-]?(?:\d+(?:\.\d+)?|\.\d+))/g,'$1%').toLowerCase();
 if(!input||/^(?:(?:请|帮我)?(?:先)?(?:不要|别|取消|暂停|停止|先别)|别再)/.test(input))return null;
 if(/解释|是什么意思|是什么|怎么(?:读|理解|计算)|如何(?:理解|计算)|为什么|区别|原理|如何使用|怎么用|如何用/.test(input))return null;
 const namedPlanner=input.includes('kes');
 const explicitDemo=/^(?:请|帮我)?(?:开始|启动|运行|播放|展示)(?:全部|本地|时间|空间|时空|聚合|指标|雷达图?)*演示[。！!]*$/.test(input)||/^(?:start|run)(?:local)?demo[.!]*$/.test(input);
 if(!namedPlanner&&!explicitDemo){
  // Document/field lookups and requests for reports keep their existing workflow.
  if(/图表|报告|pdf|csv|字段定义|指标定义|知识库|字段字典|原文|引用来源/.test(input))return null;
  const hasScope=/聚合|雷达|时间指标|空间指标|时空指标|全部指标|所有指标/.test(input);
  const hasDomain=/bos|聚合|雷达|指标|限值比|越限占比|电网|母线|电流|电压|功率|线路|断面/.test(input);
  const hasCondition=/降低|提高|提升|达到|减少|[升降][至到]|控制在|保持在|设为|[以之][上下内]|降幅|增加|压[至到]|不超过|不高于|不低于|至少|至多|小于|大于|等于|低于|高于|[≥≤<>=]|(?:目标|判断|判定).*%/.test(input);
  const scopeAction=/目标|规划|计算|验证|判断|判定|查询|查验|开始|启动|运行|演示|优化/.test(input);
  if(!(hasScope&&scopeAction)&&!(hasDomain&&hasCondition))return null;
 }

 const result:KesProposal={text,target:null,axis:null,op:null,threshold:null,issue:null};
 const fail=(issue:string)=>({...result,issue});
 if(/不(?:是|要|需|必)|不要|除外|除了|改为|而是|并非|不等于|≠|!=|或(?:者)?|任(?:一|意)|任选|分别/.test(input))return fail('这句话包含排除、选择或多个目标。请给出一个聚合范围、一个指标轴和一个条件。');
 if(/真实|生产|远程|当前项目|全网|给定项目|指定项目|项目看板|[零一二三四五六七八九十\d]+号线|线路\s*[a-z]?\d|\bl\d{2}\b/i.test(input))return fail('此处支持固定本地算例。指定项目、线路、断面或真实读数需要对应的数据与动作。');
 if(/百分[点點]|相对|增幅|降幅|比原来|比当前|翻倍|(?:提升|升高|提高|增加|增长|降低|下降|上调|下调|减少|减小)(?:了)?(?:百分之|[+\-]?\d)/.test(input))return fail('当前可以判断绝对目标。请把“变化多少”改为“提高到 60%”或“降到 20%”这样的最终数值。');
 if(/兆瓦|千瓦|安培|伏特|兆伏安|mw|mvar|kv|kwh|mva|毫秒|小时|分钟/.test(input))return fail('当前三个雷达轴使用百分比。请使用一个受支持的指标轴与百分比条件。');

 let rest=input.replace(/(?:三维)?状态空间|统合编排/g,'');
 const scopes=new Set<KesTarget>();
 rest=rest.replace(/时空|空间|时间|全部(?:三个|三类|三项)?(?:聚合|指标)|所有(?:聚合|指标)/g,word=>{
  scopes.add(word==='时空'?'spacetime':word==='空间'?'space':word==='时间'?'time':'all');return '';
 });
 if(scopes.size>1)return fail('一句话中出现了多个范围。请选一个聚合范围，或明确要求全部三个聚合。');
 result.target=[...scopes][0]??(explicitDemo?'all':null);

 const axes=new Set<KesAxis>();
 for(const axis of axisLabels){
  rest=rest.replace(aliases[axis],()=>{axes.add(axis);return ''});
 }
 if(axes.size>1)return fail('一次只能判定一个指标轴，请分别提交。');
 result.axis=[...axes][0]??null;

 const values:number[]=[];
 rest=rest.replace(/([+\-]?(?:\d+(?:\.\d+)?|\.\d+))%/g,(_,n:string)=>{values.push(Number(n));return ''});
 if(values.length>1)return fail('当前只接受一个最终百分比。起始值由本地样本计算，请只写目标值。');
 if(values.length){
  result.threshold=values[0];
  if(result.threshold<0||result.threshold>150)return fail('本地目标百分比的范围为 0% 到 150%。');
 }
 if(/\d|百分之|%/.test(rest))return fail('请用数字和百分号写明一个最终目标，例如 60%。');
 const ops=new Set<KesOp>();
 let hasComparison=false;
 rest=rest.replace(comparatorPattern,term=>{
  hasComparison=true;const op=comparator(term);if(op)ops.add(op);return '';
 });
 if(ops.size>1)return fail('出现了相互冲突的比较方向，请保留一个条件。');
 result.op=[...ops][0]??null;
 if(result.threshold===null&&(hasComparison||/提升|提高|降低|下降|减少|调节|增加/.test(rest)))return fail('请写出最终的百分比和比较方向，例如“越限占比不超过 30%”。');

 // Keep arbitrary engineering axes and qualifiers out of the built-in three-axis planner.
 const unparsed=rest.replace(/开始|启动|运行|播放|展示|演示|验证|校验|检查|查验|计算|查询|查看|判断|判定|规划|选用|采用|使用|通过|利用|完成|实现|目标|条件|业务|当前|现在|数值|比值|本地|算例|状态空间|雷达图?|聚合|模型|各个|所有|指标轴|指标|维度|这一|这个|帮我|请把|请将|我希望|我想要?|给我|帮忙|一下|试一下|执行|kes|bos|local|start|run|demo|全部|提升|优化|能否|是否|看看|问题|一个|某个|从|把|将|请|让|对|用|其|的|中|为|值|轴|到|至|[“”‘’"'（）()、,，。.;；:：!?！？]/g,'');
 if(unparsed)return fail('该目标含有本地算例尚未支持的字段或条件。支持空间、时间、时空聚合的平均限值比、最大限值比和越限占比。');
 return result;
}
