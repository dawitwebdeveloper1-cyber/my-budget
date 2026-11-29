// The opening splash (about 3 s): whip pan past "$" signs, the line draws, sparkle burst, one shine.
// Calm motion only, tap to skip, first open only, gone for good afterwards, never in the way of taps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const html = read('index.html');
const css = read('css/app.css');
const app = read('js/app.js');
const theme = read('js/theme.js');
const splashHtml = html.slice(html.indexOf('<div id="splash"'), html.indexOf('<div id="app">'));
const block = css.slice(css.indexOf('/* ---------- Opening splash'), css.indexOf('/* ---------- Taps')).replace(/\/\*[\s\S]*?\*\//g, ''); // code only

// animation: name duration easing delay → [start, end] in seconds
function timing(selector) {
  const rule = new RegExp(`${selector.replace(/[.$]/g, '\\$&')} \\{[^}]*animation: (\\w+) ([\\d.]+)s [^;]*?(?: ([\\d.]+)s)? both`).exec(block);
  assert.ok(rule, `${selector} has an animation`);
  const start = rule[3] ? Number(rule[3]) : 0;
  return [start, +(start + Number(rule[2])).toFixed(3)];
}

test('it is the real Upswing logo, unchanged', () => {
  for (const d of ['M22 72 C38 72 46 42 74 32', 'M60 25 L77 31 L70 47', 'M30 22 L32 28 L38 30 L32 32 L30 38 L28 32 L22 30 L28 28 Z']) {
    assert.ok(splashHtml.includes(`d="${d}"`), d);
    assert.ok(read('icons/icon.svg').includes(`d="${d}"`), d);
  }
  for (const c of ['#FBF7EE', '#E8DDC8', '#1F3D2E', '#3F7A57', '#D9822F']) assert.ok(splashHtml.includes(c), c);
});

test('the scenes play in the right order, about 3 seconds in total', () => {
  assert.deepEqual(timing('.splash-world'), [0, 0.7]);        // 1. whip pan
  assert.deepEqual(timing('.splash-jolt'), [0.7, 0.88]);      //    one small jolt on landing
  assert.deepEqual(timing('.splash-push'), [0.8, 1.95]);      // 2. slow push-in
  assert.deepEqual(timing('.splash-swoosh'), [0.8, 1.55]);    //    swoosh draws itself
  assert.deepEqual(timing('.splash-head'), [1.55, 1.95]);     //    then the arrowhead
  assert.deepEqual(timing('.splash-sparkle'), [1.95, 2.3]);   // 3. sparkle spins in
  assert.deepEqual(timing('.splash-rays'), [2, 2.42]);        //    burst of rays
  assert.deepEqual(timing('.splash-shine'), [2.35, 3.05]);    // 4. one shine
  assert.equal((splashHtml.match(/<span class="splash-dollar/g) ?? []).length, 4, 'faint "$" signs to whip past');
  assert.equal((splashHtml.match(/<path d="M[\d.]+ [\d.]+ [VHL]/g) ?? []).length, 8, '8 rays');
  assert.match(app, /const SPLASH_MS = reducedMotion\(\) \? 700 : 3050;/);
});

test('calm motion only: no bounce or overshoot, and the jolt settles straight back', () => {
  assert.ok(!/bounce|spring|ease-in-out/i.test(block));
  // No easing that overshoots (cubic-bezier y values outside 0–1).
  for (const m of block.matchAll(/cubic-bezier\(([^)]+)\)/g)) {
    const [, y1, , y2] = m[1].split(',').map(Number);
    assert.ok(y1 >= 0 && y1 <= 1 && y2 >= 0 && y2 <= 1, m[0]);
  }
  const jolt = /@keyframes camJolt \{([^]*?)\}\n/.exec(block)[1];
  assert.equal((jolt.match(/translateX/g) ?? []).length, 1, 'one nudge, then back: no wobble');
});

test('tap to skip works from the first moment and the tap doesn\'t press anything underneath', () => {
  assert.match(theme, /addEventListener\('pointerdown'/);
  assert.match(theme, /myBudgetSplashSkipped = true/);
  assert.match(theme, /document\.addEventListener\('click', swallow, true\)/);
  assert.match(app, /addEventListener\('splashskip'/);
});

test('only on first open: a reload in the same session doesn\'t replay it', () => {
  assert.match(theme, /sessionStorage\.getItem\('mybudget\.splashShown'\)/);
  assert.match(css, /html\.no-splash #splash \{ display: none; \}/);
});

test('follows Appearance, never blocks taps once fading or gone, and fades away even if the app code fails', () => {
  const rule = /#splash \{([^}]*)\}/.exec(block)[1];
  assert.match(rule, /background: var\(--bg\)/);
  assert.match(rule, /animation: splashAway [^;]* 6s forwards/);
  assert.match(block, /#splash\.out \{ opacity: 0; pointer-events: none; \}/);
  assert.match(app, /setTimeout\(\(\) => splashEl\.remove\(\), 320\)/, 'removed from the page afterwards');
});

test('Reduce Motion: no movement, the finished logo just shows and fades out', () => {
  const reduce = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
  assert.match(reduce, /\*, \*::before, \*::after \{ animation: none !important;/);
  assert.match(reduce, /#splash \{ transition: opacity/);
  // Resting styles are the finished look: the line fully drawn, extras invisible.
  assert.match(block, /\.splash-swoosh \{ stroke-dasharray: 100; stroke-dashoffset: 0;/);
  assert.match(block, /\.splash-rays \{[^}]*opacity: 0;/);
  assert.match(block, /\.splash-shine \{[^}]*opacity: 0;/);
});

test('after the splash, the logo and app name are gone from the app\'s pages', () => {
  assert.ok(!read('js/lock.js').includes("'My Budget'"), 'lock screen');
  assert.ok(!read('js/lock.js').includes('icons/icon'), 'lock screen logo');
  assert.ok(!read('js/views/setup.js').includes('setup-logo'), 'setup screen');
  assert.ok(!/'My Budget'\)/.test(app), 'screen titles');
});
