const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),ts=require('typescript');

function load(name){
 const filename=path.join(__dirname,'../src/components',name+'.ts');
 const output=ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const exports={};
 new Function('exports','require',output)(exports,id=>load(id.slice(2)));
 return exports;
}
const {inferMode}=load('rag-intent');
const cases=[
 ['你好','chat'],['解释线路负载比','chat'],['潮流计算是什么？','chat'],['聊聊电网','chat'],['KES 是什么意思','chat'],
 ['根据附件说明回答','upstream'],['给我引用规范原文','upstream'],['查知识库中的限值','upstream'],['刚才那份还有哪些要求','upstream'],['概括主要观点','upstream',true],
 ['检查当前线路的越限','unified'],['根据这个 CSV 生成 PDF','unified'],['用 KES 让空间聚合达到 60%','unified'],['开始时间演示','unified'],['帮我画图','unified',false,true],
 ['什么是线路越限','chat'],['根据规范解释如何生成报告','upstream'],['这份报告是什么意思','chat'],
 ['换个话题，给我讲个笑话','chat',true,true,'upstream'],['继续，帮我联网查最近的公开消息','chat',true,false,'upstream'],
 ['请查一下这周的公开新闻','chat',true,true,'unified'],['资料里介绍的联网搜索是什么？','upstream',true,false,'chat'],
 ['继续，检查当前线路越限','unified',true,false,'upstream'],['继续根据附件说明原因','upstream',true,false,'unified'],
 ['继续聊聊为什么要检查单位','chat',true,true,'unified'],['接着呢？','unified',false,false,'unified'],
 ['那么它里面还规定了什么？','upstream',true,false,'upstream'],['切换为聊天模式：根据附件…','chat',true,false,'upstream'],
 ['改用工作模式，画图','unified',false,false,'chat'],['资料检索模式：查定义','upstream',false,false,'chat'],
 ['什么是知识库？','chat',true,false,'upstream'],['文档里的知识库是什么','upstream',true,false,'chat'],
 ['如何分析线路越限？','chat',true,true,'unified'],['运行潮流计算','unified'],['报销比例是多少？','upstream',true],
 ['这个结果是什么意思？','upstream',true,false,'upstream'],
 ['请把空间聚合平均限值比提高到 60%','unified',false,false,'chat'],['你好','chat',true,true,'upstream']
];
for(const [input,expected,docs,table,prior] of cases)test(expected+' · '+input,()=>assert.equal(inferMode(input,docs,table,prior),expected));

test('the conversation shown in the workbench routes every turn independently',()=>{
 const fixture=JSON.parse(fs.readFileSync(path.join(__dirname,'../../../data/evaluation/conversation_routes.json'),'utf8'));
 const publicKinds={chat:'chat',retrieval:'upstream',work:'unified'};
 for(const attached of [false,true]){
  let previous='chat';
  for(const turn of fixture){
   const actual=inferMode(turn.question,attached,false,previous);
   assert.equal(actual,publicKinds[turn.kind],turn.question);previous=actual;
  }
 }
});
