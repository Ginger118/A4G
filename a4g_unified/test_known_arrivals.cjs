const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = readFileSync(path.join(__dirname, 'wave/known-arrivals.js'), 'utf8');
const context = vm.createContext({});
vm.runInContext('globalThis.window = globalThis', context);
vm.runInContext(source, context, { filename: 'known-arrivals.js' });
const KnownFieldArrivals = vm.runInContext('KnownFieldArrivals', context);

const power1 = 'power:L01:0';
const power2 = 'power:L02:0';

function initial(id = 'run-A') {
  const known = { scene: 'lines', 'limit:L01': 100, 'limit:L02': 100 };
  return { id, status: 'running', revision: 0, initial: known, known, events: [] };
}

function next(run, action, outputs) {
  const known = { ...run.known, ...outputs };
  const event = { seq: run.events.length + 1, action, outputs,
    before: Object.keys(run.known).length, after: Object.keys(known).length };
  return { ...run, revision: run.revision + 1, known, events: [...run.events, event] };
}

function watch() {
  const renders = [];
  const flights = [];
  const tracker = new KnownFieldArrivals({
    render(keys, active) { renders.push({ keys: [...keys], active }); },
    fly(key, event, onArrive) {
      const flight = { key, seq: event.seq, cancelled: false, onArrive };
      flights.push(flight);
      return () => { flight.cancelled = true; };
    },
  });
  const visible = () => new Set(renders.at(-1).keys);
  const flight = key => {
    const entry = flights.find(f => f.key === key);
    assert.ok(entry, 'expected a flight for ' + key);
    return entry;
  };
  return { tracker, renders, flights, visible, flight };
}

test('opening an existing run synchronizes historical data without replaying it', () => {
  const h = watch();
  const snapshot = next(initial(), 'observe-0', { [power1]: 82, [power2]: 88 });
  h.tracker.update(snapshot);
  assert.equal(h.renders.at(-1).active, true);
  assert.deepEqual(h.visible(), new Set(Object.keys(snapshot.known)));
  assert.equal(h.flights.length, 0);
});

test('each new output becomes visible only on arrival, exactly once', () => {
  const h = watch();
  const zero = initial();
  const first = next(zero, 'observe-0', { [power1]: 82, [power2]: 88 });
  h.tracker.update(zero);
  h.tracker.update(first);
  assert.equal(h.visible().size, 3);
  assert.equal(h.flight(power1).seq, 1);
  h.flight(power1).onArrive();
  assert.deepEqual(h.visible(), new Set([...Object.keys(zero.known), power1]));
  h.flight(power1).onArrive();
  h.tracker.update(first);
  assert.equal(h.visible().size, 4);
  h.flight(power2).onArrive();
  assert.deepEqual(h.visible(), new Set(Object.keys(first.known)));
  assert.deepEqual(h.flights.map(f => f.key).sort(), [power1, power2].sort());
});

test('overlapping steps can contain the same pending or already received keys', () => {
  const h = watch();
  const zero = initial();
  const first = next(zero, 'observe-0', { [power1]: 82, [power2]: 88 });
  const second = next(first, 'observe-1', { [power1]: 83, [power2]: 89, 'power:L03:1': -81 });
  h.tracker.update(zero);
  h.tracker.update(first);
  h.flight(power1).onArrive();
  h.tracker.update(second);
  assert.equal(h.visible().size, 4);
  h.tracker.update(first);
  h.flight(power2).onArrive();
  h.flight('power:L03:1').onArrive();
  assert.deepEqual(h.visible(), new Set(Object.keys(second.known)));
  assert.equal(h.flights.length, 3);
});

test('clearing cancels pending flights and ignores late completions', () => {
  const h = watch();
  const zero = initial();
  h.tracker.update(zero);
  h.tracker.update(next(zero, 'window', { window: [0, 1, 2] }));
  const pending = h.flight('window');
  h.tracker.update(null);
  assert.ok(pending.cancelled);
  pending.onArrive();
  assert.equal(h.visible().size, 0);
  assert.equal(h.renders.at(-1).active, false);
});

test('replacing a run cannot import fields from the previous run', () => {
  const h = watch();
  const old = initial();
  const fresh = initial('run-B');
  h.tracker.update(old);
  h.tracker.update(next(old, 'observe-0', { [power1]: 82 }));
  const pending = h.flight(power1);
  h.tracker.update(fresh);
  assert.ok(pending.cancelled);
  pending.onArrive();
  assert.deepEqual(h.visible(), new Set(Object.keys(fresh.known)));
  h.tracker.update(next(fresh, 'observe-0', { [power1]: 90 }));
  assert.equal(h.flights.length, 2);
  assert.ok(!h.visible().has(power1));
  h.flights.at(-1).onArrive();
  assert.ok(h.visible().has(power1));
});

test('a gap in revisions restores the authoritative snapshot', () => {
  const h = watch();
  const zero = initial();
  const first = next(zero, 'window', { window: [0, 1, 2] });
  const second = next(first, 'observe-0', { [power1]: 82 });
  const third = next(second, 'observe-1', { [power2]: 88 });
  h.tracker.update(zero);
  h.tracker.update(first);
  const pending = h.flight('window');
  h.tracker.update(third);
  assert.ok(pending.cancelled);
  pending.onArrive();
  h.tracker.update(second);
  assert.deepEqual(h.visible(), new Set(Object.keys(third.known)));
  assert.equal(h.flights.length, 1);
});

test('reduced motion applies new outputs immediately and settles any in-flight fields', () => {
  const h = watch();
  const zero = initial();
  const first = next(zero, 'observe-0', { [power1]: 82 });
  h.tracker.update(zero);
  h.tracker.update(first);
  h.tracker.update(first, false);
  assert.deepEqual(h.visible(), new Set(Object.keys(first.known)));
  assert.ok(h.flight(power1).cancelled);
  h.flight(power1).onArrive();
  const second = next(first, 'observe-1', { [power2]: 88 });
  h.tracker.update(second, false);
  assert.equal(h.flights.length, 1);
  assert.deepEqual(h.visible(), new Set(Object.keys(second.known)));
});

test('three lines at three times produce every counter value from 4 through 20', () => {
  const h = watch();
  const fixture = JSON.parse(readFileSync(path.join(__dirname, 'data/left_graph_demo.json'), 'utf8'));
  const known = { scene: fixture.id };
  for (const entity of fixture.entities) known['limit:' + entity.id] = entity.limit_mw;
  let run = { ...initial(), initial: known, known };
  h.tracker.update(run);
  const counts = [h.visible().size];
  const settleStep = (action, outputs) => {
    run = next(run, action, outputs);
    h.tracker.update(run);
    for (const key of Object.keys(outputs)) {
      h.flight(key).onArrive();
      counts.push(h.visible().size);
    }
  };

  settleStep('window', { window: fixture.observed_at });
  fixture.observed_at.forEach((_, index) => {
    const outputs = {};
    for (const entity of fixture.entities) {
      outputs['power:' + entity.id + ':' + index] = entity.power_mw[index];
    }
    settleStep('observe-' + index, outputs);
  });
  settleStep('entity', Object.fromEntries(fixture.entities.map(entity => ['samples:' + entity.id, {}])));
  for (const metric of ['space', 'time', 'spacetime']) {
    settleStep(metric, { ['metric:' + metric]: {} });
  }
  assert.equal(run.events.length, 8);
  assert.deepEqual(counts, Array.from({ length: 17 }, (_, i) => 4 + i));
  assert.equal(h.flights.length, 16);
});

function animationFixture() {
  const frames = new Map();
  let nextFrame = 0;
  class Element {
    constructor(tag) {
      this.tag = tag;
      this.children = [];
      this.attributes = {};
      this.dataset = {};
      this.classes = new Set();
      this.classList = { add: name => this.classes.add(name) };
    }
    get isConnected() { return Boolean(this.parent); }
    append(child) { child.parent = this; this.children.push(child); }
    remove() {
      if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this);
      this.parent = null;
    }
    setAttribute(key, value) { this.attributes[key] = String(value); }
  }
  const body = new Element('body');
  const ctx = vm.createContext({
    document: { body, createElementNS: (_, tag) => new Element(tag) },
    innerWidth: 700,
    requestAnimationFrame(fn) { frames.set(++nextFrame, fn); return nextFrame; },
    cancelAnimationFrame(id) { frames.delete(id); },
  });
  vm.runInContext(source, ctx);
  const launch = vm.runInContext('launchKnownField', ctx);
  return {
    body, launch, frames,
    frame(time) {
      const batch = [...frames.values()];
      frames.clear();
      batch.forEach(fn => fn(time));
    },
  };
}

test('animated field starts at the source, carries the field label, and arrives at the current counter', () => {
  const h = animationFixture();
  let arrived = 0;
  let targetLeft = 600;
  const counter = { getBoundingClientRect: () => ({ left: targetLeft, top: 8, width: 80, height: 30 }) };
  h.launch({ key: power1, label: 'L01 首端有功', index: 0, origin: { x: 50, y: 250 }, counter, arrive: () => arrived++ });
  h.frame(0);
  const flight = h.body.children[0];
  const dot = flight.children.find(el => el.attributes.class === 'flight-dot');
  assert.deepEqual([Number(dot.attributes.cx), Number(dot.attributes.cy)], [50, 250]);
  assert.match(flight.children.find(el => el.tag === 'text').textContent, /L01 首端有功/);
  h.frame(100);
  assert.equal(arrived, 0);
  assert.ok(Number(dot.attributes.cx) > 50);
  targetLeft = 450;
  h.frame(3000);
  assert.equal(arrived, 1);
  assert.ok(Number(dot.attributes.cx) >= 450 && Number(dot.attributes.cx) <= 530);
  assert.ok(Number(dot.attributes.cy) >= 8 && Number(dot.attributes.cy) <= 38);
  assert.equal(h.body.children.length, 0);
  assert.equal(h.frames.size, 0);
});

test('cancelling an active graphical flight removes the overlay and its pending callback', () => {
  const h = animationFixture();
  let arrived = 0;
  const counter = { getBoundingClientRect: () => ({ left: 400, top: 0, width: 100, height: 20 }) };
  const cancel = h.launch({ key: power1, label: 'L01', index: 0, origin: { x: 200, y: 300 }, counter, arrive: () => arrived++ });
  h.frame(0);
  assert.equal(h.body.children.length, 1);
  cancel();
  h.frame(3000);
  assert.equal(arrived, 0);
  assert.equal(h.body.children.length, 0);
  assert.equal(h.frames.size, 0);
});
