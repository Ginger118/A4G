const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const gallery = 'http://127.0.0.1:53514';
const production = 'http://127.0.0.1:53513';
const entries = require('./assets.json');
const output = path.resolve(__dirname, '../../a4g_unified/.runtime/asset-gallery');

async function signIn(browser) {
  const context = await browser.newContext({viewport:{width:1400,height:820},reducedMotion:'reduce'});
  const page = await context.newPage();
  await page.goto(production);
  await page.getByRole('button',{name:/进入工作台/}).first().click();
  await page.getByRole('button',{name:'演示账号登录',exact:true}).click();
  await page.getByRole('button',{name:'登录',exact:true}).click();
  const guide=page.getByRole('button',{name:'跳过引导',exact:true});
  await page.addLocatorHandler(guide,()=>guide.click());
  await page.getByRole('button',{name:'三维浪潮',exact:true}).click();
  await page.frameLocator('iframe.radar-frame').locator('#map-instance').waitFor();
  return page.context();
}

async function checkPage(context,item) {
  const page=await context.newPage();
  const errors=[];
  let http;
  page.on('pageerror',error=>errors.push(error.message.slice(0,110)));
  page.on('dialog',dialog=>dialog.dismiss());
  const url=new URL(item.url,gallery).href;
  try {
    const response=await page.goto(url,{waitUntil:'load',timeout:17000});
    http=response.status();
    assert(response.ok(),'HTTP '+http);
    if(url.includes('?view=unified'))await page.locator('iframe.radar-frame').waitFor({timeout:8000});
    const guide=page.getByRole('button',{name:'跳过引导',exact:true});
    await guide.waitFor({timeout:1000}).catch(()=>{});
    if(await guide.isVisible())await guide.click();
    if(url.includes('?view=unified')&&!url.includes('model=actions')){
      const frame=page.frameLocator('iframe.radar-frame');
      await frame.locator(url.includes('model=stack')?'#topology':'#map-instance').waitFor({timeout:8000});
    }
    if(item.id==='excel-values'){
      const values=page.getByRole('button',{name:'节点原值',exact:true});
      if(await values.isVisible())await values.click();
    }
    await page.waitForTimeout(450);
    const content=await page.locator('body').innerText({timeout:4000});
    assert(content.trim().length>3,'页面缺少可辨识文字');
    if(url.includes('?view=')&&await page.getByRole('button',{name:'进入工作台',exact:true}).count())throw Error('进入了登录门面');
    await page.screenshot({path:path.join(output,item.id+'.jpg'),quality:76,timeout:9000});
    return {id:item.id,http,screenshot:true,errors};
  } catch(error) {
    return {id:item.id,http,screenshot:false,error:error.message.split('\n')[0],errors};
  } finally {
    await page.close();
  }
}

async function main() {
  fs.mkdirSync(output,{recursive:true,mode:0o700});
  const browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
  try {
    const context=await signIn(browser);
    const page=await context.newPage();
    assert((await page.goto(gallery)).ok());
    await page.getByRole('heading',{name:'A4G 资产预览'}).waitFor();
    await page.getByText(entries.length+' 项',{exact:true}).waitFor();
    await page.getByRole('searchbox').fill('白色三维');
    await page.getByText('1 项',{exact:true}).waitFor();
    await page.getByRole('checkbox').check();
    await page.getByText('提取下一轮提示词').click();
    assert((await page.getByRole('textbox',{name:'提示词草稿'}).inputValue()).includes('白色三维浪潮'));
    await page.close();
    assert.equal((await context.request.get(gallery+'/assets.json')).status(),200);
    assert.equal((await context.request.get(gallery+'/a4g_unified/data/private/sections.sqlite3')).status(),404);
    const pending=entries.filter(item=>item.url);
    const results=[];
    async function worker() {
      while(pending.length)results.push(await checkPage(context,pending.shift()));
    }
    await Promise.all(Array.from({length:5},worker));
    results.sort((a,b)=>a.id.localeCompare(b.id));
    fs.writeFileSync(path.join(output,'verification.json'),JSON.stringify({total:entries.length,results},null,2));
    console.log(JSON.stringify({total:entries.length,screenshots:results.filter(x=>x.screenshot).length,
      issues:results.filter(x=>!x.screenshot||x.errors.length).map(x=>[x.id,x.error||x.errors])}));
  } finally {
    await browser.close();
  }
}

main().catch(error=>{console.error(error);process.exitCode=1});
