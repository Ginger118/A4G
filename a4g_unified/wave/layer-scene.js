// The two projections use the same nodes and relationships from the workbook index.
const tierNames = ['网架', '厂架', '设备', '动态数据', '业务接口', '字段与实体指标', '时间 / 空间指标', '时空指标'];
const sceneClamp = (value, min, max) => Math.max(min, Math.min(max, value));
const scenePath = points => 'M' + points.map(p => p.map(v => v.toFixed(1)).join(' ')).join('L');

class LayerScene {
  constructor(select, gridSelect, axisSelect) {
    this.svg = document.querySelector('#scene');
    this.select = select;
    this.gridSelect = gridSelect;
    this.axisSelect = axisSelect;
    this.groups = Object.fromEntries(['terrain', 'grid', 'edges', 'points', 'radar'].map(id => [id, document.getElementById(id)]));
    this.mode = 'wave';
    this.mix = 0;
    this.width = 1000;
    this.height = 740;
    this.zoom = 1;
    this.pan = [0, 0];
    this.yaw = -.15;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.svg.setAttribute('tabindex', '0');
    this.bindNavigation();
    this.resize = new ResizeObserver(() => {
      const {width, height} = this.svg.getBoundingClientRect();
      if (!width || !height) return;
      const scale = sceneClamp(Math.min(width / 940, height / 660), .60, 1.45);
      this.width = width / scale;
      this.height = height / scale;
      this.draw();
    });
    this.resize.observe(this.svg);
  }

  el(tag, parent, attrs = {}, label) {
    const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attrs)) e.setAttribute(key, value);
    if (label != null) e.textContent = label;
    parent.append(e);
    return e;
  }

  action(element, run) {
    element.setAttribute('role', 'button');
    element.setAttribute('tabindex', '0');
    element.addEventListener('click', () => { if (!this.suppressClick) run(); });
    element.addEventListener('keydown', e => {
      if (['Enter', ' '].includes(e.key)) { e.preventDefault(); e.stopPropagation(); run(); }
    });
  }

  viewport() {
    const w = this.width / this.zoom, h = this.height / this.zoom;
    return {x:(this.width - w) / 2 + this.pan[0], y:(this.height - h) / 2 + this.pan[1], w, h};
  }

  applyViewport() {
    const {x, y, w, h} = this.viewport();
    this.svg.setAttribute('viewBox', [x, y, w, h].join(' '));
  }

  bindNavigation() {
    const svg = this.svg;
    let drag;
    const zoomAt = (factor, x, y) => {
      const before = this.viewport();
      this.zoom = sceneClamp(this.zoom * factor, .78, 6);
      const after = this.viewport();
      this.pan[0] += before.x - after.x + (before.w - after.w) * x;
      this.pan[1] += before.y - after.y + (before.h - after.h) * y;
      this.draw();
    };
    svg.addEventListener('wheel', e => {
      e.preventDefault();
      const rect = svg.getBoundingClientRect();
      zoomAt(Math.exp(-e.deltaY * (e.deltaMode === 1 ? .035 : .002)), (e.clientX - rect.x) / rect.width, (e.clientY - rect.y) / rect.height);
    }, {passive:false});
    svg.addEventListener('pointerdown', e => {
      if (e.button !== 0 || !e.isPrimary) return;
      this.suppressClick = false;
      drag = {id:e.pointerId, x:e.clientX, y:e.clientY, pan:[...this.pan], yaw:this.yaw, rotate:this.mode === 'stack' && !e.shiftKey};
    });
    svg.addEventListener('pointermove', e => {
      if (!drag || drag.id !== e.pointerId) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.hypot(dx, dy) < 4 && !this.suppressClick) return;
      this.suppressClick = true;
      svg.setPointerCapture(e.pointerId);
      svg.classList.add('dragging');
      const s = this.viewport().w / svg.getBoundingClientRect().width;
      if (drag.rotate) this.yaw = drag.yaw + dx * .006;
      else this.pan[0] = drag.pan[0] - dx * s;
      this.pan[1] = drag.pan[1] - dy * s;
      this.draw();
    });
    const finish = e => {
      if (!drag || drag.id !== e.pointerId) return;
      drag = null;
      svg.classList.remove('dragging');
      if (svg.hasPointerCapture(e.pointerId)) svg.releasePointerCapture(e.pointerId);
      setTimeout(() => { this.suppressClick = false; }, 0);
    };
    svg.addEventListener('pointerup', finish);
    svg.addEventListener('pointercancel', finish);
    svg.addEventListener('keydown', e => {
      if (e.target !== svg) return;
      const delta = 65 / this.zoom;
      if (e.key === '+' || e.key === '=') zoomAt(1.35, .5, .5);
      else if (e.key === '-') zoomAt(1 / 1.35, .5, .5);
      else if (e.key === 'Home') this.reset();
      else if (e.key.startsWith('Arrow')) {
        this.pan[0] += ({ArrowLeft:-delta, ArrowRight:delta})[e.key] || 0;
        this.pan[1] += ({ArrowUp:-delta, ArrowDown:delta})[e.key] || 0;
        this.draw();
      } else return;
      e.preventDefault();
    });
  }

  reset() {
    this.zoom = 1;
    this.pan = [0, 0];
    this.yaw = -.15;
    this.draw();
  }

  setMode(mode) {
    if (this.mode === mode) return;
    this.mode = mode;
    cancelAnimationFrame(this.frame);
    const start = performance.now(), from = this.mix, to = mode === 'stack' ? 1 : 0;
    this.zoom = 1;
    this.pan = [0, 0];
    const step = now => {
      const t = this.reduced.matches ? 1 : Math.min(1, (now - start) / 620);
      this.mix = from + (to - from) * t * t * (3 - 2 * t);
      this.draw();
      if (t < 1) this.frame = requestAnimationFrame(step);
    };
    step(start);
  }

  set(data) {
    const selectionChanged = data.selected !== this.data?.selected;
    this.data = data;
    const signature = JSON.stringify(data.nodes.map(n => [n.id, n.label, n.layer, n.scope, n.family]));
    if (signature !== this.signature) {
      this.signature = signature;
      this.buildPoints(data.nodes);
    }
    this.draw(selectionChanged);
  }

  buildPoints(nodes) {
    const g = this.groups.points;
    g.replaceChildren();
    this.entries = [];
    this.byId = new Map();
    this.levels = Array.from({length:8}, () => []);
    for (const node of nodes) this.levels[node.layer]?.push(node);
    for (const [layer, row] of this.levels.entries()) {
      if (!row.length) continue;
      const n = row.length;
      row.sort((a, b) => String(a.scope || '').localeCompare(String(b.scope || '')) || String(a.family || '').localeCompare(String(b.family || '')));
      const tracks = Math.min(7, Math.ceil(n / 30)), columns = Math.ceil(n / tracks);
      row.forEach((node, index) => {
        const col = Math.floor(index / tracks), track = index % tracks;
        const horizontal = columns === 1 ? 0 : (col - (columns - 1) / 2 + ((track % 2) - .5) * (tracks > 1 ? .35 : 0)) / ((columns - 1) / 2);
        const entry = {node, index, waveU:horizontal * Math.min(1, (n - 1) * .26), waveV:tracks === 1 ? 0 : (2 * track / (tracks - 1) - 1) * .35};
        // A sunflower disk keeps the sparse layers central and distributes dense rows over the whole floor.
        const angle = index * Math.PI * (3 - Math.sqrt(5)), radius = n === 1 ? 0 : .91 * Math.sqrt((index + .55) / n);
        entry.disk = [Math.cos(angle) * radius, Math.sin(angle) * radius];
        entry.g = this.el('g', g, {class:'point', 'data-node':node.id, 'data-layer':layer, 'aria-label':'L' + layer + ' ' + node.label, style:'--tier:var(--tier-' + layer + ')'});
        this.el('title', entry.g, {}, node.label);
        entry.hitSize = n > 45 ? 7 : 11;
        entry.pinSize = n > 65 ? 3 : n > 25 ? 3.8 : 5;
        entry.hit = this.el('circle', entry.g, {class:'hit', r:entry.hitSize});
        entry.pin = this.el('circle', entry.g, {class:'pin', r:entry.pinSize});
        const readable = node.label.replace(/([a-f0-9]{6})[a-f0-9]{12,}([a-f0-9]{4})/gi, '$1…$2');
        entry.shortLabel = readable.length > 21 ? readable.slice(0, 20) + '…' : readable;
        entry.text = this.el('text', entry.g, {class:'node-name', y:-10, 'text-anchor':'middle'}, entry.shortLabel);
        this.action(entry.g, () => this.select(node.id));
        this.entries.push(entry);
        this.byId.set(node.id, entry);
      });
    }
  }

  // A single continuous height field runs through all seven wave levels.
  wavePoint(u, depth, phase = 0) {
    const x = .555 + u * .395;
    const crease = Math.cos(depth * Math.PI) ** 2;
    const rise = 9 * Math.cos(u * 3.3 + depth * .85) + 4.6 * Math.sin(u * 6.7 + depth) - 2.5 * crease * Math.cos(u * 13 + depth);
    return [this.width * x, this.height * (.099 + (7 - depth) * .133) + rise + 2.5 * Math.sin(u * 4.6 + depth * .8 + phase)];
  }

  diskPoint(layer, u, v) {
    const cos = Math.cos(this.yaw), sin = Math.sin(this.yaw);
    const x = u * cos - v * sin, z = u * sin + v * cos;
    return [this.width * (.56 + x * .365), this.height * (.079 + (7 - layer) * .118 + z * .056)];
  }

  packFloors() {
    // Choose the number of rows from the projected ellipse so thin cylinder
    // floors retain enough space between points at the initial viewing angle.
    const key = [this.signature, this.width, this.height].join('|');
    if (key === this.packingKey) return;
    this.packingKey = key;
    const baseYaw = -.15, cos = Math.cos(baseYaw), sin = Math.sin(baseYaw);
    for (const nodes of this.levels) {
      if (nodes.length < 12) continue;
      const count = nodes.length, aspect = this.height * .056 / (this.width * .365);
      const rows = Math.max(2, Math.round(Math.sqrt(count * aspect * 1.24)));
      const bands = Array.from({length:rows}, (_, i) => {
        const z = (2 * (i + .5) / rows - 1) * .94;
        return {z, span:Math.sqrt(1 - z*z) * .96, seats:0};
      });
      const sum = bands.reduce((n, b) => n + b.span, 0);
      for (const band of bands) {
        const quota = count * band.span / sum;
        band.seats = Math.floor(quota);
        band.remainder = quota - band.seats;
      }
      const extra = count - bands.reduce((n, b) => n + b.seats, 0);
      const byRemainder = [...bands].sort((a,b) => b.remainder - a.remainder);
      for (let i=0; i<extra; i++) byRemainder[i].seats++;
      let index = 0;
      for (const band of bands) {
        for (let j=0; j<band.seats; j++) {
          const x = (2 * (j+.5) / band.seats - 1) * band.span, z = band.z;
          this.byId.get(nodes[index++].id).disk = [x*cos + z*sin, z*cos - x*sin];
        }
      }
    }
  }

  project(entry) {
    const a = this.wavePoint(entry.waveU, entry.node.layer + entry.waveV);
    const b = this.diskPoint(entry.node.layer, ...entry.disk);
    return a.map((v, i) => v + (b[i] - v) * this.mix);
  }

  drawTerrain() {
    const key = [this.width, this.height, this.mix, this.yaw, this.signature, this.reduced.matches].join('|');
    if (key === this.terrainKey) return;
    this.terrainKey = key;
    const g = this.groups.terrain;
    g.replaceChildren();
    if (this.mix < 1) {
      const wave = this.el('g', g, {class:'wave-surface', opacity:1 - this.mix});
      const cols = Array.from({length:45}, (_, i) => -1.42 + i * .061);
      const depths = Array.from({length:31}, (_, i) => .25 + i * .25);
      const ripple = (pathAt, attrs) => {
        const d = pathAt(0), line = this.el('path', wave, {...attrs, d});
        if (this.mix === 0 && !this.reduced.matches) {
          this.el('animate', line, {attributeName:'d', dur:'7.5s', repeatCount:'indefinite',
            values:[d, pathAt(Math.PI * .5), pathAt(Math.PI), pathAt(Math.PI * 1.5), d].join(';')});
        }
      };
      ripple(phase => depths.map(d => scenePath(cols.map(u => this.wavePoint(u, d, phase)))).join(' ') +
        cols.map(u => scenePath(depths.map(d => this.wavePoint(u, d, phase)))).join(' '), {class:'mesh'});
      for (let l = 1; l <= 7; l++) {
        ripple(phase => scenePath(cols.map(u => this.wavePoint(u, l, phase))), {class:'crest', stroke:'var(--tier-' + l + ')'});
      }
    }
    if (this.mix > 0) {
      const stack = this.el('g', g, {class:'stack-surface', opacity:this.mix});
      const c = this.width * .56, rx = this.width * .365, ry = this.height * .056;
      const top = this.diskPoint(7, 0, 0)[1], base = this.diskPoint(0, 0, 0)[1];
      this.el('path', stack, {d:'M' + (c - rx) + ' ' + top + ' a' + rx + ' ' + ry + ' 0 0 0 ' + (rx * 2) + ' 0 V' + base + ' a' + rx + ' ' + ry + ' 0 0 1 ' + (-rx * 2) + ' 0 Z', class:'cylinder-wall'});
      for (const angle of [0, Math.PI / 4, Math.PI / 2, 3 * Math.PI / 4, Math.PI]) {
        const u = Math.cos(angle - this.yaw), v = Math.sin(angle - this.yaw);
        this.el('path', stack, {d:scenePath([this.diskPoint(7, u, v), this.diskPoint(0, u, v)]), class:'seam'});
      }
      for (let l = 0; l <= 7; l++) {
        const cy = this.diskPoint(l, 0, 0)[1];
        this.el('ellipse', stack, {cx:c, cy, rx, ry, class:'floor', style:'--tier:var(--tier-' + l + ')'});
        this.el('path', stack, {d:'M' + (c - rx) + ' ' + cy + ' a' + rx + ' ' + ry + ' 0 0 0 ' + (rx * 2) + ' 0', class:'floor-rim', stroke:'var(--tier-' + l + ')'});
      }
    }
    for (let l = 7; l >= 1; l--) this.tierLabel(g, l, this.levels[l].length);
  }

  tierLabel(parent, layer, count) {
    const a = this.wavePoint(-1.28, layer)[1], b = this.diskPoint(layer, 0, 0)[1];
    const y = a + (b - a) * this.mix;
    const g = this.el('g', parent, {class:'tier-key', transform:'translate(17 ' + y + ')', style:'--tier:var(--tier-' + layer + ')'});
    this.el('path', g, {d:'M0 0H15'});
    this.el('text', g, {x:21, y:4, class:'tier'}, 'L' + layer + '  ' + tierNames[layer]);
    if (count) this.el('text', g, {x:21, y:21, class:'tier-count'}, count + (layer === 0 ? ' 座厂站' : ' 个节点'));
  }

  drawGrid(locations) {
    const g = this.groups.grid;
    g.replaceChildren();
    g.setAttribute('opacity', this.mix);
    g.style.pointerEvents = this.mode === 'stack' ? '' : 'none';
    if (!this.mix && this.mode !== 'stack') return;
    const {stations = [], lines = [], station} = this.data;
    const located = stations.filter(s => Number.isFinite(s.props.x) && Number.isFinite(s.props.y));
    const extent = key => {
      const vs = located.map(s => s.props[key]);
      return [Math.min(...vs), Math.max(...vs)];
    };
    const xs = extent('x'), ys = extent('y');
    const normal = (v, [min, max]) => min === max ? 0 : (2 * (v - min) / (max - min) - 1);
    const positions = new Map(), occupied = new Set();
    stations.forEach((s, i) => {
      let u, v;
      if (Number.isFinite(s.props.x) && Number.isFinite(s.props.y)) {
        u = normal(s.props.x, xs) * .83; v = normal(s.props.y, ys) * .83;
        const r = Math.max(1, Math.hypot(u, v) / .95); u /= r; v /= r;
      } else { const a = 2 * Math.PI * i / stations.length; u = .94 * Math.cos(a); v = .94 * Math.sin(a); }
      let p = this.diskPoint(0, u, v);
      while (occupied.has(p.map(n => Math.round(n / 5)).join(','))) p = [p[0] + 5, p[1] + 3];
      occupied.add(p.map(n => Math.round(n / 5)).join(','));
      positions.set(s.id, p);
    });
    for (const line of lines) {
      const a = positions.get(line.props.station1Id), b = positions.get(line.props.station2Id);
      if (a && b) this.el('path', g, {d:scenePath([a,b]), class:'grid-line'});
    }
    for (const s of stations) {
      const a = positions.get(s.id), b = locations.get(s.key);
      if (a && b) this.el('path', g, {d:scenePath([a,b]), class:'grid-feed'});
    }
    this.tierLabel(g, 0, stations.length);
    const labels = [];
    for (const s of stations) {
      const [x, y] = positions.get(s.id), chosen = this.data.selected === 'grid' && s.id === station?.id;
      const group = this.el('g', g, {class:'point grid-point' + (chosen ? ' chosen' : ''), 'data-grid':s.name, 'aria-label':'网架 ' + s.name, transform:'translate(' + x + ' ' + y + ') scale(' + (1 / this.zoom) + ')'});
      const caption = s.name + ' · ' + (s.family === 'power_station' ? '发电厂' : '变电站');
      this.el('title', group, {}, caption);
      this.el('circle', group, {class:'hit', r:6});
      this.el('circle', group, {class:'pin', r:chosen ? 5 : 3.5});
      const labelWidth = Math.min(170, caption.length * 10 + 8) / this.zoom;
      const visible = !labels.some(([px, py, w]) => Math.abs(y - py) < 15 / this.zoom && Math.abs(x - px) < (w + labelWidth) / 2);
      if (visible) labels.push([x, y, labelWidth]);
      this.el('text', group, {y:15, 'text-anchor':'middle', class:'node-name' + (visible ? ' labelled' : '')}, caption);
      this.action(group, () => this.gridSelect(s));
    }
  }

  draw(reveal = false) {
    this.applyViewport();
    if (!this.entries) return;
    this.packFloors();
    const active = this.byId.get(this.data.selected);
    const locations = new Map(this.entries.map(e => [e.node.id, this.project(e)]));
    let view = this.viewport();
    if (active && reveal && (this.zoom !== 1 || this.pan.some(Boolean))) {
      const [x, y] = locations.get(active.node.id);
      if (x < view.x || x > view.x + view.w || y < view.y || y > view.y + view.h) {
        this.pan = [x - this.width / 2, y - this.height / 2];
        this.applyViewport();
        view = this.viewport();
      }
    }
    const radar = this.mode === 'wave' && this.mix < .02 && active && this.data.axes?.length;
    const radius = Math.min(147, view.w * .20, view.h * .17, 147 / this.zoom);
    let center;
    if (radar) {
      const origin = locations.get(active.node.id);
      const visible = origin[0] >= view.x - radius && origin[0] <= view.x + view.w + radius && origin[1] >= view.y - radius && origin[1] <= view.y + view.h + radius;
      center = visible ? [
        sceneClamp(origin[0], view.x + radius + Math.min(90 / this.zoom, view.w * .13), view.x + view.w - radius - Math.min(90 / this.zoom, view.w * .13)),
        sceneClamp(origin[1], view.y + radius + 57 / this.zoom, view.y + view.h - radius - 32 / this.zoom)
      ] : origin;
      locations.set(active.node.id, center);
      for (const entry of this.entries) {
        if (entry === active) continue;
        const p = locations.get(entry.node.id);
        let dx = p[0] - center[0], dy = p[1] - center[1];
        const d = Math.hypot(dx, dy * 1.12), gap = radius + 37 / this.zoom;
        if (d >= gap) continue;
        if (d < .001) { dx = .4; dy = .5; }
        const shift = 1 + (gap - d) * .97 / Math.max(.5, d);
        locations.set(entry.node.id, [center[0] + dx * shift, center[1] + dy * shift]);
      }
    }
    this.drawTerrain();
    this.drawGrid(locations);
    this.drawEdges(locations, active);
    this.positionPoints(locations, active, center, radius);
    const box = this.groups.radar;
    box.replaceChildren();
    if (radar) this.drawRadar(box, center, radius, active.node, this.data.axes);
  }

  drawEdges(locations, active) {
    const all = [], picked = [];
    for (const [from, to] of this.data.edges) {
      const a = locations.get(from), b = locations.get(to);
      if (!a || !b) continue;
      const path = 'M' + a.join(' ') + 'C' + a[0] + ' ' + (a[1] * .45 + b[1] * .55) + ' ' + b[0] + ' ' + (b[1] * .45 + a[1] * .55) + ' ' + b.join(' ');
      if (active && (from === active.node.id || to === active.node.id)) picked.push(path);
      else all.push(path);
    }
    const g = this.groups.edges;
    g.replaceChildren();
    this.el('path', g, {d:all.join(' '), class:'connection', opacity:Math.min(.30, (1 + this.mix * .3) * 3 / Math.sqrt(all.length || 1))});
    this.el('path', g, {d:picked.join(' '), class:'selected-connection', opacity:Math.min(.88, 1.65 / Math.sqrt(picked.length || 1))});
  }

  positionPoints(locations, active, center, radius) {
    const labelled = [], view = this.viewport();
    const candidates = [];
    // Shrink only overlapping hit targets. A nearer node keeps its click even
    // when the cylinder is rotated edge-on or a radar displaces neighbours.
    const buckets = new Map(), cell = 13 / this.zoom;
    const bucketKey = (a,b) => a + ',' + b;
    for (const e of this.entries) {
      const [x,y] = locations.get(e.node.id), key = bucketKey(Math.floor(x/cell), Math.floor(y/cell));
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(e);
    }
    for (const entry of this.entries) {
      const [x,y] = locations.get(entry.node.id), selected = entry === active;
      const col = Math.floor(x/cell), row = Math.floor(y/cell);
      let space = entry.hitSize;
      for (let a=col-1; a<=col+1; a++) for (let b=row-1; b<=row+1; b++) {
        for (const near of buckets.get(bucketKey(a,b)) || []) {
          if (near === entry) continue;
          const [nx,ny] = locations.get(near.node.id);
          space = Math.min(space, Math.hypot(x-nx,y-ny) * this.zoom * .79);
        }
      }
      const hit = Math.max(.15, space).toFixed(1);
      if (entry.lastHit !== hit) {
        entry.lastHit = hit;
        entry.hit.setAttribute('r', hit);
        entry.pin.setAttribute('r', Math.min(entry.pinSize, space * .82).toFixed(1));
      }
      const g = entry.g;
      g.setAttribute('transform', 'translate(' + x.toFixed(1) + ' ' + y.toFixed(1) + ') scale(' + (1 / this.zoom) + ')');
      g.classList.toggle('chosen', selected);
      g.classList.toggle('radar-owner', !!center && selected);
      entry.text.classList.remove('labelled');
      if (x < view.x || x > view.x + view.w || y < view.y + 15 / this.zoom || y > view.y + view.h) continue;
      if (center && Math.abs(x - center[0]) < radius * 1.7 && Math.abs(y - center[1]) < radius * 1.4 + 14 / this.zoom) continue;
      candidates.push(entry);
    }
    // Sparse tiers and the active node get first choice of label space.
    candidates.sort((a, b) => Number(b === active) - Number(a === active) || this.levels[a.node.layer].length - this.levels[b.node.layer].length);
    for (const entry of candidates) {
      const [x,y] = locations.get(entry.node.id);
      const w = Math.min(180, Math.max(36, entry.shortLabel.length * 10)) / this.zoom;
      const n = this.levels[entry.node.layer].length;
      const stride = Math.max(1, Math.floor(n / (5 * this.zoom ** 1.8)));
      if (entry !== active && (x - w / 2 < 158 || entry.index % stride || labelled.some(([a,b,s]) => Math.abs(y-b) < 29 / this.zoom && Math.abs(x-a) < (s+w) / 2 + 12 / this.zoom))) continue;
      entry.text.classList.add('labelled');
      labelled.push([x, y, w]);
    }
  }

  drawRadar(parent, center, radius, node, axes) {
    // Scale the instrument in screen units, keeping its centre on the selected point.
    const box = this.el('g', parent, {transform:'translate(' + center.join(' ') + ') scale(' + (1 / this.zoom) + ')', 'data-radar':node.id});
    const r = radius * this.zoom, count = axes.length;
    const pt = (i, distance) => {
      const angle = count === 2 ? (i ? 0 : Math.PI) : i * Math.PI * 2 / count - Math.PI / 2;
      return [Math.cos(angle) * distance, Math.sin(angle) * distance];
    };
    const mesh = (size, cls) => count < 3 ? this.el('circle', box, {r:size, class:cls}) :
      this.el('path', box, {d:scenePath(axes.map((_, i) => pt(i, size))) + 'Z', class:cls});
    mesh(r, 'radar-face');
    mesh(r * 2 / 3, 'radar-mesh');
    mesh(r / 3, 'radar-mesh');
    const axisPaths = axes.map((_, i) => scenePath([[0,0], pt(i,r)]));
    this.el('path', box, {d:axisPaths.join(' '), class:'radar-spoke'});
    const points = axes.map((axis, i) => Number.isFinite(axis.r) ? pt(i, r * sceneClamp(axis.r, 0, 1)) : null);
    if (points.every(Boolean) && count > 2) this.el('path', box, {d:scenePath(points) + 'Z', class:'profile'});
    else {
      points.forEach((p,i) => {
        if (p) this.el('path', box, {d:scenePath([count > 2 && points[(i + count - 1) % count] || [0,0], p]), class:'profile-segment'});
      });
    }
    const title = this.el('text', box, {class:'radar-title', y:-r-38, 'text-anchor':'middle'}, node.label);
    if (node.label.length * 15 > r * 3.2) { title.setAttribute('textLength', r * 3.2); title.setAttribute('lengthAdjust', 'spacingAndGlyphs'); }
    const labelStride = Math.max(1, Math.ceil(count / 12));
    axes.forEach((axis,i) => {
      const value = axis.value ?? '未提供', full = axis.label + ' · ' + value;
      const p = points[i] || pt(i, r);
      const axisEl = this.el('g', box, {class:'radar-axis', 'data-axis-index':i, 'aria-label':full});
      this.el('title', axisEl, {}, full);
      this.el('circle', axisEl, {cx:p[0], cy:p[1], r:7, class:'hit'});
      this.el('circle', axisEl, {cx:p[0], cy:p[1], r:3.2, class:points[i] ? 'reading' : 'unobserved'});
      if (i % labelStride === 0) {
        const [tx,ty] = pt(i, r + 13);
        const anchor = Math.abs(tx) < 10 ? 'middle' : tx > 0 ? 'start' : 'end';
        const maxChars = count <= 5 ? 12 : 7;
        const text = axis.label.length > maxChars ? axis.label.slice(0,maxChars - 1) + '…' : axis.label;
        const width = Math.ceil([...text].reduce((n,c) => n + (c.charCodeAt(0) < 128 ? 6.5 : 11.5), 0)) + 12;
        const left = anchor === 'middle' ? -width/2 : anchor === 'end' ? -width : 0;
        const label = this.el('g', axisEl, {class:'axis-tag', transform:'translate(' + tx + ' ' + ty + ')'});
        this.el('rect', label, {x:left, y:-10, width, height:20, rx:4});
        this.el('text', label, {x:left + width / 2, y:4, 'text-anchor':'middle'}, text);
      }
      this.action(axisEl, () => this.axisSelect(i));
    });
  }
}
