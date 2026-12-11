// The Mac browser checks use the public UI and the installed workbook batch.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const out=process.env.A4G_EVIDENCE_DIR||require('node:os').tmpdir();

async function main(){
  fs.mkdirSync(out,{recursive:true});
  const browser=await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
  try{
    const p=await browser.newPage({viewport:{width:1740,height:990},reducedMotion:'no-preference'});
    const errors=[];p.on('pageerror',e=>errors.push(e.message));p.setDefaultTimeout(12000);
    const button=name=>p.getByRole('button',{name,exact:true});
    await p.goto('http://127.0.0.1:53513/');
    await p.getByRole('button',{name:/进入工作台/}).first().click();
    await button('演示账号登录').click();await button('登录').click();
    const skip=button('跳过引导');await p.addLocatorHandler(skip,()=>skip.click());
    await button('三维浪潮').click();
    const frame=p.frameLocator('iframe.radar-frame'),shot=p.locator('iframe.radar-frame'),det=p.locator('[data-wave-details]');
    const panel=frame.locator('#map-instance');
    await panel.getByRole('button',{name:'syn1',exact:true}).waitFor();
    await panel.getByRole('button',{name:'syn2',exact:true}).click();
    await panel.locator('[aria-pressed=true]').filter({hasText:'syn2'}).waitFor();
    await frame.locator('#device-branch[aria-busy]').waitFor({state:'detached'});
    await panel.getByRole('button',{name:'＋ 创建同类实体'}).click();
    await panel.getByLabel('定位同类实体').waitFor();
    await panel.getByLabel('定位同类实体').selectOption('0');
    await shot.screenshot({path:path.join(out,'original-frame.png')});
    await panel.getByRole('button',{name:/组件与参数/}).click();
    const exported=frame.getByText('查看同名设备的 Excel 原值',{exact:true}).first();
    await exported.click();
    await frame.locator('#device-branch table.component-values tr').filter({hasText:'T_J'}).filter({hasText:'6060'}).first().waitFor({state:'attached'});
    await frame.getByRole('button',{name:/查看七层总览/}).click();
    await button('对话').click();
    await button('运行断面 KES').click();
    await p.locator('.side-msg.event').filter({hasText:/syn2.*待核/}).last().waitFor();
    const messages=await p.locator('.side-msg.event').allTextContents();
    assert(messages.some(s=>s.includes('时间聚合')&&s.includes('平均限值比')));
    assert(messages.some(s=>s.includes('空间聚合')&&s.includes('越限占比')));
    assert.deepEqual(errors,[]);
    console.log('Passed original root, sibling, instance and aggregate KES',messages.slice(-3));
  }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
