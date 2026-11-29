// Makes the PNG app icons from icons/icon.svg ("Upswing"), without changing the design.
// The SVG is used exactly as given; this script draws the same shapes and gradients as pixels
// (no outside tools), with 6×6 samples per pixel for smooth edges.
//   node tools/make-icons.mjs
import { deflateSync, crc32 } from 'node:zlib';
import { writeFileSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const svgText = readFileSync(resolve(root, 'icons', 'icon.svg'), 'utf8');

// ---------- The SVG's shapes (viewBox 0 0 100 100) ----------
// Checked against icons/icon.svg below, so the PNGs can never drift from it.
const SHAPES = {
  bg: { stops: [[0, '#FBF7EE'], [1, '#E8DDC8']] },                     // top → bottom
  swoosh: { d: 'M22 72 C38 72 46 42 74 32', curve: [[22, 72], [38, 72], [46, 42], [74, 32]], width: 11,
    grad: { from: [20, 72], to: [80, 28], stops: [[0, '#1F3D2E'], [0.6, '#3F7A57'], [1, '#D9822F']] } },
  arrow: { d: 'M60 25 L77 31 L70 47', points: [[60, 25], [77, 31], [70, 47]], width: 11, colour: '#D9822F' },
  star: { d: 'M30 22 L32 28 L38 30 L32 32 L30 38 L28 32 L22 30 L28 28 Z',
    points: [[30, 22], [32, 28], [38, 30], [32, 32], [30, 38], [28, 32], [22, 30], [28, 28]], colour: '#D9822F' },
};
for (const s of [SHAPES.swoosh, SHAPES.arrow, SHAPES.star]) {
  if (!svgText.includes(`d="${s.d}"`)) throw new Error(`icons/icon.svg changed: "${s.d}" not found. Update this script to match.`);
}
for (const c of ['#FBF7EE', '#E8DDC8', '#1F3D2E', '#3F7A57', '#D9822F']) if (!svgText.includes(c)) throw new Error(`icons/icon.svg is missing ${c}`);

// ---------- Colour helpers ----------
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
function gradient(stops, t) {
  const tt = Math.min(1, Math.max(0, t));
  for (let i = 1; i < stops.length; i++) {
    const [o1, c1] = stops[i - 1];
    const [o2, c2] = stops[i];
    if (tt <= o2) {
      const k = o2 === o1 ? 0 : (tt - o1) / (o2 - o1);
      const a = hex(c1);
      const b = hex(c2);
      return a.map((v, j) => v + (b[j] - v) * k);
    }
  }
  return hex(stops.at(-1)[1]);
}

// ---------- Geometry ----------
function segDist(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
// The curve as many short straight pieces (its round ends and joins come from the distance test).
const curvePts = (() => {
  const [p0, p1, p2, p3] = SHAPES.swoosh.curve;
  const out = [];
  for (let i = 0; i <= 400; i++) {
    const t = i / 400;
    const u = 1 - t;
    out.push([0, 1].map((k) => u * u * u * p0[k] + 3 * u * u * t * p1[k] + 3 * u * t * t * p2[k] + t * t * t * p3[k]));
  }
  return out;
})();
const polyDist = (px, py, pts) => { let d = Infinity; for (let i = 0; i < pts.length - 1; i++) d = Math.min(d, segDist(px, py, pts[i], pts[i + 1])); return d; };
// Quick test first: is the point anywhere near the shape's box (plus half the stroke)?
const box = (pts, pad) => { const xs = pts.map((p) => p[0]); const ys = pts.map((p) => p[1]); return [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad]; };
const inBox = (x, y, b) => x >= b[0] && y >= b[1] && x <= b[2] && y <= b[3];
function inside(px, py, pts) {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

// Colour at a point in the 0–100 space. art: where the artwork is drawn (scaled for maskable icons).
function sample(x, y, artScale) {
  let c = gradient(SHAPES.bg.stops, y / 100); // background always fills the whole square
  const ax = 50 + (x - 50) / artScale;
  const ay = 50 + (y - 50) / artScale;
  const { swoosh, arrow, star } = SHAPES;
  if (inBox(ax, ay, BOX.swoosh) && nearCurve(ax, ay) <= swoosh.width / 2) {
    const [fx, fy] = swoosh.grad.from;
    const [tx, ty] = swoosh.grad.to;
    const vx = tx - fx;
    const vy = ty - fy;
    c = gradient(swoosh.grad.stops, ((ax - fx) * vx + (ay - fy) * vy) / (vx * vx + vy * vy));
  }
  if (inBox(ax, ay, BOX.arrow) && polyDist(ax, ay, arrow.points) <= arrow.width / 2) c = hex(arrow.colour);
  if (inBox(ax, ay, BOX.star) && inside(ax, ay, star.points)) c = hex(star.colour);
  return c;
}

const BOX = { swoosh: box(curvePts, 6), arrow: box(SHAPES.arrow.points, 6), star: box(SHAPES.star.points, 0) };
// The curve in 20 coarse pieces: only the few near the point are measured exactly.
const COARSE = 20;
function nearCurve(x, y) {
  let best = Infinity;
  const per = (curvePts.length - 1) / COARSE;
  for (let i = 0; i < COARSE; i++) {
    const a = curvePts[Math.round(i * per)];
    const b = curvePts[Math.round((i + 1) * per)];
    if (segDist(x, y, a, b) > 8) continue; // far from this stretch of the curve
    for (let k = Math.round(i * per); k < Math.round((i + 1) * per); k++) best = Math.min(best, segDist(x, y, curvePts[k], curvePts[k + 1]));
  }
  return best;
}

function draw(size, { artScale = 1 } = {}) {
  const ss = 6;
  const raw = Buffer.alloc(size * (size * 4 + 1));
  for (let py = 0; py < size; py++) {
    raw[py * (size * 4 + 1)] = 0;
    for (let px = 0; px < size; px++) {
      const acc = [0, 0, 0];
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const c = sample(((px + (sx + 0.5) / ss) * 100) / size, ((py + (sy + 0.5) / ss) * 100) / size, artScale);
          acc[0] += c[0]; acc[1] += c[1]; acc[2] += c[2];
        }
      }
      const o = py * (size * 4 + 1) + 1 + px * 4;
      raw[o] = Math.round(acc[0] / (ss * ss));
      raw[o + 1] = Math.round(acc[1] / (ss * ss));
      raw[o + 2] = Math.round(acc[2] / (ss * ss));
      raw[o + 3] = 255; // full-bleed, no transparency (the phone rounds the corners itself)
    }
  }
  return png(size, raw);
}

function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0);
  return Buffer.concat([len, td, crc]);
}

function png(size, raw) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

const files = [
  ['icons/apple-touch-icon.png', 180],                     // iPhone home screen
  ['icons/icon-192.png', 192],                             // web app manifest
  ['icons/icon-512.png', 512],
  ['icons/icon-maskable-512.png', 512, { artScale: 0.8 }], // Android: artwork at 80% so nothing is cut off
  ['favicon.png', 32],                                     // browser tab
];
for (const [name, size, opts] of files) {
  writeFileSync(resolve(root, name), draw(size, opts));
  console.log('wrote', name);
}
