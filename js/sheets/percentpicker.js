// "$ amount" or "% of": the picker used for category limits and savings goal targets.
// Percent mode: what it's a percent of, quick picks (1–25%) or a custom percent (2.5% is fine),
// and the live dollar amount right under it, with "show me how".
import { h } from '../ui.js';
import { app } from '../state.js';
import { parseAmount, formatCents } from '../money.js';
import { nowStamp, budgetMonth } from '../dates.js';
import { formatPercent, parsePercent } from '../budget.js';
import { QUICK_PICKS, baseOptions, baseKey, baseLabel, percentResult, percentProblem } from '../percent.js';
import { howButton } from '../components.js';

// d: { mode: 'amount' | 'percent', amount: '1240.00', bp: 1000, custom: '', base: { type: 'income' } }
export function pickerState({ cents = null, rule = null } = {}) {
  return {
    mode: rule ? 'percent' : 'amount',
    amount: Number.isSafeInteger(cents) ? (cents / 100).toFixed(2) : '',
    bp: rule?.bp ?? 1000,
    custom: rule && !QUICK_PICKS.includes(rule.bp) ? formatPercent(rule.bp).replace('%', '') : '',
    base: rule?.base ?? { type: 'income' },
  };
}

// name: "Groceries"; word: "max" or "target"; self: { type: 'category' | 'goal', ref } (left out of the bases)
export function amountOrPercent(d, { name, word, self, amountLabel, placeholder = '0.00' }) {
  const box = h('div', { class: 'aop' });
  const draw = () => box.replaceChildren(...body().filter(Boolean));

  function body() {
    const seg = h('div', { class: 'seg small', role: 'group', 'aria-label': 'Amount or percent' },
      h('button', { 'aria-pressed': String(d.mode === 'amount'), onClick: () => { d.mode = 'amount'; draw(); } }, '$ amount'),
      h('button', { 'aria-pressed': String(d.mode === 'percent'), onClick: () => { d.mode = 'percent'; draw(); } }, '% of'));
    if (d.mode === 'amount') {
      return [seg, h('label', { class: 'field' }, h('span', {}, amountLabel),
        h('div', { class: 'money-input' }, h('span', { class: 'cur' }, '$'),
          h('input', { class: 'input', inputmode: 'decimal', placeholder, value: d.amount, onInput: (e) => { d.amount = e.target.value; } })))];
    }
    const opts = baseOptions(app.state, self);
    const sel = h('select', { class: 'input', 'aria-label': 'Percent of' },
      opts.map((o) => h('option', { value: baseKey(o), selected: baseKey(o) === baseKey(d.base) ? 'selected' : null }, o.label)));
    sel.addEventListener('change', () => { d.base = opts.find((o) => baseKey(o) === sel.value) ?? { type: 'income' }; drawLive(); });
    const customOn = d.custom !== '' || !QUICK_PICKS.includes(d.bp);
    const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Percent' },
      QUICK_PICKS.map((bp) => h('button', { class: 'chip', 'aria-pressed': String(!customOn && d.bp === bp), onClick: () => { d.bp = bp; d.custom = ''; draw(); } }, formatPercent(bp))),
      h('button', { class: 'chip', 'aria-pressed': String(customOn), onClick: () => { d.custom = d.custom || formatPercent(d.bp).replace('%', ''); draw(); box.querySelector('.pct-custom input')?.focus(); } }, 'Custom'));
    const custom = customOn ? h('div', { class: 'pct-input pct-custom' },
      h('input', { class: 'input', inputmode: 'decimal', placeholder: '2.5', value: d.custom, 'aria-label': 'Custom percent', onInput: (e) => { d.custom = e.target.value; const bp = parsePercent(d.custom); if (bp) d.bp = bp; drawLive(); } }),
      h('span', { class: 'cur-r' }, '%')) : null;
    const live = h('div', { class: 'aop-live' });
    const drawLive = () => live.replaceChildren(...liveLine());
    function liveLine() {
      const check = validate(d);
      if (!check.ok && check.error) return [h('p', { class: 'faint small-note' }, check.error)];
      const r = percentResult(app.state, check.rule, budgetMonth(nowStamp(), app.state.settings.monthStartDay), nowStamp());
      if (!r.ok) return [h('p', { class: 'faint small-note' }, percentProblem(app.state, r))];
      return [h('p', { class: 'aop-amount' }, `${name}: ${word} ${formatPercent(r.rule.bp)} of ${baseLabel(app.state, r.rule.base)} = `, h('b', { class: 'num' }, formatCents(r.value))),
        howButton(r)];
    }
    drawLive();
    return [seg, h('label', { class: 'field' }, h('span', {}, 'Percent of'), sel), chips, custom, live,
      h('p', { class: 'faint small-note' }, 'Worked out from what actually lands this month, so it updates when a paycheck comes in.')];
  }

  draw();
  return box;
}

// { ok, cents } for a $ amount (cents null = none), { ok, rule } for a percent, or { ok: false, error }.
export function validate(d, { allowEmpty = false } = {}) {
  if (d.mode === 'amount') {
    const raw = d.amount.trim();
    if (raw === '') return allowEmpty ? { ok: true, cents: null } : { ok: false, error: 'Enter an amount, like 200' };
    const cents = parseAmount(raw);
    return cents === null ? { ok: false, error: 'Enter an amount, like 200' } : { ok: true, cents };
  }
  const bp = d.custom !== '' ? parsePercent(d.custom) : d.bp;
  if (d.custom.trim().startsWith('-')) return { ok: false, error: "Percents can't be negative." };
  if (bp === null || !bp) return { ok: false, error: 'Enter a percent from 0.01 to 100, like 2.5' };
  return { ok: true, rule: { bp, base: d.base } };
}

// Can this percent be saved right now? (Not a percent of something that's $0 or missing.)
export function percentSaveCheck(rule) {
  const now = nowStamp();
  const r = percentResult(app.state, rule, budgetMonth(now, app.state.settings.monthStartDay), now);
  return r.ok ? { ok: true, result: r } : { ok: false, error: percentProblem(app.state, r) };
}
