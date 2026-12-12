// Run against the local unified service and its installed December workbook export.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const {chromium} = require('playwright');

const app = path.resolve(__dirname, '..');
const base = process.env.A4G_TEST_ORIGIN || 'http://127.0.0.1:53513';
const evidence = process.env.A4G_EVIDENCE_DIR || path.join(app, 'docs/wave-focus');
const chrome = process.env.A4G_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

function workbook() {
  const raw = JSON.parse(fs.readFileSync(path.join(app, 'data/private/sections.json'), 'utf8'));
  const family = 'pq_load';
  const master = raw.tables.find(table => table.family === family && table.source === 'identity');
  const load = master.records.find(row => row.name === 'L26');
  const state = raw.tables.find(table => table.family === family && table.source === 'state');
  const record = state.records.find(row => row.id === load.id);
  const field = state.fields.findIndex(entry => entry.key === 'p');
  const packed = raw.series[record.series.find(entry => entry[0] === field)[2]];
  const tick = state.periods;
  const value = packed.gzip
    ? JSON.parse(zlib.gunzipSync(Buffer.from(packed.gzip, 'base64')).toString())[tick - 1]
    : packed.constant;
  assert.equal(value, 74.97414621, 'Expected the installed December L26 export');
  const keys = new Set(raw.tables.filter(t => ['identity', 'static', 'dynamic', 'state', 'trading'].includes(t.source))
    .flatMap(t => t.records.map(r => t.family + '/' + r.id)));
  const lines = raw.tables.find(t => t.family === 'interplant_ac_line' && t.source === 'identity');
  const lineIds = new Set(lines.records.map(r => r.id));
  const unmatched = raw.tables.find(t => t.family === lines.family && t.source === 'state').records
    .find(r => !lineIds.has(r.id));
  return {key:family + '/' + load.id, tick, value, tables:raw.tables.length, keys,
    orphan:lines.family + '/' + unmatched.id};
}

async function login(page) {
  await page.goto(base);
  await page.getByRole('button', {name:/进入工作台/}).first().click();
  await page.getByRole('button', {name:'演示账号登录', exact:true}).click();
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/api/auth/login') && response.ok()),
    page.getByRole('button', {name:'登录', exact:true}).click()
  ]);
  const skip = page.getByRole('button', {name:'跳过引导'});
  await page.addLocatorHandler(skip, () => skip.click());
}

async function snapshot(scene) {
  return scene.evaluate(svg => {
    const bounds = svg.getBoundingClientRect();
    const points = new Map();
    for (const group of svg.querySelectorAll('[data-node],[data-grid],[data-radar]')) {
      if (group.closest('[aria-hidden=true]') || !group.checkVisibility({opacityProperty:true, visibilityProperty:true})) continue;
      const matrix = group.getScreenCTM();
      if (!matrix) continue;
      const point = new DOMPoint(0, 0).matrixTransform(matrix);
      if (point.x < bounds.left || point.x > bounds.right || point.y < bounds.top || point.y > bounds.bottom) continue;
      const id = group.dataset.node || group.dataset.radar || 'grid/' + group.dataset.grid;
      points.set(id, {id, x:point.x, y:point.y});
    }
    return {points:[...points.values()], view:Array.from(svg.getAttribute('viewBox').split(/\s+/), Number)};
  });
}

async function trackOpening(scene) {
  // Read projected radar geometry at browser paint time. A flag alone cannot verify a visual transition.
  await scene.evaluate(svg => {
    const samples = [];
    svg.testOpening = samples;
    const begin = performance.now();
    function sample(now) {
      if (svg.testOpening !== samples) return;
      const radar = svg.querySelector('.radar-face');
      samples.push({t:now - begin, phase:svg.dataset.focusPhase, progress:Number(svg.dataset.focusProgress),
        width:radar?.getBoundingClientRect().width || 0});
      if (now - begin < 4500 && svg.dataset.focusPhase !== 'focused') requestAnimationFrame(sample);
    }
    requestAnimationFrame(sample);
  });
}

async function drag(page, scene, from, to) {
  const b = await scene.boundingBox();
  const screen = ([x, y]) => [b.x + b.width * x, b.y + b.height * y];
  await page.mouse.move(...screen(from));
  await page.mouse.down();
  await page.mouse.move(...screen(to), {steps:12});
  await page.mouse.up();
}

function relativeDisplacement(before, after) {
  const starts = new Map(before.points.map(p => [p.id, p]));
  const delta = after.points.filter(p => starts.has(p.id)).map(p => {
    const initial = starts.get(p.id);
    return {x:p.x - initial.x, y:p.y - initial.y};
  });
  assert(delta.length >= 2, 'Need shared visible points for a relative camera comparison');
  return Math.max(...delta.map(d => d.y)) - Math.min(...delta.map(d => d.y));
}

function sameCamera(before, after) {
  before.view.forEach((value, i) => assert(Math.abs(value - after.view[i]) < 1, 'Return to the previous viewport'));
}

async function verify() {
  assert(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(base).hostname), 'Use the local A4G service');
  const source = workbook();
  fs.mkdirSync(evidence, {recursive:true});
  const browser = await chromium.launch({executablePath:chrome});
  try {
    const page = await browser.newPage({viewport:{width:1860, height:1050}, reducedMotion:'no-preference'});
    const desktop = page.viewportSize();
    page.setDefaultTimeout(12000);
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await login(page);
    const button = name => page.getByRole('button', {name, exact:true});
    await button('三维浪潮').click();
    const frame = page.frameLocator('iframe.radar-frame');
    await frame.getByRole('button',{name:'查看实际断面'}).click();
    const scene = frame.locator('#scene');
    const details = page.locator('[data-wave-details]');
    const phase = value => frame.locator('#scene[data-focus-phase="' + value + '"]').waitFor();
    const isolate = async id => {
      await phase('focused');
      assert.deepEqual((await snapshot(scene)).points.map(p => p.id), [id], 'Only the chosen object should be visible');
    };
    await phase('overview');
    await frame.locator('[data-node]').first().waitFor({state:'attached'});
    const initial = await snapshot(scene);
    assert(initial.points.length > 2 && initial.points.length < 100, 'The overview should be readable on one screen');
    assert(!initial.points.some(p => /^(field|type)\//.test(p.id)), 'No field or type proxies in the overview');
    const siteIds = await frame.locator('#station option').evaluateAll(ns => ns.map(n => n.value).filter(Boolean));
    const options = await frame.locator('#device option').evaluateAll(ns => ns.map(n => n.value).filter(Boolean));
    assert([...source.keys].every(key => options.includes(key) || siteIds.includes(key.split('/')[1])), 'Every source entity is selectable');
    await scene.screenshot({path:path.join(evidence, 'overview.png')});
    const ordinaryEdge = frame.locator('#edges .connection');
    const highlightedEdge = frame.locator('#edges .selected-connection');
    const quiet = await ordinaryEdge.getAttribute('d');
    assert(quiet.length > 0);
    await frame.locator('[data-node="both"] .pin').hover();
    assert((await highlightedEdge.getAttribute('d')).length > 0);
    assert.equal(await ordinaryEdge.getAttribute('d'), '', 'Hover should isolate only neighbouring connections');
    await frame.locator('h1').hover();
    assert.equal(await highlightedEdge.getAttribute('d'), '');
    assert.equal(await ordinaryEdge.getAttribute('d'), quiet);

    await scene.hover();
    await page.mouse.wheel(280, 0);
    const waitForPaint = () => scene.evaluate(() => new Promise(resolve =>
      requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await waitForPaint();
    const scrolled = await snapshot(scene);
    assert(Math.abs(scrolled.view[0] - initial.view[0]) > 10, 'Trackpad horizontal scrolling must pan');
    assert.equal(scrolled.view[2], initial.view[2], 'Horizontal scrolling preserves zoom');
    await page.mouse.wheel(-280, 0);
    await waitForPaint();
    sameCamera(initial, await snapshot(scene));
    const firstIds = new Set(initial.points.map(p => p.id));
    await drag(page, scene, [.84, .49], [.18, .49]);
    await phase('overview');
    const panned = await snapshot(scene);
    const newlyVisible = panned.points.filter(p => !firstIds.has(p.id)).length;
    assert(newlyVisible > 0, 'Horizontal dragging must reveal additional nodes');

    await trackOpening(scene);
    await frame.locator('#device').selectOption(source.key);
    await isolate(source.key);
    await frame.locator('[data-radar]').waitFor();
    const animation = await scene.evaluate(svg => svg.testOpening);
    const intermediate = animation.filter(s => s.phase === 'opening' && s.progress > 0 && s.progress < 1);
    assert(intermediate.length >= 2, 'Capture actual frames between overview and focus');
    const drawn = intermediate.map(s => s.width).filter(w => w > 0);
    assert(drawn.length > 1 && Math.max(...drawn) - Math.min(...drawn) > 5, 'The visible radar must grow between frames');
    await details.getByRole('heading', {name:'PQ负荷 · L26', exact:true}).waitFor();
    await scene.screenshot({path:path.join(evidence, 'radar-focus.png')});
    const axisPanel = details.locator('details:has(tr[data-axis])').first();
    assert.equal(await axisPanel.getAttribute('open'), null, 'Details start folded');
    await frame.locator('.radar-axis').first().press('Enter');
    assert.notEqual(await axisPanel.getAttribute('open'), null, 'Choosing an axis reveals its source row');
    await scene.press('Escape');
    await phase('overview');
    sameCamera(panned, await snapshot(scene));

    await page.emulateMedia({reducedMotion:'reduce'});
    const coreId = panned.points.find(p => p.id === 'both')?.id || panned.points[0].id;
    await frame.locator('[data-node="' + coreId + '"] .pin').click();
    await isolate(coreId);
    await scene.press('Escape');
    await phase('overview');
    sameCamera(panned, await snapshot(scene));
    await trackOpening(scene);
    await frame.locator('#device').selectOption(source.key);
    await isolate(source.key);
    const reduced = await scene.evaluate(svg => svg.testOpening);
    assert(!reduced.some(s => s.progress > 0 && s.progress < 1), 'Reduced motion should skip intermediate frames');
    await frame.locator('#tick').fill(String(source.tick));
    await frame.locator('#tick').press('Enter');
    await details.getByRole('button', {name:'查看字段', exact:true}).click();
    await details.getByText(String(source.value), {exact:true}).waitFor();
    await isolate(source.key);
    await details.getByText('已录入字段与历史观测', {exact:true}).click();
    await details.getByLabel('已登记字段').waitFor();
    const dictionaryOptions = await details.getByLabel('已登记字段').locator('option').count();
    assert(dictionaryOptions > 0);
    await frame.locator('#device').selectOption(source.orphan);
    await details.getByText(/此条记录只有运行数据/).waitFor();
    await isolate(source.orphan);
    assert.equal(await frame.locator('[data-radar]').count(), 0, 'No radar values for an unbound state row');
    await frame.locator('#sources').click();
    assert.equal(await details.getByLabel('源工作表').locator('option').count(), source.tables);

    await frame.locator('#reset').click();
    await phase('overview');
    await button('三维链路').click();
    await frame.locator('.cylinder-wall').first().waitFor();
    await frame.locator('#reset').click();
    const overhead = await snapshot(scene);
    const frontFloor = () => frame.locator('.floor-rim').first().getAttribute('stroke');
    const floorFromAbove = await frontFloor();
    await frame.locator('[data-grid="G10"] .pin').click();
    await details.getByRole('heading', {name:'G10 · 网架', exact:true}).waitFor();
    await isolate('grid/G10');
    assert.equal(await frame.locator('.grid-feed,.grid-line').count(), 0, 'Single station without orphan links');
    await scene.press('Escape');
    await phase('overview');
    await drag(page, scene, [.78, .38], [.78, .45]);
    await scene.screenshot({path:path.join(evidence, 'stack-pitch.png')});
    await drag(page, scene, [.78, .45], [.78, .68]);
    const pitched = await snapshot(scene);
    const tiltPixels = relativeDisplacement(overhead, pitched);
    assert(tiltPixels > 7, 'Vertical dragging must alter relative depth, beyond a uniform pan');
    await phase('overview');
    sameCamera(overhead, pitched);
    await page.keyboard.down('Shift');
    try {await drag(page, scene, [.61, .48], [.71, .55]);} finally {await page.keyboard.up('Shift');}
    const shifted = await snapshot(scene);
    assert(Math.abs(shifted.view[0] - pitched.view[0]) > 10, 'Shift and drag must pan the camera');
    assert(relativeDisplacement(pitched, shifted) < 2, 'Panning keeps relative vertical spacing');
    await frame.locator('#device').selectOption(source.key);
    await isolate(source.key);
    await frame.locator('#reset').click();
    await phase('overview');
    sameCamera(shifted, await snapshot(scene));
    await frame.locator('#reset').click();
    sameCamera(overhead, await snapshot(scene));
    await drag(page, scene, [.67, .65], [.67, .38]);
    assert.notEqual(await frontFloor(), floorFromAbove, 'Looking from below reverses the floor drawing order');
    sameCamera(overhead, await snapshot(scene));
    await frame.locator('#reset').click();
    await button('三维浪潮').click();
    await frame.locator('.wave-surface').first().waitFor();
    await phase('overview');
    if (await frame.locator('html').getAttribute('data-theme') !== 'dark') await frame.locator('#theme').click();
    await frame.locator('html[data-theme="dark"]').waitFor({state:'attached'});
    const compact = {width:1180, height:820};
    await page.setViewportSize(compact);
    await frame.locator('#device').selectOption(source.key);
    await isolate(source.key);
    await details.getByRole('button', {name:'查看实体指标', exact:true}).click();
    await isolate('metric/' + source.key);
    await frame.locator('path.profile').waitFor();
    assert.equal(await frame.locator('[data-radar] .radar-axis').count(), 2);
    assert.match(await frame.locator('path.profile').getAttribute('d'), /^M0(?:\.0+)? 0(?:\.0+)?L.+L.+Z$/, 'Two axes draw a closed fan');
    await scene.screenshot({path:path.join(evidence, 'dark-compact.png')});
    await scene.press('Escape');
    await phase('overview');
    assert((await snapshot(scene)).points.length > 2);
    assert.deepEqual(pageErrors, []);

    const evidenceRecord = {
      verifiedAt:new Date().toISOString(), browser:await browser.version(), viewport:desktop, darkCompactViewport:compact, darkCompactTwoAxisFan:true, hoverHighlightsNeighbours:true, horizontalWheelPanAndReturn:true,
      overviewVisible:initial.points.length, additionalNodesAfterDrag:newlyVisible,
      waveNodeMouseClick:true, radarAxisOpensSourceRow:true, gridStationMouseClick:true, objectsSelectable:source.keys.size, sourceTables:source.tables, focusedVisible:1,
      radarIntermediateFrames:intermediate.length, radarWidthDuringOpeningPx:[Math.min(...drawn), Math.max(...drawn)].map(Math.round),
      reducedMotionIntermediateFrames:0, restoredWaveCamera:true, stackVerticalRelativeDisplacementPx:Math.round(tiltPixels),
      stackPanAndRestore:true, stackUndersideReversesFloorOrder:true, fieldReading:{object:'L26', field:'p', tick:source.tick, value:source.value},
      unboundRowHasNoRadar:true, registeredFieldOptions:dictionaryOptions, pageErrors,
      images:['overview.png', 'radar-focus.png', 'stack-pitch.png', 'dark-compact.png']
    };
    fs.writeFileSync(path.join(evidence, 'browser-evidence.json'), JSON.stringify(evidenceRecord, null, 2) + '\n');
    console.log(JSON.stringify(evidenceRecord, null, 2));
  } finally {
    await browser.close();
  }
}

verify().catch(error => {console.error(error); process.exitCode = 1;});
