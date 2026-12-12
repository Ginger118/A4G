const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const ts=require('typescript');
const {renderToStaticMarkup}=require('react-dom/server');
const file=path.join(__dirname,'../src/components/InlineMarkdown.tsx');
const js=ts.transpileModule(readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
const moduleContext={exports:{},require,URL};
vm.runInNewContext(js,moduleContext);
const render=text=>renderToStaticMarkup(moduleContext.exports.inlineMarkdown(text));

test('web citations survive final text replay, including URLs with parentheses',()=>{
 const html=render('结论 **[1]**。[1. 公开来源](https://example.org/wiki/AC_(power))');
 assert.match(html,/<strong>\[1\]<\/strong>/);
 assert.match(html,/href="https:\/\/example\.org\/wiki\/AC_\(power\)"/);
 assert.match(html,/rel="noopener noreferrer"/);
});

test('code examples, unsupported protocols, and embedded HTML remain inert',()=>{
 for(const text of ['`[文档](https://example.org/x)`','[运行](javascript:alert(1))','[文档](file:///tmp/x)','<img src=x onerror=alert(1)>']){
  const html=render(text);
  assert.doesNotMatch(html,/<a |<img /);
 }
 assert.match(render('**[详细来源](https://example.org)**'),/<strong><a /);
});

const receiptFile=path.join(__dirname,'../src/components/WebSearchReceipt.tsx');
const receiptJs=ts.transpileModule(readFileSync(receiptFile,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
const receiptContext={exports:{},require,URL};
vm.runInNewContext(receiptJs,receiptContext);
const {WebSearchReceipt,WebResultItem,ProviderAttempts}=receiptContext.exports;

test('web status uses observed search steps and preserves the submitted query',()=>{
 const receipt=props=>renderToStaticMarkup(WebSearchReceipt({onOpen(){},...props}));
 assert.equal(receipt({status:'complete'}),'');
 assert.match(receipt({enabled:true,status:'complete'}),/本轮未发起网页搜索/);
 const html=receipt({status:'complete',steps:[{stage:'web_search',status:'running',query:'公开核查'},{stage:'web_search',status:'completed',title:'测试索引 · 0 条网页摘要'}]});
 assert.match(html,/0 条网页摘要/);
 assert.match(html,/公开核查/);
});

test('inspector preserves a candidate result as a link and excerpt without treating it as cited',()=>{
 const source={title:'公开说明',snippet:'尚待核实',url:'https://www.example.org/news',published:'2026-01-10'};
 const renderSource=s=>renderToStaticMarkup(WebResultItem({source:s,index:0}));
 const html=renderSource(source);
 assert.match(html,/公开说明/);
 assert.match(html,/尚待核实/);
 assert.match(html,/2026-01-10/);
 assert.match(html,/href="https:\/\/www.example.org\/news"/);
 const accountUrl = new URL('https://example.org');
 accountUrl.username = 'fixture-user';
 accountUrl.password = 'fixture-value';
 for (const url of ['javascript:alert(1)','data:text/html,unsafe',accountUrl.href]) {
   assert.doesNotMatch(renderSource({...source,url}),/<a /);
 }
});

test('provider attempts show safe diagnostics individually and suppress raw error text',()=>{
 const html=renderToStaticMarkup(ProviderAttempts({attempts:[
   {provider:'A',status:'unavailable',reason:'HTTP 429'},
   {provider:'B',status:'unavailable',reason:'网络连接失败'},
   {provider:'C',status:'unavailable',reason:'请求超时'},
   {provider:'D',status:'empty'},
   {provider:'E',status:'unavailable',reason:'sensitive URL'},
 ]}));
 for(const value of ['HTTP 429','网络连接失败','请求超时','没有匹配结果','服务不可用'])assert.match(html,new RegExp(value));
 assert.doesNotMatch(html,/sensitive URL/);
});
