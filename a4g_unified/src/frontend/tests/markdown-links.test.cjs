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
