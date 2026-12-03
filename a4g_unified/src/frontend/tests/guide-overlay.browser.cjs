// Default: node --test tests/guide-overlay.browser.cjs
// Browser: A4G_GUIDE_BROWSER=1 node --test tests/guide-overlay.browser.cjs
// Playwright must be available on NODE_PATH or installed locally. Set CHROME_EXECUTABLE
// to use an installed Chromium browser. In PowerShell use $env:A4G_GUIDE_BROWSER="1".
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join, resolve, sep} = require('node:path');
const {test} = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

function geometry() {
  const path=join(__dirname,'../src/components/GuideOverlay.tsx');
  const compiled=ts.transpileModule(readFileSync(path,'utf8'), {compilerOptions:{
    module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022,
  }}).outputText;
  const ctx=vm.createContext({exports:{},require:()=>({})});
  vm.runInContext(compiled,ctx,{filename:path});
  return ctx.exports.placeGuide;
}
const place=geometry();
const rect=(left,top,right,bottom)=>({left,top,right,bottom});
const mobile=rect(0,0,360,560);

for (const [description, screen, anchor, natural] of [
  ['below a top control',mobile,rect(220,12,336,65),160],
  ['above the composer',mobile,rect(15,485,344,540),160],
  ['beside a tall pane',rect(0,0,950,500),rect(0,20,420,490),210],
  ['with the keyboard open and a panned visual viewport',rect(7,130,365,450),rect(20,350,310,420),190],
  ['scrollable above or below a large region',mobile,rect(15,105,350,425),210],
]) test('position stays visible and leaves the real control clickable '+description,()=>{
  const card=place(screen,anchor,natural);
  const right=card.left+card.width,bottom=card.top+Math.min(card.maxHeight,natural);
  assert.ok(card.left>=screen.left && card.top>=screen.top && right<=screen.right && bottom<=screen.bottom);
  assert.ok(right<=anchor.left || card.left>=anchor.right || bottom<=anchor.top || card.top>=anchor.bottom);
});

test('a missing target still leaves a dismissible card inside the available viewport',()=>{
  const screen=rect(15,97,255,320);
  const card=place(screen,null,400);
  assert.ok(card.left>=screen.left && card.top>=screen.top);
  assert.ok(card.left+card.width<=screen.right && card.top+card.maxHeight<=screen.bottom);
});

async function fixture(page) {
  const {build} = await import('vite');
  const root = resolve(__dirname, '..');
  const entry = join(root,'src','guide-test-entry.jsx').split(sep).join('/');
  const sample = `
    import React, {useState} from 'react';
    import {createRoot} from 'react-dom/client';
    import Guide from './components/GuideOverlay';
    import Kes from './components/KesConfirmation';
    function App(){
      const [mode,setMode] = useState('welcome');
      const [kes,setKes] = useState(false);
      window.fixture = {setMode, openKes:()=>{setMode('kes');setKes(true)}};
      const target = mode==='kes' ? '.kes-confirmation footer .primary' :
        mode==='missing' ? '#absent' : '[data-anchor]';
      return <>
        <main>
          <button hidden data-anchor>隐藏控件</button>
          <div id="scroll" style={{position:'absolute',left:20,top:100,width:180,height:180,overflow:'auto'}}>
            <div style={{height:400,paddingTop:84,boxSizing:'border-box'}}>
              <button data-anchor aria-describedby="original" onClick={()=>window.targetHits++}>实际目标</button>
            </div>
          </div>
        </main>
        {kes && <Kes proposal={{text:'计算空间聚合',target:'space',axis:null,op:null,threshold:null,issue:null}}
          onCancel={()=>{window.cancelled++;setKes(false);setMode('main')}}
          onConfirm={()=>{window.confirmed++;setKes(false);setMode('main')}}/>}
        {mode!=='off' && <Guide modal={mode==='welcome'} target={target} step="步骤"
          title={mode==='welcome'?'欢迎使用':'点击目标'} body="按提示操作。"
          actions={mode==='welcome'?<button onClick={()=>setMode('main')}>开始引导</button>:undefined}
          onExit={()=>setMode('off')}/>}
      </>;
    }
    window.targetHits=0;window.cancelled=0;window.confirmed=0;
    createRoot(document.getElementById('root')).render(<App/>);`;
  const built = await build({root,configFile:false,logLevel:'error',define:{'process.env.NODE_ENV':'"production"'},
    plugins:[{name:'guide-test-fixture',resolveId(id){if(id===entry)return entry;},
      load(id){if(id===entry)return sample;}}],
    build:{write:false,lib:{entry,formats:['iife'],name:'GuideFixture'},minify:false}});
  await page.setContent('<!doctype html><html><body><div id="root"></div></body></html>');
  for(const output of (Array.isArray(built)?built[0]:built).output){
    if(output.type==='chunk')await page.addScriptTag({content:output.code});
    else if(output.fileName.endsWith('.css'))await page.addStyleTag({content:output.source});
  }
}

test('the offline guide and KES fixture bundles both script and styles',async()=>{
  const assets=[];
  await fixture({setContent(){},addScriptTag({content}){assets.push(content);},addStyleTag({content}){assets.push(content);}});
  assert.ok(assets.some(content=>content.includes('确认并开始')));
  assert.ok(assets.some(content=>content.includes('.a4g-guide-ring') && content.includes('@keyframes')));
});

test('welcome, live targets and the native KES modal remain usable with the guide open',
  {skip:process.env.A4G_GUIDE_BROWSER!=='1' && 'Set A4G_GUIDE_BROWSER=1 for the real browser test'},async t=>{
  const {chromium} = require('playwright');
  const browser = await chromium.launch({executablePath:process.env.CHROME_EXECUTABLE, chromiumSandbox:true,
    args:['--disable-background-networking']});
  t.after(()=>browser.close());
  const page = await browser.newPage({viewport:{width:900,height:660}});
  page.setDefaultTimeout(3500);
  await fixture(page);
  const panel = page.locator('.a4g-guide-panel');
  const target = page.getByRole('button',{name:'实际目标'});
  await page.getByRole('button',{name:'跳过引导'}).waitFor();
  assert.equal(await page.evaluate(()=>document.querySelector('.a4g-guide-welcome:modal').contains(document.activeElement)),true);
  await page.keyboard.press('Escape');
  await page.waitForFunction(()=>!document.querySelector('.a4g-guide-welcome'));
  await page.evaluate(()=>window.fixture.setMode('welcome'));
  await page.getByRole('button',{name:'开始引导'}).click();
  await page.waitForFunction(()=>document.querySelector('.a4g-guide-panel')?.dataset.anchored==='true');
  assert.match(await target.getAttribute('aria-describedby'),/^original\s/);
  await target.click();
  assert.equal(await page.evaluate(()=>window.targetHits),1);
  await page.locator('#scroll').evaluate(el=>{el.scrollTop=220});
  await page.waitForFunction(()=>document.querySelector('.a4g-guide-panel')?.dataset.anchored==='false');
  assert.equal(await page.locator('.a4g-guide-ring').count(),0);
  await page.locator('#scroll').evaluate(el=>{el.scrollTop=0});
  await page.waitForFunction(()=>document.querySelector('.a4g-guide-ring'));
  await page.setViewportSize({width:360,height:540});
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.waitForFunction(()=>{
    const card=document.querySelector('.a4g-guide-panel').getBoundingClientRect();
    const btn=document.querySelector('button[data-anchor]:not([hidden])').getBoundingClientRect();
    return card.left>=0 && card.right<=innerWidth && card.top>=0 && card.bottom<=innerHeight &&
      (card.bottom<=btn.top || card.top>=btn.bottom || card.right<=btn.left || card.left>=btn.right);
  });
  assert.equal(await page.locator('.a4g-guide-ring').evaluate(el=>getComputedStyle(el).animationName),'none');
  await page.evaluate(()=>window.fixture.openKes());
  const confirm = page.getByRole('button',{name:'确认并开始'});
  await page.waitForFunction(()=>document.querySelector('.kes-confirmation:modal .a4g-guide-panel[data-anchored="true"]'));
  await confirm.click();
  assert.equal(await page.evaluate(()=>window.confirmed),1);
  await page.evaluate(()=>window.fixture.openKes());
  await page.waitForFunction(()=>document.querySelector('.kes-confirmation:modal .a4g-guide-panel'));
  await page.getByRole('button',{name:'退出引导'}).focus();
  await page.keyboard.press('Escape');
  await page.waitForFunction(()=>!document.querySelector('.a4g-guide-panel') &&
    document.querySelector('.kes-confirmation:modal') && window.cancelled===0);
  await page.getByRole('button',{name:'确认并开始'}).focus();
  await page.keyboard.press('Escape');
  await page.waitForFunction(()=>window.cancelled===1);
  await page.evaluate(()=>window.fixture.setMode('missing'));
  await page.waitForFunction(()=>document.querySelector('.a4g-guide-panel')?.dataset.anchored==='false');
  await panel.getByRole('button',{name:'退出引导'}).click();
  assert.equal(await target.getAttribute('aria-describedby'),'original');
});
