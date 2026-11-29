// Percent budgets and goals: "Groceries: max 10% of total income".
// A percent rule is worked out fresh for each budget month from what actually landed that month,
// so it updates the moment a paycheck arrives or a bill changes. Percents are kept as hundredths of
// a percent (2.5% = 250) and the dollar amount is rounded to the cent only at the very last step.

import { sumCents } from './money.js';
import { checked, receiptMatches } from './calc.js';
import { formatPercent } from './budget.js';

export const QUICK_PICKS = [100, 500, 1000, 1500, 2000, 2500]; // 1%, 5%, 10%, 15%, 20%, 25%
export const BASE_TYPES = ['income', 'afterBills', 'source', 'category', 'goal'];

const byTime = (a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0);
const inMonth = (e, period, now) => e.at >= period.start && e.at < period.end && e.at <= now;

// ---------- The money a percent is "of" ----------
export function baseKey(base) {
  return base.type === 'income' || base.type === 'afterBills' ? base.type : `${base.type}:${base.ref}`;
}

export function baseLabel(state, base) {
  switch (base.type) {
    case 'income': return 'total income';
    case 'afterBills': return 'income after bills';
    case 'source': return `${base.ref} income`;
    case 'category': return `the ${base.ref} budget`;
    case 'goal': return `the ${state.goals.find((g) => g.id === base.ref)?.name ?? 'removed'} goal`;
    default: return 'income';
  }
}

// Everything a budget or goal could be a percent of. `self` is left out (nothing is a percent of itself).
export function baseOptions(state, self = null) {
  const opts = [
    { type: 'income', label: 'Total income' },
    { type: 'afterBills', label: 'Income after bills' },
    ...state.categories.income.map((c) => ({ type: 'source', ref: c, label: `${c} only` })),
    ...state.categories.expense.filter((c) => !(self?.type === 'category' && self.ref === c) && (Number.isSafeInteger(state.limits?.[c]) || state.limitRules?.[c]))
      .map((c) => ({ type: 'category', ref: c, label: `${c} budget` })),
    ...state.goals.filter((g) => !(self?.type === 'goal' && self.ref === g.id)).map((g) => ({ type: 'goal', ref: g.id, label: `${g.name} goal` })),
  ];
  // Nothing that depends on `self` (that would go round in a circle).
  return self ? opts.filter((o) => !dependsOn(state, o, self)) : opts;
}

function ruleOf(state, item) {
  if (item.type === 'category') return state.limitRules?.[item.ref] ?? null;
  if (item.type === 'goal') return state.goals.find((g) => g.id === item.ref)?.targetRule ?? null;
  return null;
}
// Does `base` (directly or through other percent rules) lead back to `self`?
function dependsOn(state, base, self, seen = new Set()) {
  if (base.type === self.type && base.ref === self.ref) return true;
  const key = baseKey(base);
  if (seen.has(key)) return false;
  seen.add(key);
  const r = ruleOf(state, base);
  return r ? dependsOn(state, r.base, self, seen) : false;
}

// The base for one budget month, worked out two ways, with a receipt of every item in it.
export function baseAmount(state, base, period, now, seen = new Set()) {
  const key = baseKey(base);
  if (seen.has(key)) return { ok: false, reason: 'circle' };
  const next = new Set(seen).add(key);
  let lines;
  if (base.type === 'income' || base.type === 'source' || base.type === 'afterBills') {
    const income = state.entries.filter((e) => e.type === 'income' && inMonth(e, period, now) && (base.type !== 'source' || e.category === base.ref)).sort(byTime);
    lines = income.map((e) => ({ label: e.name, at: e.at, cents: e.cents, type: 'income', category: e.category }));
    if (base.type === 'afterBills') {
      // Recurring bills that landed this month (rent, phone, subscriptions…)
      const bills = state.entries.filter((e) => e.type === 'expense' && e.recurringId && inMonth(e, period, now)).sort(byTime);
      lines.push(...bills.map((e) => ({ label: `Bill: ${e.name}`, at: e.at, cents: -e.cents, type: 'expense', category: e.category })));
    }
  } else if (base.type === 'category') {
    if (!state.categories.expense.includes(base.ref)) return { ok: false, reason: 'missing' };
    const l = resolveLimit(state, base.ref, period, now, next);
    if (l.limit === null) return { ok: false, reason: l.result?.reason === 'circle' ? 'circle' : l.waiting ? 'waiting' : 'nolimit' };
    lines = [{ label: `${base.ref} budget${l.rule ? ` (${formatPercent(l.rule.bp)} of ${baseLabel(state, l.rule.base)})` : ''}`, cents: l.limit, neutral: true }];
  } else if (base.type === 'goal') {
    const g = state.goals.find((x) => x.id === base.ref);
    if (!g) return { ok: false, reason: 'missing' };
    const t = g.targetRule ? goalTarget(state, g, period, now, next) : { ok: true, value: g.targetCents };
    if (!t.ok) return { ok: false, reason: t.reason ?? 'waiting' };
    lines = [{ label: `${g.name} goal`, cents: t.value, neutral: true }];
  } else {
    return { ok: false, reason: 'missing' };
  }
  const a = sumCents(lines.map((l) => l.cents));
  let b = 0;
  for (let i = lines.length - 1; i >= 0; i--) b += lines[i].cents;
  const v = checked(a, b);
  const receipt = { title: baseLabel(state, base), totalLabel: 'Total', lines };
  if (!v.ok || !receiptMatches(receipt, v.value)) return { ok: false, reason: 'unverified' };
  return { ok: true, value: v.value, receipt };
}

// ---------- bp% of an amount, rounded to the cent only at the end (half a cent rounds up) ----------
export function percentOf(baseCents, bp) {
  if (!Number.isSafeInteger(baseCents) || !Number.isInteger(bp) || bp <= 0 || baseCents < 0) return { ok: false };
  // Way A: plain numbers (exact while the product stays a safe integer).
  const product = baseCents * bp; // in 1/10000 of a cent
  const a = Number.isSafeInteger(product) ? Math.floor((product + 5000) / 10000) : NaN;
  // Way B: BigInt, exact for any size.
  const b = Number((BigInt(baseCents) * BigInt(bp) + 5000n) / 10000n);
  const v = checked(a, b);
  if (!v.ok) return { ok: false };
  return { ok: true, value: v.value, exact: BigInt(baseCents) * BigInt(bp) }; // exact in 1/10000 of a cent
}

// "$49.99975": the exact amount before rounding (from 1/10000 of a cent).
export function formatExactCents(exact) {
  const neg = exact < 0n;
  let x = neg ? -exact : exact;
  const dollars = x / 1000000n;
  x %= 1000000n;
  const frac = String(x).padStart(6, '0').replace(/0+$/, '');
  const body = `$${Number(dollars).toLocaleString('en-CA')}.${frac.length < 2 ? frac.padEnd(2, '0') : frac}`;
  return neg ? `−${body}` : body;
}

// A percent rule for one month: the base, then × percent, then the result (with a receipt).
export function percentResult(state, rule, period, now, seen = new Set()) {
  const base = baseAmount(state, rule.base, period, now, seen);
  if (!base.ok) return { ok: false, reason: base.reason, rule };
  if (base.value <= 0) return { ok: false, reason: 'zero', rule, base };
  const p = percentOf(base.value, rule.bp);
  if (!p.ok) return { ok: false, reason: 'unverified', rule };
  return {
    ok: true, value: p.value, rule, base,
    receipt: { kind: 'percent', title: `${formatPercent(rule.bp)} of ${baseLabel(state, rule.base)}`, base: base.receipt, baseValue: base.value, bp: rule.bp, exact: p.exact, result: p.value },
  };
}

// ---------- Category limits: a $ amount or a percent rule ----------
// Returns { limit (cents or null), rule, result, waiting }. A percent of a base that's $0 so far
// this month (or that was removed) has no limit yet, rather than a $0 limit that's instantly "over".
export function resolveLimit(state, category, period, now, seen = new Set()) {
  const rule = state.limitRules?.[category];
  if (!rule) {
    const limit = state.limits?.[category];
    return { limit: Number.isSafeInteger(limit) ? limit : null, rule: null };
  }
  const result = percentResult(state, rule, period, now, new Set(seen).add(`category:${category}`));
  return result.ok ? { limit: result.value, rule, result } : { limit: null, rule, result, waiting: true };
}

// A goal's target when it's a percent: worked out for this month (falls back to the last saved amount).
export function goalTarget(state, goal, period, now, seen = new Set()) {
  if (!goal.targetRule) return { ok: true, value: goal.targetCents };
  const r = percentResult(state, goal.targetRule, period, now, new Set(seen).add(`goal:${goal.id}`));
  return r.ok ? { ok: true, value: r.value, result: r } : { ok: false, reason: r.reason, result: r };
}

// Keeps each percent goal's saved target in step with this month's base (so everything that reads a
// goal's target sees the current amount). If the base is $0 so far, the last amount stays.
export function refreshGoalTargets(state, period, now) {
  let changed = false;
  for (const g of state.goals) {
    if (!g.targetRule) continue;
    const t = goalTarget(state, g, period, now);
    if (t.ok && t.value > 0 && t.value !== g.targetCents) { g.targetCents = t.value; changed = true; }
  }
  return changed;
}

// ---------- Gentle check: percent budgets of the same base adding up to more than 100% ----------
export function percentOver(state) {
  const groups = new Map();
  for (const [category, rule] of Object.entries(state.limitRules ?? {})) {
    const k = baseKey(rule.base);
    const g = groups.get(k) ?? { base: rule.base, bp: 0, categories: [] };
    g.bp += rule.bp;
    g.categories.push(category);
    groups.set(k, g);
  }
  return [...groups.values()].filter((g) => g.bp > 10000)
    .map((g) => ({ ...g, overBp: g.bp - 10000, text: `Your % budgets add up to ${formatPercent(g.bp)} of ${baseLabel(state, g.base)}, ${formatPercent(g.bp - 10000)} over.` }));
}

// A short, friendly reason when a percent can't be worked out.
export function percentProblem(state, result) {
  if (!result || result.ok) return null;
  const of = baseLabel(state, result.rule.base);
  switch (result.reason) {
    case 'zero': return `There's no ${of} yet this month, so this has no limit until money comes in.`;
    case 'waiting': case 'nolimit': return `${of[0].toUpperCase()}${of.slice(1)} doesn't have an amount yet this month.`;
    case 'missing': return `What this was a percent of has been removed. Pick another, or switch to a $ amount.`;
    case 'circle': return 'These percents point at each other in a circle. Pick a different base.';
    default: return "Couldn't double-check this, so it's not used.";
  }
}

export function cleanRule(r) {
  if (!r || typeof r !== 'object' || !Number.isInteger(r.bp) || r.bp <= 0 || r.bp > 10000) return null;
  const b = r.base;
  if (!b || !BASE_TYPES.includes(b.type)) return null;
  const base = b.type === 'income' || b.type === 'afterBills' ? { type: b.type } : typeof b.ref === 'string' && b.ref ? { type: b.type, ref: b.ref.slice(0, 64) } : null;
  return base ? { bp: r.bp, base } : null;
}
