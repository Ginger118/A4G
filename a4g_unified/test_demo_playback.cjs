const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const frontend = join(__dirname, 'src/frontend');
const ts = createRequire(join(frontend, 'package.json'))('typescript');
const file = join(frontend, 'src/components/demo-playback.ts');
const compiled = ts.transpileModule(readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

const delayMs = 300;
const state = (revision, knownCount, id = 'A', status = 'running') =>
  ({ id, revision, knownCount, status });

function setup(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const context = vm.createContext({ exports: {}, setTimeout, clearTimeout });
  vm.runInContext('globalThis.window = globalThis', context);
  vm.runInContext(compiled, context, { filename: file });
  const calls = [];
  const playback = new context.exports.DemoPlayback({
    advance(id, revision) { calls.push([id, revision]); },
    changed() {},
    delayMs,
  });
  return { playback, calls, tick: ms => t.mock.timers.tick(ms) };
}

test('continuous mode waits for every field and advances once for each revision', t => {
  const { playback, calls, tick } = setup(t);
  playback.setRun(state(0, 4));
  playback.play();
  playback.acknowledge('A', 0, 3);
  tick(3000);
  assert.deepEqual(calls, []);
  assert.equal(playback.settled, false);
  playback.acknowledge('A', 0, 4);
  assert.equal(playback.count, 4);
  tick(delayMs - 1);
  assert.deepEqual(calls, []);
  tick(1);
  assert.deepEqual(calls, [['A', 0]]);
  assert.equal(playback.inFlight, true);
  playback.acknowledge('A', 0, 4);
  playback.setRun(state(0, 4));
  playback.play();
  tick(3000);
  assert.equal(calls.length, 1);
  playback.setRun(state(1, 7));
  playback.acknowledge('A', 1, 6);
  tick(3000);
  assert.equal(calls.length, 1);
  playback.acknowledge('A', 1, 7);
  tick(delayMs);
  assert.deepEqual(calls, [['A', 0], ['A', 1]]);
});

test('late acknowledgements for other runs and revisions cannot advance the current step', t => {
  const { playback, calls, tick } = setup(t);
  playback.setRun(state(5, 12));
  playback.play();
  for (const [id, rev] of [['old', 5], ['A', 4], ['A', 6]]) {
    playback.acknowledge(id, rev, 12);
  }
  tick(3000);
  assert.deepEqual(calls, []);
  playback.acknowledge('A', 5, 12);
  tick(delayMs);
  assert.deepEqual(calls, [['A', 5]]);
});

test('pause retains arriving fields, single advances one step, and play resumes', t => {
  const { playback, calls, tick } = setup(t);
  playback.setRun(state(2, 7));
  playback.play();
  playback.acknowledge('A', 2, 6);
  playback.pause();
  playback.acknowledge('A', 2, 7);
  tick(3000);
  assert.equal(playback.automatic, false);
  assert.equal(playback.count, 7);
  assert.deepEqual(calls, []);
  playback.single();
  playback.single();
  tick(3000);
  assert.deepEqual(calls, [['A', 2]]);
  playback.setRun(state(3, 9));
  playback.acknowledge('A', 3, 9);
  tick(3000);
  assert.deepEqual(calls, [['A', 2]]);
  playback.play();
  tick(delayMs);
  assert.deepEqual(calls, [['A', 2], ['A', 3]]);
});

test('pause cancels a scheduled advance; pausing an outstanding request suppresses its successor', t => {
  const { playback, calls, tick } = setup(t);
  playback.setRun(state(0, 4));
  playback.play();
  playback.acknowledge('A', 0, 4);
  tick(delayMs - 1);
  playback.pause();
  tick(3000);
  assert.deepEqual(calls, []);
  playback.play();
  tick(delayMs);
  playback.pause();
  playback.setRun(state(1, 5));
  playback.acknowledge('A', 1, 5);
  tick(3000);
  assert.deepEqual(calls, [['A', 0]]);
});

test('hiding the view and reloading its frame each suspend scheduled requests', t => {
  const { playback, calls, tick } = setup(t);
  playback.setRun(state(1, 5));
  playback.play();
  playback.acknowledge('A', 1, 5);
  playback.setVisible(false);
  tick(3000);
  assert.deepEqual(calls, []);
  playback.setVisible(true);
  playback.frameLoading();
  tick(3000);
  assert.deepEqual(calls, []);
  playback.acknowledge('A', 1, 5);
  tick(delayMs);
  assert.deepEqual(calls, [['A', 1]]);
});

test('switching runs cancels the old timer and leaves the new run paused', t => {
  const { playback, calls, tick } = setup(t);
  playback.setRun(state(1, 7));
  playback.play();
  playback.acknowledge('A', 1, 7);
  playback.setRun(state(0, 4, 'B'));
  playback.acknowledge('A', 1, 7);
  playback.acknowledge('B', 0, 4);
  tick(3000);
  assert.deepEqual(calls, []);
  assert.equal(playback.automatic, false);
  playback.play();
  tick(delayMs);
  assert.deepEqual(calls, [['B', 0]]);
});

test('a failed request stops automatic retries and the user can retry the same revision', t => {
  const { playback, calls, tick } = setup(t);
  playback.setRun(state(0, 4));
  playback.play();
  playback.acknowledge('A', 0, 4);
  tick(delayMs);
  playback.fail();
  playback.setRun(state(0, 4));
  playback.acknowledge('A', 0, 4);
  tick(3000);
  assert.equal(playback.automatic, false);
  assert.deepEqual(calls, [['A', 0]]);
  playback.single();
  tick(delayMs);
  assert.deepEqual(calls, [['A', 0], ['A', 0]]);
});

test('terminal states and reset accept no further step requests', t => {
  const { playback, calls, tick } = setup(t);
  for (const status of ['complete', 'blocked', 'cancelled']) {
    playback.setRun(state(0, 4, status));
    playback.play();
    playback.acknowledge(status, 0, 4);
    playback.setRun(state(1, 5, status, status));
    playback.acknowledge(status, 1, 5);
    playback.play();
    playback.single();
    tick(3000);
    assert.deepEqual(calls, [], status);
  }
  playback.setRun(state(0, 4));
  playback.play();
  playback.acknowledge('A', 0, 4);
  playback.setRun(null);
  playback.acknowledge('A', 0, 4);
  playback.single();
  tick(3000);
  assert.deepEqual(calls, []);
});

test('a single step requested during an unfinished batch waits and may be cancelled', t => {
  const { playback, calls, tick } = setup(t);
  playback.setRun(state(1, 7));
  playback.acknowledge('A', 1, 5);
  playback.single();
  playback.acknowledge('A', 1, 8);
  playback.acknowledge('A', 1, 6.5);
  playback.acknowledge('A', 1, 4);
  assert.equal(playback.count, 5);
  tick(3000);
  assert.deepEqual(calls, []);
  playback.pause();
  playback.acknowledge('A', 1, 7);
  tick(3000);
  assert.deepEqual(calls, []);
});

test('the field renderer releases playback only when the last real arrival completes', t => {
  const { playback, calls, tick } = setup(t);
  const context = vm.createContext({});
  const source = join(__dirname, 'wave/known-arrivals.js');
  vm.runInContext(readFileSync(source, 'utf8'), context, { filename: source });
  const KnownFieldArrivals = vm.runInContext('KnownFieldArrivals', context);
  const fields = new Map();
  let current;
  const renderer = new KnownFieldArrivals({
    render(keys) { playback.acknowledge(current.id, current.revision, keys.size); },
    fly(key, event, arrived) { fields.set(key, arrived); },
  });
  function present(run) {
    current = run;
    playback.setRun(state(run.revision, Object.keys(run.known).length, run.id));
    renderer.update(run);
  }
  const seed = { id: 'A', revision: 0, status: 'running', known: { scene: 'lines' }, events: [] };
  present(seed);
  playback.play();
  tick(delayMs);
  assert.deepEqual(calls, [['A', 0]]);
  const outputs = { 'power:L01:0': 80, 'power:L02:0': 90, 'power:L03:0': -70 };
  const event = { seq: 1, action: 'observe-0', outputs };
  present({ ...seed, revision: 1, known: { ...seed.known, ...outputs }, events: [event] });
  assert.equal(fields.size, 3);
  fields.get('power:L03:0')();
  fields.get('power:L01:0')();
  fields.get('power:L03:0')();
  tick(3000);
  assert.deepEqual(calls, [['A', 0]]);
  assert.equal(playback.count, 3);
  fields.get('power:L02:0')();
  tick(delayMs);
  assert.deepEqual(calls, [['A', 0], ['A', 1]]);
  assert.equal(playback.count, 4);
});
