import { borders, lakes, shields, states, towns } from './geography.ts';

import { classify, type Point, type Route } from './model.ts';

export const world = ([lng, lat]: Point): Point => [(lng + 180) / 360, (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2];

export type Project = (p: Point) => Point;

export function viewport(roads: Route[], width: number, height: number, zoom: number, pan: Point, inset = 0) {
  const points = roads.flatMap(r => r.line.map(world));
  let left = 1,
    right = 0,
    top = 1,
    bottom = 0;
  for (const [x, y] of points) {
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  const scale = Math.min(2 ** 17 * 256, width * .76 / (right - left || 1e-9), Math.max(110, height - 325) / (bottom - top || 1e-9)) * 2 ** zoom;
  // Draw beneath the floating planner, but fit the route in the unobscured area.
  const ox = inset + width / 2 + pan[0] - scale * (left + right) / 2;
  const oy = height / 2 - 40 + pan[1] - scale * (top + bottom) / 2;
  const project: Project = p => {
    const [x, y] = world(p);
    return [ox + x * scale, oy + y * scale];
  };
  return {
    scale,
    project,
    ox,
    oy,
    width: width + inset,
    height
  };
}

export type View = ReturnType<typeof viewport>;

export function tiles({
  ox,
  oy,
  scale,
  width,
  height
}: View, zoomOverride?: number) {
  const natural = Math.min(18, Math.max(0, Math.round(Math.log2(scale / 256))));
  const z = zoomOverride === undefined ? natural : Math.min(18, Math.max(0, zoomOverride));
  const count = 2 ** z;
  const size = scale / count,
    items = [];
  const i0 = Math.floor(-ox / size);
  const i1 = Math.ceil((width - ox) / size);
  const j0 = Math.max(0, Math.floor(-oy / size));
  const j1 = Math.min(count, Math.ceil((height - oy) / size));
  for (let i = i0; i < i1; i++) {
    const wrappedX = ((i % count) + count) % count;
    for (let j = j0; j < j1; j++) {
      items.push({
        key: `${z}/${i}/${j}`,
        url: `https://tile.openstreetmap.org/${z}/${wrappedX}/${j}.png`,
        left: ox + i * size,
        top: oy + j * size,
        size: size + .35
      });
    }
  }
  return items;
}

export function path(c: CanvasRenderingContext2D, line: Point[], project: Project) {
  c.beginPath();
  for (const p of line) c.lineTo(...project(p));
}

export function prepare(canvas: HTMLCanvasElement, v: View) {
  const d = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = v.width * d;
  canvas.height = v.height * d;
  const c = canvas.getContext('2d')!;
  c.scale(d, d);
  return c;
}

export function illustration(c: CanvasRenderingContext2D, v: View) {
  const {
    project: p,
    width,
    height,
    scale
  } = v;
  let seed = 475;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  c.fillStyle = '#f3f3ef';
  c.fillRect(0, 0, width, height);
  const unit = scale / 60000;
  for (let i = 0; i < 1700; i++) {
    const x = -89.7 + 9.6 * random(),
      y = 39.2 + 5.4 * random();
    const radius = (random() * .04 + .007) * (y > 42.3 ? 1.65 : 1);
    c.fillStyle = i % 3 ? '#e1efdd' : '#d6ead5';
    const shape: Point[] = Array.from({
      length: 13
    }, (_, j) => {
      const r = (.4 + random()) * radius;
      return [x + Math.cos(j * .49) * r, y + Math.sin(j * .49) * r * .68];
    });
    path(c, shape, p);
    c.fill();
  }
  for (const [, x, y, big] of [...towns, ['', -87.63, 41.88, 2], ['', -83.05, 42.33, 2]] as typeof towns) {
    for (let j = 0; j < 24; j++) {
      const r = big === 2 ? .43 : big ? .145 : .075;
      const [a, b] = p([x + (random() - .6) * r, y + (random() - .6) * r]);
      c.fillStyle = '#e9e9e7';
      c.fillRect(a, b, r * unit * random() * 75, r * unit * random() * 75);
    }
  }
  for (let i = 0; i < 180; i++) {
    const x = -90 + random() * 10,
      y = 39 + random() * 6;
    const pts: Point[] = Array.from({
      length: 26
    }, (_, n) => [x + n * .028, y + .04 * Math.sin(n * .4) + random() * .045 + n * .006]);
    c.strokeStyle = '#cde5f5';
    c.lineWidth = 1;
    path(c, pts, p);
    c.stroke();
  }
  for (let j = 0; j < 2; j++) {
    for (let i = 0; i < 150; i++) {
      const pts: Point[] = [];
      for (let n = 0; n < 35; n++) {
        const a = i * .067 + random() * .011 + Math.floor(n / 5) * .007,
          b = n * .32;
        pts.push(j ? [-90 + a, 39 + b] : [-90 + b, 39 + a]);
      }
      c.strokeStyle = '#ffffff76';
      c.lineWidth = .9;
      path(c, pts, p);
      c.stroke();
    }
  }
  for (const [, x, y] of towns) {
    const near = towns.filter(t => t[1] !== x).sort((a, b) => Math.hypot(a[1] - x, a[2] - y) - Math.hypot(b[1] - x, b[2] - y));
    for (const [, xx, yy] of near.slice(0, 5)) {
      const pts: Point[] = Array.from({
        length: 10
      }, (_, i) => [x + (xx - x) * i / 9 + i % 3 * .012, y + (yy - y) * i / 9 + Math.sin(i * 1.8) * .013]);
      path(c, pts, p);
      c.strokeStyle = '#e0e3e3';
      c.lineWidth = 3;
      c.stroke();
      c.strokeStyle = '#fff';
      c.lineWidth = 2;
      c.stroke();
    }
  }
  c.setLineDash([5, 4]);
  c.strokeStyle = '#9dabb2';
  c.lineWidth = 1.2;
  for (const line of borders) {
    path(c, line, p);
    c.stroke();
  }
  c.setLineDash([]);
  for (const lake of lakes) {
    path(c, lake, p);
    c.fillStyle = '#b7defa';
    c.fill();
    c.strokeStyle = '#a8d7fa';
    c.stroke();
  }
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillStyle = '#3a779f';
  c.font = 'italic 500 14px -apple-system, sans-serif';
  c.fillText('Lake Michigan', ...p([-87.03, 42.68]));
  c.fillText('Lake Erie', ...p([-82.4, 41.72]));
  if (unit < .35) return;
  for (const [s, x, y] of states) {
    c.font = '600 12px Arial';
    c.fillStyle = '#778087';
    c.fillText(s.split('').join(' '), ...p([x, y]));
  }
  const labels: number[][] = [];
  for (const [s, x, y, big] of towns) {
    const [a, b] = p([x, y]);
    if (labels.some(([u, v]) => Math.abs(a - u) < 78 && Math.abs(b - v) < 22)) continue;
    labels.push([a, b]);
    c.font = big ? '600 14px -apple-system, sans-serif' : '500 12px -apple-system, sans-serif';
    c.lineWidth = 3;
    c.strokeStyle = '#ffffffdb';
    c.strokeText(s, a, b);
    c.fillStyle = big ? '#354156' : '#596574';
    c.fillText(s, a, b);
  }
  if (width < 660) return;
  for (const [x, y, num] of shields) {
    c.save();
    c.translate(...p([x, y]));
    c.beginPath();
    c.moveTo(-10, -8);
    c.lineTo(10, -8);
    c.quadraticCurveTo(11, 7, 0, 11);
    c.quadraticCurveTo(-11, 7, -10, -8);
    c.closePath();
    c.lineWidth = 2;
    c.strokeStyle = 'white';
    c.stroke();
    c.fillStyle = '#5379a7';
    c.fill();
    c.fillStyle = '#d66b6b';
    c.fillRect(-10, -8, 20, 4);
    c.fillStyle = 'white';
    c.font = 'bold 9px Arial';
    c.fillText(num, 0, 2);
    c.restore();
  }
}

// Build a small scalar field instead of repainting thousands of full-size gradients.
// A max kernel keeps overlapping roads from artificially inflating hazard intensity.
// Buffers are cached per canvas to avoid GC churn during 60fps forecast playback.
type HeatCache = {
  w: number;
  h: number;
  field: Float32Array;
  context: CanvasRenderingContext2D;
  image: ImageData;
};
const heatCache = new WeakMap<HTMLCanvasElement, HeatCache>();
const heatRamp = [[70, 163, 232], [60, 195, 210], [69, 202, 154], [254, 213, 87], [255, 148, 63], [248, 79, 84], [156, 36, 92]];
const riskPower = [.26, .48, .70, .88, 1];

export function heat(canvas: HTMLCanvasElement, v: View, roads: Route[], hour: number, load: number) {
  const step = 5,
    w = Math.ceil(v.width / step),
    h = Math.ceil(v.height / step);
  if (w <= 0 || h <= 0) return;
  let entry = heatCache.get(canvas);
  if (!entry || entry.w !== w || entry.h !== h) {
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const context = canvas.getContext('2d')!;
    entry = {
      w,
      h,
      field: new Float32Array(w * h),
      context,
      image: context.createImageData(w, h)
    };
    heatCache.set(canvas, entry);
  }
  const reuseImage = typeof HTMLCanvasElement !== 'undefined' && canvas instanceof HTMLCanvasElement;
  const { field, context } = entry;
  const image = reuseImage ? entry.image : context.createImageData(w, h);
  field.fill(0);
  const clamped = Math.max(0, Math.min(48, hour));
  const h0 = Math.floor(clamped),
    h1 = Math.min(48, h0 + 1),
    mix = clamped - h0;
  const radius = Math.min(38, Math.max(13, v.scale / 2900));
  for (const road of roads) for (const stop of road.stops) {
    const w0 = stop.hours[h0];
    let power = riskPower[classify(w0, load)] + Math.min(.09, w0[0] / 260);
    if (mix > 0 && h1 !== h0) {
      const w1 = stop.hours[h1];
      const p1 = riskPower[classify(w1, load)] + Math.min(.09, w1[0] / 260);
      power += (p1 - power) * mix;
    }
    const [a, b] = v.project(stop.p),
      u = a / step,
      t = b / step;
    const r = radius * (.88 + power * .48),
      r2 = r * r;
    const j0 = Math.max(0, Math.floor(t - r)),
      j1 = Math.min(h, t + r);
    const i0 = Math.max(0, Math.floor(u - r)),
      i1 = Math.min(w, u + r);
    for (let j = j0; j < j1; j++) {
      const row = j * w,
        dy2 = (j - t) * (j - t);
      for (let i = i0; i < i1; i++) {
        const dx = i - u;
        const f = 1 - (dx * dx + dy2) / r2;
        if (f > 0) {
          const val = power * f;
          if (val > field[row + i]) field[row + i] = val;
        }
      }
    }
  }
  const data = image.data;
  for (let i = 0; i < field.length; i++) {
    const n = field[i];
    if (n <= 0) {
      data[4 * i + 3] = 0;
      continue;
    }
    const x = Math.min(5.999, n * 6),
      index = Math.floor(x),
      frac = x - index;
    const c0 = heatRamp[index],
      c1 = heatRamp[index + 1];
    data[4 * i] = c0[0] + (c1[0] - c0[0]) * frac;
    data[4 * i + 1] = c0[1] + (c1[1] - c0[1]) * frac;
    data[4 * i + 2] = c0[2] + (c1[2] - c0[2]) * frac;
    data[4 * i + 3] = Math.min(155, Math.pow(n, 0.72) * 205);
  }
  context.putImageData(image, 0, 0);
}
