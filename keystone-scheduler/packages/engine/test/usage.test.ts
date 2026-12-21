import { describe, expect, it } from 'vitest';
import { activityCosts, buckets, makeBaseline, sampleProject, sampleResources, schedule, standardCalendars, sumUsage, USAGE_FIELDS, usageSpread, usageTotal, storePeriodPerformance, toMin } from '../src';

const cals = standardCalendars();
const res = sampleResources();
const p = schedule(sampleProject(), cals).project;
const wide = { from: '2026-01-01T00:00', to: '2028-12-31T00:00' };

describe('Activity Usage Spreadsheet', () => {
  it('has the P6 field catalogue', () => {
    const labels = USAGE_FIELDS.filter((f) => !f.cumulative).map((f) => f.label);
    for (const l of ['Actual Expense Cost', 'BL Project Actual Labor Cost', 'BL1 Nonlabor Cost', 'Remaining Late Labor Units', 'Estimate At Completion - Labor Units', 'Planned Value Labor Units', 'Budgeted Nonlabor Units'])
      expect(labels).toContain(l);
    expect(USAGE_FIELDS.some((f) => f.key === 'cum:Budgeted|Total|cost')).toBe(true);
  });
  it('time-phased totals reconcile with activity costs', () => {
    const r = usageSpread(p, cals, res, { ...wide, interval: 'Month', fields: ['ti:Budgeted|Total|cost', 'ti:Actual|Total|cost', 'ti:Remaining|Total|cost', 'ti:At Completion|Total|cost', 'cum:Actual|Total|cost'] });
    for (const a of p.activities.filter((x) => x.type !== 'WBSSummary')) {
      const c = activityCosts(p, a.id);
      const v = r.values.get(a.id)!;
      expect(usageTotal('ti:Budgeted|Total|cost', v['ti:Budgeted|Total|cost'])).toBeCloseTo(c.budget, 2);
      expect(usageTotal('ti:Actual|Total|cost', v['ti:Actual|Total|cost'])).toBeCloseTo(c.actual, 2);
      expect(usageTotal('ti:Remaining|Total|cost', v['ti:Remaining|Total|cost'])).toBeCloseTo(c.remaining, 2);
      expect(usageTotal('cum:Actual|Total|cost', v['cum:Actual|Total|cost'])).toBeCloseTo(c.actual, 2);
    }
    // actual cost never falls after the data date
    const dd = toMin(p.dataDate);
    const all = sumUsage(r.values, p.activities.map((a) => a.id), 'ti:Actual|Total|cost', r.buckets.length);
    r.buckets.forEach((b, i) => b.s > dd && expect(all[i]).toBeCloseTo(0, 6));
  });
  it('labor + nonlabor + material + expense = total', () => {
    const keys = ['Labor', 'Nonlabor', 'Material', 'Expense'].map((c) => `ti:Budgeted|${c}|cost`);
    const r = usageSpread(p, cals, res, { ...wide, interval: 'Quarter', fields: [...keys, 'ti:Budgeted|Total|cost'] });
    const ids = p.activities.map((a) => a.id);
    const tot = usageTotal('x', sumUsage(r.values, ids, 'ti:Budgeted|Total|cost', r.buckets.length));
    const parts = keys.reduce((t, k) => t + usageTotal(k, sumUsage(r.values, ids, k, r.buckets.length)), 0);
    expect(parts).toBeCloseTo(tot, 2);
  });
  it('baseline, earned value and past period values', () => {
    let q = storePeriodPerformance(p, 'P1', 'p1');
    const bl = makeBaseline(q, 'b', 'BL');
    const r = usageSpread(q, cals, res, { ...wide, interval: 'Month', blProject: bl, fields: ['ti:BL Project|Total|cost', 'ti:ev:pv', 'ti:ev:ev', 'ti:fp:ac'] });
    const ids = q.activities.map((a) => a.id);
    const n = r.buckets.length;
    const bud = q.activities.reduce((t, a) => t + activityCosts(q, a.id).budget, 0);
    expect(usageTotal('ti:BL Project|Total|cost', sumUsage(r.values, ids, 'ti:BL Project|Total|cost', n))).toBeCloseTo(bud, 0);
    expect(usageTotal('x', sumUsage(r.values, ids, 'ti:ev:pv', n))).toBeCloseTo(bud, 0);
    const act = q.activities.reduce((t, a) => t + activityCosts(q, a.id).actual, 0);
    expect(usageTotal('x', sumUsage(r.values, ids, 'ti:fp:ac', n))).toBeCloseTo(act, 2);
    expect(usageTotal('x', sumUsage(r.values, ids, 'ti:ev:ev', n))).toBeGreaterThan(0);
  });
  it('quarter and year buckets', () => {
    const q = buckets(toMin('2026-02-10T00:00'), toMin('2027-01-05T00:00'), 'Quarter');
    expect(q.map((b) => b.start.slice(0, 10))).toEqual(['2026-01-01', '2026-04-01', '2026-07-01', '2026-10-01', '2027-01-01']);
    expect(buckets(toMin('2026-02-10T00:00'), toMin('2027-01-05T00:00'), 'Year').length).toBe(2);
  });
});
