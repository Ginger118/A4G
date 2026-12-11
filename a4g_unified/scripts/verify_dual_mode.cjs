// Exercise the installed Mac workbench through its normal navigation.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require('playwright');

async function verify() {
  const base = 'http://127.0.0.1:53513';
  const out = process.env.A4G_EVIDENCE_DIR || path.resolve(__dirname, '../docs/dual-mode');
  fs.mkdirSync(out,{recursive:true});
  const browser = await chromium.launch({executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
  try {
    const p = await browser.newPage({viewport:{width:1720,height:980}, reducedMotion:'no-preference'});
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    p.setDefaultTimeout(12000);
    await p.goto(base);
    await p.getByRole('button',{name:/进入工作台/}).first().click();
    const button = name => p.getByRole('button',{name,exact:true});
    await button('演示账号登录').click();
    await button('登录').click();
    const skip = button('跳过引导');
    await p.addLocatorHandler(skip, () => skip.click());
    await button('三维浪潮').click();
    const f = p.frameLocator('iframe.radar-frame');
    const scene = p.locator('iframe.radar-frame');
    await f.locator('#device-instances').selectOption('model:syn');
    const branch = f.locator('#device-branch');
    const choices = await branch.getByRole('button',{name:/^syn\d+$/}).allTextContents();
    assert.deepEqual(choices,['syn1','syn2','syn6','syn8','syn9']);
    assert((await branch.textContent()).includes('2000'));
    await branch.getByRole('button',{name:'syn2',exact:true}).click();
    await p.waitForFunction(() => document.querySelector('iframe.radar-frame').contentDocument.querySelector('#device-branch').textContent.includes('121.2'));
    await f.locator('#device-branch:not([aria-busy="true"])').waitFor();
    await branch.getByRole('button',{name:/查看七层总览/}).click();
    await branch.waitFor({state:'hidden'});
    const labels=['最大限值比','平均限值比','越限占比'];
    for(const name of ['时间聚合','空间聚合']){
      if(!await f.locator('#search').isVisible())await f.locator('.left .handle').click();
      await f.locator('#search').fill(name);
      await f.locator('#directory').getByRole('button',{name,exact:true}).click();
      for(const label of labels) await f.locator('.axis').filter({hasText:label}).first().waitFor();
      await p.waitForFunction(() => {
        const doc=document.querySelector('iframe.radar-frame').contentDocument;
        const axes=[...doc.querySelectorAll('.axis')];
        return axes.length===3 && axes.every(el=>Number(el.style.opacity)>.98);
      });
    }
    await scene.screenshot({path:path.join(out,'radar.png')});
    await f.locator('#known-count').evaluate(counter=>{
      window.arrivalSamples=[];
      const start=performance.now();
      function capture(){
        const flights=[...document.querySelectorAll('.known-field-flight')];
        const visible=new Set([...document.querySelector('#known-list').children].map(x=>x.dataset.fieldKey));
        window.arrivalSamples.push({count:visible.size,flying:flights.length,early:flights.some(el=>visible.has(el.dataset.fieldKey))});
        if(performance.now()-start<35000)requestAnimationFrame(capture);
      }
      requestAnimationFrame(capture);
    });
    await f.getByRole('button',{name:'演示 K 飞点'}).click();
    await f.locator('.known-field-flight').first().waitFor({state:'attached',timeout:20000});
    await scene.screenshot({path:path.join(out,'arrival.png')});
    await f.locator('#known-count').filter({hasText:'K = 20'}).waitFor({timeout:60000});
    await p.waitForFunction(() => document.querySelector('iframe.radar-frame').contentWindow.arrivalSamples.some(s=>s.count===20));
    const samples=await f.locator('#known-count').evaluate(()=>window.arrivalSamples);
    assert(samples.some(s=>s.flying)&&!samples.some(s=>s.early));
    const counts=[...new Set(samples.map(x=>x.count))].filter(n=>n>=4);
    assert.deepEqual(counts,Array.from({length:17},(_,i)=>i+4));
    await button('三维链路').click();
    await f.locator('#site-index').selectOption('G1');
    await f.getByText(/同名厂站的断面/).click();
    await f.getByRole('button',{name:'同步发电机 · syn1',exact:true}).click();
    const details=p.locator('[data-wave-details]');
    await details.getByRole('heading',{name:'同步发电机 · syn1',exact:true}).waitFor();
    await f.locator('#sources').click();
    const tables=await details.getByLabel('源工作表').locator('option').count();
    assert.equal(tables,47);
    await f.locator('#back-model').click();
    await f.locator('#site-index').waitFor();
    await button('三维浪潮').click();
    await f.locator('#device-instances').waitFor();
    assert.deepEqual(errors,[]);
    fs.writeFileSync(path.join(out,'acceptance.json'),JSON.stringify({choices,labels,counts,flightFrames:samples.filter(s=>s.flying).length,prematureCounts:0,station:'G1',device:'syn1',tables,errors},null,2)+'\n');
    console.log('Passed: prototype, device parameters, three axes, visible arrivals, station ownership, and workbook navigation.');
  } finally {await browser.close();}
}
verify().catch(e=>{console.error(e);process.exitCode=1;});
