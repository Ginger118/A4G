// Exercise the installed, offline bundles. No service or source workspace required.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '../data/private/workbench-views');
const read = (bundle, name) => fs.readFileSync(path.join(root, bundle, name), 'utf8');

function scriptsIn(html) {
  return Array.from(html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi), match => ({
    attrs: match[1], content: match[2]
  }));
}

function contextFor(html) {
  // Model just the DOM calls needed by these views. This checks render output and
  // state transitions separately from the browser's layout and accessibility.
  const elements = new Map();
  function element(key) {
    if (!elements.has(key)) {
      elements.set(key, {
        innerHTML: '', textContent: '', value: '', dataset: {},
        addEventListener() {}, querySelectorAll() { return []; }, remove() {},
        classList: {add() {}, toggle() {}, remove() {}}, setAttribute() {},
        showModal() {}, close() {}, scrollIntoView() {}
      });
    }
    return elements.get(key);
  }
  for (const script of scriptsIn(html)) {
    const id = /id="([^"]+)"/.exec(script.attrs);
    if (id) element(id[1]).textContent = script.content;
  }
  const ctx = {
    document: {
      getElementById: element, querySelector: key => element(key.replace(/^#/, '')),
      querySelectorAll: () => [], addEventListener() {},
      body: element('body'), documentElement: element('html')
    },
    location: {hash: ''}, localStorage: {getItem() { return null; }, setItem() {}},
    addEventListener() {}, scrollTo() {}, matchMedia: () => ({matches: false})
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  return {evaluate: code => vm.runInContext(code, ctx), element};
}

const radar = read('radar', 'index.html');
const radarPage = contextFor(radar);
const radarScripts = scriptsIn(radar);
for (const {attrs, content} of radarScripts) {
  if (attrs.includes('application/json')) continue;
  new vm.Script(content);
  if (content.includes('const BOS_DATA=') || /root\.BOS(Core|Explorer|Dependencies|LayeredRadars)\s*=/.test(content)) {
    radarPage.evaluate(content);
  }
}
radarPage.evaluate(`
  const data = BOS_DATA, tree = BOSCore.makeTree(data);
  const teaching = new BOSExplorer.ExplorationSession(data, tree);
  const bands = BOSDependencies.layoutDependencies(data.fields, teaching.apis).bands;
`);
assert.deepEqual(Array.from(radarPage.evaluate('bands.map(b => b.count)')), [417,1060,930]);
assert.equal(radarPage.evaluate('teaching.apis.length'), 367);
assert.equal(radarPage.evaluate('teaching.known.size'), 19);
radarPage.evaluate('teaching.search(); teaching.begin(); while(teaching.active) teaching.reveal()');
assert.equal(radarPage.evaluate('teaching.known.size'), 25);
assert.ok(radarPage.evaluate('Object.entries(data.sources).every(([p,s]) => p.endsWith(".md") && s.startsWith("章节目录"))'));
assert.equal(radarPage.evaluate('Object.keys(data.messages).length'), 3452);
assert.equal(radarPage.evaluate('data.functions.length'), 702);
assert.equal(radarPage.evaluate('data.structs.length'), 314);

const dual = contextFor(read('dual', 'index.html'));
for (const name of ['data.js', 'model.js', 'content.js', 'app.js']) dual.evaluate(read('dual', name));
assert.equal(dual.evaluate('D.rpcs.length'), 1572);
assert.equal(dual.evaluate('D.fields.length'), 2407);
assert.equal(dual.evaluate('D.devices.length'), 42);
assert.equal(dual.evaluate('D.doc.tables.length'), 276);
assert.ok(dual.evaluate('D.doc.tables.every(t => t.rows[0][0] === "字段名" && t.rows.every(r => r.length === 1))'));
assert.ok(dual.evaluate('!("files" in D) && !("inputs" in D.audit)'));
for (const tab of ['overview','devices','workflow','lab','library','knowledge']) {
  dual.evaluate('location.hash = "#' + tab + '"; render()');
  assert.ok(dual.element('main').innerHTML.includes('<h1>'), tab);
}
dual.evaluate('docTable(D.doc.tables[0])');
assert.match(dual.element('source-body').innerHTML, /字段名/);
dual.evaluate('showField(0)');
assert.match(dual.element('source-body').innerHTML, /来源定位/);
let cases = 0;
for (let load=40; load<=160; load+=5) {
  for (let gen=0; gen<=80; gen+=5) {
    for (const connected of [true, false]) {
      const {flows} = dual.evaluate('BOSModel.solveDC(' + [load, gen, connected].join(',') + ')');
      const net = [0,0,0];
      for (const f of flows) { net[f.a] += f.mw; net[f.b] -= f.mw; }
      assert.ok([load-gen, gen, -load].every((mw, i) => Math.abs(mw-net[i]) < 1e-9));
      cases++;
    }
  }
}

const atlas = read('atlas', 'index.html');
const atlasPage = contextFor(atlas);
for (const {attrs, content} of scriptsIn(atlas)) {
  if (!attrs.includes('application/json')) atlasPage.evaluate(content);
}
assert.equal(atlasPage.evaluate('modules.length'), 9);
assert.equal(atlasPage.evaluate('Object.keys(files).length'), 107);
for (const tab of ['files','find/RAG','chat/0','quickstart','home']) {
  atlasPage.evaluate('location.hash="#' + tab + '"; render()');
  assert.ok(atlasPage.element('main').innerHTML.length > 220, tab);
}
assert.ok(!atlas.includes('href="../a4g_unified/'));
for (const name of ['radar','dual','atlas']) {
  for (const file of fs.readdirSync(path.join(root, name))) {
    assert.doesNotMatch(read(name, file), /(?:\/Users\/|\/home\/|http:\/\/(?:127\.0\.0\.1|localhost)|\.xlsx\b)/);
  }
}
console.log('通过：雷达字段分层与一次教学调用、双视角六页与来源定位、' + cases + ' 个三母线合成工况、开发者导览五种路由及八个文件的本机路径检查。');
