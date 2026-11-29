// Percent-based budgets and goals.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { percentOf, formatExactCents, percentResult, resolveLimit, baseAmount, percentOver, refreshGoalTargets, baseOptions, cleanRule, percentProblem } from '../js/percent.js';
import { categoryBudgets, parsePercent } from '../js/budget.js';
import { freshState, cleanState } from '../js/store.js';
import { renameCategory, deleteCategory, deleteGoal } from '../js/ops.js';
import { budgetMonth } from '../js/dates.js';
import { receiptTotal } from '../js/calc.js';
import { formatCents } from '../js/money.js';

const NOW = '2026-11-26T12:00';
const month = budgetMonth(NOW, 1);
let n = 0;
const id = () => `p${++n}`;
const inc = (cents, at, category = 'Paycheck', name = 'Paycheck') => ({ id: id(), type: 'income', name, cents, at, category, note: '' });

// ---------- The examples you asked for ----------
test('10% of $3,200 = $320.00', () => {
  const r = percentOf(320000, 1000);
  assert.equal(r.value, 32000);
  assert.equal(formatCents(r.value), '$320.00');
});

test('2.5% of $1,999.99 = $50.00 (exactly $49.99975, rounded only at the end)', () => {
  const bp = parsePercent('2.5');
  assert.equal(bp, 250);
  const r = percentOf(199999, bp);
  assert.equal(formatExactCents(r.exact), '$49.99975');
  assert.equal(formatCents(r.value), '$50.00');
});

test('more rounding checks: half a cent rounds up, less rounds down; no drift', () => {
  assert.equal(percentOf(1, 5000).value, 1, '50% of 1¢ = 0.5¢ → 1¢');
  assert.equal(percentOf(1, 4999).value, 0, '49.99% of 1¢ → 0¢');
  assert.equal(percentOf(333, 3333).value, 111, '33.33% of $3.33 = $1.109889 → $1.11');
  assert.equal(percentOf(12345678, 1).value, 1235, '0.01% of $123,456.78 = $12.345678 → $12.35');
  assert.equal(percentOf(100000, 10000).value, 100000, '100% is the whole amount');
  // Against an independent calculation in plain decimals, for thousands of random cases.
  for (let i = 0; i < 5000; i++) {
    const base = Math.floor(Math.random() * 1e9);
    const bp = 1 + Math.floor(Math.random() * 10000);
    const exactTimes10000 = base * bp; // safe for these sizes
    const expected = Math.floor(exactTimes10000 / 10000) + (exactTimes10000 % 10000 >= 5000 ? 1 : 0);
    assert.equal(percentOf(base, bp).value, expected, `${bp / 100}% of ${base}¢`);
  }
  assert.equal(percentOf(1000, 0).ok, false);
  assert.equal(percentOf(-1000, 100).ok, false);
});

test('percents: decimals allowed, negatives and nonsense refused', () => {
  assert.equal(parsePercent('2.5'), 250);
  assert.equal(parsePercent('15'), 1500);
  assert.equal(parsePercent('0.01'), 1);
  assert.equal(parsePercent('-5'), null);
  assert.equal(parsePercent('101'), null);
  assert.equal(parsePercent('abc'), null);
  assert.equal(cleanRule({ bp: -100, base: { type: 'income' } }), null);
  assert.equal(cleanRule({ bp: 0, base: { type: 'income' } }), null);
  assert.deepEqual(cleanRule({ bp: 1000, base: { type: 'source', ref: 'Paycheck' } }), { bp: 1000, base: { type: 'source', ref: 'Paycheck' } });
});

// ---------- Bases ----------
function state() {
  const s = freshState();
  s.entries.push(inc(160000, '2026-11-06T09:00'), inc(160000, '2026-11-20T09:00'), inc(20000, '2026-11-15T12:00', 'Other income', 'Babysitting'));
  s.entries.push({ id: 'rent', type: 'expense', name: 'Rent', cents: 120000, at: '2026-11-01T09:00', category: 'Housing', note: '', recurringId: 'r1', occurrence: 0, auto: true });
  s.entries.push({ id: 'food', type: 'expense', name: 'No Frills', cents: 8000, at: '2026-11-10T12:00', category: 'Groceries', note: '' });
  s.entries.push(inc(999999, '2026-12-04T09:00')); // next month: never counts toward November
  return s;
}

test('bases: total income, after bills, one source; only what landed this month', () => {
  const s = state();
  const total = baseAmount(s, { type: 'income' }, month, NOW);
  assert.equal(total.value, 340000);
  assert.equal(receiptTotal(total.receipt), 340000);
  assert.equal(baseAmount(s, { type: 'afterBills' }, month, NOW).value, 340000 - 120000);
  assert.equal(baseAmount(s, { type: 'source', ref: 'Other income' }, month, NOW).value, 20000);
  // Before the second paycheck lands, the base is smaller; it updates by itself when it lands.
  assert.equal(baseAmount(s, { type: 'income' }, month, '2026-11-19T12:00').value, 180000);
});

test('a percent budget in category budgets: Groceries max 10% of total income = $340.00', () => {
  const s = state();
  s.limitRules = { Groceries: { bp: 1000, base: { type: 'income' } } };
  const row = categoryBudgets(s, month, NOW).rows.find((r) => r.category === 'Groceries');
  assert.equal(row.limit, 34000);
  assert.equal(row.value, 34000 - 8000);
  assert.ok(row.receipt.lines[0].label.includes('10% of total income'));
  const r = percentResult(s, s.limitRules.Groceries, month, NOW);
  assert.equal(r.receipt.kind, 'percent');
  assert.equal(r.receipt.baseValue, 340000);
});

test('a percent of another budget or goal, and circles are refused', () => {
  const s = state();
  s.limits = { Groceries: 50000 };
  s.limitRules = { 'Eating Out': { bp: 2000, base: { type: 'category', ref: 'Groceries' } } };
  assert.equal(resolveLimit(s, 'Eating Out', month, NOW).limit, 10000, '20% of the $500 Groceries budget');
  s.goals.push({ id: 'car', name: 'Car', targetCents: 400000, createdAt: '' });
  s.limitRules.Fun = { bp: 250, base: { type: 'goal', ref: 'car' } };
  assert.equal(resolveLimit(s, 'Fun', month, NOW).limit, 10000, '2.5% of the $4,000 Car goal');
  // A → B → A
  s.limitRules.Groceries = { bp: 1000, base: { type: 'category', ref: 'Eating Out' } };
  const loop = resolveLimit(s, 'Groceries', month, NOW);
  assert.equal(loop.limit, null);
  assert.match(percentProblem(s, loop.result), /circle/);
  assert.ok(!baseOptions(s, { type: 'category', ref: 'Groceries' }).some((o) => o.ref === 'Eating Out'), 'not offered as a base');
});

test('a base of $0: no limit yet, and a friendly note (never a $0 limit that\'s instantly over)', () => {
  const s = freshState();
  s.limitRules = { Groceries: { bp: 1000, base: { type: 'income' } } };
  const r = resolveLimit(s, 'Groceries', month, NOW);
  assert.equal(r.limit, null);
  assert.equal(r.waiting, true);
  assert.match(percentProblem(s, r.result), /no total income yet this month/);
});

test('percent goals follow this month\'s income; a $0 base keeps the last amount', () => {
  const s = state();
  s.goals.push({ id: 'trip', name: 'Trip', targetCents: 1000, createdAt: '', targetRule: { bp: 1500, base: { type: 'income' } } });
  refreshGoalTargets(s, month, NOW);
  assert.equal(s.goals[0].targetCents, 51000);
  const dec = budgetMonth('2026-12-02T12:00', 1);
  refreshGoalTargets(s, dec, '2026-12-02T12:00'); // nothing has landed in December yet
  assert.equal(s.goals[0].targetCents, 51000);
});

test('gentle note when percent budgets of the same base add up past 100%', () => {
  const s = state();
  s.limitRules = {
    Housing: { bp: 6000, base: { type: 'income' } }, Groceries: { bp: 3000, base: { type: 'income' } },
    Fun: { bp: 2500, base: { type: 'income' } }, Health: { bp: 9000, base: { type: 'afterBills' } },
  };
  const over = percentOver(s);
  assert.equal(over.length, 1);
  assert.equal(over[0].text, 'Your % budgets add up to 115% of total income, 15% over.');
});

test('renaming or deleting what a percent is "of" keeps everything consistent', () => {
  const s = state();
  s.limits = { Groceries: 50000 };
  s.limitRules = { 'Eating Out': { bp: 2000, base: { type: 'category', ref: 'Groceries' } }, Fun: { bp: 500, base: { type: 'source', ref: 'Other income' } } };
  renameCategory(s, 'expense', 'Groceries', 'Food');
  assert.equal(s.limitRules['Eating Out'].base.ref, 'Food');
  renameCategory(s, 'income', 'Other income', 'Side jobs');
  assert.equal(s.limitRules.Fun.base.ref, 'Side jobs');
  deleteCategory(s, 'expense', 'Food');
  assert.ok(!s.limitRules['Eating Out'], 'its base is gone: back to its $ amount');
  s.goals.push({ id: 'g', name: 'G', targetCents: 100, createdAt: '' });
  s.limitRules.Fun = { bp: 500, base: { type: 'goal', ref: 'g' } };
  deleteGoal(s, 'g');
  assert.ok(!s.limitRules.Fun);
});

test('percent rules are saved and loaded (and bad ones dropped)', () => {
  const s = cleanState({
    limitRules: { Groceries: { bp: 1000, base: { type: 'income' } }, Bad: { bp: -5, base: { type: 'income' } } },
    goals: [{ id: 'g', name: 'Trip', targetCents: 50000, createdAt: '', targetRule: { bp: 250, base: { type: 'afterBills' } } }],
  });
  assert.deepEqual(s.limitRules, { Groceries: { bp: 1000, base: { type: 'income' } } });
  assert.deepEqual(s.goals[0].targetRule, { bp: 250, base: { type: 'afterBills' } });
});
