// The "Upswing" app icon: every file exists at the right size, is a full square, and is linked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { inflateSync } from 'node:zlib';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root));

// Width, height and whether any pixel is see-through (the phone turns those black).
function pngInfo(buf) {
  assert.equal(buf.toString('ascii', 1, 4), 'PNG');
  const w = buf.readUInt32BE(16);
  const hgt = buf.readUInt32BE(20);
  const colourType = buf[25];
  let i = 8;
  const idat = [];
  while (i < buf.length) {
    const len = buf.readUInt32BE(i);
    const type = buf.toString('ascii', i + 4, i + 8);
    if (type === 'IDAT') idat.push(buf.subarray(i + 8, i + 8 + len));
    i += 12 + len;
  }
  let transparent = false;
  if (colourType === 6) {
    const raw = inflateSync(Buffer.concat(idat));
    for (let y = 0; y < hgt && !transparent; y++) for (let x = 0; x < w; x++) if (raw[y * (w * 4 + 1) + 1 + x * 4 + 3] !== 255) { transparent = true; break; }
  }
  return { w, h: hgt, transparent };
}

test('icon files exist at the right sizes, full-bleed squares with no transparency', () => {
  for (const [file, size] of [['icons/apple-touch-icon.png', 180], ['icons/icon-192.png', 192], ['icons/icon-512.png', 512], ['icons/icon-maskable-512.png', 512], ['favicon.png', 32]]) {
    assert.ok(existsSync(new URL(file, root)), `${file} exists`);
    const info = pngInfo(read(file));
    assert.equal(info.w, size, file);
    assert.equal(info.h, size, file);
    assert.equal(info.transparent, false, `${file} has no see-through corners`);
  }
});

test('icons/icon.svg is the Upswing design', () => {
  const svg = read('icons/icon.svg').toString();
  for (const bit of ['M22 72 C38 72 46 42 74 32', 'M60 25 L77 31 L70 47', 'M30 22 L32 28 L38 30 L32 32 L30 38 L28 32 L22 30 L28 28 Z', '#FBF7EE', '#E8DDC8', '#1F3D2E', '#3F7A57', '#D9822F']) {
    assert.ok(svg.includes(bit), bit);
  }
});

test('the page, the manifest and the offline cache all point at the new icons', () => {
  const html = read('index.html').toString();
  assert.match(html, /<link rel="apple-touch-icon" href="icons\/apple-touch-icon\.png">/);
  assert.match(html, /<link rel="icon" type="image\/png" href="favicon\.png">/);
  assert.ok(!/<link[^>]*icon\.svg/.test(html), 'no old SVG favicon link');
  const m = JSON.parse(read('manifest.webmanifest').toString());
  assert.equal(m.background_color, '#FBF7EE');
  assert.deepEqual(m.icons.map((i) => [i.src, i.sizes, i.purpose]), [
    ['icons/icon-192.png', '192x192', 'any'], ['icons/icon-512.png', '512x512', 'any'], ['icons/icon-maskable-512.png', '512x512', 'maskable'],
  ]);
  const sw = read('sw.js').toString();
  for (const f of ['icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'favicon.png']) assert.ok(sw.includes(`'./${f}'`), f);
});
