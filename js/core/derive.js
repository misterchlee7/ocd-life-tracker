// Computed views over the raw data. Pages should call these rather than
// re-implementing the same filters/joins.
//
// Kept intentionally sparse for now — will grow as pages are implemented.

import { periodFor, nextOccurrence, todayISO, daysFromToday, monthsPerCycle } from './dates.js';
import { BILL_STATUS_LABELS } from './text.js';

// All PaymentRecords for a given bill, sorted newest-first.
export function paymentsFor(data, billId) {
  return data.payments
    .filter(p => p.bill_id === billId)
    .sort((a, b) => (b.period || '').localeCompare(a.period || ''));
}

// The PaymentRecord for a specific bill + period, or null.
export function paymentFor(data, billId, period) {
  return data.payments.find(p => p.bill_id === billId && p.period === period) || null;
}

// All PerkClaims for a given perk.
export function claimsFor(data, perkId) {
  return data.perk_claims
    .filter(c => c.perk_id === perkId)
    .sort((a, b) => (b.period || '').localeCompare(a.period || ''));
}

// Count of filled segments for a non-monthly bill in the given calendar year.
// Returns { filled, total } where total = occurrences/year.
export function yearProgress(data, bill, year) {
  const total = { quarterly: 4, biannual: 2, semi_annual: 2, annual: 1, bimonthly: 6 }[bill.frequency];
  if (!total) return null;
  const prefix = String(year);
  const filled = data.payments.filter(p =>
    p.bill_id === bill.id &&
    p.status === 'paid' &&
    (p.period || '').startsWith(prefix)
  ).length;
  return { filled: Math.min(filled, total), total };
}

// Rotation freshness for a CC. Returns { level, monthsAgo } or null if no last_used.
// level = 'fresh' | 'warn' | 'stale'
export function rotation(bill, rotationTargetMonths = 6) {
  const d = bill?.cc?.last_used;
  if (!d) return null;
  const daysAgo = -daysFromToday(d);
  const monthsAgo = daysAgo / 30;
  let level = 'fresh';
  if (monthsAgo >= rotationTargetMonths) level = 'stale';
  else if (monthsAgo >= rotationTargetMonths * 0.875) level = 'warn';
  return { level, monthsAgo: Math.round(monthsAgo * 10) / 10 };
}

// Bills needing confirmation right now (scheduled + payment day has passed).
export function needsConfirm(data) {
  const today = todayISO();
  return data.payments.filter(p => {
    if (p.status === 'needs_confirm') return true;
    if (p.status === 'scheduled' && p.scheduled_date && p.scheduled_date < today) return true;
    return false;
  });
}

// Effective status of a bill for the viewed month (YYYY-MM).
// Applies the scheduled → needs_confirm auto-advance when the payment day passed.
// Returns { status, payment, period }.
export function statusForRow(data, bill, monthISO) {
  // Always anchor at day 01 — bill.day can exceed the month length (period anchor rule)
  const period = periodFor(`${monthISO}-01`, bill.frequency);
  const p = paymentFor(data, bill.id, period);
  if (!p) return { status: 'unpaid', payment: null, period };
  let status = p.status;
  if (status === 'scheduled' && p.scheduled_date && p.scheduled_date < todayISO()) {
    status = 'needs_confirm';
  }
  return { status, payment: p, period };
}

// Month index (0–11) of an ISO date, or null if it isn't one.
function monthIdx(iso) {
  if (typeof iso !== 'string' || !/^\d{4}-\d{2}/.test(iso)) return null;
  const m = Number(iso.slice(5, 7)) - 1;
  return (m >= 0 && m <= 11) ? m : null;
}

// Month index (0–11) that a non-monthly bill's cadence lands on, derived from
// its most recent payment record (scheduled_date first, else paid_date).
// Returns null when unknown (no payments yet) or irrelevant (monthly bills).
// Used to phase-align nextOccurrence() and the due/not-due pill.
//
// Deliberately NOT bill.due_date: that field is the hard deadline (property tax
// "due Jan 1"), while the cadence is when the money actually moves (every
// December). The two legitimately sit in different months, and everything built
// on this anchor — the pill, the month tallies, the dashboard's next occurrence
// — tracks the cadence, not the deadline. The flip side: a payment record whose
// dates are wrong (a backfill logged under the wrong month) silently moves the
// whole cadence, so fix the record's dates rather than reaching for due_date.
export function cadenceAnchorMonth(data, bill) {
  if (!bill.frequency || bill.frequency === 'monthly') return null;
  const latest = paymentsFor(data, bill.id).find(p => p.scheduled_date || p.paid_date);
  return monthIdx(latest?.scheduled_date || latest?.paid_date);
}

// For a non-monthly bill, which month (0–11) its payment lands on within the
// viewed month's period, and whether the viewed month has reached it.
// anchorMonth (from cadenceAnchorMonth) phase-aligns the cadence to real payment
// history; without it, assumes the last month of the calendar period (Jun for H1,
// Dec for annual — matches the old "Due this month" badge behavior).
// Multi-year cadences (biennial+) are treated as annual — the period system is
// year-granular, so the due month repeats every year.
// Returns null for monthly/one_time/variable.
export function dueMonthInfo(bill, monthISO, anchorMonth = null) {
  const STEP = {
    bimonthly: 2, quarterly: 3, biannual: 6, semi_annual: 6,
    annual: 12, biennial: 12, triennial: 12, quinquennial: 12,
  };
  const step = STEP[bill.frequency];
  if (!step) return null;
  const viewIdx = Number(monthISO.slice(5, 7)) - 1; // 0–11
  const windowStart = Math.floor(viewIdx / step) * step; // calendar periods align to Jan
  const dueMonthIdx = anchorMonth != null
    ? windowStart + (((anchorMonth - windowStart) % step) + step) % step
    : windowStart + step - 1;
  return { dueMonthIdx, isDue: viewIdx >= dueMonthIdx };
}

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Pill display for a bill's status in the viewed month. Remaps bare 'unpaid' on
// non-monthly bills: calm 'not_due' ("Not due · Sep") before the cadence month,
// then 'due' from the cadence month through the end of the period. The underlying
// status stays 'unpaid' — sorting, filtering, and summary math are unaffected.
// Returns { key, label } — key drives the s-* pill class.
export function billStatusDisplay(data, bill, status, monthISO) {
  if (status !== 'unpaid') return { key: status, label: BILL_STATUS_LABELS[status] || status };
  const info = dueMonthInfo(bill, monthISO, cadenceAnchorMonth(data, bill));
  if (!info) return { key: 'unpaid', label: BILL_STATUS_LABELS.unpaid };
  if (info.isDue) return { key: 'due', label: BILL_STATUS_LABELS.due };
  return { key: 'not_due', label: `${BILL_STATUS_LABELS.not_due} · ${MONTH_SHORT[info.dueMonthIdx]}` };
}

// Whether a bill represents real money leaving an account, rather than an amount
// that is already contained inside another bill row's total.
//
// The Bills page holds two kinds of row: *obligations* ("Verizon wants $90") and
// *settlements* ("I paid Chase $2,400", itself the aggregate of many obligations).
// Summing both yields a figure that is neither total expenses nor total cash out.
// A bill tagged funded_by: "card" sits inside some card's statement payment, so it
// is excluded here and counted once through that card's row instead.
//
// Omitted (or "cash") = terminal: checking/ACH/debit/cash, the money is gone and
// appears nowhere else. Any other value is treated as carded — forward-compatible
// with storing a specific CC bill id, which is still "on a card" for this purpose.
// See docs/data-schema.md → "Funding source + cash-out".
export function countsAsCashOut(bill) {
  const f = bill?.funded_by;
  return !f || f === 'cash';
}

// Whether a bill's pending/paid amount for its current period should count toward
// the "Pending/Paid this month" summary tallies for monthISO. Monthly (and
// one_time/variable, which share the same y-mm period key) bills have a period
// that already equals monthISO exactly, so they always match. Multi-month periods
// (quarterly/semi-annual/annual/...) share ONE period across several calendar
// months — without this, scheduling or paying at any point in the period would
// tally into every month it spans. Anchored to the bill's own due month
// (dueMonthInfo/cadenceAnchorMonth — the same "which month is this really for"
// logic that drives the due/not-due pill), not to paid_date/scheduled_date, so
// paying ahead of or behind the due month still credits the right month instead
// of the month the click happened to land in.
export function tallyMonthMatches(data, bill, monthISO) {
  const info = dueMonthInfo(bill, monthISO, cadenceAnchorMonth(data, bill));
  if (!info) return true;
  return info.dueMonthIdx === Number(monthISO.slice(5, 7)) - 1;
}

// The "Pending this month" cash-out figure for monthISO (YYYY-MM): every active
// bill with money still owed whose cadence actually lands in that month.
//
// Single source of truth for the Bills summary card, the Bills pending
// breakdown modal, the mobile summary strip, and the Dashboard summary — they
// used to each re-derive it inline, and the Dashboard's copy was missing the
// tallyMonthMatches() guard, so a scheduled quarterly/annual bill tallied into
// every calendar month its period spans and the Dashboard reported a larger
// pending figure than the Bills page for the same month.
//
// Status comes from statusForRow (so the scheduled → needs_confirm auto-advance
// is applied); paid/skipped bills are no longer owed and drop out.
//
// "Cash out" is literal: bills charged to a credit card are already inside that
// card's own statement-payment row (countsAsCashOut), so they are kept out of
// `total` and reported separately as `carded` rather than dropped — callers
// surface that figure so an excluded amount is always visible.
//
// Returns { total, byWho, items, carded, cardedItems } — entries carry the bill
// itself so callers do their own display formatting.
export function pendingCashOutForMonth(data, monthISO) {
  const items = [];
  const cardedItems = [];
  const byWho = { chang: 0, kiju: 0, joint: 0 };
  let total = 0;
  let carded = 0;

  for (const bill of (data.bills || []).filter(b => !b.archived)) {
    const { status, payment } = statusForRow(data, bill, monthISO);
    if (!payment || !(payment.pending_amount > 0)) continue;
    if (status === 'paid' || status === 'skipped') continue;
    if (!tallyMonthMatches(data, bill, monthISO)) continue;

    const amount = payment.pending_amount;
    const entry = { bill, payment, status, amount, who: bill.who };

    if (!countsAsCashOut(bill)) {
      carded += amount;
      cardedItems.push(entry);
      continue;
    }
    total += amount;
    byWho[bill.who] = (byWho[bill.who] || 0) + amount;
    items.push(entry);
  }

  return { total, byWho, items, carded, cardedItems };
}

// Derived warranty status. `claimed_date` (warranty used/redeemed) wins over
// expiry — a fulfilled warranty is no longer valid whatever its expiry date says.
export function warrantyStatus(w, todayStr = todayISO()) {
  if (!w) return 'active';
  if (w.claimed_date) return 'used';
  if (w.expiry_date && w.expiry_date < todayStr) return 'expired';
  return 'active';
}

// Comprehensive attention items for the Dashboard hub.
// Returns an array of { zone (1|2), kind, label, detail, link }.
//   Zone 1 = Needs Action (urgent, red)
//   Zone 2 = On Your Radar (time-sensitive, amber)
export function getAttentionItems(data) {
  const today = todayISO();
  const items = [];

  // ── Zone 1: Needs Action ──────────────────────────────────────────────────

  // Bills needing payment confirmation
  for (const p of needsConfirm(data)) {
    const bill = data.bills.find(b => b.id === p.bill_id);
    if (!bill || bill.archived) continue;
    const amt = p.pending_amount ? ` · $${Number(p.pending_amount).toLocaleString()}` : '';
    items.push({
      zone: 1,
      kind: 'needs_confirm',
      label: `${bill.brand} — ${bill.name}`,
      detail: `Payment passed${amt} · confirm it posted`,
      link: 'bills.html',
    });
  }

  // Imminent vesting events (≤3 days away)
  for (const v of (data.vesting || [])) {
    if (v.status !== 'upcoming' || !v.date) continue;
    const days = daysFromToday(v.date);
    if (days >= 0 && days <= 3) {
      const grant = (data.grants || []).find(g => g.id === v.grant_id);
      const company = grant?.company || grant?.label || 'Vest';
      const when = days === 0 ? 'today' : `in ${days}d`;
      const shares = v.shares ? ` · ${v.shares} shares` : '';
      items.push({
        zone: 1,
        kind: 'vesting_imminent',
        label: `${company} — vesting ${when}`,
        detail: `${v.type?.toUpperCase() || 'RSU'}${shares}`,
        link: 'vesting.html',
      });
    }
  }

  // Subscription trials ending within 7 days
  for (const s of (data.subscriptions || [])) {
    if (s.archived || s.status !== 'trial' || !s.trial_ends) continue;
    const days = daysFromToday(s.trial_ends);
    if (days >= 0 && days <= 7) {
      const when = days === 0 ? 'today' : `in ${days}d`;
      const amt = s.amount ? ` → $${s.amount}/${s.frequency}` : '';
      items.push({
        zone: 1,
        kind: 'trial_ending',
        label: s.name,
        detail: `Trial ends ${when}${amt}`,
        link: 'subscriptions.html',
      });
    }
  }

  // Non-renewing subscriptions whose end date has passed — confirm as cancelled
  for (const s of (data.subscriptions || [])) {
    if (s.archived || s.status !== 'non_renewing' || !s.next_renewal) continue;
    const days = daysFromToday(s.next_renewal);
    if (days < 0) {
      const ago = days === -1 ? 'yesterday' : `${-days}d ago`;
      items.push({
        zone: 1,
        kind: 'sub_ended',
        label: s.name,
        detail: `Ended ${ago} · confirm cancelled`,
        link: 'subscriptions.html',
        sub_id: s.id,
      });
    }
  }

  // ── Zone 2: On Your Radar ─────────────────────────────────────────────────

  // 0% APR warnings
  const aprWarnMonths = data.settings?.apr_warn_months ?? 2;
  for (const b of (data.bills || [])) {
    if (b.archived) continue;
    const apr = b?.cc?.apr_zero;
    if (apr && apr.months_left != null && apr.months_left <= aprWarnMonths) {
      const bal = apr.balance_remaining != null ? ` · $${Number(apr.balance_remaining).toLocaleString()} remaining` : '';
      items.push({
        zone: 2,
        kind: 'apr_zero',
        label: `${b.brand} — ${b.name}`,
        detail: `0% APR expires in ${apr.months_left} mo${bal}`,
        link: 'bills.html',
      });
    }
  }

  // Non-monthly subscriptions renewing within 30 days
  for (const s of (data.subscriptions || [])) {
    if (s.archived || s.status === 'cancelled' || s.status === 'non_renewing' || s.frequency === 'monthly') continue;
    if (!s.next_renewal) continue;
    const days = daysFromToday(s.next_renewal);
    if (days >= 0 && days <= 30) {
      const when = days === 0 ? 'today' : `in ${days}d`;
      const amt = s.amount ? ` · $${s.amount}` : '';
      items.push({
        zone: 2,
        kind: 'sub_renewal',
        label: s.name,
        detail: `Renews ${when}${amt}`,
        link: 'subscriptions.html',
      });
    }
  }

  // Non-renewing subscriptions ending within 30 days (any frequency)
  for (const s of (data.subscriptions || [])) {
    if (s.archived || s.status !== 'non_renewing' || !s.next_renewal) continue;
    const days = daysFromToday(s.next_renewal);
    if (days >= 0 && days <= 30) {
      const when = days === 0 ? 'today' : `in ${days}d`;
      items.push({
        zone: 2,
        kind: 'sub_ending',
        label: s.name,
        detail: `Access ends ${when} · won't renew`,
        link: 'subscriptions.html',
      });
    }
  }

  // Warranties expiring within 30 days (not yet expired)
  for (const w of (data.warranties || [])) {
    if (w.archived || w.claimed_date || !w.expiry_date) continue;
    const days = daysFromToday(w.expiry_date);
    if (days >= 0 && days <= 30) {
      const when = days === 0 ? 'today' : `in ${days}d`;
      items.push({
        zone: 2,
        kind: 'warranty_expiry',
        label: w.name,
        detail: `Warranty expires ${when}`,
        link: 'warranties.html',
      });
    }
  }

  // Perks with available status expiring within 5 days (all frequencies)
  for (const p of (data.perks || [])) {
    if (p.archived || !p.reset_day) continue;
    const anchor = `${today.slice(0, 7)}-${String(p.reset_day).padStart(2, '0')}`;
    const period = periodFor(anchor, p.frequency);
    const claim = (data.perk_claims || []).find(c => c.perk_id === p.id && c.period === period);
    if ((claim?.status || 'available') !== 'available') continue;
    // nextOccurrence gives the next reset date for any frequency
    const nextReset = nextOccurrence(p.reset_day, p.frequency);
    if (!nextReset) continue;
    const daysToReset = daysFromToday(nextReset);
    if (daysToReset <= 5) {
      const when = daysToReset === 0 ? 'today' : `in ${daysToReset}d`;
      items.push({
        zone: 2,
        kind: 'perk_expiring',
        label: `${p.card} — ${p.name}`,
        detail: `Unclaimed · resets ${when} · $${p.value}`,
        link: 'perks.html',
      });
    }
  }

  // Overdue backlog tasks (open/in_progress with past due_date)
  for (const t of (data.backlog || [])) {
    if (t.status !== 'open' && t.status !== 'in_progress') continue;
    if (!t.due_date) continue;
    const days = daysFromToday(t.due_date);
    if (days < 0) {
      items.push({
        zone: 2,
        kind: 'backlog_overdue',
        label: t.title,
        detail: `Due ${t.due_date} · ${-days}d overdue`,
        link: 'backlog.html',
      });
    }
  }

  // Snooze-expired backlog items
  for (const t of (data.backlog || [])) {
    if (t.status !== 'snoozed') continue;
    if (t.snoozed_until && t.snoozed_until <= today) {
      items.push({
        zone: 2,
        kind: 'backlog_snooze',
        label: t.title,
        detail: `Snooze expired · was snoozed until ${t.snoozed_until}`,
        link: 'backlog.html',
      });
    }
  }

  // Stale / warn CC cards (rotation target)
  const rotationTarget = data.settings?.rotation_target_months ?? 6;
  for (const b of (data.bills || [])) {
    if (b.archived || b.type !== 'cc' || !b.cc?.last_used) continue;
    const rot = rotation(b, rotationTarget);
    if (!rot || rot.level !== 'stale') continue;
    items.push({
      zone: 2,
      kind: 'cc_rotation',
      label: `${b.brand} — ${b.name}`,
      detail: `Last used ${rot.monthsAgo} mo ago · ${rot.level} (target: every ${rotationTarget} mo)`,
      link: 'bills.html',
    });
  }

  return items;
}

// ---------- account snapshot helpers ----------

// Latest snapshot by date, or null. Snapshots are kept ascending, but sort
// defensively in case of hand-edited data.
export function latestSnapshot(a) {
  const snaps = a.snapshots || [];
  if (!snaps.length) return null;
  return [...snaps].sort((x, y) => x.date.localeCompare(y.date))[snaps.length - 1];
}

// One snapshot per date: re-snapshotting today replaces today's entry.
export function applySnapshot(item, dateISO, amt) {
  if (!item.snapshots) item.snapshots = [];
  const existing = item.snapshots.find(s => s.date === dateISO);
  if (existing) existing.balance = amt;
  else item.snapshots.push({ date: dateISO, balance: amt });
  item.snapshots.sort((x, y) => x.date.localeCompare(y.date));
}

// ---------- account balance series (accounts tab trend chart) ----------

// Most recent snapshot on or before dateISO, or null. Snapshots are kept
// ascending, but scan defensively in case of hand-edited data.
export function snapshotAt(account, dateISO) {
  let best = null;
  for (const s of (account.snapshots || [])) {
    if (s.date <= dateISO && (!best || s.date > best.date)) best = s;
  }
  return best;
}

// Forward-filled balance time series for a set of accounts over [startISO, endISO].
// Each account contributes its most recent snapshot balance at every point; an
// account with no snapshot yet at a given date contributes 0 (its balance "appears"
// at its first snapshot — accepted fuzziness, see docs/decisions.md).
//
// Points are the union of in-window snapshot dates, marked real: true. Two
// synthetic (real: false) points may be added: one at startISO when any account
// has pre-window history to carry forward, and one at endISO so the line extends
// to the end of the window (matches the "Snapshot total" summary card, which also
// carries latest balances forward). Balance growth here includes contributions —
// this is balance over time, not investment performance.
export function balanceSeries(accountList, startISO, endISO) {
  const dates = new Set();
  let hasPrior = false;
  for (const a of accountList) {
    for (const s of (a.snapshots || [])) {
      if (s.date < startISO) hasPrior = true;
      else if (s.date <= endISO) dates.add(s.date);
    }
  }
  const real = [...dates].sort();
  if (!real.length && !hasPrior) return [];
  const all = [...real];
  if (hasPrior && all[0] !== startISO) all.unshift(startISO);
  if (all[all.length - 1] !== endISO) all.push(endISO);
  return all.map(date => ({
    date,
    value: accountList.reduce((sum, a) => sum + (snapshotAt(a, date)?.balance ?? 0), 0),
    real: dates.has(date),
  }));
}

// Change over a series from balanceSeries(). Returns null when there aren't two
// points to compare. pct is null when the series starts at 0 (no meaningful base).
export function seriesDelta(points) {
  if (points.length < 2) return null;
  const start = points[0].value;
  const end = points[points.length - 1].value;
  return {
    start, end,
    delta: end - start,
    pct: start !== 0 ? ((end - start) / start) * 100 : null,
  };
}

// ---------- vesting helpers ----------

// Gross value for a vesting event. Sold/pending events use the stored value;
// upcoming/vested events auto-compute from live stock price when available.
export function computedGrossValue(v, data) {
  if (v.status === 'sold' || v.status === 'pending_settlement') return v.gross_value;
  const grant = (data.grants || []).find(g => g.id === v.grant_id);
  const ticker = grant?.ticker?.toUpperCase();
  const price = ticker ? (data.stock_prices || {})[ticker] : null;
  if (price != null && v.shares != null) return v.shares * price;
  return v.gross_value;
}

// Whether the gross value is auto-computed from live stock price (not manually set).
export function isAutoValue(v, data) {
  if (v.status === 'sold' || v.status === 'pending_settlement') return false;
  const grant = (data.grants || []).find(g => g.id === v.grant_id);
  const ticker = grant?.ticker?.toUpperCase();
  const price = ticker ? (data.stock_prices || {})[ticker] : null;
  return price != null && v.shares != null;
}

// Net shares after tax withholding; null when shares_withheld is not set.
export function netShares(v) {
  if (v.shares == null || v.shares_withheld == null) return null;
  return v.shares - v.shares_withheld;
}

// Net value after tax withholding; null when shares_withheld is not set.
export function netValue(v, data) {
  const net = netShares(v);
  if (net == null) return null;
  const gross = computedGrossValue(v, data);
  if (gross == null || v.shares == null || v.shares === 0) return null;
  return (gross / v.shares) * net;
}

// Subscription cost helpers

export function subMonthlyCost(sub) {
  const amt = sub.amount || 0;
  const months = monthsPerCycle(sub.frequency);
  return months ? amt / months : amt;
}

// Who or what offsets a subscription's cost — an Amex streaming credit, an employer
// reimbursement. NOT "which card is charged": that is funding, a different fact, and
// conflating the two is what made `billed_to` ambiguous enough to be filled with card
// names (see docs/data-schema.md → Subscription). `billed_to` is the old name, read
// here for back-compat with data written before the rename.
export function subsidySource(sub) {
  const v = sub?.subsidized_by ?? sub?.billed_to ?? null;
  return v && String(v).trim() ? v : null;
}

export function subMonthlyNet(sub) {
  const gross = subMonthlyCost(sub);
  if (!subsidySource(sub)) return gross;
  const subsidy = sub.subsidized_amount != null ? sub.subsidized_amount : (sub.amount || 0);
  const subsidyMonthly = subMonthlyCost({ ...sub, amount: subsidy });
  return Math.max(0, gross - subsidyMonthly);
}

export function subMonthlySubsidy(sub) {
  if (!subsidySource(sub)) return 0;
  const amt = sub.subsidized_amount != null ? sub.subsidized_amount : (sub.amount || 0);
  return subMonthlyCost({ ...sub, amount: amt });
}
