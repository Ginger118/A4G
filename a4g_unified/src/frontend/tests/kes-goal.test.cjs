const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const ts=require('typescript');
const {test}=require('node:test');

const source=readFileSync(resolve(__dirname,'../src/components/kes-goal.ts'),'utf8');
const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2023}});
const parser=import('data:text/javascript;base64,'+Buffer.from(compiled.outputText).toString('base64'));

test('操作目标保留原文、聚合范围、轴及绝对百分比',async()=>{
 const {parseKesGoal}=await parser;
 for(const [text,target,axis,op,threshold] of [
  ['用 KES 让 BOS 空间聚合的平均限值比达到 60%','space','平均限值比','gte',60],
  ['将时空聚合的越限占比控制在 20% 以下','spacetime','越限占比','lte',20],
  ['将时间聚合的最大限值比从当前值降至 105.5％','time','最大限值比','lte',105.5],
  ['判断状态空间的时间聚合平均限值比 < 50%','time','平均限值比','lt',50],
  ['请计算全部指标','all',null,null,null],
  ['把越限占比提升至 30%',null,'越限占比','gte',30],
  ['计算空间聚合','space',null,null,null],
  ['判断平均限值比为60%',null,'平均限值比',null,60],
  ['时空聚合平均限值比=93.4%','spacetime','平均限值比','eq',93.4],
  ['空间聚合最大限值比>110%','space','最大限值比','gt',110],
  ['开始时间演示','time',null,null,null],
 ])assert.deepEqual(parseKesGoal(text),{text,target,axis,op,threshold,issue:null});
});
test('未接入字段、相对变化和复合条件明确返回原因',async()=>{
 const {parseKesGoal}=await parser;
 for(const text of [
  '用 KES 让空间聚合的电价达到 60%','请把空间聚合的电流升到80%',
  '把时间聚合的平均限值比降低20%','让空间聚合的越限占比降低10个百分点',
  '让时间和空间聚合的平均限值比达到60%','将空间聚合从30%提高到60%',
  '用 KES 让平均限值比达到120MW','判断指定线路 L01 的空间指标是否达到80%',
  '用KES让真实项目的平均限值比达到 60%','把任意一个雷达轴提高至60%',
  '让空间聚合的平均限值比和最大限值比都达到95%','空间聚合的最大限值比不等于85%',
  '空间聚合的越限占比不超过','空间聚合的平均限值比达到-1%',
 ])assert.ok(parseKesGoal(text)?.issue,text);
});
test('普通聊天、知识解释和取消命令留在原交互',async()=>{
 const {parseKesGoal}=await parser;
 for(const text of ['你好','解释聚合平均限值比是什么意思','请不要启动KES','取消时间演示','把文段缩短到60%'])
  assert.equal(parseKesGoal(text),null,text);
});

test('既有报告、字段与指标检索继续使用原任务，仅执行性工程目标进入判定',async()=>{
 const {parseKesGoal}=await parser;
 for(const text of [
  '计算各线路有功限值比并生成图表和 PDF',
  '查询 BOS 字段 interplantACLine.Indicator.activePowerLimitRatio 的指标定义',
  '查询电网指标','计算线路指标','查找空间聚合的字段定义',
  '请列出超过限值的线路并生成报告',
 ])assert.equal(parseKesGoal(text),null,text);
 for(const text of ['希望 BOS 最大短路电流达到 60%','请将母线电压降至 10 kV'])
  assert.ok(parseKesGoal(text)?.issue,text);
});
