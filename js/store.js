// Saves everything on this device only. Nothing is ever sent anywhere.
// With a passcode set, vault.js saves an encrypted version instead.

import { isStamp } from './dates.js';
import { getItem, setItem, removeItem, keys } from './storage.js';
import { MAX_ENTRY_CENTS } from './money.js';
import { TYPES } from './calc.js';
import { FREQS, KINDS } from './recurring.js';
import { extrasOff, extrasAsBefore, EXTRA_KEYS } from './extras.js';
import { cleanRule as cleanPercentRule } from './percent.js';

const KEY = 'mybudget.v1';

export const DEFAULT_CATEGORIES = {
  expense: ['Housing', 'Groceries', 'Transport', 'Bills', 'Eating Out', 'Shopping', 'Fun', 'Health', 'Other'],
  income: ['Paycheck', 'Other income'],
};

export const DEFAULT_SETTINGS = {
  monthStartDay: 1,
  weekStartDay: 1,
  autoSave: [],           // [{ goalId, bp }]: each goal's share of every paycheck (1000 bp = 10%)
  payMode: 'schedule',    // 'schedule' (a repeating paycheck) or 'irregular' (gig work, changing shifts)
  hourlyRateCents: null,  // remembered for the paycheck logger
  adviceOn: false,        // follows extras.nudges (kept for older code and backups)
  eventHour: 9,           // calendar events at 9:00 AM
  alertDays: 1,           // calendar alert: 1 day before
  alertMinutes: 60,       // and 1 hour before
  backupReminder: true,
  lastBackupAt: null,
  logReminder: null,      // "20:00": the evening "Log today?" calendar reminder you added (null = none)
  setupDone: false,       // the quick first-time setup was finished or skipped
  lockAfter: 1,           // minutes in the background before the passcode is asked again (0 = right away)
  backupChecked: false,   // a backup file has been checked (opened and compared) at least once
  seenVersion: null,      // the app version whose "What's new" was already shown
  extras: extrasOff(),    // optional extras (streak, notes, weekly wins…): off for new people
  cash: null,             // { cents, at }: the cash you last counted (the Cash extra)
};

export function freshState() {
  return {
    version: 6, // keep equal to DATA_VERSION
    entries: [],
    recurring: [],
    goals: [],
    limits: {},
    limitRules: {},       // percent budgets: { category: { bp, base } }
    adjustments: [],
    notice: [],           // entry ids added automatically since the last visit
    celebrated: [],       // goals that have had their confetti
    favourites: [],       // one-tap entries, like "Bus pass $3.30"
    merchants: {},        // merchant memory: "expense:tim hortons" → "Eating Out"
    importProfiles: {},   // bank file layouts you've answered questions about, so we only ask once
    dismissedAdvice: [],
    lastCheckin: null,    // the paycheck whose payday check-in was already shown
    lastImport: null,     // { batch, count, at }: the last bank import, so it can be undone as a whole
    milestones: {},       // goal id → highest milestone already noted (25, 50, 75, 100)
    winAt: null,          // when the last win happened (a goal reached, a better paycheck)
    shareAskAt: null,     // when "Share My Budget?" was last asked (at most every 3 months)
    categories: structuredClone(DEFAULT_CATEGORIES),
    settings: { ...DEFAULT_SETTINGS },
  };
}

const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const cents = (v) => Number.isSafeInteger(v) && v > 0 && v <= MAX_ENTRY_CENTS;
const optStr = (v, max) => (typeof v === 'string' && v ? v.slice(0, max) : undefined);

// An auto-save plan: up to 10 goals, each with a share of 0–100%, adding up to at most 100%.
export function cleanPlan(plan) {
  if (!Array.isArray(plan)) return [];
  const seen = new Set();
  const out = [];
  let total = 0;
  for (const p of plan.slice(0, 10)) {
    if (!p || typeof p.goalId !== 'string' || seen.has(p.goalId) || !Number.isInteger(p.bp) || p.bp < 0 || p.bp > 10000) continue;
    if (total + p.bp > 10000) continue;
    seen.add(p.goalId);
    total += p.bp;
    out.push({ goalId: p.goalId.slice(0, 64), bp: p.bp });
  }
  return out;
}

// A use counter: the times it was used (newest 500 kept, oldest first).
function cleanUses(list) {
  return list.filter(isStamp).sort().slice(-500);
}

// Only keep entries that are completely valid, so bad data can never reach the maths.
export function cleanEntry(e) {
  if (!e || typeof e !== 'object') return null;
  if (!TYPES.includes(e.type)) return null;
  if (!cents(e.cents)) return null;
  if (!isStamp(e.at)) return null;
  const name = str(e.name, 80).trim();
  if (!name) return null;
  const out = {
    id: str(e.id, 64) || newId(),
    type: e.type,
    name,
    cents: e.cents,
    at: e.at,
    category: str(e.category, 40).trim() || 'Other',
    note: str(e.note, 500),
    createdAt: str(e.createdAt, 40),
  };
  const rid = optStr(e.recurringId, 64);
  if (rid) { out.recurringId = rid; out.occurrence = Number.isInteger(e.occurrence) ? e.occurrence : 0; }
  if (e.auto === true) out.auto = true;
  const gid = optStr(e.goalId, 64);
  if (gid) out.goalId = gid;
  const pid = optStr(e.parentId, 64);
  if (pid) out.parentId = pid;
  if (Number.isInteger(e.bp) && e.bp >= 0 && e.bp <= 10000) out.bp = e.bp;
  if (Array.isArray(e.autoSave)) out.autoSave = cleanPlan(e.autoSave);
  if (Array.isArray(e.uses)) out.uses = cleanUses(e.uses);
  // A split bill: the part friends owe (less than the whole). A repayment points back to its bill.
  if (out.type === 'expense' && Number.isSafeInteger(e.owed) && e.owed > 0 && e.owed < out.cents) out.owed = e.owed;
  if (out.type === 'repaid') { const so = optStr(e.splitOf, 64); if (!so) return null; out.splitOf = so; }
  if (e.cash === true && (out.type === 'expense' || out.type === 'income')) out.cash = true;
  if (e.imported === true) out.imported = true;
  const ik = optStr(e.importKey, 200);
  if (ik) out.importKey = ik;
  const ib = optStr(e.importBatch, 64);
  if (ib) out.importBatch = ib;
  if (Number.isSafeInteger(e.hours) && e.hours > 0 && Number.isSafeInteger(e.rateCents) && e.rateCents > 0) {
    out.hours = e.hours;
    out.rateCents = e.rateCents;
  }
  return out;
}

export function cleanRule(r) {
  if (!r || typeof r !== 'object') return null;
  if (r.type !== 'income' && r.type !== 'expense') return null;
  if (!cents(r.cents) || !isStamp(r.anchor) || !(r.freq in FREQS)) return null;
  const name = str(r.name, 80).trim();
  if (!name) return null;
  const out = {
    id: str(r.id, 64) || newId(),
    type: r.type,
    kind: r.kind in KINDS ? r.kind : 'other',
    name,
    cents: r.cents,
    category: str(r.category, 40).trim() || 'Other',
    freq: r.freq,
    anchor: r.anchor,
    nextIndex: Number.isInteger(r.nextIndex) && r.nextIndex >= 0 ? r.nextIndex : 0,
    endAt: isStamp(r.endAt) ? r.endAt : null,
  };
  // Twice a month: the two days (the first 1–28, the second up to 28 or 31 = last day).
  if (out.freq === 'semimonthly') {
    const d = Array.isArray(r.days) ? r.days.map(Number) : [];
    const ok = d.length === 2 && Number.isInteger(d[0]) && Number.isInteger(d[1])
      && d[0] >= 1 && d[0] <= 28 && d[1] > d[0] && (d[1] <= 28 || d[1] === 31);
    out.days = ok ? d : [15, 31];
  }
  // Cost per use: when each use was counted. Subscription check-up: when it was last asked.
  if (Array.isArray(r.uses)) out.uses = cleanUses(r.uses);
  if (isStamp(r.checkedAt)) out.checkedAt = r.checkedAt;
  // Only paychecks logged as hours × pay carry these.
  if (Number.isSafeInteger(r.hours) && r.hours > 0 && Number.isSafeInteger(r.rateCents) && r.rateCents > 0) {
    out.hours = r.hours;
    out.rateCents = r.rateCents;
  }
  return out;
}

export function cleanGoal(g) {
  if (!g || typeof g !== 'object') return null;
  const name = str(g.name, 60).trim();
  if (!name || !cents(g.targetCents)) return null;
  const out = { id: str(g.id, 64) || newId(), name, targetCents: g.targetCents, createdAt: str(g.createdAt, 40) };
  const rule = cleanPercentRule(g.targetRule); // a target set as "% of" something (targetCents keeps the latest amount)
  if (rule) out.targetRule = rule;
  return out;
}

export function cleanState(raw) {
  const s = freshState();
  if (!raw || typeof raw !== 'object') return s;
  if (Array.isArray(raw.entries)) s.entries = raw.entries.map(cleanEntry).filter(Boolean);
  if (Array.isArray(raw.recurring)) s.recurring = raw.recurring.map(cleanRule).filter(Boolean);
  if (Array.isArray(raw.goals)) s.goals = raw.goals.map(cleanGoal).filter(Boolean);
  for (const kind of ['expense', 'income']) {
    const list = raw.categories?.[kind];
    if (Array.isArray(list)) {
      const names = [...new Set(list.map((c) => str(c, 40).trim()).filter(Boolean))];
      if (names.length) s.categories[kind] = names;
    }
  }
  // Percent budgets: { category: { bp, base: { type, ref } } } (the $ limit, if any, stays as the fallback)
  if (raw.limitRules && typeof raw.limitRules === 'object') {
    for (const [k, r] of Object.entries(raw.limitRules).slice(0, 100)) { const c = cleanPercentRule(r); if (c) s.limitRules[str(k, 40)] = c; }
  }
  if (raw.limits && typeof raw.limits === 'object') {
    for (const [k, v] of Object.entries(raw.limits)) if (Number.isSafeInteger(v) && v >= 0 && v <= MAX_ENTRY_CENTS) s.limits[str(k, 40)] = v;
  }
  if (Array.isArray(raw.adjustments)) {
    s.adjustments = raw.adjustments
      .filter((a) => a && isStamp(a.month) && cents(a.cents) && typeof a.from === 'string' && typeof a.to === 'string' && a.from !== a.to)
      .map((a) => ({ id: str(a.id, 64) || newId(), month: a.month, from: str(a.from, 40), to: str(a.to, 40), cents: a.cents }));
  }
  // Older saved data has no list yet: null means "note reached goals quietly, no confetti".
  s.celebrated = Array.isArray(raw.celebrated) ? raw.celebrated.filter((x) => typeof x === 'string').slice(0, 500) : null;
  if (Array.isArray(raw.favourites)) {
    s.favourites = raw.favourites
      .filter((f) => f && (f.type === 'income' || f.type === 'expense') && cents(f.cents) && typeof f.category === 'string' && str(f.name, 80).trim())
      .slice(0, 12)
      .map((f) => ({ id: str(f.id, 64) || newId(), type: f.type, name: str(f.name, 80).trim(), cents: f.cents, category: str(f.category, 40) }));
  }
  if (raw.merchants && typeof raw.merchants === 'object') {
    for (const [k, v] of Object.entries(raw.merchants).slice(0, 500)) {
      if (typeof v === 'string' && /^(expense|income):/.test(k)) s.merchants[str(k, 100)] = str(v, 40);
    }
  }
  if (raw.importProfiles && typeof raw.importProfiles === 'object') {
    const idx = (v) => (Number.isInteger(v) && v >= 0 && v < 100 ? v : null);
    for (const [sig, p] of Object.entries(raw.importProfiles).slice(0, 50)) {
      if (!p || typeof p !== 'object' || !p.roles) continue;
      s.importProfiles[str(sig, 2000)] = {
        roles: {
          date: idx(p.roles.date), amount: idx(p.roles.amount), debit: idx(p.roles.debit), credit: idx(p.roles.credit),
          desc: Array.isArray(p.roles.desc) ? p.roles.desc.map(idx).filter((v) => v !== null).slice(0, 5) : [],
        },
        dateOrder: ['ymd', 'dmy', 'mdy'].includes(p.dateOrder) ? p.dateOrder : null,
        signMode: ['negative-out', 'positive-out'].includes(p.signMode) ? p.signMode : null,
      };
    }
  }
  if (Array.isArray(raw.notice)) s.notice = raw.notice.filter((x) => typeof x === 'string').slice(0, 500);
  if (Array.isArray(raw.dismissedAdvice)) s.dismissedAdvice = raw.dismissedAdvice.filter((x) => typeof x === 'string').slice(-200);
  if (typeof raw.lastCheckin === 'string') s.lastCheckin = raw.lastCheckin.slice(0, 64);
  // Older saved data has no milestone list yet: null means "note the current ones quietly".
  s.milestones = raw.milestones && typeof raw.milestones === 'object' && !Array.isArray(raw.milestones)
    ? Object.fromEntries(Object.entries(raw.milestones).filter(([k, v]) => typeof k === 'string' && [0, 25, 50, 75, 100].includes(v)).slice(0, 200))
    : null;
  if (isStamp(raw.winAt)) s.winAt = raw.winAt;
  if (isStamp(raw.shareAskAt)) s.shareAskAt = raw.shareAskAt;
  const li = raw.lastImport;
  if (li && typeof li.batch === 'string' && Number.isInteger(li.count) && isStamp(li.at)) s.lastImport = { batch: li.batch.slice(0, 64), count: li.count, at: li.at };

  const st = raw.settings ?? {};
  const t = s.settings;
  if (Number.isInteger(st.monthStartDay) && st.monthStartDay >= 1 && st.monthStartDay <= 31) t.monthStartDay = st.monthStartDay;
  if (Number.isInteger(st.weekStartDay) && st.weekStartDay >= 0 && st.weekStartDay <= 6) t.weekStartDay = st.weekStartDay;
  t.autoSave = cleanPlan(st.autoSave).filter((p) => s.goals.some((g) => g.id === p.goalId));
  if (st.payMode === 'irregular') t.payMode = 'irregular';
  if (Number.isSafeInteger(st.hourlyRateCents) && st.hourlyRateCents > 0) t.hourlyRateCents = st.hourlyRateCents;
  if (typeof st.adviceOn === 'boolean') t.adviceOn = st.adviceOn;
  if (Number.isInteger(st.eventHour) && st.eventHour >= 0 && st.eventHour <= 23) t.eventHour = st.eventHour;
  if ([0, 1, 2, 3, 7].includes(st.alertDays)) t.alertDays = st.alertDays;
  if ([0, 15, 30, 60, 120].includes(st.alertMinutes)) t.alertMinutes = st.alertMinutes;
  if (typeof st.backupReminder === 'boolean') t.backupReminder = st.backupReminder;
  if (isStamp(st.lastBackupAt)) t.lastBackupAt = st.lastBackupAt;
  if (st.setupDone === true) t.setupDone = true;
  if ([0, 1, 5, 15].includes(st.lockAfter)) t.lockAfter = st.lockAfter;
  if (st.backupChecked === true) t.backupChecked = true;
  t.extras = extrasOff();
  if (st.extras && typeof st.extras === 'object') for (const k of EXTRA_KEYS) if (st.extras[k] === true) t.extras[k] = true;
  t.adviceOn = t.extras.nudges; // the old switch follows the new one
  if (st.cash && Number.isSafeInteger(st.cash.cents) && Math.abs(st.cash.cents) <= MAX_ENTRY_CENTS && isStamp(st.cash.at)) t.cash = { cents: st.cash.cents, at: st.cash.at };
  if (typeof st.seenVersion === 'string' && /^[\w.-]{1,20}$/.test(st.seenVersion)) t.seenVersion = st.seenVersion;
  if (typeof st.logReminder === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(st.logReminder)) t.logReminder = st.logReminder;
  return s;
}

export function newId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

// ---------- Data versions ----------
// Every saved copy of your data carries a version number. When an update changes how data is
// saved, it adds a step here that converts the old format to the new one, and before any
// conversion an exact copy of the old data is kept inside the app so it can be restored.
export const DATA_VERSION = 6;

const MIGRATIONS = {
  // v1 (Stage 1): only entries, categories and two settings. Everything added later starts empty.
  1: (raw) => ({ ...raw, version: 2 }),
  // v3 adds refunds (a new kind of entry). Existing entries don't change; the version marks
  // that this data may hold refunds, and the step before it keeps a copy of the v2 data.
  2: (raw) => ({ ...raw, version: 3 }),
  // v4: auto-save can split across several goals. The one goal + percentage becomes a list,
  // and each past paycheck remembers the split it was saved with.
  3: (raw) => {
    const settings = { ...(raw.settings ?? {}) };
    if (!Array.isArray(settings.autoSave)) {
      settings.autoSave = settings.autoSaveBp > 0 && settings.autoSaveGoalId ? [{ goalId: settings.autoSaveGoalId, bp: settings.autoSaveBp }] : [];
    }
    delete settings.autoSaveBp;
    delete settings.autoSaveGoalId;
    const entries = Array.isArray(raw.entries) ? raw.entries : [];
    const plans = new Map();
    for (const e of entries) {
      if (e?.type === 'saving' && e.parentId && e.goalId) plans.set(e.parentId, [...(plans.get(e.parentId) ?? []), { goalId: e.goalId, bp: e.bp ?? 0 }]);
    }
    return {
      ...raw, version: 4, settings,
      entries: entries.map((e) => (plans.has(e?.id) && !Array.isArray(e.autoSave) ? { ...e, autoSave: plans.get(e.id) } : e)),
    };
  },
  // v5 adds use counters (cost per use) and the subscription check-up date. Nothing existing
  // changes; the version marks that this data may hold them, and a copy of the v4 data is kept.
  4: (raw) => ({ ...raw, version: 5 }),
  // v6: optional extras get on/off switches. Everything you already had stays on (gentle notes follow
  // your old "advice notes" switch); the two new extras, split bills and cash, start off.
  5: (raw) => {
    const settings = { ...(raw.settings ?? {}) };
    if (!settings.extras) settings.extras = { ...extrasAsBefore(), nudges: settings.adviceOn !== false };
    return { ...raw, version: 6, settings };
  },
};

export function savedVersion(raw) {
  return Number.isInteger(raw?.version) && raw.version > 0 ? raw.version : 1;
}

// Converts saved data of any older version to the current one, one step at a time.
export function upgradeRaw(raw) {
  let r = raw;
  let v = savedVersion(r);
  while (v < DATA_VERSION) {
    const step = MIGRATIONS[v];
    if (!step) throw new Error(`No conversion from version ${v}`);
    r = step(r);
    v = savedVersion(r);
  }
  return r;
}

// Saved data (any version) → clean, current app data.
export function fromSaved(raw) {
  return cleanState(upgradeRaw(raw));
}

// ---------- Copies kept before a conversion ----------
const COPY_PREFIX = 'mybudget.copy.';
const KEEP_COPIES = 3;

export function keepCopy(fromVersion, text, kind = 'plain', now = new Date()) {
  const key = `${COPY_PREFIX}${now.toISOString()}`;
  setItem(key, JSON.stringify({ savedAt: now.toISOString(), fromVersion, kind, data: text }));
  const all = listCopies();
  for (const old of all.slice(KEEP_COPIES)) removeItem(old.key);
  return key;
}

// Newest first.
export function listCopies() {
  return keys().filter((k) => k.startsWith(COPY_PREFIX)).sort().reverse().map((key) => {
    try {
      const c = JSON.parse(getItem(key));
      return { key, savedAt: c.savedAt, fromVersion: c.fromVersion, kind: c.kind, data: c.data };
    } catch {
      return null;
    }
  }).filter(Boolean);
}

// Puts a kept copy back exactly as it was. The app reloads afterwards.
export async function restoreCopy(key) {
  const c = listCopies().find((x) => x.key === key);
  if (!c) return false;
  if (c.kind === 'vault') {
    await setItem(VAULT_KEY, c.data);
    await removeItem(KEY);
  } else {
    await setItem(KEY, c.data);
  }
  return true;
}

// ---------- Loading and saving ----------
const VAULT_KEY = 'mybudget.vault';

export function load() {
  const text = getItem(KEY);
  if (!text) return freshState();
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    keepCopy('unreadable', text); // never silently lose something we can't read
    return freshState();
  }
  if (savedVersion(raw) !== DATA_VERSION) keepCopy(savedVersion(raw), text);
  try {
    return fromSaved(raw);
  } catch {
    keepCopy(savedVersion(raw), text);
    return freshState();
  }
}

export function save(state) {
  try {
    setItem(KEY, JSON.stringify({ ...state, version: DATA_VERSION })).catch(() => {});
    return true;
  } catch {
    return false;
  }
}
