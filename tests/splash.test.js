// The opening splash: the Upswing logo, calm motion, gone for good afterwards, never in the way of taps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const html = read('index.html');
const css = read('css/app.css');
const app = read('js/app.js');

test('the splash shows the Upswing logo, the same shapes as icons/icon.svg', () => {
  const splash = html.slice(html.indexOf('<div id="splash"'), html.indexOf('<div id="app">'));
  assert.ok(splash.length > 0, 'splash is in the page');
  for (const d of ['M22 72 C38 72 46 42 74 32', 'M60 25 L77 31 L70 47', 'M30 22 L32 28 L38 30 L32 32 L30 38 L28 32 L22 30 L28 28 Z']) {
    assert.ok(splash.includes(`d="${d}"`), d);
    assert.ok(read('icons/icon.svg').includes(`d="${d}"`), d);
  }
});

test('it never blocks taps, follows Appearance, and fades away even if the app code fails', () => {
  const rule = /#splash \{([^}]*)\}/.exec(css)[1];
  assert.match(rule, /pointer-events: none/);
  assert.match(rule, /background: var\(--bg\)/);
  assert.match(rule, /animation: splashAway [^;]* 3s forwards/);
});

test('calm motion only: ease-out, nothing bouncy, and about a second in total', () => {
  const block = css.slice(css.indexOf('/* ---------- Opening splash'), css.indexOf('/* ---------- Taps')).replace(/\/\*[\s\S]*?\*\//g, ''); // code only, not comments
  assert.ok(!/cubic-bezier\([^)]*-|ease-in-out|bounce|spring/i.test(block), 'no overshoot or bounce');
  // Each animation's delay + length ends by about 0.8 s.
  for (const m of block.matchAll(/animation: \w+ \.(\d+)s var\(--ease\)(?: \.(\d+)s)? both/g)) {
    const end = Number(`0.${m[1]}`) + (m[2] ? Number(`0.${m[2]}`) : 0);
    assert.ok(end <= 0.85, `${m[0]} ends at ${end}s`);
  }
  assert.match(app, /const SPLASH_MS = reducedMotion\(\) \? 700 : 850;/);
  assert.match(app, /const SPLASH_MAX_MS = 1600;/);
});

test('Reduce Motion: no movement, the logo just shows and fades out', () => {
  const reduce = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
  assert.match(reduce, /\*, \*::before, \*::after \{ animation: none !important;/);
  assert.match(reduce, /#splash \{ transition: opacity \.25s linear !important;/);
});

test('after the splash, the logo and app name are gone from the app\'s pages', () => {
  assert.match(app, /setTimeout\(\(\) => el\.remove\(\), 320\)/, 'the splash is removed from the page');
  assert.ok(!read('js/lock.js').includes("'My Budget'"), 'lock screen');
  assert.ok(!read('js/lock.js').includes('icons/icon'), 'lock screen logo');
  assert.ok(!read('js/views/setup.js').includes('setup-logo'), 'setup screen');
  assert.ok(!/'My Budget'\)/.test(app), 'screen titles');
});
