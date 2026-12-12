// Verify the local toolbar, the read-only section adapter, and the source dictionaries.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {gunzipSync} = require('node:zlib');
const {chromium} = require('playwright');

const app = path.resolve(__dirname, '..');
const base = process.env.A4G_TEST_ORIGIN || 'http://127.0.0.1:53513';
const evidence = process.env.A4G_EVIDENCE_DIR || path.join(app, 'docs/wave-focus');
const chrome = process.env.A4G_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const start = 5761, length = 24;

function workbookPeak() {
  const source = JSON.parse(fs.readFileSync(path.join(app, 'data/private/sections.json')));
  const table = source.tables.find(row => row.table === 'pq_load_state');
  const field = table.fields.findIndex(row => row.key === 'p');
  assert(field >= 0 && table.periods >= start + length - 1 && table.records.length > 0);
  const totals = Array(length).fill(0);
  for (const record of table.records) {
    const reference = record.series.find(entry => entry[0] === field);
    assert(reference, 'Missing source field in an input row');
    const packed = source.series[reference[2]];
    const series = packed.gzip ? JSON.parse(gunzipSync(Buffer.from(packed.gzip, 'base64'))) : null;
    totals.forEach((_, index) => {
      const value = series ? series[start - 1 + index] : packed.constant;
      assert(Number.isFinite(value));
      totals[index] += value;
    });
  }
  const value = Math.max(...totals);
  return {value, period:start + totals.indexOf(value), rows:table.records.length};
}

async function enterWave(page) {
  await page.goto(base);
  await page.getByRole('button', {name:/进入工作台/}).first().click();
  await page.getByRole('button', {name:'演示账号登录', exact:true}).click();
  await page.getByRole('button', {name:'登录', exact:true}).click();
  const skip = page.getByRole('button', {name:'跳过引导'});
  await page.addLocatorHandler(skip, () => skip.click());
  await page.getByRole('button', {name:'三维浪潮', exact:true}).click();
  const frame = page.frameLocator('iframe.radar-frame');
  await frame.getByRole('button',{name:'查看实际断面'}).click();
  await frame.locator('#scene[data-focus-phase=overview]').waitFor();
  return frame;
}

async function checkDirectories(frame, details) {
  await frame.locator('#device').selectOption({label:'双馈风机 · 类型定义'});
  await details.getByText(/本批无该类型的实例导出/).waitFor();
  const staticFields = details.locator('details').filter({has:details.page().locator('summary', {hasText:/^静态参数 · 33$/})});
  await staticFields.locator('summary').click();
  await staticFields.locator('tr').first().waitFor();
  const rowCount = await staticFields.locator('tr').count();
  assert.equal(rowCount, 33);
  await frame.locator('#reset').click();
  await frame.locator('[data-node="state-api"] .pin').click();
  await details.getByText('查阅业务接口目录', {exact:true}).click();
  const methods = details.getByLabel('业务接口', {exact:true});
  await methods.locator('option').first().waitFor({state:'attached'});
  const totalMethods = await methods.locator('option').count();
  const search = details.getByPlaceholder('名称或业务');
  await search.fill('QueryStateOnDemand');
  assert(totalMethods > 1 && await methods.locator('option').count() > 0);
  const contract = details.locator('details').filter({has:details.page().locator('summary', {hasText:'查阅业务接口目录'})});
  for (const label of ['输入消息', '输入字段', '输出消息', '输出字段', '来源']) {
    const row = contract.locator('tr').filter({has:details.page().locator('th', {hasText:new RegExp('^' + label + '$')})});
    const value = (await row.locator('td').first().textContent()).trim();
    assert(value && !['未提供', '见协议声明'].includes(value), 'No concrete ' + label);
  }
  return {type:'双馈风机', typeHasExportedInstances:false, staticRows:rowCount,
    catalogMethods:totalMethods, method:'QueryStateOnDemand', verifiedContract:'输入输出消息、字段及来源'};
}

async function verify() {
  assert(['127.0.0.1','localhost','[::1]'].includes(new URL(base).hostname), 'Use the local unified service');
  const expected = workbookPeak();
  assert.equal(expected.period, 5780, 'Expected the installed December export');
  const browser = await chromium.launch({executablePath:chrome});
  try {
    const page = await browser.newPage({viewport:{width:1860,height:1050}, reducedMotion:'reduce'});
    page.setDefaultTimeout(12000);
    const errors = [], blocked = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/api/**', route => {
      const request = route.request(), endpoint = new URL(request.url()).pathname;
      if (['GET','HEAD','OPTIONS'].includes(request.method()) ||
          (request.method() === 'POST' && ['/api/auth/login','/api/bos/section-trials/run'].includes(endpoint))) {
        return route.continue();
      }
      blocked.push(endpoint);
      return route.abort('blockedbyclient');
    });
    const frame = await enterWave(page), details = page.locator('[data-wave-details]');
    await frame.locator('#tick').fill(String(start));
    await frame.locator('#tick').press('Enter');
    const feedback = frame.locator('#feedback');
    await feedback.evaluate(el => {
      el.receipts = [];
      new MutationObserver(() => el.receipts.push(el.textContent)).observe(el, {childList:true, characterData:true, subtree:true});
    });
    const [response] = await Promise.all([
      page.waitForResponse(r => new URL(r.url()).pathname === '/api/bos/section-trials/run'),
      frame.getByRole('button', {name:'KES 连续演示',exact:true}).click()
    ]);
    assert.equal(response.status(), 200);
    assert.deepEqual(response.request().postDataJSON(), {task:'load_peak',policy:'kes',condition:'normal',start,length});
    const result = await response.json();
    assert.equal(result.status, 'complete');
    assert.equal(result.result.period, expected.period);
    assert(Math.abs(result.result.value - expected.value) < 1e-8);
    const read = result.events.find(e => e.fields.some(f => f.table === 'pq_load_state' && f.member === 'p'));
    const compute = result.events.find(e => e.action === 'compute');
    assert(read && compute && read.outputs.includes('load') && compute.inputs.includes('load') && compute.outputs.includes('result'));
    assert(read.rpcs.every(r => r.execution === 'local_export_adapter'));
    await frame.getByText(/目标计算完成.*负荷合计峰值.*时点 5780/).waitFor();
    const receipts = await feedback.evaluate(el => el.receipts);
    assert(receipts.some(t => /1\/3.*QueryDeviceOnDemand/.test(t)));
    assert(receipts.some(t => /2\/3.*QueryStateOnDemand/.test(t)));
    assert(receipts.some(t => /3\/3.*目标计算完成/.test(t)));
    const final = (await feedback.textContent()).match(/峰值\s+([\d.]+).*时点\s+(\d+)/);
    assert(final && Math.abs(Number(final[1]) - expected.value) < 1e-8 && Number(final[2]) === expected.period);
    await details.getByRole('heading', {name:'时空原值统计', exact:true}).waitFor();
    const maximum = await frame.locator('[data-radar="both"] .radar-axis[aria-label^="最大值"]').getAttribute('aria-label');
    assert(Math.abs(Number(maximum.split('·').at(-1).trim()) - expected.value) < 1e-8);
    const directories = await checkDirectories(frame, details);
    assert.deepEqual(blocked, []);
    assert.deepEqual(errors, []);
    const record = {verifiedAt:new Date().toISOString(), browser:await browser.version(),
      kes:{entry:'三维浪潮 / KES 连续演示', execution:'本机导出适配', httpStatus:response.status(),
        field:'pq_load_state.p', records:expected.rows, window:[start,start + length - 1], peak:expected.value,
        peakPeriod:expected.period, independentlySummed:true, displayedMetric:'时空原值统计 / 最大值',
        visibleSteps:['QueryDeviceOnDemand','QueryStateOnDemand','目标计算完成']},
      directories, pageErrors:errors, blockedWrites:blocked.length};
    fs.mkdirSync(evidence, {recursive:true});
    fs.writeFileSync(path.join(evidence, 'data-evidence.json'), JSON.stringify(record, null, 2) + '\n');
    console.log(JSON.stringify(record, null, 2));
  } finally {await browser.close();}
}

verify().catch(error => {console.error(error); process.exitCode = 1;});
