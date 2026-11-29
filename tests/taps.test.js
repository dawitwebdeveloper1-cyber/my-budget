// Taps: no double-tap zoom, pinch zoom kept, no iPhone auto-zoom on text boxes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('pinch zoom stays on: the viewport tag never blocks zooming', () => {
  const tag = /<meta name="viewport" content="([^"]+)"/.exec(read('index.html'))[1];
  assert.ok(!/maximum-scale/.test(tag), tag);
  assert.ok(!/user-scalable\s*=\s*(no|0)/.test(tag), tag);
});

test('double-tap zoom is off everywhere, and text boxes are never under 16px', () => {
  const css = read('css/app.css');
  assert.match(css, /html, body, button, a, input, select, textarea[^{]*\{\s*touch-action: manipulation;/);
  assert.match(css, /input, select, textarea \{ font-size: max\(1rem, 16px\); \}/);
  // Every font size given to .input or its variants is at least 1rem (16px).
  for (const m of css.matchAll(/\.input[^{]*\{[^}]*font-size: ([\d.]+)rem/g)) assert.ok(Number(m[1]) >= 1, m[0]);
  // Rules whose selector names a text box (input, select, textarea), e.g. ".qa-name input { … }"
  for (const m of css.matchAll(/(?:^|[}\s,])(?:input|select|textarea)\b[^{};:]*\{[^}]*font-size: ([\d.]+)rem/gm)) assert.ok(Number(m[1]) >= 1, m[0]);
  // Classes put on text boxes in the app's code: their font size must be at least 16px too.
  for (const cls of ['small-select']) {
    const rule = new RegExp(`\\.${cls}[^{]*\\{[^}]*font-size: ([\\d.]+)rem`).exec(css);
    if (rule) assert.ok(Number(rule[1]) >= 1, rule[0]);
  }
});

test('closing a sheet lets go of the screen right away (taps behind it work)', () => {
  const ui = read('js/ui.js');
  assert.match(ui, /dlg\.close\(\);\s*dlg\.classList\.add\('leaving'\);\s*dlg\.show\(\);/);
  assert.match(read('css/app.css'), /dialog\.sheet\.leaving \{[^}]*pointer-events: none;/);
});
