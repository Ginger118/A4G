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
    const state=()=>frame.locator('#scene').evaluate(()=>({stamp:window.frameStamp,
      entity:document.querySelector('#device').value,tick:document.querySelector('#tick').value,
      mode:document.documentElement.dataset.model}));
    const capture=async name=>shot.screenshot({path:path.join(out,name+'.png')});
    await frame.locator('#device option').filter({hasText:/\bsyn1\b/}).waitFor({state:'attached'});
    assert.match(await shot.getAttribute('src'),/layers\.html/);
    await frame.locator('#scene').evaluate(()=>window.frameStamp=crypto.randomUUID());
    const before=await state();
    const batch=await p.request.get('http://127.0.0.1:53513/api/bos/sections');
    assert.equal(batch.headers()['x-a4g-section-storage'],'sqlite');
    const data=await batch.json();
    const dynamic=data.tables.findIndex(t=>t.label==='六阶同步机');
    for(const [name,value] of [['syn1','100000'],['syn2','6060']]){
      const i=data.tables[dynamic].records.findIndex(r=>r.name===name);
      await frame.locator('#sources').click();
      await det.getByLabel('源工作表').selectOption(String(dynamic));
      await det.getByLabel('源记录').selectOption(String(i));
      await det.locator('tr').filter({hasText:/T_J/}).getByText(value,{exact:true}).first().waitFor();
      await det.getByRole('button',{name:'在图中定位这条记录'}).click();
      await frame.locator('#radar').waitFor({state:'visible'});
      assert.equal((await state()).entity,'syn/'+data.tables[dynamic].records[i].id);
      assert((await det.innerText()).includes(value));
      await frame.locator('.radar-axis[aria-label*="T_J"][aria-label*="'+value+'"]').waitFor();
      await frame.locator('#scene[data-focus-phase="focused"]').waitFor();
      if(name==='syn2')await capture('radar');
    }
    await frame.getByRole('button',{name:'＋ 创建同类实体'}).click();
    await frame.locator('#peers small').filter({hasText:/T_J.*100000/}).waitFor();
    await capture('peers');
    const scene=frame.locator('#scene');
    const viewport=()=>scene.evaluate(e=>[e.viewBox.baseVal.x,e.viewBox.baseVal.y,e.viewBox.baseVal.width]);
    const bounds=await scene.boundingBox();
    await p.mouse.move(bounds.x+bounds.width*.42,bounds.y+bounds.height*.45);
    const startView=await viewport();
    await p.mouse.wheel(240,0);
    await p.waitForTimeout(450);
    const scrolled=await viewport();
    assert(scrolled[0]>startView[0]+20,'horizontal travel with an open radar');
    await p.mouse.wheel(0,100);
    await p.waitForTimeout(450);
    assert((await viewport())[1]>scrolled[1]+10,'vertical layer travel');
    await p.keyboard.down('Control');
    await p.mouse.wheel(0,-100);
    await p.keyboard.up('Control');
    await p.waitForTimeout(150);
    assert((await viewport())[2]<scrolled[2],'zoom at pointer');
    await p.mouse.down();
    const beforeDrag=await viewport();
    await p.mouse.move(bounds.x+bounds.width*.48,bounds.y+bounds.height*.45,{steps:5});
    await p.mouse.up();
    assert((await viewport())[0]<beforeDrag[0]-5,'drag with an open radar');
    await frame.getByRole('button',{name:'展开',exact:true}).click();
    await frame.locator('.radar-axis[aria-label*="T_J"][aria-label*="100000"]').waitFor();
    await frame.getByRole('button',{name:'展开',exact:true}).click();
    await frame.locator('.radar-axis[aria-label*="T_J"][aria-label*="6060"]').waitFor();
    await frame.getByRole('button',{name:'移除',exact:true}).click();
    const chosen=await state();
    await frame.getByRole('button',{name:'折叠链路'}).click();
    await frame.locator('html[data-model=stack]').waitFor();
    assert.deepEqual(await state(),{...chosen,mode:'stack'});
    assert.equal(new URL(p.url()).searchParams.get('model'),'stack');
    await frame.locator('#reset').click();
    // Allow the 620 ms projection transition to settle before recording the final camera.
    await p.waitForTimeout(700);await capture('chain');
    const tiers=await frame.locator('[data-tier]').evaluateAll(rows=>[...new Set(rows.map(x=>x.dataset.tier))]);
    for(const layer of ['0','1','2','3','4','5','6','7'])assert(tiers.includes(layer),layer);
    const aggregateAxes=['最大限值比','平均限值比','越限占比'];
    for(const scope of ['time','space']){
      await frame.locator('[data-node="'+scope+'"]').press('Enter');
      const radar=frame.locator('[data-radar="'+scope+'"]');
      for(const axis of aggregateAxes){
        await radar.locator('.radar-axis[aria-label^="'+axis+'"]').waitFor({state:'attached'});
      }
      assert.equal((await state()).entity,chosen.entity);
    }
    await frame.locator('#reset').click();
    await frame.getByRole('button',{name:'三维浪潮'}).click();
    await frame.locator('html[data-model=wave]').waitFor();
    await button('对话').click();
    await frame.locator('#scene').evaluate(()=>{
      window.flyFrames=0;window.early=0;window.wrongRadar=0;window.minContext=Infinity;
      const observe=()=>{
        const flying=[...document.querySelectorAll('.known-field-flight')];
        if(flying.length){
          window.flyFrames++;
          if(document.querySelector('[data-radar]')?.dataset.radar!=='result/goal')window.wrongRadar++;
          window.minContext=Math.min(window.minContext,document.querySelectorAll('[data-node][aria-hidden=false]').length);
        }
        const arrived=new Set([...document.querySelectorAll('#known-list li')].map(e=>e.dataset.fieldKey));
        window.early+=flying.filter(e=>arrived.has(e.dataset.fieldKey)).length;
        if(!window.sampleDone)requestAnimationFrame(observe);
      };observe();
    });
    const api=p.waitForResponse(r=>new URL(r.url()).pathname==='/api/bos/section-trials/goal');
    await button('运行断面 KES').click();
    const response=await api;assert.equal(response.status(),200);
    const result=await response.json();assert.equal(result.name,'syn2');assert.equal(result.threshold,60);assert.equal(result.known,7);
    await frame.locator('.known-field-flight').first().waitFor({state:'attached'});await capture('flight');
    await frame.locator('#known-count').filter({hasText:/K = 7.*60%/}).waitFor();
    await p.locator('.side-msg.event').filter({hasText:/syn2.*60%.*已达到/}).last().waitFor();
    const samples=await frame.locator('#scene').evaluate(()=>{window.sampleDone=true;return [window.flyFrames,window.early,window.wrongRadar,window.minContext]});
    assert(samples[0]>0&&samples[1]===0&&samples[2]===0&&samples[3]>4,JSON.stringify(samples));
    assert.equal(await frame.locator('#known-list li').count(),7);
    assert.equal((await state()).stamp,before.stamp);
    await frame.locator('#known-count').click();await capture('score');
    await frame.locator('#known-count').click();
    const choose=async name=>{
      const key=await frame.locator('#device option').filter({hasText:new RegExp('\\b'+name+'\\b')}).first().getAttribute('value');
      await frame.locator('#device').selectOption(key);
    };
    await choose('syn1');
    await frame.locator('#goal-task').selectOption('output_ratio');
    await button('对话').click();
    const ratioReply=p.waitForResponse(r=>new URL(r.url()).pathname==='/api/bos/section-trials/goal');
    await button('运行断面 KES').click();
    const ratio=await (await ratioReply).json();
    assert.equal(ratio.status,'unverified');assert.equal(ratio.score,null);
    assert.equal(ratio.operands.p.value,490.32555261803856);assert.equal(ratio.operands.pGmax.value,1500);
    await frame.locator('#feedback').filter({hasText:/单位待核/}).waitFor();
    await frame.locator('#goal-task').selectOption('load_peak');
    const peakReply=p.waitForResponse(r=>new URL(r.url()).pathname==='/api/bos/section-trials/run');
    await frame.locator('#kes').click();
    const peak=await (await peakReply).json();
    assert.equal(peak.result.period,19);assert(Math.abs(peak.result.value-4375.634838854)<1e-8);
    await frame.locator('#feedback').filter({hasText:/4375\.634/}).waitFor({timeout:45000});
    assert.equal(await frame.locator('#known-list li').count(),19);
    assert.equal((await state()).entity,ratio.entity);
    assert.equal((await state()).stamp,before.stamp);
    assert.deepEqual(errors,[]);
    fs.writeFileSync(path.join(out,'acceptance.json'),JSON.stringify({sameFrame:true,tables:data.tables.length,sql:true,
      syn1:'100000',syn2:'6060',tiers,entity:result.name,tick:result.tick,goal:result.goal,threshold:result.threshold,
      score:result.score,events:result.events.map(e=>({role:e.role,method:e.method,known:e.knownAfter,score:e.after})),
      aggregateAxes,ratioStatus:ratio.status,peakContributors:19,peak:peak.result.value,peakTick:peak.result.period,framesWithFlights:samples[0],prematureArrivals:samples[1],intermediateRadars:samples[2],minimumVisibleNodes:samples[3],errors},null,2));
    console.log('Passed unified workbook, entity radar, L0 projection, chat goal and arrivals.');
  }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
