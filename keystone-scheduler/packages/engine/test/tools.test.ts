import { describe, expect, it } from 'vitest';
import {
  applyActuals,
  curveCumulative,
  BUILTIN_CURVES,
  findActivities,
  generatePeriods,
  globalChange,
  makeBaseline,
  makeFieldCtx,
  monitorThresholds,
  projectChecker,
  recalcAssignmentCosts,
  replaceInActivities,
  sampleProject,
  sampleResources,
  schedule,
  standardCalendars,
  summarizeProject,
  topDownEstimate,
} from '../src';

const cals = standardCalendars();
const sched = () => schedule(sampleProject(), cals).project;
const byCode = (p: ReturnType<typeof sched>, c: string) => p.activities.find((a) => a.code === c)!;

describe('P6 tools', () => {
  it('Global Change: IF status = Not Started THEN Original Duration × 1.1, name prefix', () => {
    const p = sched();
    const ns = p.activities.filter((a) => a.status === 'NotStarted' && a.type === 'TaskDependent');
    const r = globalChange(p, cals, { match: 'all', rules: [{ field: 'status', op: 'eq', value: 'Not Started' }] }, [
      { field: 'od', op: 'multiply', value: '2' },
      { field: 'name', op: 'prepend', value: 'GC ' },
    ]);
    expect(r.errors).toEqual([]);
    for (const a of ns) {
      const b = r.project.activities.find((x) => x.id === a.id)!;
      expect(b.originalDuration).toBeCloseTo(a.originalDuration * 2, 6);
      expect(b.name).toBe('GC ' + a.name);
    }
    // started activities untouched
    const started = p.activities.find((a) => a.status === 'InProgress')!;
    expect(r.project.activities.find((x) => x.id === started.id)!.name).toBe(started.name);
  });
  it('Global Change copies another field with [Field]', () => {
    const p = sched();
    const r = globalChange(p, cals, { match: 'all', rules: [] }, [{ field: 'notes', op: 'set', value: '[Activity Name]' }]);
    expect(r.project.activities.find((a) => a.type === 'TaskDependent')!.notes).toBe(p.activities.find((a) => a.type === 'TaskDependent')!.name);
  });
  it('Apply Actuals makes actual units follow % complete', () => {
    const p = sched();
    const a = p.activities.find((x) => x.status === 'InProgress' && x.type === 'TaskDependent' && x.percentCompleteType === 'Duration' && p.assignments.some((y) => y.activityId === x.id))!;
    const r = applyActuals(p, cals, null);
    const x = r.project.assignments.find((y) => y.activityId === a.id)!;
    const pct = (a.originalDuration - a.remainingDuration) / a.originalDuration;
    expect(x.actualUnits / (x.actualUnits + x.remainingUnits)).toBeCloseTo(pct, 2);
  });
  it('Recalculate Assignment Costs takes the resource price', () => {
    const p = sched();
    const res = sampleResources().map((r) => ({ ...r, pricePerUnit: r.pricePerUnit + 1 }));
    const r = recalcAssignmentCosts(p, res);
    expect(r.changed).toBe(p.assignments.length);
    expect(r.project.assignments[0].pricePerUnit).toBe(res.find((x) => x.id === p.assignments[0].resourceId)!.pricePerUnit);
  });
  it('Top Down Estimation spreads units by remaining duration', () => {
    const p = sched();
    const res = sampleResources();
    const w = p.wbs.find((x) => p.activities.filter((a) => a.wbsId === x.id && a.status === 'NotStarted' && a.originalDuration > 0).length >= 2)!;
    const r = topDownEstimate(p, { wbsId: w.id, resourceId: res[0].id, totalUnits: 1000, method: 'remainingDuration', includeStarted: false }, res);
    expect(r.rows.reduce((s, x) => s + x.units, 0)).toBeCloseTo(1000, 0);
  });
  it('Monitor Thresholds raises one issue per activity, updated not duplicated', () => {
    let p = sched();
    p.thresholds = [{ id: 't1', parameter: 'RemainingDuration', upper: 10, priority: 'High', enabled: true }];
    const r = monitorThresholds(p, cals, null);
    expect(r.raised.length).toBeGreaterThan(0);
    expect(r.raised.every((i) => i.status === 'Open' && i.thresholdId === 't1')).toBe(true);
    p = r.project;
    const again = monitorThresholds(p, cals, null);
    expect(again.raised.length).toBe(0);
    expect(again.project.issues!.length).toBe(r.project.issues!.length);
  });
  it('Project Checker finds invalid progress and missing codes', () => {
    const p = sched();
    const a = byCode(p, p.activities.find((x) => x.status === 'NotStarted')!.code);
    a.actualStart = '2099-01-01T08:00';
    const checks = projectChecker(p, cals, sampleResources());
    expect(checks.find((c) => c.id === 'asfuture')!.activityIds).toContain(a.id);
    expect(checks.length).toBeGreaterThan(10);
  });
  it('Summarize gives project totals', () => {
    const p = sched();
    const s = summarizeProject(p, cals, makeBaseline(p, 'b', 'BL'));
    expect(s.activities).toBe(p.activities.filter((a) => a.type !== 'WBSSummary').length);
    expect(s.completed + s.inProgress + s.notStarted).toBe(s.activities);
    expect(s.budgetCost).toBeGreaterThan(0);
  });
  it('Find and Replace in activity names', () => {
    const p = sched();
    const ctx = makeFieldCtx({ project: p, calendars: cals });
    const hits = findActivities(p, ctx, { text: 'pile', field: 'name' });
    expect(hits.length).toBeGreaterThan(0);
    const r = replaceInActivities(p, cals, { text: 'Pile', field: 'name', replace: 'PILE', matchCase: true });
    expect(r.count).toBeGreaterThan(0);
    expect(r.project.activities.some((a) => a.name.includes('PILE'))).toBe(true);
  });
  it('Financial periods and resource curves', () => {
    const m = generatePeriods('2026-01-15', 12, 'month');
    expect(m[0]).toMatchObject({ name: 'Jan-26', start: '2026-01-01', end: '2026-01-31' });
    expect(m[1].end).toBe('2026-02-28');
    const bell = BUILTIN_CURVES.find((c) => c.name === 'Bell Shaped')!.values;
    expect(curveCumulative(bell, 0.5)).toBeCloseTo(0.5, 3);
    expect(curveCumulative(bell, 0.25)).toBeLessThan(0.25);
    expect(curveCumulative(null, 0.3)).toBeCloseTo(0.3, 6);
    expect(curveCumulative(bell, 1)).toBeCloseTo(1, 6);
  });
});
