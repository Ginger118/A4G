'use strict';

// This relief is cartographic scenery. BOS fields and observations determine
// the nodes and radar profiles independently of its synthetic elevations.
function createSurveyTerrain(sea, project, colors) {
  const canvas = document.createElement('canvas');
  canvas.className = 'survey-terrain';
  canvas.setAttribute('aria-hidden', 'true');
  sea.prepend(canvas);
  const ctx = canvas.getContext('2d');
  const tileWidth = 384, columns = 24, rows = 80;
  const dx = tileWidth / columns, dz = .16, minDepth = -4;
  const interval = .125;
  const cache = new Map();
  let lastView = '', lastPaint = -Infinity;

  function elevation(x, z) {
    const u = x / 230 + .56 * Math.sin(.91 * z + x / 940);
    const v = z * .94 + .47 * Math.sin(x / 320 - z * .34);
    return .78 * Math.cos(u * 1.43 + .51 * v) + .54 * Math.sin(v * 1.46 - .65 * u)
      + .25 * Math.cos(2.38 * u + .97 * v) + .13 * Math.sin(2.17 * v - .71 * u);
  }

  function contours(tile) {
    if (cache.has(tile)) return cache.get(tile);
    const heights = Array.from({length: rows + 1}, (_, j) =>
      Array.from({length: columns + 1}, (_, i) => elevation(tile * tileWidth + i * dx, minDepth + j * dz)));
    const paths = [[], []];
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < columns; i++) {
        const v = [heights[j][i], heights[j][i + 1], heights[j + 1][i + 1], heights[j + 1][i]];
        const first = Math.ceil(Math.min(...v) / interval);
        const last = Math.floor(Math.max(...v) / interval);
        for (let k = first; k <= last; k++) {
          const h = k * interval, hits = [];
          const x = tile * tileWidth + i * dx, z = minDepth + j * dz;
          const corners = [[x,z], [x+dx,z], [x+dx,z+dz], [x,z+dz]];
          for (let n = 0; n < 4; n++) {
            const next = (n + 1) % 4;
            if ((v[n] > h) === (v[next] > h)) continue;
            const t = (h - v[n]) / (v[next] - v[n]);
            hits.push([corners[n][0] + t * (corners[next][0] - corners[n][0]), corners[n][1] + t * (corners[next][1] - corners[n][1])]);
          }
          // Resolve a saddle by the side of the level containing its centre.
          if (hits.length === 4 && (v.reduce((a,b) => a+b, 0) / 4 > h) !== (v[0] > h)) hits.push(hits.shift());
          const target = paths[k % 4 === 0 ? 1 : 0];
          for (let n = 0; n + 1 < hits.length; n += 2) target.push([...hits[n], ...hits[n+1]]);
        }
      }
    }
    if (cache.size >= 24) cache.delete(cache.keys().next().value);
    cache.set(tile, paths);
    return paths;
  }

  return function draw(view) {
    const {width, height, ratio, x, z, lift, shifts, layer, now, reduced} = view;
    if (!width || !height) return;
    const viewKey = [width, height, ratio, Math.round(x), Math.round(z*height*.15),
      Math.round(lift), layer, ...shifts.map(Math.round)].join('/');
    if (viewKey === lastView) return;
    const resized = canvas.width !== Math.round(width*ratio) || canvas.height !== Math.round(height*ratio);
    if (!resized && !reduced && now-lastPaint < 56) return;
    if (resized) { canvas.width = Math.round(width*ratio); canvas.height = Math.round(height*ratio); }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, width, height);
    lastView = viewKey; lastPaint = now;
    const leftTile = Math.floor((x - width*.74 - 32)/tileWidth);
    const rightTile = Math.floor((x + width*.74 + 32)/tileWidth);
    const left = leftTile * tileWidth, right = (rightTile+1) * tileWidth;

    // Bilinear projection keeps neighbouring contour segments continuous.
    // Canvas and the interpolated lattice are rebuilt only as the view moves.
    const sx = 32, sz = .25;
    const lattice = Array.from({length: Math.ceil(rows*dz/sz) + 2}, (_, j) =>
      Array.from({length: (right-left)/sx + 2}, (_, i) => project(left+i*sx, minDepth+j*sz, 0)));
    function vertex(world, depth, move) {
      const u = (world-left)/sx, v = (depth-minDepth)/sz;
      const i = Math.floor(u), j = Math.floor(v), a = u-i, b = v-j;
      const top = lattice[j], bottom = lattice[j+1];
      const px = (1-b)*(top[i].x*(1-a)+top[i+1].x*a) + b*(bottom[i].x*(1-a)+bottom[i+1].x*a);
      const py = (1-b)*(top[i].y*(1-a)+top[i+1].y*a) + b*(bottom[i].y*(1-a)+bottom[i+1].y*a);
      if (move) ctx.moveTo(px,py); else ctx.lineTo(px,py);
    }
    const tiles = Array.from({length: rightTile-leftTile+1}, (_, i) => contours(leftTile+i));
    for (const grade of [0,1]) {
      ctx.beginPath();
      for (const paths of tiles) for (const [x1,z1,x2,z2] of paths[grade]) {
        vertex(x1,z1,true); vertex(x2,z2,false);
      }
      ctx.strokeStyle = grade ? colors.major : colors.minor;
      ctx.lineWidth = grade ? 1.05 : .78;
      ctx.stroke();
    }
    shifts.forEach((_, depth) => {
      ctx.beginPath();
      for (let world = left; world <= right; world += sx) vertex(world,depth,world===left);
      ctx.strokeStyle = depth === layer ? colors.active : colors.layer;
      ctx.lineWidth = depth === layer ? 1.6 : 1;
      ctx.stroke();
    });
  };
}
