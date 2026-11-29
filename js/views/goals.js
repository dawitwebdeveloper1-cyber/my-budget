import { h, icon, openSheet } from '../ui.js';
import { app, change, newId } from '../state.js';
import { parseAmount, formatCents, centsToInput } from '../money.js';
import { budgetMonth, nowStamp, formatDateTime } from '../dates.js';
import { goalProgress, categoryBudgets, coverOptions, parsePercent, formatPercent } from '../budget.js';
import { addEntry, deleteGoal } from '../ops.js';
import { cleanGoal } from '../store.js';
import { money, howButton, bar, receiptBody, UNVERIFIED, emptyState } from '../components.js';
import { reducedMotion } from '../motion.js';
import { goalForecast, forecastText } from '../decide.js';
import { openShareCard } from '../sharecard.js';
import { amountOrPercent, pickerState, validate, percentSaveCheck } from '../sheets/percentpicker.js';
import { baseLabel, percentProblem, percentOver } from '../percent.js';
import { onHold, holdMenu } from '../ui.js';

export function renderGoals(now, animate = false) {
  const st = app.state;
  const period = budgetMonth(now, st.settings.monthStartDay);
  const rv = animate ? ' reveal' : '';
  const fill = animate && !reducedMotion();

  // ---- Savings goals
  const goalRows = st.goals.map((g) => {
    const p = goalProgress(g, st.entries, now);
    const autoBp = (st.settings.autoSave ?? []).find((a) => a.goalId === g.id)?.bp ?? 0;
    const el = h('button', { class: 'goal', onClick: (e) => openGoalSheet(g, e.currentTarget) },
      h('div', { class: 'goal-top' },
        h('span', { class: 'goal-name' }, g.name),
        p.reached ? h('span', { class: 'badge' }, 'Reached') : autoBp ? h('span', { class: 'badge' }, `Auto-save ${formatPercent(autoBp)}`) : null),
      p.ok
        ? [h('div', { class: 'goal-amts' }, h('span', { class: 'num' }, formatCents(p.value)), h('span', { class: 'faint' }, ` of ${formatCents(g.targetCents)}`),
          g.targetRule ? h('span', { class: 'faint small' }, ` (${formatPercent(g.targetRule.bp)} of ${baseLabel(st, g.targetRule.base)})`) : null),
          bar(p.percent, { gold: true, fill }),
          h('div', { class: 'goal-foot faint' }, p.reached ? 'Goal reached' : `${p.percent}% · ${formatCents(p.toGo)} to go`),
          p.reached ? null : h('div', { class: 'goal-eta' }, forecastText(goalForecast(st, g, now)) ?? '')]
        : h('p', { class: 'unverified' }, UNVERIFIED));
    // Press and hold: edit, or switch the target between a $ amount and a percent.
    onHold(el, () => holdMenu(el, [
      { label: 'Edit', icon: 'edit', run: () => openGoalSheet(g, null, 0, g.targetRule ? 'percent' : 'amount') },
      g.targetRule
        ? { label: 'Switch to $ amount', icon: 'repeat', run: () => change((s) => { const x = s.goals.find((y) => y.id === g.id); if (x) delete x.targetRule; }, `${g.name}: target is now ${formatCents(g.targetCents)}`) }
        : { label: 'Switch to % of', icon: 'repeat', run: () => openGoalSheet(g, null, 0, 'percent') },
    ]));
    return el;
  });
  const goals = h('section', { class: `card sage${rv}` },
    h('h2', {}, 'Savings goals'),
    goalRows.length ? h('div', { class: 'goal-list' }, goalRows) : emptyState('goal', 'No goals yet', 'Add one, like "New shoes – $150", and watch it fill up.'),
    h('button', { class: 'add-line', onClick: () => openGoalSheet(null) }, icon('plus'), 'New goal'));

  // ---- Category budgets
  const b = categoryBudgets(st, period, now);
  const limited = b.rows.filter((r) => r.limit !== null);
  const free = b.rows.filter((r) => r.limit === null);
  const pctNote = (r) => (r.pct ? ` · ${formatPercent(r.pct.rule.bp)} of ${baseLabel(st, r.pct.rule.base)}` : '');
  const budgetRows = limited.map((r) => budgetHold(h('button', { class: 'budget', onClick: (e) => openBudgetSheet(r.category, e.currentTarget) },
    h('div', { class: 'goal-top' },
      h('span', {}, r.category),
      r.ok ? (r.over > 0 ? h('span', { class: 'num out' }, `Over by ${formatCents(r.over)}`) : h('span', { class: 'num' }, `${formatCents(r.value)} left`)) : h('span', { class: 'unverified' }, 'Hidden')),
    r.ok ? bar(r.percent, { over: r.over > 0, fill }) : null,
    r.ok ? h('div', { class: 'goal-foot faint' }, `${formatCents(r.spent.value)} of ${formatCents(r.effective)}${r.effective !== r.limit ? ' (this month)' : ''}${pctNote(r)}`) : null), r));

  // Press and hold a budget: edit, or switch between a $ amount and a percent.
  function budgetHold(el, r) {
    onHold(el, () => holdMenu(el, [
      { label: 'Edit', icon: 'edit', run: () => openBudgetSheet(r.category) },
      r.pct
        ? { label: 'Switch to $ amount', icon: 'repeat', run: () => change((s) => {
          if (r.limit !== null) s.limits[r.category] = r.limit; // keeps this month's amount
          delete s.limitRules[r.category];
        }, r.limit !== null ? `${r.category}: ${formatCents(r.limit)} a month` : `${r.category}: back to a $ amount`) }
        : { label: 'Switch to % of', icon: 'repeat', run: () => openBudgetSheet(r.category, null, 'percent') },
    ]));
    return el;
  }
  // The gentle note: percent budgets of the same base adding up to more than 100%
  const over = percentOver(st);

  const total = limited.length && b.total.ok
    ? h('div', { class: 'budget-total' },
      h('div', {}, h('div', { class: 'faint small' }, 'Whole budget'),
        h('div', { class: `num big-ish ${b.total.value < 0 ? 'out' : ''}` }, b.total.value < 0 ? `Over by ${formatCents(-b.total.value)}` : `${formatCents(b.total.value)} left`),
        h('div', { class: 'faint small' }, `of ${formatCents(b.total.limit)} this month`)),
      howButton(b.total))
    : null;

  const budgets = h('section', { class: `card peach${rv}` },
    h('h2', {}, 'Category budgets'),
    total,
    over.map((o) => h('p', { class: 'faint small-note pct-over' }, o.text)),
    limited.length ? h('div', { class: 'goal-list' }, budgetRows) : emptyState('leaf', 'No limits yet', 'Tap a category below to give it a monthly limit.'),
    free.length ? h('div', { class: 'free-list' }, free.map((r) => budgetHold(h('button', { class: 'row', onClick: (e) => openBudgetSheet(r.category, e.currentTarget) },
      h('span', { class: 'name' }, h('span', {}, r.category)),
      h('span', { class: 'faint small' }, r.pct ? `${formatPercent(r.pct.rule.bp)} of ${baseLabel(st, r.pct.rule.base)} · waiting for income`
        : r.spent.ok && r.spent.value ? `${formatCents(r.spent.value)} spent · Set a limit` : 'Set a limit')), r))) : null);

  return [goals, budgets];
}

// ---------- Goal sheet ----------
// startMode 'amount' | 'percent': open straight on the target, set to that kind (from press-and-hold).
export function openGoalSheet(goal, from = null, prefill = 0, startMode = null) {
  const st = app.state;
  const d = { name: goal?.name ?? '', target: goal ? centsToInput(goal.targetCents) : '', add: '', pct: '' };
  const dt = pickerState({ cents: goal?.targetCents ?? null, rule: goal?.targetRule });
  if (goal && startMode) dt.mode = startMode;
  let errors = {};
  const sheet = openSheet(goal ? goal.name : 'New goal', () => view(), { from });

  function view() {
    if (!goal) return editForm();
    const p = goalProgress(goal, st.entries, nowStamp());
    const plan = app.state.settings.autoSave ?? [];
    const mine = plan.find((a) => a.goalId === goal.id)?.bp ?? 0;
    const others = plan.filter((a) => a.goalId !== goal.id).reduce((a, p) => a + p.bp, 0);
    const isAuto = mine > 0;
    return [
      p.ok ? h('div', { class: 'confirm-card' },
        h('div', { class: 'big num goal-big' }, formatCents(p.value)),
        h('div', { class: 'meta' }, `saved of ${formatCents(goal.targetCents)}`),
        bar(p.percent, { gold: true }),
        h('div', { class: 'meta' }, p.reached ? 'Goal reached' : `${formatCents(p.toGo)} to go`),
        howButton(p),
        p.reached || p.percent >= 25 ? h('button', { class: 'how', onClick: (e) => openShareCard(goal, e.currentTarget) }, icon('up'), 'Share a picture card') : null) : h('p', { class: 'unverified' }, UNVERIFIED),
      etaLine(),

      h('label', { class: 'field' }, h('span', {}, 'Add money to this goal'),
        h('div', { class: 'inline' },
          h('div', { class: 'money-input grow' }, h('span', { class: 'cur' }, '$'), h('input', { class: 'input', inputmode: 'decimal', placeholder: '0.00', value: d.add, onInput: (e) => { d.add = e.target.value; } })),
          h('button', { class: 'btn primary narrow', onClick: reviewAdd }, 'Add'))),
      errors.add ? h('p', { class: 'error' }, errors.add) : null,

      h('div', { class: 'field' }, h('span', {}, 'Auto-save from each paycheck'),
        isAuto
          ? h('div', { class: 'inline' }, h('span', { class: 'grow' }, `${formatPercent(mine)} of every paycheck comes here.`),
            h('button', { class: 'btn ghost narrow', onClick: () => { change((s) => { s.settings.autoSave = (s.settings.autoSave ?? []).filter((a) => a.goalId !== goal.id); }, 'Auto-save to this goal turned off'); sheet.close(); } }, 'Turn off'))
          : h('div', { class: 'inline' },
            h('div', { class: 'pct-input grow' }, h('input', { class: 'input', inputmode: 'decimal', placeholder: '10', value: d.pct, onInput: (e) => { d.pct = e.target.value; } }), h('span', { class: 'cur-r' }, '%')),
            h('button', { class: 'btn primary narrow', onClick: () => turnOnAuto(others) }, 'Turn on'))),
      errors.pct ? h('p', { class: 'error' }, errors.pct) : null,
      others ? h('p', { class: 'faint small-note' }, `Your other goals already get ${formatPercent(others)} of each paycheck. This adds to that.`) : null,

      h('div', { class: 'actions' },
        h('button', { class: 'btn ghost', onClick: () => { sheet.setTitle('Edit goal'); sheet.setContent(editForm()); } }, 'Edit name or target'),
        h('button', { class: 'btn danger', onClick: confirmDelete }, 'Delete goal')),
    ];
  }

  // "At this pace, $2,000 by Jun 14", with how it's worked out.
  function etaLine() {
    const f = goalForecast(app.state, goal, nowStamp());
    const text = forecastText(f);
    if (!text) return null;
    return h('div', { class: 'field' }, h('span', {}, 'Finish date'),
      h('div', { class: 'inline' }, h('span', { class: 'grow' }, text), f.receipt ? howButton(f) : null));
  }

  function editForm() {
    return [
      h('label', { class: 'field' }, h('span', {}, 'Name'), h('input', { class: 'input', maxlength: 60, placeholder: 'e.g. New shoes', value: d.name, onInput: (e) => { d.name = e.target.value; } })),
      errors.name ? h('p', { class: 'error' }, errors.name) : null,
      amountOrPercent(dt, { name: d.name.trim() || 'Goal', word: 'target', self: goal ? { type: 'goal', ref: goal.id } : null, amountLabel: 'Target amount', placeholder: '150.00' }),
      errors.target ? h('p', { class: 'error' }, errors.target) : null,
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', onClick: saveGoal }, goal ? 'Save changes' : 'Create goal')),
    ];
  }

  function saveGoal() {
    errors = {};
    // A $ target, or a percent of something (its amount is worked out now, and kept up to date)
    const v = validate(dt);
    let target = v.ok ? v.cents : null;
    let rule = null;
    if (!v.ok) errors.target = v.error;
    else if (v.rule) {
      const can = percentSaveCheck(v.rule);
      if (!can.ok) errors.target = can.error;
      else { target = can.result.value; rule = v.rule; }
    }
    if (!d.name.trim()) errors.name = 'Give it a name';
    if (Object.keys(errors).length) { sheet.setContent(editForm()); return; }
    const g = cleanGoal({ id: goal?.id ?? newId(), name: d.name.trim(), targetCents: target, createdAt: goal?.createdAt ?? new Date().toISOString(), targetRule: rule });
    change((s) => {
      if (goal) {
        s.goals = s.goals.map((x) => (x.id === g.id ? g : x));
      } else {
        s.goals.push(g);
      }
    }, goal ? 'Goal updated' : 'Goal created');
    sheet.close();
  }

  function reviewAdd() {
    errors = {};
    const cents = parseAmount(d.add);
    if (cents === null) { errors.add = 'Enter an amount, like 20'; sheet.setContent(view()); return; }
    const at = nowStamp();
    const entry = { id: newId(), type: 'saving', name: `To ${goal.name}`, cents, at, category: 'Savings', note: '', goalId: goal.id };
    sheet.setTitle('Add this?');
    sheet.setContent(
      h('div', { class: 'confirm-card' },
        h('div', { class: 'big num dim' }, icon('down', 'arrow'), formatCents(-cents)),
        h('div', { class: 'what' }, `To ${goal.name}`),
        h('div', { class: 'meta' }, formatDateTime(at)),
        h('div', { class: 'meta' }, 'Moves money from what\'s left into this goal.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn primary', onClick: () => { change((s) => addEntry(s, entry, newId), 'Added to goal'); sheet.close(); } }, 'Save'),
        h('button', { class: 'btn ghost', onClick: () => { sheet.setTitle(goal.name); sheet.setContent(view()); } }, 'Back')));
  }

  function turnOnAuto(others) {
    errors = {};
    const bp = parsePercent(d.pct);
    if (bp === null || bp === 0) { errors.pct = 'Enter a percentage, like 10'; sheet.setContent(view()); return; }
    if (bp + others > 10000) { errors.pct = `With your other goals that's ${formatPercent(bp + others)}. Keep the total at 100% or less.`; sheet.setContent(view()); return; }
    change((s) => { s.settings.autoSave = [...(s.settings.autoSave ?? []).filter((a) => a.goalId !== goal.id), { goalId: goal.id, bp }]; },
      `Auto-save on: ${formatPercent(bp)} of each paycheck to ${goal.name}`);
    sheet.close();
  }

  // A bigger-than-usual paycheck: start with the extra filled in.
  if (goal && prefill) { d.add = centsToInput(prefill).replace(/\.00$/, ''); sheet.setContent(view()); }
  if (goal && startMode) { sheet.setTitle('Edit goal'); sheet.setContent(editForm()); }

  function confirmDelete() {
    const p = goalProgress(goal, app.state.entries, nowStamp());
    const held = p.ok ? p.value : 0;
    sheet.setTitle('Delete this goal?');
    sheet.setContent(
      held > 0 ? h('div', { class: 'confirm-card' },
        h('div', { class: 'big num' }, formatCents(held)),
        h('div', { class: 'meta' }, `is saved in ${goal.name}`)) : null,
      h('p', { class: 'dim' }, held > 0
        ? `"${goal.name}" will be removed, and its auto-save stops. The ${formatCents(held)} you moved there stays in your history as savings, just not tied to a goal. You can undo this for a few seconds after.`
        : `"${goal.name}" will be removed. You can undo this for a few seconds after.`),
      h('div', { class: 'actions' },
        h('button', { class: 'btn primary', onClick: () => { change((s) => deleteGoal(s, goal.id), 'Goal deleted'); sheet.close(); } }, 'Delete goal'),
        h('button', { class: 'btn ghost', onClick: () => { sheet.setTitle(goal.name); sheet.setContent(view()); } }, 'Keep it')));
  }
}

// ---------- Category budget sheet ----------
export function openBudgetSheet(category, from = null, startMode = null) {
  const st = app.state;
  const now = nowStamp();
  const period = budgetMonth(now, st.settings.monthStartDay);
  const current = st.limits[category];
  const d = pickerState({ cents: Number.isSafeInteger(current) ? current : null, rule: st.limitRules?.[category] });
  if (startMode) d.mode = startMode;
  let error = null;
  const sheet = openSheet(category, () => view(), { from });

  function view() {
    const b = categoryBudgets(app.state, period, now);
    const row = b.rows.find((r) => r.category === category);
    const parts = [];
    if (row?.limit !== null && row) {
      parts.push(h('div', { class: 'split' }, receiptBody(row)));
      if (row.ok && row.over > 0) {
        const opts = coverOptions(b, category);
        parts.push(h('div', { class: 'field' },
          h('span', {}, `Cover the ${formatCents(row.over)} from another category (this month only)`),
          opts.length
            ? h('div', { class: 'rows' }, opts.map((o) => {
              const amount = Math.min(o.room, row.over);
              return h('button', { class: 'row', onClick: () => confirmCover(o.category, amount) },
                h('span', { class: 'name' }, h('span', {}, o.category)),
                h('span', { class: 'faint small' }, `${formatCents(o.room)} left`),
                h('span', { class: 'num small' }, `take ${formatCents(amount)}`));
            }))
            : h('p', { class: 'faint small-note' }, 'No other category has room left this month.')));
      }
    } else if (row) {
      parts.push(h('p', { class: 'dim' }, `${formatCents(row.spent.value ?? 0)} spent this month. No limit yet.`));
      // A percent budget waiting for its base (e.g. no income yet this month)
      if (row.pct?.result && !row.pct.result.ok) parts.push(h('p', { class: 'faint small-note' }, percentProblem(app.state, row.pct.result)));
    }
    parts.push(
      amountOrPercent(d, { name: category, word: 'max', self: { type: 'category', ref: category }, amountLabel: 'Monthly limit (leave empty for no limit)', placeholder: 'No limit' }),
      error ? h('p', { class: 'error' }, error) : null,
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', onClick: saveLimit }, 'Save limit')));
    return parts;
  }

  function saveLimit() {
    const v = validate(d, { allowEmpty: true });
    if (!v.ok) { error = v.error; sheet.setContent(view()); return; }
    if (v.rule) {
      const can = percentSaveCheck(v.rule);
      if (!can.ok) { error = can.error; sheet.setContent(view()); return; }
      change((s) => { s.limitRules = { ...(s.limitRules ?? {}), [category]: v.rule }; },
        `${category}: max ${formatPercent(v.rule.bp)} of ${baseLabel(app.state, v.rule.base)} (${formatCents(can.result.value)} now)`);
      sheet.close();
      return;
    }
    const cents = v.cents;
    change((s) => {
      if (s.limitRules) delete s.limitRules[category];
      if (cents === null) delete s.limits[category];
      else s.limits[category] = cents;
    }, cents === null ? `${category} has no limit` : `${category} limit set to ${formatCents(cents)}`);
    sheet.close();
  }

  function confirmCover(from, amount) {
    sheet.setTitle('Move this?');
    sheet.setContent(
      h('div', { class: 'confirm-card' },
        h('div', { class: 'big num' }, formatCents(amount)),
        h('div', { class: 'what' }, `From ${from} to ${category}`),
        h('div', { class: 'meta' }, `For ${period.short} only. Limits go back to normal next month, and your total budget stays the same.`)),
      h('div', { class: 'actions' },
        h('button', { class: 'btn primary', onClick: () => {
          change((s) => { s.adjustments.push({ id: newId(), month: period.start, from, to: category, cents: amount }); }, `Moved ${formatCents(amount)} from ${from}`);
          sheet.close();
        } }, 'Move it'),
        h('button', { class: 'btn ghost', onClick: () => { sheet.setTitle(category); sheet.setContent(view()); } }, 'Back')));
  }
}
