// Pure-logic tests for js/core/dates.js and js/core/derive.js.
// Run with: npm test  (node --test tests/)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  periodFor, nextOccurrence, daysBetween, occurrencesPerYear, monthsPerCycle, todayISO,
} from '../js/core/dates.js';
import { upsertBill } from '../js/core/actions.js';
import {
  yearProgress, statusForRow, cadenceAnchorMonth, rotation, getAttentionItems,
  dueMonthInfo, billStatusDisplay, tallyMonthMatches, pendingCashOutForMonth,
  latestSnapshot, applySnapshot,
  snapshotAt, balanceSeries, seriesDelta,
  warrantyStatus, subMonthlyCost, subMonthlyNet, subMonthlySubsidy,
  countsAsCashOut, subsidySource,
} from '../js/core/derive.js';

// ---------- periodFor ----------

test('periodFor: monthly', () => {
  assert.equal(periodFor('2026-04-01', 'monthly'), '2026-04');
});

test('periodFor: quarterly boundaries', () => {
  assert.equal(periodFor('2026-01-01', 'quarterly'), '2026-Q1');
  assert.equal(periodFor('2026-03-31', 'quarterly'), '2026-Q1');
  assert.equal(periodFor('2026-04-01', 'quarterly'), '2026-Q2');
  assert.equal(periodFor('2026-12-31', 'quarterly'), '2026-Q4');
});

test('periodFor: halves and annual', () => {
  assert.equal(periodFor('2026-06-30', 'biannual'), '2026-H1');
  assert.equal(periodFor('2026-07-01', 'semi_annual'), '2026-H2');
  assert.equal(periodFor('2026-05-15', 'annual'), '2026');
});

// The period anchor rule: day-01 anchoring exists because day 31 in April
// would roll into May. Verify the rollover actually happens with a raw date —
// this documents WHY pages must pass -01.
test('periodFor: day-31 anchor in April rolls to May (why the -01 rule exists)', () => {
  assert.equal(periodFor('2026-04-31', 'monthly'), '2026-05'); // JS date rollover
  assert.equal(periodFor('2026-04-01', 'monthly'), '2026-04'); // the safe anchor
});

// ---------- nextOccurrence ----------

test('nextOccurrence: monthly, day later this month', () => {
  assert.equal(nextOccurrence(20, 'monthly', '2026-07-01'), '2026-07-20');
});

test('nextOccurrence: monthly, day already passed → next month', () => {
  assert.equal(nextOccurrence(5, 'monthly', '2026-07-10'), '2026-08-05');
});

test('nextOccurrence: day 31 clamps to short months instead of rolling over', () => {
  // April has 30 days — a day-31 bill must land on Apr 30, not May 1
  assert.equal(nextOccurrence(31, 'monthly', '2026-04-15'), '2026-04-30');
  // February non-leap
  assert.equal(nextOccurrence(31, 'monthly', '2026-02-01'), '2026-02-28');
  // February leap year
  assert.equal(nextOccurrence(31, 'monthly', '2028-02-01'), '2028-02-29');
});

test('nextOccurrence: year boundary', () => {
  assert.equal(nextOccurrence(5, 'monthly', '2026-12-20'), '2027-01-05');
});

test('nextOccurrence: quarterly without anchor assumes current month', () => {
  assert.equal(nextOccurrence(15, 'quarterly', '2026-02-01'), '2026-02-15');
});

test('nextOccurrence: quarterly with anchor aligns to the cadence phase', () => {
  // Cadence lands on Jan/Apr/Jul/Oct (anchor = January = month 0).
  // From Feb 1, the next occurrence is Apr 15 — not Feb or May.
  assert.equal(nextOccurrence(15, 'quarterly', '2026-02-01', 0), '2026-04-15');
  // From Apr 20 (already past Apr 15) → Jul 15
  assert.equal(nextOccurrence(15, 'quarterly', '2026-04-20', 0), '2026-07-15');
  // Anchor month in the future relative to current month
  assert.equal(nextOccurrence(15, 'quarterly', '2026-02-01', 2), '2026-03-15');
});

test('nextOccurrence: biannual anchor across year boundary', () => {
  // Cadence Jun/Dec (anchor = 5). From Nov 2026 → Dec 2026; from Dec 20 → Jun 2027.
  assert.equal(nextOccurrence(10, 'biannual', '2026-11-01', 5), '2026-12-10');
  assert.equal(nextOccurrence(10, 'biannual', '2026-12-20', 5), '2027-06-10');
});

test('nextOccurrence: occurrence on fromISO itself counts (not pushed to next cycle)', () => {
  assert.equal(nextOccurrence(15, 'monthly', '2026-07-15'), '2026-07-15');
});

test('nextOccurrence: anchorMonth ignored for monthly', () => {
  // step=1 — anchor must not shift a monthly bill
  assert.equal(nextOccurrence(15, 'monthly', '2026-02-01', 6), '2026-02-15');
});

test('nextOccurrence: phase-align overflows past December into next year', () => {
  // quarterly anchored Jan (cadence Jan/Apr/Jul/Oct), from Nov → Jan next year
  assert.equal(nextOccurrence(15, 'quarterly', '2026-11-01', 0), '2027-01-15');
});

test('nextOccurrence: phase-align + day clamp combined', () => {
  // quarterly anchored Feb, day 31 → lands Feb 28, not Mar 3
  assert.equal(nextOccurrence(31, 'quarterly', '2026-01-01', 1), '2026-02-28');
});

test('nextOccurrence: multi-year cadence steps whole years', () => {
  assert.equal(nextOccurrence(10, 'biennial', '2026-07-01'), '2026-07-10');
  // already passed this year → +2 years, same month
  assert.equal(nextOccurrence(10, 'biennial', '2026-07-15'), '2028-07-10');
});

test('nextOccurrence: one_time / variable / missing day → null', () => {
  assert.equal(nextOccurrence(10, 'one_time', '2026-07-01'), null);
  assert.equal(nextOccurrence(10, 'variable', '2026-07-01'), null);
  assert.equal(nextOccurrence(null, 'monthly', '2026-07-01'), null);
});

// ---------- daysBetween / occurrencesPerYear ----------

test('daysBetween: sign and DST safety', () => {
  assert.equal(daysBetween('2026-07-01', '2026-07-04'), 3);
  assert.equal(daysBetween('2026-07-04', '2026-07-01'), -3);
  // spans US DST transition (Mar 8 2026)
  assert.equal(daysBetween('2026-03-07', '2026-03-09'), 2);
});

test('daysBetween: year boundary and leap day', () => {
  assert.equal(daysBetween('2027-12-31', '2028-01-01'), 1);
  assert.equal(daysBetween('2028-02-28', '2028-03-01'), 2); // 2028 leap
  assert.equal(daysBetween('2027-02-28', '2027-03-01'), 1); // non-leap
});

test('occurrencesPerYear: known cadences', () => {
  assert.equal(occurrencesPerYear('monthly'), 12);
  assert.equal(occurrencesPerYear('quarterly'), 4);
  assert.equal(occurrencesPerYear('one_time'), null);
});

// ---------- derive: yearProgress ----------

test('yearProgress: counts paid periods in the year, capped at total', () => {
  const bill = { id: 'b1', frequency: 'quarterly' };
  const data = {
    payments: [
      { bill_id: 'b1', period: '2026-Q1', status: 'paid' },
      { bill_id: 'b1', period: '2026-Q2', status: 'paid' },
      { bill_id: 'b1', period: '2026-Q3', status: 'skipped' }, // not paid — excluded
      { bill_id: 'b1', period: '2025-Q4', status: 'paid' },    // wrong year — excluded
    ],
  };
  assert.deepEqual(yearProgress(data, bill, 2026), { filled: 2, total: 4 });
});

test('yearProgress: null for monthly/variable', () => {
  assert.equal(yearProgress({ payments: [] }, { id: 'x', frequency: 'monthly' }, 2026), null);
});

test('yearProgress: filled never exceeds total (duplicate period records)', () => {
  const bill = { id: 'b1', frequency: 'annual' };
  const data = {
    payments: [
      { bill_id: 'b1', period: '2026', status: 'paid' },
      { bill_id: 'b1', period: '2026', status: 'paid' }, // duplicate — must not overflow the bar
    ],
  };
  assert.deepEqual(yearProgress(data, bill, 2026), { filled: 1, total: 1 });
});

// ---------- derive: rotation ----------

test('rotation: null without last_used', () => {
  assert.equal(rotation({ cc: {} }), null);
  assert.equal(rotation({}), null);
});

test('rotation: fresh / warn / stale tiers at default 6-month target', () => {
  // warn kicks in at 87.5% of target (5.25 mo = ~157 days); stale at 6 mo (180 days)
  assert.equal(rotation({ cc: { last_used: isoDaysFromNow(-30) } }).level, 'fresh');
  assert.equal(rotation({ cc: { last_used: isoDaysFromNow(-165) } }).level, 'warn');
  assert.equal(rotation({ cc: { last_used: isoDaysFromNow(-190) } }).level, 'stale');
});

test('rotation: custom target rescales the tiers', () => {
  // 100 days ≈ 3.3 mo — stale against a 3-month target, fresh against 6
  assert.equal(rotation({ cc: { last_used: isoDaysFromNow(-100) } }, 3).level, 'stale');
  assert.equal(rotation({ cc: { last_used: isoDaysFromNow(-100) } }, 6).level, 'fresh');
});

// ---------- derive: statusForRow ----------

test('statusForRow: no record → unpaid', () => {
  const data = { payments: [] };
  const bill = { id: 'b1', frequency: 'monthly' };
  const r = statusForRow(data, bill, '2026-07');
  assert.equal(r.status, 'unpaid');
  assert.equal(r.period, '2026-07');
});

test('statusForRow: scheduled in the past auto-advances to needs_confirm', () => {
  const data = {
    payments: [{ bill_id: 'b1', period: '2026-07', status: 'scheduled', scheduled_date: '2000-01-01' }],
  };
  const bill = { id: 'b1', frequency: 'monthly' };
  assert.equal(statusForRow(data, bill, '2026-07').status, 'needs_confirm');
});

test('statusForRow: scheduled in the future stays scheduled', () => {
  const data = {
    payments: [{ bill_id: 'b1', period: '2026-07', status: 'scheduled', scheduled_date: '2099-01-01' }],
  };
  const bill = { id: 'b1', frequency: 'monthly' };
  assert.equal(statusForRow(data, bill, '2026-07').status, 'scheduled');
});

test('statusForRow: scheduled TODAY stays scheduled (strict < comparison)', () => {
  const data = {
    payments: [{ bill_id: 'b1', period: periodFor(`${todayISO().slice(0, 7)}-01`, 'monthly'), status: 'scheduled', scheduled_date: todayISO() }],
  };
  const bill = { id: 'b1', frequency: 'monthly' };
  assert.equal(statusForRow(data, bill, todayISO().slice(0, 7)).status, 'scheduled');
});

test('statusForRow: quarterly bill — any month in the quarter maps to the same record', () => {
  const data = {
    payments: [{ bill_id: 'b1', period: '2026-Q2', status: 'paid' }],
  };
  const bill = { id: 'b1', frequency: 'quarterly' };
  for (const m of ['2026-04', '2026-05', '2026-06']) {
    const r = statusForRow(data, bill, m);
    assert.equal(r.status, 'paid', `month ${m}`);
    assert.equal(r.period, '2026-Q2');
  }
  assert.equal(statusForRow(data, bill, '2026-07').status, 'unpaid'); // Q3 — fresh period
});

// ---------- derive: cadenceAnchorMonth ----------

test('cadenceAnchorMonth: derives month from latest payment', () => {
  const data = {
    payments: [
      { bill_id: 'b1', period: '2026-Q1', status: 'paid', scheduled_date: '2026-01-15' },
      { bill_id: 'b1', period: '2026-Q2', status: 'paid', scheduled_date: '2026-04-15' },
    ],
  };
  const bill = { id: 'b1', frequency: 'quarterly' };
  assert.equal(cadenceAnchorMonth(data, bill), 3); // April = month index 3
});

test('cadenceAnchorMonth: null for monthly or no payments', () => {
  assert.equal(cadenceAnchorMonth({ payments: [] }, { id: 'b1', frequency: 'quarterly' }), null);
  assert.equal(cadenceAnchorMonth({ payments: [] }, { id: 'b1', frequency: 'monthly' }), null);
});

test('cadenceAnchorMonth: prefers scheduled_date over paid_date on the same record', () => {
  const data = {
    payments: [{ bill_id: 'b1', period: '2026-Q3', status: 'paid', scheduled_date: '2026-08-05', paid_date: '2026-09-01' }],
  };
  assert.equal(cadenceAnchorMonth(data, { id: 'b1', frequency: 'quarterly' }), 7); // Aug, not Sep
});

test('cadenceAnchorMonth: skips dateless records to find the latest usable one', () => {
  const data = {
    payments: [
      { bill_id: 'b1', period: '2026-Q3', status: 'skipped' }, // newest but no dates
      { bill_id: 'b1', period: '2026-Q2', status: 'paid', paid_date: '2026-04-10' },
    ],
  };
  assert.equal(cadenceAnchorMonth(data, { id: 'b1', frequency: 'quarterly' }), 3); // April
  // all records dateless → null
  assert.equal(cadenceAnchorMonth(
    { payments: [{ bill_id: 'b1', period: '2026-Q1', status: 'skipped' }] },
    { id: 'b1', frequency: 'quarterly' },
  ), null);
});

test('cadenceAnchorMonth: annual bill paid in December stays a December bill', () => {
  // Property tax: county deadline Jan 1, but the money moves every December.
  // The deadline must not pull the cadence into January.
  const data = {
    payments: [{
      bill_id: 'b1', period: '2026', status: 'paid',
      scheduled_date: '2026-12-01', paid_date: '2026-12-16',
    }],
  };
  const bill = { id: 'b1', frequency: 'annual', day: 1, due_date: '2027-01-01' };
  assert.equal(cadenceAnchorMonth(data, bill), 11); // December
  assert.deepEqual(billStatusDisplay(data, bill, 'unpaid', '2027-01'), { key: 'not_due', label: 'Not due · Dec' });
  assert.deepEqual(billStatusDisplay(data, bill, 'unpaid', '2027-11'), { key: 'not_due', label: 'Not due · Dec' });
  assert.deepEqual(billStatusDisplay(data, bill, 'unpaid', '2027-12'), { key: 'due', label: 'Due' });
  assert.equal(tallyMonthMatches(data, bill, '2027-12'), true);
  assert.equal(tallyMonthMatches(data, bill, '2027-01'), false);
});

test('cadenceAnchorMonth: ignores unusable dates on the latest record', () => {
  const data = {
    payments: [{ bill_id: 'b1', period: '2026-Q2', status: 'paid', paid_date: 'soon' }],
  };
  assert.equal(cadenceAnchorMonth(data, { id: 'b1', frequency: 'quarterly' }), null);
});

// ---------- derive: dueMonthInfo ----------

test('dueMonthInfo: null for monthly / one_time / variable', () => {
  assert.equal(dueMonthInfo({ frequency: 'monthly' }, '2026-07'), null);
  assert.equal(dueMonthInfo({ frequency: 'one_time' }, '2026-07'), null);
  assert.equal(dueMonthInfo({ frequency: 'variable' }, '2026-07'), null);
});

test('dueMonthInfo: no anchor falls back to last month of calendar period', () => {
  // quarterly → Mar/Jun/Sep/Dec
  assert.deepEqual(dueMonthInfo({ frequency: 'quarterly' }, '2026-02'), { dueMonthIdx: 2, isDue: false });
  assert.deepEqual(dueMonthInfo({ frequency: 'quarterly' }, '2026-03'), { dueMonthIdx: 2, isDue: true });
  // biannual → Jun/Dec
  assert.deepEqual(dueMonthInfo({ frequency: 'biannual' }, '2026-04'), { dueMonthIdx: 5, isDue: false });
  assert.deepEqual(dueMonthInfo({ frequency: 'semi_annual' }, '2026-12'), { dueMonthIdx: 11, isDue: true });
  // annual → Dec
  assert.deepEqual(dueMonthInfo({ frequency: 'annual' }, '2026-05'), { dueMonthIdx: 11, isDue: false });
});

test('dueMonthInfo: anchor phase-aligns the due month within the period', () => {
  // quarterly anchored to July (idx 6) → cadence Jan/Apr/Jul/Oct
  assert.deepEqual(dueMonthInfo({ frequency: 'quarterly' }, '2026-05', 6), { dueMonthIdx: 3, isDue: true });  // Q2, due Apr — May past it
  assert.deepEqual(dueMonthInfo({ frequency: 'quarterly' }, '2026-08', 6), { dueMonthIdx: 6, isDue: true });  // Q3, due Jul
  assert.deepEqual(dueMonthInfo({ frequency: 'quarterly' }, '2026-09', 6), { dueMonthIdx: 6, isDue: true });
  // biannual anchored to Sep (idx 8) → cadence Mar/Sep
  assert.deepEqual(dueMonthInfo({ frequency: 'biannual' }, '2026-01', 8), { dueMonthIdx: 2, isDue: false }); // H1, due Mar
  assert.deepEqual(dueMonthInfo({ frequency: 'biannual' }, '2026-07', 8), { dueMonthIdx: 8, isDue: false }); // H2, due Sep
  assert.deepEqual(dueMonthInfo({ frequency: 'biannual' }, '2026-10', 8), { dueMonthIdx: 8, isDue: true });
});

test('dueMonthInfo: annual anchored to July — due from July through December', () => {
  assert.deepEqual(dueMonthInfo({ frequency: 'annual' }, '2026-03', 6), { dueMonthIdx: 6, isDue: false });
  assert.deepEqual(dueMonthInfo({ frequency: 'annual' }, '2026-07', 6), { dueMonthIdx: 6, isDue: true });
  assert.deepEqual(dueMonthInfo({ frequency: 'annual' }, '2026-11', 6), { dueMonthIdx: 6, isDue: true });
});

test('dueMonthInfo: bimonthly anchored to Feb → cadence Feb/Apr/Jun…', () => {
  assert.deepEqual(dueMonthInfo({ frequency: 'bimonthly' }, '2026-03', 1), { dueMonthIdx: 3, isDue: false }); // Mar off-month, next Apr
  assert.deepEqual(dueMonthInfo({ frequency: 'bimonthly' }, '2026-04', 1), { dueMonthIdx: 3, isDue: true });
  assert.deepEqual(dueMonthInfo({ frequency: 'bimonthly' }, '2026-01', 1), { dueMonthIdx: 1, isDue: false }); // Jan, due Feb
});

test('dueMonthInfo: multi-year cadences treated as annual (year-granular periods)', () => {
  assert.deepEqual(dueMonthInfo({ frequency: 'biennial' }, '2026-05', 7), { dueMonthIdx: 7, isDue: false });
  assert.deepEqual(dueMonthInfo({ frequency: 'triennial' }, '2026-05'), { dueMonthIdx: 11, isDue: false });
});

// ---------- derive: billStatusDisplay ----------

test('billStatusDisplay: non-unpaid statuses pass through unchanged', () => {
  const data = { payments: [] };
  const bill = { id: 'b1', frequency: 'quarterly' };
  assert.deepEqual(billStatusDisplay(data, bill, 'paid', '2026-02'), { key: 'paid', label: 'Paid' });
  assert.deepEqual(billStatusDisplay(data, bill, 'scheduled', '2026-02'), { key: 'scheduled', label: 'Scheduled' });
});

test('billStatusDisplay: monthly unpaid stays Unpaid', () => {
  const data = { payments: [] };
  const bill = { id: 'b1', frequency: 'monthly' };
  assert.deepEqual(billStatusDisplay(data, bill, 'unpaid', '2026-02'), { key: 'unpaid', label: 'Unpaid' });
});

test('billStatusDisplay: one_time / variable unpaid stays Unpaid (no due-month remap)', () => {
  const data = { payments: [] };
  assert.deepEqual(billStatusDisplay(data, { id: 'b1', frequency: 'one_time' }, 'unpaid', '2026-07'), { key: 'unpaid', label: 'Unpaid' });
  assert.deepEqual(billStatusDisplay(data, { id: 'b1', frequency: 'variable' }, 'unpaid', '2026-07'), { key: 'unpaid', label: 'Unpaid' });
});

test('billStatusDisplay: non-monthly unpaid before due month → "Not due · <Mon>"', () => {
  const data = { payments: [] }; // no history → calendar-period-end fallback (Mar for Q1)
  const bill = { id: 'b1', frequency: 'quarterly' };
  assert.deepEqual(billStatusDisplay(data, bill, 'unpaid', '2026-02'), { key: 'not_due', label: 'Not due · Mar' });
});

test('billStatusDisplay: non-monthly unpaid in/after due month → "Due"', () => {
  const data = { payments: [] };
  const bill = { id: 'b1', frequency: 'quarterly' };
  assert.deepEqual(billStatusDisplay(data, bill, 'unpaid', '2026-03'), { key: 'due', label: 'Due' });
});

test('billStatusDisplay: uses payment history to phase-align the due month', () => {
  // annual bill historically paid in July → anchored to July, not December
  const data = {
    payments: [{ bill_id: 'b1', period: '2025', status: 'paid', paid_date: '2025-07-14' }],
  };
  const bill = { id: 'b1', frequency: 'annual' };
  assert.deepEqual(billStatusDisplay(data, bill, 'unpaid', '2026-03'), { key: 'not_due', label: 'Not due · Jul' });
  assert.deepEqual(billStatusDisplay(data, bill, 'unpaid', '2026-08'), { key: 'due', label: 'Due' });
});

// ---------- derive: tallyMonthMatches ----------

test('tallyMonthMatches: monthly bills always match (period already equals the viewed month)', () => {
  const data = { payments: [] };
  assert.equal(tallyMonthMatches(data, { id: 'b1', frequency: 'monthly' }, '2026-05'), true);
  assert.equal(tallyMonthMatches(data, { id: 'b1', frequency: 'one_time' }, '2026-05'), true);
  assert.equal(tallyMonthMatches(data, { id: 'b1', frequency: 'variable' }, '2026-05'), true);
});

test('tallyMonthMatches: non-monthly bill only matches its due month, not every month of the period', () => {
  const data = { payments: [] }; // no history → fallback due month = Mar for Q1
  const bill = { id: 'b1', frequency: 'quarterly' };
  assert.equal(tallyMonthMatches(data, bill, '2026-01'), false);
  assert.equal(tallyMonthMatches(data, bill, '2026-02'), false);
  assert.equal(tallyMonthMatches(data, bill, '2026-03'), true);
});

test('tallyMonthMatches: paying ahead of the fallback due month re-anchors to when it was actually paid, consistently for every viewed month', () => {
  // Quarterly bill, no prior history (fallback due month = Mar), paid early in Feb.
  // cadenceAnchorMonth immediately phase-aligns to this payment (Feb) — the same
  // rule billStatusDisplay already uses — so the tally lands on Feb, and lands
  // there the same way whether you check it from a Jan, Feb, or Mar view. It's
  // never lost, and it never depends on which month happened to be on screen
  // when the payment was recorded (the old paid_date-vs-ui.month comparison did).
  const data = { payments: [{ bill_id: 'b1', period: '2026-Q1', status: 'paid', paid_date: '2026-02-10' }] };
  const bill = { id: 'b1', frequency: 'quarterly' };
  assert.equal(tallyMonthMatches(data, bill, '2026-01'), false);
  assert.equal(tallyMonthMatches(data, bill, '2026-02'), true);
  assert.equal(tallyMonthMatches(data, bill, '2026-03'), false);
});

test('tallyMonthMatches: phase-aligns to payment history like billStatusDisplay does', () => {
  // annual bill historically paid in July → anchored to July, counts only in July
  const data = { payments: [{ bill_id: 'b1', period: '2025', status: 'paid', paid_date: '2025-07-14' }] };
  const bill = { id: 'b1', frequency: 'annual' };
  assert.equal(tallyMonthMatches(data, bill, '2026-01'), false);
  assert.equal(tallyMonthMatches(data, bill, '2026-07'), true);
  assert.equal(tallyMonthMatches(data, bill, '2026-12'), false);
});

// ---------- derive: pendingCashOutForMonth ----------

test('pendingCashOutForMonth: sums what is still owed in the viewed month, with who breakdown', () => {
  const data = {
    bills: [
      { id: 'rent', brand: 'Chase', name: 'Rent', who: 'joint', frequency: 'monthly' },
      { id: 'phone', brand: 'AT&T', name: 'Phone', who: 'chang', frequency: 'monthly' },
    ],
    payments: [
      { bill_id: 'rent', period: '2026-05', status: 'unpaid', pending_amount: 3200 },
      { bill_id: 'phone', period: '2026-05', status: 'scheduled', pending_amount: 90 },
    ],
  };
  const res = pendingCashOutForMonth(data, '2026-05');
  assert.equal(res.total, 3290);
  assert.deepEqual(res.byWho, { chang: 90, kiju: 0, joint: 3200 });
  assert.deepEqual(res.items.map(i => i.bill.id), ['rent', 'phone']);
  assert.deepEqual(res.items.map(i => i.amount), [3200, 90]);
});

test('pendingCashOutForMonth: a non-monthly bill counts ONLY in its due month, not every month of its period', () => {
  // The Dashboard regression this derivation exists to prevent: its inline copy
  // of this loop had no tallyMonthMatches() guard, so one quarterly/annual
  // payment record tallied into every calendar month its period spanned and the
  // Dashboard reported a bigger pending figure than the Bills page.
  const data = {
    bills: [
      { id: 'rent', brand: 'Chase', name: 'Rent', who: 'joint', frequency: 'monthly' },
      { id: 'water', brand: 'Austin', name: 'Water', who: 'joint', frequency: 'quarterly' },
      { id: 'ins', brand: 'Geico', name: 'Auto', who: 'chang', frequency: 'annual' },
    ],
    payments: [
      { bill_id: 'rent', period: '2026-11', status: 'unpaid', pending_amount: 3200 },
      { bill_id: 'rent', period: '2026-12', status: 'unpaid', pending_amount: 3200 },
      // Quarterly, anchored to Oct (2026-Q4 runs Oct–Dec)
      { bill_id: 'water', period: '2026-Q4', status: 'scheduled', pending_amount: 450,
        scheduled_date: '2026-10-15' },
      // Annual, anchored to Mar by last year's payment (2026 period runs Jan–Dec)
      { bill_id: 'ins', period: '2026', status: 'unpaid', pending_amount: 1850 },
      { bill_id: 'ins', period: '2025', status: 'paid', pending_amount: 1800,
        paid_amount: 1800, paid_date: '2025-03-20' },
    ],
  };
  // Nov and Dec are inside both multi-month periods but are neither due month
  assert.equal(pendingCashOutForMonth(data, '2026-11').total, 3200);
  assert.equal(pendingCashOutForMonth(data, '2026-12').total, 3200);
  // Each lands exactly once, in its own due month
  assert.equal(pendingCashOutForMonth(data, '2026-10').total, 450);
  assert.equal(pendingCashOutForMonth(data, '2026-03').total, 1850);
});

test('pendingCashOutForMonth: skips paid, skipped, archived, and zero-amount bills', () => {
  const data = {
    bills: [
      { id: 'owed', brand: 'A', name: 'Owed', who: 'joint', frequency: 'monthly' },
      { id: 'paid', brand: 'B', name: 'Paid', who: 'joint', frequency: 'monthly' },
      { id: 'skip', brand: 'C', name: 'Skipped', who: 'joint', frequency: 'monthly' },
      { id: 'zero', brand: 'D', name: 'Zero', who: 'joint', frequency: 'monthly' },
      { id: 'none', brand: 'E', name: 'No record', who: 'joint', frequency: 'monthly' },
      { id: 'arch', brand: 'F', name: 'Archived', who: 'joint', frequency: 'monthly', archived: true },
    ],
    payments: [
      { bill_id: 'owed', period: '2026-05', status: 'unpaid', pending_amount: 100 },
      { bill_id: 'paid', period: '2026-05', status: 'paid', pending_amount: 200, paid_amount: 200 },
      { bill_id: 'skip', period: '2026-05', status: 'skipped', pending_amount: 300, paid_amount: 0 },
      { bill_id: 'zero', period: '2026-05', status: 'unpaid', pending_amount: 0 },
      { bill_id: 'arch', period: '2026-05', status: 'unpaid', pending_amount: 400 },
    ],
  };
  const res = pendingCashOutForMonth(data, '2026-05');
  assert.equal(res.total, 100);
  assert.deepEqual(res.items.map(i => i.bill.id), ['owed']);
});

test('pendingCashOutForMonth: still owed after the scheduled→needs_confirm auto-advance', () => {
  // Scheduled with a payment day already past — statusForRow advances it to
  // needs_confirm, which is not yet confirmed paid, so the money is still out.
  const data = {
    bills: [{ id: 'b1', brand: 'A', name: 'Mortgage', who: 'joint', frequency: 'monthly' }],
    payments: [{ bill_id: 'b1', period: '2020-01', status: 'scheduled',
      pending_amount: 2400, scheduled_date: '2020-01-05' }],
  };
  const res = pendingCashOutForMonth(data, '2020-01');
  assert.equal(res.total, 2400);
  assert.equal(res.items[0].status, 'needs_confirm');
});

// ---------- derive: getAttentionItems (non_renewing subscriptions) ----------

// Local-date version — toISOString() is UTC and can be a day off near midnight
// in non-UTC timezones, which would flip boundary-sensitive assertions.
function isoDaysFromNow(n) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function emptyData(subscriptions) {
  return {
    bills: [], payments: [], subscriptions, vesting: [], grants: [],
    perks: [], perk_claims: [], backlog: [], warranties: [], settings: {},
  };
}

test('attention: non_renewing sub past end date → zone 1 sub_ended with sub_id', () => {
  const data = emptyData([
    { id: 's1', name: 'Epidemic Sound', status: 'non_renewing', frequency: 'annual', next_renewal: isoDaysFromNow(-3) },
  ]);
  const items = getAttentionItems(data);
  const ended = items.find(i => i.kind === 'sub_ended');
  assert.ok(ended);
  assert.equal(ended.zone, 1);
  assert.equal(ended.sub_id, 's1');
});

test('attention: non_renewing sub ending within 30d → zone 2 sub_ending, no sub_renewal', () => {
  const data = emptyData([
    { id: 's1', name: 'Epidemic Sound', status: 'non_renewing', frequency: 'annual', next_renewal: isoDaysFromNow(24) },
  ]);
  const items = getAttentionItems(data);
  assert.ok(items.find(i => i.kind === 'sub_ending' && i.zone === 2));
  assert.equal(items.find(i => i.kind === 'sub_renewal'), undefined);
  assert.equal(items.find(i => i.kind === 'sub_ended'), undefined);
});

test('attention: non_renewing sub ending beyond 30d → no attention items', () => {
  const data = emptyData([
    { id: 's1', name: 'Epidemic Sound', status: 'non_renewing', frequency: 'annual', next_renewal: isoDaysFromNow(60) },
  ]);
  const items = getAttentionItems(data);
  assert.equal(items.filter(i => i.kind.startsWith('sub_')).length, 0);
});

test('attention: active non-monthly sub still produces sub_renewal', () => {
  const data = emptyData([
    { id: 's1', name: 'Adobe CC', status: 'active', frequency: 'annual', amount: 599, next_renewal: isoDaysFromNow(10) },
  ]);
  const items = getAttentionItems(data);
  assert.ok(items.find(i => i.kind === 'sub_renewal'));
});

test('attention: cancelled sub past end date produces nothing', () => {
  const data = emptyData([
    { id: 's1', name: 'Old Sub', status: 'cancelled', frequency: 'annual', next_renewal: isoDaysFromNow(-3) },
  ]);
  const items = getAttentionItems(data);
  assert.equal(items.filter(i => i.kind.startsWith('sub_')).length, 0);
});

// ---------- account snapshot helpers ----------

const acct = (snaps) => ({ snapshots: snaps });

test('latestSnapshot: returns most recent by date', () => {
  const a = acct([{ date: '2026-01-10', balance: 100 }, { date: '2026-03-05', balance: 120 }]);
  assert.equal(latestSnapshot(a).balance, 120);
  assert.equal(latestSnapshot(a).date, '2026-03-05');
});

test('latestSnapshot: null for empty or missing snapshots', () => {
  assert.equal(latestSnapshot(acct([])), null);
  assert.equal(latestSnapshot({}), null);
});

test('latestSnapshot: tolerates unsorted snapshots', () => {
  const a = acct([{ date: '2026-03-05', balance: 120 }, { date: '2026-01-10', balance: 100 }]);
  assert.equal(latestSnapshot(a).balance, 120);
});

test('latestSnapshot: single snapshot', () => {
  const a = acct([{ date: '2026-06-01', balance: 42 }]);
  assert.deepEqual(latestSnapshot(a), { date: '2026-06-01', balance: 42 });
});

test('applySnapshot: adds new snapshot and sorts', () => {
  const item = { snapshots: [{ date: '2026-01-01', balance: 100 }] };
  applySnapshot(item, '2026-02-01', 200);
  assert.equal(item.snapshots.length, 2);
  assert.equal(item.snapshots[1].balance, 200);
  assert.equal(item.snapshots[1].date, '2026-02-01');
});

test('applySnapshot: same-day replaces balance', () => {
  const item = { snapshots: [{ date: '2026-01-01', balance: 100 }] };
  applySnapshot(item, '2026-01-01', 999);
  assert.equal(item.snapshots.length, 1);
  assert.equal(item.snapshots[0].balance, 999);
});

test('applySnapshot: creates snapshots array if missing', () => {
  const item = {};
  applySnapshot(item, '2026-03-15', 50);
  assert.equal(item.snapshots.length, 1);
  assert.deepEqual(item.snapshots[0], { date: '2026-03-15', balance: 50 });
});

test('applySnapshot: maintains sort order after insert', () => {
  const item = { snapshots: [
    { date: '2026-01-01', balance: 100 },
    { date: '2026-06-01', balance: 300 },
  ]};
  applySnapshot(item, '2026-03-01', 200);
  assert.deepEqual(item.snapshots.map(s => s.date), ['2026-01-01', '2026-03-01', '2026-06-01']);
});

test('applySnapshot: zero balance snapshot', () => {
  const item = { snapshots: [{ date: '2026-01-01', balance: 5000 }] };
  applySnapshot(item, '2026-02-01', 0);
  assert.equal(item.snapshots[1].balance, 0);
});

// ---------- account balance series (accounts trend chart) ----------

test('snapshotAt: most recent on or before date', () => {
  const a = acct([{ date: '2026-01-10', balance: 100 }, { date: '2026-03-05', balance: 120 }]);
  assert.equal(snapshotAt(a, '2026-02-01').balance, 100);
  assert.equal(snapshotAt(a, '2026-03-05').balance, 120);
  assert.equal(snapshotAt(a, '2026-01-09'), null);
  assert.equal(snapshotAt(acct([]), '2026-01-01'), null);
  assert.equal(snapshotAt({}, '2026-01-01'), null);
});

test('snapshotAt: tolerates unsorted snapshots', () => {
  const a = acct([{ date: '2026-03-05', balance: 120 }, { date: '2026-01-10', balance: 100 }]);
  assert.equal(snapshotAt(a, '2026-02-01').balance, 100);
});

test('balanceSeries: sums accounts, dots only on real snapshot dates', () => {
  const a = acct([{ date: '2026-01-10', balance: 100 }]);
  const b = acct([{ date: '2026-02-10', balance: 50 }]);
  const pts = balanceSeries([a, b], '2026-01-01', '2026-03-01');
  assert.deepEqual(pts.map(p => p.date), ['2026-01-10', '2026-02-10', '2026-03-01']);
  assert.deepEqual(pts.map(p => p.value), [100, 150, 150]);
  assert.deepEqual(pts.map(p => p.real), [true, true, false]);
});

test('balanceSeries: pre-window history forward-fills a synthetic start point', () => {
  const a = acct([{ date: '2025-11-01', balance: 80 }, { date: '2026-02-10', balance: 95 }]);
  const pts = balanceSeries([a], '2026-01-01', '2026-03-01');
  assert.deepEqual(pts.map(p => p.date), ['2026-01-01', '2026-02-10', '2026-03-01']);
  assert.deepEqual(pts.map(p => p.value), [80, 95, 95]);
  assert.equal(pts[0].real, false);
});

test('balanceSeries: no start point invented when history starts mid-window', () => {
  const a = acct([{ date: '2026-02-10', balance: 95 }]);
  const pts = balanceSeries([a], '2026-01-01', '2026-03-01');
  assert.equal(pts[0].date, '2026-02-10');
});

test('balanceSeries: account with later first snapshot contributes 0 before it', () => {
  const a = acct([{ date: '2026-01-10', balance: 100 }]);
  const b = acct([{ date: '2026-02-10', balance: 500 }]);
  const pts = balanceSeries([a, b], '2026-01-01', '2026-03-01');
  assert.equal(pts.find(p => p.date === '2026-01-10').value, 100); // b not yet visible
});

test('balanceSeries: snapshot exactly on window edges', () => {
  const a = acct([{ date: '2026-01-01', balance: 10 }, { date: '2026-03-01', balance: 20 }]);
  const pts = balanceSeries([a], '2026-01-01', '2026-03-01');
  assert.deepEqual(pts.map(p => [p.date, p.real]), [['2026-01-01', true], ['2026-03-01', true]]);
});

test('balanceSeries: empty inputs', () => {
  assert.deepEqual(balanceSeries([], '2026-01-01', '2026-03-01'), []);
  assert.deepEqual(balanceSeries([acct([]), {}], '2026-01-01', '2026-03-01'), []);
});

test('balanceSeries: only pre-window history still yields carried flat line', () => {
  const a = acct([{ date: '2025-06-01', balance: 70 }]);
  const pts = balanceSeries([a], '2026-01-01', '2026-03-01');
  assert.deepEqual(pts.map(p => [p.date, p.value, p.real]),
    [['2026-01-01', 70, false], ['2026-03-01', 70, false]]);
});

test('seriesDelta: delta and pct', () => {
  const d = seriesDelta([{ value: 100 }, { value: 150 }]);
  assert.equal(d.delta, 50);
  assert.equal(d.pct, 50);
  assert.equal(d.start, 100);
  assert.equal(d.end, 150);
});

test('seriesDelta: null for <2 points, null pct on zero base', () => {
  assert.equal(seriesDelta([]), null);
  assert.equal(seriesDelta([{ value: 5 }]), null);
  assert.equal(seriesDelta([{ value: 0 }, { value: 40 }]).pct, null);
});

// ---------- derive: warrantyStatus ----------

test('warrantyStatus: claimed_date wins over expiry (used, not expired/active)', () => {
  assert.equal(warrantyStatus({ claimed_date: '2026-01-05', expiry_date: '2030-01-01' }, '2026-07-01'), 'used');
  assert.equal(warrantyStatus({ claimed_date: '2026-01-05', expiry_date: '2026-02-01' }, '2026-07-01'), 'used');
});

test('warrantyStatus: expired vs active by date, no expiry = active', () => {
  assert.equal(warrantyStatus({ expiry_date: '2026-06-30' }, '2026-07-01'), 'expired');
  assert.equal(warrantyStatus({ expiry_date: '2026-07-01' }, '2026-07-01'), 'active');
  assert.equal(warrantyStatus({ expiry_date: null }, '2026-07-01'), 'active');
  assert.equal(warrantyStatus({}, '2026-07-01'), 'active');
});

test('attention: used warranty produces no warranty_expiry item', () => {
  const soon = isoDaysFromNow(10);
  const base = emptyData([]);
  const withOpen = { ...base, warranties: [{ id: 'w1', name: 'TV', expiry_date: soon }] };
  assert.ok(getAttentionItems(withOpen).find(i => i.kind === 'warranty_expiry'));

  const withUsed = { ...base, warranties: [{ id: 'w1', name: 'TV', expiry_date: soon, claimed_date: isoDaysFromNow(-2) }] };
  assert.equal(getAttentionItems(withUsed).find(i => i.kind === 'warranty_expiry'), undefined);
});

// ---------- monthsPerCycle ----------

test('monthsPerCycle: all standard frequencies', () => {
  assert.equal(monthsPerCycle('monthly'), 1);
  assert.equal(monthsPerCycle('bimonthly'), 2);
  assert.equal(monthsPerCycle('quarterly'), 3);
  assert.equal(monthsPerCycle('semi_annual'), 6);
  assert.equal(monthsPerCycle('biannual'), 6);
  assert.equal(monthsPerCycle('annual'), 12);
  assert.equal(monthsPerCycle('biennial'), 24);
  assert.equal(monthsPerCycle('triennial'), 36);
  assert.equal(monthsPerCycle('quinquennial'), 60);
});

test('monthsPerCycle: unknown/special frequencies return null', () => {
  assert.equal(monthsPerCycle('one_time'), null);
  assert.equal(monthsPerCycle('variable'), null);
  assert.equal(monthsPerCycle('bogus'), null);
});

test('monthsPerCycle: monthly equivalent math is correct', () => {
  const amt = 360;
  assert.equal(amt / monthsPerCycle('monthly'), 360);
  assert.equal(amt / monthsPerCycle('quarterly'), 120);
  assert.equal(amt / monthsPerCycle('semi_annual'), 60);
  assert.equal(amt / monthsPerCycle('annual'), 30);
  assert.equal(amt / monthsPerCycle('biennial'), 15);
  assert.equal(amt / monthsPerCycle('triennial'), 10);
  assert.equal(amt / monthsPerCycle('quinquennial'), 6);
});

test('monthsPerCycle: consistent with occurrencesPerYear', () => {
  for (const freq of ['monthly', 'bimonthly', 'quarterly', 'semi_annual', 'biannual', 'annual', 'biennial', 'triennial', 'quinquennial']) {
    const months = monthsPerCycle(freq);
    const occ = occurrencesPerYear(freq);
    assert.equal(12 / months, occ, `${freq}: 12/${months} should equal ${occ}`);
  }
});

// ---------- subMonthlyCost / subMonthlyNet / subMonthlySubsidy ----------

test('subMonthlyCost: monthly returns amount, annual divides by 12', () => {
  assert.equal(subMonthlyCost({ amount: 15, frequency: 'monthly' }), 15);
  assert.equal(subMonthlyCost({ amount: 120, frequency: 'annual' }), 10);
  assert.equal(subMonthlyCost({ amount: 120, frequency: 'quarterly' }), 40);
});

test('subMonthlyNet: no subsidy returns gross', () => {
  const sub = { amount: 99, frequency: 'annual', billed_to: '' };
  assert.equal(subMonthlyNet(sub), 99 / 12);
  assert.equal(subMonthlyNet({ ...sub, billed_to: null }), 99 / 12);
});

test('subMonthlyNet: fully subsidized (subsidized_amount null) returns 0', () => {
  const sub = { amount: 99, frequency: 'annual', billed_to: 'Amex Gold', subsidized_amount: null };
  assert.equal(subMonthlyNet(sub), 0);
});

test('subMonthlyNet: partial subsidy subtracts correctly', () => {
  const sub = { amount: 120, frequency: 'annual', billed_to: 'Amex', subsidized_amount: 60 };
  assert.equal(subMonthlyNet(sub), 5); // (120 - 60) / 12
});

test('subMonthlyNet: monthly partial subsidy', () => {
  const sub = { amount: 20, frequency: 'monthly', subsidized_by: 'Card', subsidized_amount: 8 };
  assert.equal(subMonthlyNet(sub), 12); // 20 - 8
});

test('subMonthlyNet: over-subsidized floors at 0', () => {
  const sub = { amount: 50, frequency: 'monthly', subsidized_by: 'Card', subsidized_amount: 75 };
  assert.equal(subMonthlyNet(sub), 0);
});

test('subMonthlySubsidy: no billed_to returns 0', () => {
  assert.equal(subMonthlySubsidy({ amount: 99, frequency: 'annual' }), 0);
  assert.equal(subMonthlySubsidy({ amount: 99, frequency: 'annual', billed_to: '' }), 0);
});

test('subMonthlySubsidy: fully subsidized returns full monthly cost', () => {
  const sub = { amount: 120, frequency: 'annual', subsidized_by: 'Perk', subsidized_amount: null };
  assert.equal(subMonthlySubsidy(sub), 10); // 120 / 12
});

test('subMonthlySubsidy: partial subsidy returns subsidy monthly', () => {
  const sub = { amount: 120, frequency: 'annual', subsidized_by: 'Perk', subsidized_amount: 60 };
  assert.equal(subMonthlySubsidy(sub), 5); // 60 / 12
});

test('subMonthlyNet + subMonthlySubsidy = subMonthlyCost for valid subsidies', () => {
  for (const freq of ['monthly', 'quarterly', 'annual', 'biennial']) {
    const sub = { amount: 240, frequency: freq, subsidized_by: 'Card', subsidized_amount: 100 };
    const net = subMonthlyNet(sub);
    const subsidy = subMonthlySubsidy(sub);
    const gross = subMonthlyCost(sub);
    assert.ok(Math.abs(net + subsidy - gross) < 1e-10, `${freq}: net + subsidy should equal gross`);
  }
});

// ---------- countsAsCashOut (funding source / double-count guard) ----------

test('countsAsCashOut: omitted funded_by counts (back-compat with existing data)', () => {
  assert.equal(countsAsCashOut({ name: 'Mortgage' }), true);
});

test('countsAsCashOut: explicit "cash" counts', () => {
  assert.equal(countsAsCashOut({ funded_by: 'cash' }), true);
});

test('countsAsCashOut: "card" does not count — it sits inside a card statement row', () => {
  assert.equal(countsAsCashOut({ funded_by: 'card' }), false);
});

test('countsAsCashOut: a future per-card bill id is still treated as carded', () => {
  // Forward compatibility: "unrecognized value = a CC bill id", which is still
  // on a card for cash-out purposes, so it must stay excluded.
  assert.equal(countsAsCashOut({ funded_by: 'k3j9z2qx' }), false);
});

test('countsAsCashOut: tolerates null/undefined bill', () => {
  assert.equal(countsAsCashOut(null), true);
  assert.equal(countsAsCashOut(undefined), true);
});

test('countsAsCashOut: empty string funded_by counts as cash', () => {
  // The bill form writes a select value; an empty string must not silently
  // read as carded and drop money out of the totals.
  assert.equal(countsAsCashOut({ funded_by: '' }), true);
});

// ---------- subsidySource (billed_to → subsidized_by rename) ----------

test('subsidySource: reads the new field', () => {
  assert.equal(subsidySource({ subsidized_by: 'Amex credit' }), 'Amex credit');
});

test('subsidySource: falls back to legacy billed_to for pre-rename data', () => {
  assert.equal(subsidySource({ billed_to: 'Amex credit' }), 'Amex credit');
});

test('subsidySource: new field wins over the legacy one', () => {
  assert.equal(subsidySource({ subsidized_by: 'new', billed_to: 'old' }), 'new');
});

test('subsidySource: blank/absent is no subsidy', () => {
  assert.equal(subsidySource({}), null);
  assert.equal(subsidySource({ subsidized_by: '' }), null);
  assert.equal(subsidySource({ subsidized_by: '   ' }), null);
  assert.equal(subsidySource({ billed_to: null }), null);
  assert.equal(subsidySource(null), null);
});

test('subMonthlySubsidy: legacy billed_to data still computes a subsidy', () => {
  // Back-compat guard: renaming the field must not silently zero out the Net ROI
  // math for subscriptions saved before the rename.
  assert.equal(subMonthlySubsidy({ amount: 120, frequency: 'annual', billed_to: 'Perk' }), 10);
});

test('subMonthlySubsidy: a subscription with no subsidy source is not subsidized', () => {
  assert.equal(subMonthlySubsidy({ amount: 22.99, frequency: 'monthly' }), 0);
  assert.equal(subMonthlyNet({ amount: 22.99, frequency: 'monthly' }), 22.99);
});

test('pendingCashOutForMonth: a carded bill is excluded from total and reported in carded', () => {
  // The shared derivation owns BOTH rules — month anchoring and the funding
  // exclusion. A bill charged to a card sits inside that card's statement
  // payment, so counting it in `total` as well would double count; it must
  // still be reported, not dropped.
  const data = {
    bills: [
      { id: 'cash1', who: 'joint', frequency: 'monthly', day: 1 },
      { id: 'card1', who: 'chang', frequency: 'monthly', day: 2, funded_by: 'card' },
    ],
    payments: [
      { bill_id: 'cash1', period: '2026-06', status: 'scheduled', pending_amount: 100 },
      { bill_id: 'card1', period: '2026-06', status: 'scheduled', pending_amount: 40 },
    ],
  };
  const r = pendingCashOutForMonth(data, '2026-06');
  assert.equal(r.total, 100);
  assert.equal(r.carded, 40);
  assert.equal(r.byWho.chang, 0, 'carded money must not land in the who breakdown');
  assert.equal(r.byWho.joint, 100);
  assert.deepEqual(r.items.map(i => i.bill.id), ['cash1']);
  assert.deepEqual(r.cardedItems.map(i => i.bill.id), ['card1']);
});

test('pendingCashOutForMonth: total + carded accounts for every pending bill', () => {
  const data = {
    bills: [
      { id: 'a', who: 'joint', frequency: 'monthly', day: 1 },
      { id: 'b', who: 'chang', frequency: 'monthly', day: 2, funded_by: 'card' },
      { id: 'c', who: 'kiju', frequency: 'monthly', day: 3, funded_by: 'cash' },
    ],
    payments: [
      { bill_id: 'a', period: '2026-06', status: 'scheduled', pending_amount: 10 },
      { bill_id: 'b', period: '2026-06', status: 'scheduled', pending_amount: 20 },
      { bill_id: 'c', period: '2026-06', status: 'unpaid', pending_amount: 30 },
    ],
  };
  const r = pendingCashOutForMonth(data, '2026-06');
  assert.equal(r.total + r.carded, 60, 'nothing may vanish between the two buckets');
  assert.equal(r.total, 40);
  assert.equal(r.carded, 20);
});

// ---------- upsertBill ----------
// Regression: the bill form lists only the fields it renders, so replacing the
// record outright used to destroy next_due_date (the non-monthly phase override
// read by nextDueDateForBill in bills.js) on every unrelated edit.

test('upsertBill: edit preserves fields the form does not expose', () => {
  const d = { bills: [{
    id: 'b1', brand: 'State Farm', name: 'Auto insurance', who: 'joint',
    type: 'insurance', frequency: 'semi_annual', day: 15, amount: 840,
    variable: false, next_due_date: '2026-05-15', notes: '',
  }] };
  // user only fixed a typo in the name; the form round-trips its own fields
  upsertBill(d, {
    id: 'b1', brand: 'State Farm', name: 'Auto Insurance', who: 'joint',
    type: 'insurance', frequency: 'semi_annual', day: 15, amount: 840,
    variable: false, balance_remaining: null, due_date: null, notes: '',
    archived: false,
  }, 'b1');

  assert.equal(d.bills.length, 1);
  assert.equal(d.bills[0].name, 'Auto Insurance');
  assert.equal(d.bills[0].next_due_date, '2026-05-15');
});

test('upsertBill: edit still clears fields the form DOES expose', () => {
  const d = { bills: [{ id: 'b1', name: 'Rent', due_date: '2026-11-01', balance_remaining: 500, amount: 100, variable: false }] };
  upsertBill(d, { id: 'b1', name: 'Rent', due_date: null, balance_remaining: null, amount: null, variable: true }, 'b1');
  assert.equal(d.bills[0].due_date, null);
  assert.equal(d.bills[0].balance_remaining, null);
  assert.equal(d.bills[0].amount, null);
  assert.equal(d.bills[0].variable, true);
});

test('upsertBill: edit replaces the cc sub-object wholesale', () => {
  const d = { bills: [{ id: 'b1', name: 'Freedom', cc: { last_used: '2026-01-02', credit_limit: 9000 } }] };
  upsertBill(d, { id: 'b1', name: 'Freedom', cc: { last_used: '2026-03-04' } }, 'b1');
  assert.deepEqual(d.bills[0].cc, { last_used: '2026-03-04' });
});

test('upsertBill: add pushes a new bill and mints an id when absent', () => {
  const d = { bills: [{ id: 'b1', name: 'Rent' }] };
  upsertBill(d, { name: 'Water', who: 'joint' }, null);
  assert.equal(d.bills.length, 2);
  assert.equal(d.bills[1].name, 'Water');
  assert.ok(d.bills[1].id);
});

test('upsertBill: unknown id is a no-op, never an append', () => {
  const d = { bills: [{ id: 'b1', name: 'Rent' }] };
  upsertBill(d, { id: 'gone', name: 'Ghost' }, 'gone');
  assert.deepEqual(d.bills, [{ id: 'b1', name: 'Rent' }]);
});
