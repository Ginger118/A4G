// The two projections use the same nodes and relationships from the workbook index.
const tierNames = ['网架', '属性、配置与断面', '仿真组件实例', '业务实体与当前实例', '业务接口', '实体指标', '空间 / 时间聚合', '时空聚合'];
const sceneClamp = (value, min, max) => Math.max(min, Math.min(max, value));
const scenePath = points => 'M' + points.map(p => p.map(v => v.toFixed(1)).join(' ')).join('L');
const stackHome = {yaw: -.15, pitch: .12};
const clampPitch = pitch => sceneClamp(pitch, -1.30, 1.35);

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
    this.yaw = stackHome.yaw;
    this.pitch = stackHome.pitch;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)');
    this.svg.setAttribute('tabindex', '0');
    this.bindNavigation();
    // Inspect a connection in place before opening the node's own readings.
    const preview = target => {
      const id = target?.closest?.('[data-node]')?.dataset.node;
      if (this.focusId || this.previewId === id) return;
      this.previewId = id;
      if (this.edgeLocations) this.drawEdges(this.edgeLocations);
    };
    for (const event of ['pointerover','focusin']) this.groups.points.addEventListener(event, e => preview(e.target));
    for (const event of ['pointerout','focusout']) this.groups.points.addEventListener(event, e => preview(e.relatedTarget));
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
      this.stopTravel();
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
      if (this.mode === 'wave' && !e.ctrlKey && !e.metaKey) {
        const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? rect.width : 1;
        this.travel(e.shiftKey ? e.deltaY : e.deltaX, e.shiftKey ? 0 : e.deltaY, unit * this.viewport().w / rect.width);
        return;
      }
      zoomAt(Math.exp(-e.deltaY * (e.deltaMode === 1 ? .035 : .002)), (e.clientX - rect.x) / rect.width, (e.clientY - rect.y) / rect.height);
    }, {passive:false});
    svg.addEventListener('pointerdown', e => {
      if (e.button !== 0 || !e.isPrimary) return;
      this.stopTravel();this.suppressClick = false;
      drag = {id:e.pointerId, x:e.clientX, y:e.clientY, pan:[...this.pan], yaw:this.yaw, pitch:this.pitch, rotate:this.mode === 'stack' && !e.shiftKey};
    });
    svg.addEventListener('pointermove', e => {
      if (!drag || drag.id !== e.pointerId) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.hypot(dx, dy) < 4 && !this.suppressClick) return;
      this.suppressClick = true;
      svg.setPointerCapture(e.pointerId);
      svg.classList.add('dragging');
      if (drag.rotate) {
        this.yaw = drag.yaw + dx * .006;
        this.pitch = clampPitch(drag.pitch + dy * .005);
      } else {
        const s = this.viewport().w / svg.getBoundingClientRect().width;
        this.pan = [drag.pan[0] - dx * s, drag.pan[1] - dy * s];
      }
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
        const x = ({ArrowLeft:-1, ArrowRight:1})[e.key] || 0;
        const y = ({ArrowUp:-1, ArrowDown:1})[e.key] || 0;
        if (this.mode === 'stack' && !e.shiftKey) {
          this.yaw += x * .15;
          this.pitch = clampPitch(this.pitch - y * .10);
        } else {
          this.pan[0] += x * delta;
          this.pan[1] += y * delta;
        }
        this.draw();
      } else return;
      e.preventDefault();
    });
  }

  reset() {
    this.stopTravel();
    this.zoom = 1;
    this.pan = [0, 0];
    this.yaw = stackHome.yaw;
    this.pitch = stackHome.pitch;
    this.draw();
  }

  setMode(mode) {
    if (this.mode === mode) return;
    this.stopTravel();this.mode = mode;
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

  travel(dx, dy, unit) {
    const view = this.viewport();
    const widest = Math.max(1,...this.levels.map(row=>row.length));
    const target = this.travelTarget || [...this.pan];
    target[0] = sceneClamp(target[0]+dx*unit,-widest*75,widest*75);
    target[1] = sceneClamp(target[1]+dy*unit,-view.h*.45,view.h*.45);
    this.travelTarget = target;
    if(this.travelFrame)return;
    const step = () => {
      const t = this.reduced.matches ? 1 : .19;
      this.pan = this.pan.map((value,i)=>value+(target[i]-value)*t);
      this.draw();
      if(Math.hypot(target[0]-this.pan[0],target[1]-this.pan[1])>.1)
        this.travelFrame=requestAnimationFrame(step);
      else {this.travelFrame=null;this.travelTarget=null}
    };
    step();
  }
  stopTravel() {
    cancelAnimationFrame(this.travelFrame);this.travelFrame=null;this.travelTarget=null;
  }
  set(data) {
    const focusId = data.selected === 'grid' ? 'grid/' + data.station?.id : data.selected || null;
    if (focusId !== this.focusId) {
      this.landOnSelection = Boolean(focusId);
      this.focusId = focusId;
      this.focusStarted = performance.now();
      this.radarStarted = null;
      this.axes = [];
      if (!focusId) this.overviewCamera = null;
    }
    if (Array.isArray(data.axes)) this.axes = data.axes;
    if (focusId && this.axes?.length && this.radarStarted == null) {
      const layer = data.nodes.find(n => n.id === data.selected)?.layer;
      this.radarStarted = Math.max(performance.now(), this.focusStarted + 320 + (layer >= 2 ? 400 : 0));
    }
    this.data = data;
    const signature = JSON.stringify(data.nodes.map(n => [n.id, n.label, n.layer, n.scope, n.family]));
    if (signature !== this.signature) {
      this.signature = signature;
      this.buildPoints(data.nodes);
    }
    this.draw();
  }

  buildPoints(nodes) {
    const g = this.groups.points;
    g.replaceChildren();
    this.entries = [];
    this.byId = new Map();
    this.levels = Array.from({length:8}, () => []);
    for (const node of nodes) this.levels[node.layer]?.push(node);
    const names = new Intl.Collator('zh-CN', {numeric:true});
    for (const [layer, row] of this.levels.entries()) {
      if (!row.length) continue;
      const n = row.length;
      row.sort((a, b) => names.compare(a.family || '', b.family || '') || names.compare(a.label, b.label));
      row.forEach((node, index) => {
        const entry = {node, index, waveU:(index - (n - 1) / 2) * 150};
        // A sunflower disk keeps the sparse layers central and distributes dense rows over the whole floor.
        const angle = index * Math.PI * (3 - Math.sqrt(5)), radius = n === 1 ? 0 : .91 * Math.sqrt((index + .55) / n);
        entry.disk = [Math.cos(angle) * radius, Math.sin(angle) * radius];
        entry.g = this.el('g', g, {class:'point', 'data-node':node.id, 'data-layer':layer, 'aria-label':'L' + layer + ' ' + node.label, style:'--tier:var(--tier-' + layer + ')'});
        this.el('title', entry.g, {}, node.label);
        entry.hitSize = n > 45 ? 7 : 11;
        entry.pinSize = n > 65 ? 3 : n > 25 ? 3.8 : 5;
        entry.hit = this.el('circle', entry.g, {class:'hit', r:entry.hitSize});
        const glyph = {1:'M-4 -4H4V4H-4Z',2:'M0 -5L5 0L0 5L-5 0Z',
          4:'M-6 -3.5H6V3.5H-6Z',5:'M0 -6L5.5 4H-5.5Z',
          6:'M0 -5L5 0L0 5L-5 0Z',7:'M0 -6L5 -3V3L0 6L-5 3V-3Z'}[layer];
        entry.pin = glyph ? this.el('path',entry.g,{class:'pin',d:glyph}) :
          this.el('circle', entry.g, {class:'pin', r:entry.pinSize});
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
  wavePoint(offset, depth, phase = 0) {
    const x = this.width * .555 + offset, u = offset / 360;
    const crease = Math.cos(depth * Math.PI) ** 2;
    const rise = 9 * Math.cos(u * 3.3 + depth * .85) + 4.6 * Math.sin(u * 6.7 + depth) - 2.5 * crease * Math.cos(u * 13 + depth);
    return [x, this.height * (.099 + (7 - depth) * .133) + rise + 2.5 * Math.sin(u * 4.6 + depth * .8 + phase)];
  }

  stackCamera() {
    const {width, height, pitch, yaw} = this, camera = this.camera;
    if (camera && camera.width === width && camera.height === height && camera.pitch === pitch && camera.yaw === yaw) return camera;
    const radius = width * .365, step = height * .118;
    const rise = radius * Math.sin(pitch), separation = step * Math.cos(pitch);
    // Fit the projected cylinder at every angle, then apply the user's pan/zoom.
    const fit = Math.min(1, height * .47 / (Math.abs(rise) + 3.5 * separation));
    this.camera = {width, height, yaw, pitch, cos: Math.cos(yaw), sin: Math.sin(yaw),
      centerX: width * .56, centerY: height * .492, radius: radius * fit,
      rise: rise * fit, separation: separation * fit};
    return this.camera;
  }

  diskPoint(layer, u, v) {
    const camera = this.stackCamera();
    const x = u * camera.cos - v * camera.sin, depth = u * camera.sin + v * camera.cos;
    return [camera.centerX + x * camera.radius, camera.centerY + (3.5 - layer) * camera.separation + depth * camera.rise];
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
    const a = this.wavePoint(entry.waveU, entry.node.layer);
    const b = this.diskPoint(entry.node.layer, ...entry.disk);
    return a.map((v, i) => v + (b[i] - v) * this.mix);
  }

  drawTerrain() {
    const view = this.viewport(), offset = view.x - this.width * .555;
    const first = Math.floor(offset / 300) * 300, last = Math.ceil((offset + view.w) / 300) * 300;
    const key = [this.width, this.height, this.mix, this.yaw, this.pitch, this.signature, this.reduced.matches, first, last].join('|');
    if (key === this.terrainKey) {
      this.placeTierLabels();
      return;
    }
    this.terrainKey = key;
    const g = this.groups.terrain;
    g.replaceChildren();
    this.waveSurface = null;
    if (this.mix < 1) {
      const wave = this.el('g', g, {class:'wave-surface', opacity:1 - this.mix});
      this.waveSurface = wave;
      const cols = Array.from({length:1 + (last - first) / 30}, (_, i) => first + i * 30);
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
      const camera = this.stackCamera(), c = camera.centerX, rx = camera.radius, ry = Math.abs(camera.rise);
      const sweep = camera.rise < 0 ? 1 : 0;
      const top = this.diskPoint(7, 0, 0)[1], base = this.diskPoint(0, 0, 0)[1];
      const rim = y => 'M' + (c - rx) + ' ' + y + ' a' + rx + ' ' + ry + ' 0 0 ' + sweep + ' ' + (rx * 2) + ' 0';
      this.el('path', stack, {d:rim(top) + ' V' + base + ' a' + rx + ' ' + ry + ' 0 0 ' + (1 - sweep) + ' ' + (-rx * 2) + ' 0 Z', class:'cylinder-wall'});
      for (let i = 0; i < 8; i++) {
        const angle = i * Math.PI / 4;
        if (Math.sin(angle + this.yaw) < 0) continue;
        const u = Math.cos(angle), v = Math.sin(angle);
        this.el('path', stack, {d:scenePath([this.diskPoint(7, u, v), this.diskPoint(0, u, v)]), class:'seam'});
      }
      for (let i = 0; i <= 7; i++) {
        const l = camera.rise < 0 ? 7 - i : i;
        const cy = this.diskPoint(l, 0, 0)[1];
        this.el('ellipse', stack, {cx:c, cy, rx, ry, class:'floor', style:'--tier:var(--tier-' + l + ')'});
        this.el('path', stack, {d:rim(cy), class:'floor-rim', stroke:'var(--tier-' + l + ')'});
      }
    }
    for (let l = 7; l >= 1; l--) this.tierLabel(g, l, this.levels[l].length);
  }

  tierLabel(parent, layer, count) {
    const g = this.el('g', parent, {class:'tier-key', 'data-tier':layer, style:'--tier:var(--tier-' + layer + ')'});
    this.placeTierLabel(g, layer, this.viewport());
    this.el('path', g, {d:'M0 0H15'});
    this.el('text', g, {x:21, y:4, class:'tier'}, 'L' + layer + '  ' + tierNames[layer]);
    if (this.data.chain && layer===2 && count===0 && this.stackCamera().separation*this.zoom>=31){
      this.el('text',g,{x:21,y:21,class:'tier-count'},'本实体无组件导出');
    } else if (count && (this.mix < 1 || this.stackCamera().separation * this.zoom >= 31)) {
      this.el('text', g, {x:21, y:21, class:'tier-count'}, count + (layer === 0 ? ' 座厂站' : ' 个节点'));
    }
  }

  placeTierLabels() {
    const view = this.viewport();
    for (const label of this.groups.terrain.querySelectorAll('.tier-key')) {
      this.placeTierLabel(label, Number(label.dataset.tier), view);
    }
  }

  placeTierLabel(label, layer, view) {
    const x = view.x + 17 / this.zoom;
    const waveY = this.wavePoint(x - this.width * .555, layer)[1];
    const camera = this.stackCamera(), minimumGap = 20 / this.zoom;
    let diskY = this.diskPoint(layer, 0, 0)[1];
    if (camera.separation < minimumGap) {
      const inset = 3.5 * minimumGap + 11 / this.zoom;
      const middle = sceneClamp(camera.centerY, view.y + inset, view.y + view.h - inset);
      diskY = middle + (3.5 - layer) * minimumGap;
    }
    const y = waveY + (diskY - waveY) * this.mix;
    label.setAttribute('transform', 'translate(' + x + ' ' + y + ') scale(' + 1 / this.zoom + ')');
  }

  drawGrid(locations, focused = false) {
    const g = this.groups.grid;
    g.replaceChildren();
    g.setAttribute('opacity', this.mix);
    g.style.pointerEvents = this.mode === 'stack' ? '' : 'none';
    if (!this.mix && this.mode !== 'stack') return;
    const {stations = [], lines = [], station} = this.data;
    const selectedGrid = this.data.selected === 'grid' && station;
    if (focused && !selectedGrid && !this.data.chain) return;
    const visibleStations = selectedGrid && !this.data.chain ? stations.filter(s => s.id === station.id) : stations;
    const located = stations.filter(s => Number.isFinite(s.props.x) && Number.isFinite(s.props.y));
    const extent = key => {
      const vs = located.map(s => s.props[key]);
      return [Math.min(...vs), Math.max(...vs)];
    };
    const xs = extent('x'), ys = extent('y');
    const normal = (v, [min, max]) => min === max ? 0 : (2 * (v - min) / (max - min) - 1);
    const positions = new Map(), stationNames = new Map(), occupied = new Set();
    stations.forEach((s, i) => {
      let u, v;
      if (Number.isFinite(s.props.x) && Number.isFinite(s.props.y)) {
        u = normal(s.props.x, xs) * .83; v = normal(s.props.y, ys) * .83;
        const r = Math.max(1, Math.hypot(u, v) / .95); u /= r; v /= r;
      } else { const a = 2 * Math.PI * i / stations.length; u = .94 * Math.cos(a); v = .94 * Math.sin(a); }
      let p = this.diskPoint(0, u, v);
      while (occupied.has(p.map(n => Math.round(n / 5)).join(','))) p = [p[0] + 5, p[1] + 3];
      occupied.add(p.map(n => Math.round(n / 5)).join(','));
      positions.set(s.id, p);stationNames.set(s.id,s.name);
    });
    for (const line of selectedGrid && !this.data.chain ? [] : lines) {
      const a = positions.get(line.props.station1Id), b = positions.get(line.props.station2Id);
      if (!a || !b) continue;
      const d=scenePath([a,b]);
      const path=this.el('path',g,{d,fill:'none',stroke:'transparent','stroke-width':8,'data-grid-line':line.key,
        'aria-label':'网架线路 '+stationNames.get(line.props.station1Id)+' 至 '+stationNames.get(line.props.station2Id)});
      this.action(path,()=>this.select(line.key));
      const chosen=this.data.chain&&this.byId.has(line.key);
      const nearby=[line.props.station1Id,line.props.station2Id].includes(station?.id);
      const style=chosen?'stroke:var(--accent);stroke-width:2.2':this.data.chain&&!nearby?'opacity:.28':'';
      this.el('path',g,{d,class:'grid-line','pointer-events':'none',style});
    }
    for (const s of selectedGrid && !this.data.chain ? [] : visibleStations) {
      const a = positions.get(s.id), b = locations.get(s.key);
      if (a && b) this.el('path', g, {d:scenePath([a,b]), class:'grid-feed'});
    }
    this.tierLabel(g, 0, visibleStations.length);
    const labels = [];
    for (const s of visibleStations) {
      const [x, y] = positions.get(s.id), chosen = (this.data.chain || this.data.selected === 'grid') && s.id === station?.id;
      const group = this.el('g', g, {class:'point grid-point' + (chosen ? ' chosen' : ''), 'data-grid':s.name, 'aria-label':'网架 ' + s.name, transform:'translate(' + x + ' ' + y + ') scale(' + (1 / this.zoom) + ')'});
      const caption = s.name + ' · ' + (s.family === 'power_station' ? '发电厂' : '变电站');
      this.el('title', group, {}, caption);
      this.el('circle', group, {class:'hit', r:6});
      this.el('circle', group, {class:'pin', r:chosen ? 5 : 3.5});
      const labelWidth = Math.min(170, caption.length * 10 + 8) / this.zoom;
      const visible = chosen || (Math.abs(this.pitch) < .98 &&
        !labels.some(([px, py, w]) => Math.abs(y - py) < 15 / this.zoom && Math.abs(x - px) < (w + labelWidth) / 2));
      if (visible) labels.push([x, y, labelWidth]);
      this.el('text', group, {y:15, 'text-anchor':'middle', class:'node-name' + (visible ? ' labelled' : '')}, caption);
      this.action(group, () => this.gridSelect(s));
    }
  }

  focusTiming(now, hasRadar) {
    if (!this.focusId) return {approach:0, progress:0, axisAge:0, advancing:false};
    if (this.reduced.matches) return {approach:1, progress:1, axisAge:1000, advancing:false};
    const elapsed = now - this.focusStarted;
    const approach = sceneClamp(elapsed / 320, 0, 1);
    const axisAge = hasRadar ? now - this.radarStarted : 0;
    const pending = !hasRadar && this.mode === 'wave' && this.data.axes == null;
    const progress = hasRadar ? .28 * approach + .72 * sceneClamp(axisAge / 870, 0, 1) : approach * (pending ? .28 : 1);
    return {approach:approach * approach * (3 - 2 * approach), progress, axisAge,
      advancing:approach < 1 || (hasRadar && axisAge < 870)};
  }

  draw() {
    if (!this.entries) return;
    if (!this.focusId && this.mix === 0) {
      const widest = Math.max(...this.levels.map(row => row.length)) - 1;
      const limit = Math.max(0, widest) * 75 + this.width * .18;
      this.pan[0] = sceneClamp(this.pan[0], -limit, limit);
    }
    this.applyViewport();
    this.packFloors();
    const active = this.byId.get(this.data.selected), focused = Boolean(this.focusId);
    const locations = new Map(this.entries.map(e => [e.node.id, this.project(e)]));
    const radar = active && this.axes?.length > 0;
    const timing = this.focusTiming(performance.now(), radar);
    this.svg.dataset.focusPhase = !focused ? 'overview' : timing.progress < 1 ? 'opening' : 'focused';
    this.svg.dataset.focusProgress = timing.progress.toFixed(3);
    const view = this.viewport();
    let center;
    if(active && this.data.chain){
      center=[view.x+view.w*.75, view.y+view.h*.27];
    } else if (active) {
      center = locations.get(active.node.id);
      if(this.landOnSelection){
        this.stopTravel();
        this.landOnSelection=false;
        const delta=center[0]-(view.x+view.w*.55);
        if(Math.abs(delta)>1)this.travel(delta,0,1);
      }
      if(radar){
        const radius = Math.min(100,view.w*this.zoom*.17,view.h*this.zoom*.15)/this.zoom;
        center = [center[0],sceneClamp(center[1],radius+24/this.zoom,this.height-radius-20/this.zoom)];
        for(const [key,point] of locations){
          if(key===active.node.id)continue;
          const dx=point[0]-center[0],dy=point[1]-center[1];
          const gap=radius+42/this.zoom;
          if(Math.abs(dy)<gap && Math.abs(dx)<gap){
            point[0]+=(dx<0?-1:1)*(gap-Math.abs(dx))*(1-Math.abs(dy)/gap)*timing.progress;
          }
        }
        locations.set(active.node.id,center);
      }
    }
    this.drawTerrain();
    this.drawGrid(locations);
    this.drawEdges(locations);
    this.positionPoints(locations, active, radar);
    if (radar) {
      const radius = Math.min(this.axes.length === 1 ? 55 : this.axes.length === 2 ? 86 : 133,
        100, view.w * this.zoom * .17, view.h * this.zoom * .15);
      this.drawRadar(center, this.data.chain ? Math.min(87,radius) : radius, active.node, this.axes, timing.axisAge);
      if(this.data.chain){
        const pt=locations.get(active.node.id);
        this.el('path', this.groups.edges, {d:scenePath([pt,center]),class:'selected-connection'});
      }
    } else {
      this.groups.radar.replaceChildren();
      this.radar = null;
    }
    // A mode morph and a focus animation can overlap. Keep at most one
    // outstanding focus frame even when an input event requests a redraw.
    if (timing.advancing && this.focusFrame == null) {
      this.focusFrame = requestAnimationFrame(() => { this.focusFrame = null; this.draw(); });
    }
  }

  drawEdges(locations) {
    this.edgeLocations = locations;
    const all = [], picked = [];
    for (const [from, to] of this.data.edges) {
      const a = locations.get(from), b = locations.get(to);
      if (!a || !b) continue;
      const highlight=this.focusId||this.previewId;
      const hovered = highlight && (from === highlight || to === highlight);
      // Each station also fans out to the same RPC entries. Draw these cross-tier
      // relations on demand; the quiet overview follows adjacent tiers.
      if (!this.data.chain && !hovered && (this.previewId || Math.abs(this.byId.get(from).node.layer - this.byId.get(to).node.layer) > 1)) continue;
      const path = 'M' + a.join(' ') + 'C' + a[0] + ' ' + (a[1] * .45 + b[1] * .55) + ' ' + b[0] + ' ' + (b[1] * .45 + a[1] * .55) + ' ' + b.join(' ');
      if (hovered) picked.push(path);
      else all.push(path);
    }
    const g = this.groups.edges;
    g.replaceChildren();
    this.el('path', g, {d:all.join(' '), class:'connection', opacity:Math.min(.30, (1 + this.mix * .3) * 3 / Math.sqrt(all.length || 1))});
    this.el('path', g, {d:picked.join(' '), class:'selected-connection', opacity:Math.min(.88, 1.65 / Math.sqrt(picked.length || 1))});
  }

  positionPoints(locations, active, hasRadar) {
    const view = this.viewport(), candidates = [];
    for (const entry of this.entries) {
      const [x, y] = locations.get(entry.node.id), selected = entry === active;
      const visible = x >= view.x && x <= view.x + view.w && y >= view.y && y <= view.y + view.h;
      entry.g.style.display = visible ? '' : 'none';
      entry.g.setAttribute('tabindex', visible ? '0' : '-1');
      entry.g.setAttribute('aria-hidden', String(!visible));
      if (!visible) continue;
      entry.g.setAttribute('transform', 'translate(' + x.toFixed(1) + ' ' + y.toFixed(1) + ') scale(' + (1 / this.zoom) + ')');
      entry.g.classList.toggle('chosen', selected);
      entry.g.classList.toggle('radar-owner', Boolean(selected && hasRadar && !this.data.chain));
      entry.text.classList.remove('labelled');
      if (this.data.chain || !(selected && hasRadar)) candidates.push(entry);
    }
    const labelled = [];
    candidates.sort((a, b) => this.levels[a.node.layer].length - this.levels[b.node.layer].length);
    for (const entry of candidates) {
      const [x,y] = locations.get(entry.node.id);
      const w = Math.min(180, Math.max(36, entry.shortLabel.length * 10)) / this.zoom;
      if (entry !== active && (x - w / 2 < view.x + 135 / this.zoom || labelled.some(([a,b,s]) =>
        Math.abs(y - b) < 21 / this.zoom && Math.abs(x - a) < (s + w) / 2 + 10 / this.zoom))) continue;
      entry.text.classList.add('labelled');
      labelled.push([x, y, w]);
    }
  }

  buildRadar(node, axes) {
    const host = this.groups.radar;
    host.replaceChildren();
    const box = this.el('g', host, {'data-radar':node.id});
    const mesh = ['radar-face', 'radar-mesh', 'radar-mesh'].map(cls =>
      this.el(axes.length === 1 ? 'circle' : 'path', box, {class:cls}));
    const spokes = this.el('path', box, {class:'radar-spoke'});
    const profile = this.el('path', box);
    const title = this.el('text', box, {class:'radar-title', 'text-anchor':'middle'}, axes[0]?.qualifier ? node.label+' · '+axes[0].qualifier : node.label);
    const stride = Math.max(1, Math.ceil(axes.length / 8));
    const entries = axes.map((axis, i) => {
      const angle = axes.length === 2 ? (i ? -Math.PI / 4 : -3 * Math.PI / 4) : i * Math.PI * 2 / axes.length - Math.PI / 2;
      const direction = [Math.cos(angle), Math.sin(angle)];
      const value = axis.value==null?'未提供':String(axis.value)+(axis.unit||''), full = axis.label + ' · ' + value;
      const group = this.el('g', box, {class:'radar-axis', 'data-axis-index':i, 'aria-label':full});
      this.el('title', group, {}, full);
      const pin = this.el('g', group);
      this.el('circle', pin, {r:8, class:'hit'});
      this.el('circle', pin, {r:3.2, class:Number.isFinite(axis.r) ? 'reading' : 'unobserved'});
      const name = axis.label.length > 10 ? axis.label.slice(0, 9) + '…' : axis.label;
      const shownValue = value.length > 14 ? value.slice(0, 13) + '…' : value;
      const caption = name + ' · ' + shownValue;
      const width = Math.ceil([...caption].reduce((n,c) => n + (c.charCodeAt(0) < 128 ? 6.8 : 11.5), 0)) + 12;
      const tag = this.el('g', group, {class:'axis-tag'});
      this.el('rect', tag, {x:-width/2, y:-10, width, height:20, rx:4});
      this.el('text', tag, {y:4, 'text-anchor':'middle'}, caption);
      const mark = (key, index) => {
        if (this.radar?.box === box && this.radar[key] !== index) {
          this.radar[key] = index;
          this.draw();
        }
      };
      group.addEventListener('pointerenter', () => mark('hover', i));
      group.addEventListener('pointerleave', () => mark('hover', null));
      group.addEventListener('focus', () => mark('keyboard', i));
      group.addEventListener('blur', () => mark('keyboard', null));
      this.action(group, () => this.axisSelect(i));
      return {direction, pin, tag, width, regular:i % stride === 0};
    });
    this.radar = {nodeId:node.id, axes, box, mesh, spokes, profile, title, entries};
  }

  drawRadar(center, radius, node, axes, age) {
    if (this.radar?.nodeId !== node.id || this.radar.axes !== axes) this.buildRadar(node, axes);
    const {box, mesh, spokes, profile, title, entries} = this.radar;
    const ease = t => 1 - (1 - sceneClamp(t, 0, 1)) ** 3;
    const opening = ease(age / 720), r = 4 + (radius - 4) * opening;
    const pt = (i, distance) => entries[i].direction.map(v => v * distance);
    const view = this.viewport(), scale = this.zoom;
    box.setAttribute('transform', 'translate(' + center.join(' ') + ') scale(' + 1 / scale + ')');
    mesh.forEach((ring, i) => {
      const size = r * (3 - i) / 3;
      if (axes.length === 1) ring.setAttribute('r', size);
      else {
        const vertices = entries.map((_, i) => pt(i, size));
        if (axes.length === 2) vertices.unshift([0, 0]);
        ring.setAttribute('d', scenePath(vertices) + 'Z');
      }
    });
    spokes.setAttribute('d', entries.map((_, i) => scenePath([[0,0], pt(i,r)])).join(' '));
    const points = [], tags = [];
    const inspected = this.radar.keyboard ?? this.radar.hover;
    entries.forEach(({pin, tag, width, regular}, i) => {
      const elapsed = sceneClamp((age - i * 220 / Math.max(1, entries.length - 1)) / 650, 0, 1);
      const fraction = axes[i].r;
      const point = Number.isFinite(fraction) ? pt(i, r * sceneClamp(fraction, 0, 1) * ease(elapsed)) : null;
      points.push(point);
      const pinPoint = point || pt(i,r);
      pin.setAttribute('transform', 'translate(' + pinPoint.join(' ') + ')');
      pin.setAttribute('opacity', elapsed);
      if (!regular && i !== inspected) { tag.setAttribute('display', 'none'); return; }
      const [tx,y] = pt(i,r + 15), dx = entries[i].direction[0];
      const edge = Math.abs(dx) < .2 ? tx : tx + Math.sign(dx) * width / 2;
      const left = (view.x - center[0]) * scale + width / 2 + 4;
      const right = (view.x + view.w - center[0]) * scale - width / 2 - 4;
      tags.push({i, tag, x:sceneClamp(edge, left, right), y, width, elapsed});
    });
    // Prioritise the inspected axis when two annotations would occupy the same space.
    tags.sort((a,b) => Number(b.i === inspected) - Number(a.i === inspected));
    const visible = [];
    for (const label of tags) {
      const {tag, x, y, width, elapsed} = label;
      if (visible.some(p => Math.abs(p.y - y) < 23 && Math.abs(p.x - x) < (p.width + width) / 2 + 4)) {
        tag.setAttribute('display', 'none');
        continue;
      }
      visible.push(label);
      tag.removeAttribute('display');
      tag.setAttribute('transform', 'translate(' + x + ' ' + y + ')');
      tag.setAttribute('opacity', sceneClamp((elapsed - .3) / .7, 0, 1));
    }
    if (points.length >= 2 && points.every(Boolean)) {
      profile.setAttribute('class','profile');
      profile.setAttribute('d', scenePath(points.length === 2 ? [[0,0], ...points] : points) + 'Z');
    } else {
      const segments = points.map((p,i) => p ? scenePath([points.length > 2 && points[(i + points.length - 1) % points.length] || [0,0], p]) : '');
      profile.setAttribute('class','profile-segment');
      profile.setAttribute('d',segments.join(' '));
    }
    title.setAttribute('y', -r - 38);
    const available = Math.min(view.w * scale * .85, 320);
    if (node.label.length * 15 > available) {
      title.setAttribute('textLength', available);
      title.setAttribute('lengthAdjust','spacingAndGlyphs');
    } else title.removeAttribute('textLength');
  }
}
