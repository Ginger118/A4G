// Run against the installed December workbooks on the Mac.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');

async function main(){
  const port=process.env.A4G_DEMO_PORT;
  const browser=port?await chromium.connectOverCDP('http://127.0.0.1:'+port):
    await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
  try{
    const context=port?browser.contexts()[0]:await browser.newContext();
    const existing=port&&context.pages().find((p,i)=>i>0&&p.url().startsWith('http://127.0.0.1:53513/'));
    const page=existing||await context.newPage();
    await page.goto('http://127.0.0.1:53513/');
    const button=name=>page.getByRole('button',{name,exact:true});
    const frame=page.frameLocator('iframe.radar-frame');
    const enter=page.getByRole('button',{name:/进入工作台/}).first();
    await enter.or(button('演示账号登录')).or(button('三维浪潮')).first().waitFor();
    if(await enter.isVisible())await enter.click();
    await button('演示账号登录').or(button('三维浪潮')).first().waitFor();
    if(await button('演示账号登录').isVisible()){
      await button('演示账号登录').click();
      await button('登录').click();
    }
    const skip=button('跳过引导');
    await page.addLocatorHandler(skip,()=>skip.click());
    if(!await frame.locator('#device-instances').isVisible())await button('三维浪潮').click();
    await frame.locator('#device-instances').selectOption('model:syn');
    const branch=frame.locator('#device-branch');
    for(const [name,value] of [['syn1','100000'],['syn2','6060']]){
      await branch.getByRole('button',{name,exact:true}).click();
      await frame.locator('#device-branch:not([aria-busy])').waitFor();
      await branch.getByText('查看同名设备的 Excel 原值',{exact:true}).click();
      await branch.getByText('本机 SQLite · '+name+' 的 Excel 原值',{exact:true}).waitFor();
      const label=branch.locator('summary').filter({hasText:/六阶同步机 · 动态参数表.xlsx/});
      await label.click();
      const row=label.locator('..').getByRole('row').filter({hasText:/T_J/});
      assert.equal((await row.locator('td').innerText()).trim(),value);
      await row.scrollIntoViewIfNeeded();
      if(process.env.A4G_EVIDENCE_DIR){
        fs.mkdirSync(process.env.A4G_EVIDENCE_DIR,{recursive:true});
        await row.screenshot({path:path.join(process.env.A4G_EVIDENCE_DIR,name+'.png')});
      }
    }
    const response=await context.request.get('http://127.0.0.1:53513/api/bos/sections');
    assert.equal(response.headers()['x-a4g-section-storage'],'sqlite');
    const data=await response.json();
    assert.equal(data.tables.length,47);
    const study=await context.request.get('http://127.0.0.1:53513/api/bos/section-trials');
    assert.equal(study.status(),200);
    console.log('Passed: two workbook parameters in Chrome; SQL response with 47 sheets; same-batch strategy study.');
    if(port){await page.bringToFront();process.exit(0)}
  }finally{if(!port)await browser.close()}
}
main().catch(error=>{console.error(error);process.exit(1)});
