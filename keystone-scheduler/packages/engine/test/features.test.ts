import { describe, expect, it } from 'vitest';
import {
  type Activity,
  type Project,
  type RelType,
  applyFilters,
  BUILTIN_FILTERS,
  compareSchedules,
  evalFormula,
  exportXer,
  fieldValue,
  importXer,
  levelResources,
  makeBaseline,
  makeFieldCtx,
  onDurationChanged,
  parseFormula,
  percentComplete,
  periodSummary,
  sampleProject,
  sampleResources,
  schedule,
  sortActivities,
  standardCalendars,
  storePeriodPerformance,
  updateProgress,
  windowsAnalysis,
} from '../src';

const cals = standardCalendars();
function act(code: string, days: number, extra: Partial<Activity> = {}): Activity {
  return {
    id: code, code, name: code, wbsId: null, calendarId: 'cal-std5', type: 'TaskDependent', percentCompleteType: 'Duration',
    originalDuration: days * 8, remainingDuration: days * 8, status: 'NotStarted', physicalPercent: 0, constraint: 'None', ...extra,
  };
}
const rel = (p: string, s: string, type: RelType = 'FS', lagDays = 0) => ({ id: `${p}-${s}-${type}`, predId: p, succId: s, type, lag: lagDays * 8 });
function proj(activities: Activity[], relationships: ReturnType<typeof rel>[], extra: Partial<Project> = {}): Project {
  return {
    id: 'p', code: 'P', name: 'T', plannedStart: '2026-11-16T08:00', dataDate: '2026-11-16T08:00', defaultCalendarId: 'cal-std5',
    wbs: [], activities, relationships, assignments: [],
    scheduleOptions: { outOfSequence: 'RetainedLogic', criticalDefinition: 'TotalFloat', criticalFloatThreshold: 0, totalFloatMode: 'Finish', lagCalendar: 'Predecessor', makeOpenEndedCritical: false, ignoreExternalRelationships: true },
    ...extra,
  };
}
const sched = (p: Project) => {
  const r = schedule(p, cals);
  expect(r.ok).toBe(true);
  return r.project;
};

describe('formula language', () => {
  const ev = (f: string, vals: Record<string, number | string | null> = {}) => evalFormula(parseFormula(f), (n) => vals[n] ?? null);
  it('respects precedence and functions', () => {
    expect(ev('1 + 2 * 3')).toBe(7);
    expect(ev('(1 + 2) * 3')).toBe(9);
    expect(ev('-2 ^ 2')).toBe(-4);
    expect(ev('2 ^ 3 ^ 2')).toBe(512);
    expect(ev('ROUND(10 / 3, 2)')).toBe(3.33);
    expect(ev('IF([A] > 5, "big", "small")', { A: 7 })).toBe('big');
    expect(ev('[A] / [B]', { A: 1, B: 0 })).toBeNull();
    expect(ev('MAX(1, [X], 4)', { X: 9 })).toBe(9);
    expect(ev('"a" & 1')).toBe('a1');
    expect(ev('ISBLANK([Z])')).toBe(1);
  });
  it('reports syntax errors', () => {
    expect(() => parseFormula('1 +')).toThrow();
    expect(() => parseFormula('[A')).toThrow();
    expect(() => parseFormula('FOO(1)') && evalFormula(parseFormula('FOO(1)'), () => null)).toThrow();
  });
});

describe('field catalogue and formula UDFs', () => {
  it('computes % complete variants and formula columns', () => {
    const p = proj([act('A', 10, { actualStart: '2026-11-09T08:00', remainingDuration: 40 })], [], {
      udfs: [{ id: 'u1', name: 'Rem Pct', dataType: 'Formula', formula: '[Remaining Duration]/[Original Duration]*100', format: 'Percent' }],
      assignments: [{ id: 'x', activityId: 'A', resourceId: 'r', budgetedUnits: 80, actualUnits: 20, remainingUnits: 60, pricePerUnit: 10 }],
    });
    const s = sched(p);
    const c = makeFieldCtx({ project: s, calendars: cals });
    const a = s.activities[0];
    const v = (k: string) => fieldValue(c.fields.get(k)!, a, c);
    expect(v('durPct')).toBe(50);
    expect(v('unitsPct')).toBe(25);
    expect(v('costPct')).toBe(25);
    expect(v('udf:u1')).toBe(50);
    expect(v('rd')).toBe(40);
    expect(v('ad')).toBe(40); // 5 working days elapsed before the data date
    expect(v('atd')).toBe(80);
  });
  it('physical % from weighted steps', () => {
    const a = act('S', 5, {
      actualStart: '2026-11-16T08:00',
      percentCompleteType: 'Physical',
      steps: [
        { id: '1', name: 'a', weight: 1, percentComplete: 100 },
        { id: '2', name: 'b', weight: 3, percentComplete: 0 },
      ],
    });
    a.status = 'InProgress';
    expect(percentComplete(a, proj([a], []))).toBe(25);
  });
});

describe('filters and sorting', () => {
  it('applies built-in filters', () => {
    const s = sched(proj([act('A', 5), act('B', 3), act('C', 4)], [rel('A', 'B'), rel('A', 'C')]));
    const c = makeFieldCtx({ project: s, calendars: cals });
    const crit = applyFilters(s.activities, [BUILTIN_FILTERS.find((f) => f.id === 'f:critical')!], 'all', c);
    expect(crit.map((a) => a.code).sort()).toEqual(['A', 'C']);
    const la = applyFilters(s.activities, [BUILTIN_FILTERS.find((f) => f.id === 'f:la2')!], 'all', c);
    expect(la.length).toBe(3);
    const sorted = sortActivities(s.activities, [{ key: 'tf', dir: 'desc' }], c);
    expect(sorted[0].code).toBe('B');
  });
});

describe('progress', () => {
  it('Update Progress statuses work planned before the new data date', () => {
    const s = sched(proj([act('A', 5), act('B', 5)], [rel('A', 'B')]));
    s.assignments = [{ id: 'x', activityId: 'B', resourceId: 'r', budgetedUnits: 40, actualUnits: 0, remainingUnits: 40, pricePerUnit: 1 }];
    const { project, updated } = updateProgress(s, '2026-11-25T08:00', cals);
    const A = project.activities.find((a) => a.id === 'A')!;
    const B = project.activities.find((a) => a.id === 'B')!;
    expect(updated).toEqual(['A', 'B']);
    expect(A.actualFinish).toBe('2026-11-20T17:00');
    expect(B.actualStart).toBe('2026-11-23T08:00');
    expect(B.remainingDuration).toBe(24);
    expect(project.assignments[0].actualUnits).toBe(16);
    const after = sched(project);
    expect(after.activities.find((a) => a.id === 'B')!.earlyFinish).toBe('2026-11-27T17:00');
  });
  it('Store Period Performance gives per-period values', () => {
    let s = sched(proj([act('A', 5)], [], { assignments: [{ id: 'x', activityId: 'A', resourceId: 'r', budgetedUnits: 10, actualUnits: 2, remainingUnits: 8, pricePerUnit: 100 }] }));
    s = storePeriodPerformance(s, 'P1', 'p1');
    s.dataDate = '2026-11-23T08:00';
    s.assignments[0].actualUnits = 6;
    s = storePeriodPerformance(s, 'P2', 'p2');
    const sum = periodSummary(s);
    expect(sum.map((x) => x.periodActualCost)).toEqual([200, 400]);
  });
  it('duration types scale units for Fixed Units/Time', () => {
    const p = proj([act('A', 5, { durationType: 'FixedDurationUnitsTime' })], [], {
      assignments: [{ id: 'x', activityId: 'A', resourceId: 'r', budgetedUnits: 40, actualUnits: 0, remainingUnits: 40, pricePerUnit: 1 }],
    });
    expect(onDurationChanged(p, 'A', 40, 80)[0].remainingUnits).toBe(80);
    p.activities[0].durationType = 'FixedDurationUnits';
    expect(onDurationChanged(p, 'A', 40, 80)[0].remainingUnits).toBe(40);
  });
});

describe('analysis', () => {
  it('levels an over-allocated resource by delaying the lower-priority activity', () => {
    const res = [{ id: 'crane', code: 'CRANE', name: 'Crane', type: 'Nonlabor' as const, unitOfMeasure: 'h', pricePerUnit: 0, maxUnitsPerHour: 1 }];
    const p = proj([act('A', 5), act('B', 3, { levelingPriority: 5 })], [], {
      assignments: [
        { id: '1', activityId: 'A', resourceId: 'crane', budgetedUnits: 40, actualUnits: 0, remainingUnits: 40, pricePerUnit: 0 },
        { id: '2', activityId: 'B', resourceId: 'crane', budgetedUnits: 24, actualUnits: 0, remainingUnits: 24, pricePerUnit: 0 },
      ],
    });
    const r = levelResources(p, cals, res);
    expect(r.ok).toBe(true);
    const B = r.project.activities.find((a) => a.id === 'B')!;
    expect(B.start).toBe('2026-11-23T08:00');
    expect(B.unleveledStart).toBe('2026-11-16T08:00');
    expect(r.overAllocated).toHaveLength(0);
    expect(r.delayed.map((d) => d.code)).toEqual(['B']);
  });
  it('computes multiple float paths', () => {
    const p = proj([act('A', 5), act('B', 3), act('C', 4), act('D', 2), act('E', 1)], [rel('A', 'B'), rel('A', 'C'), rel('B', 'D'), rel('C', 'D'), rel('E', 'D')]);
    p.scheduleOptions.calcMultipleFloatPaths = true;
    const s = sched(p);
    const fp = Object.fromEntries(s.activities.map((a) => [a.code, a.floatPath]));
    expect(fp.A).toBe(1);
    expect(fp.C).toBe(1);
    expect(fp.D).toBe(1);
    expect(fp.B).toBe(2);
    expect(fp.E).toBe(3);
  });
  it('compares schedules (claim digger) and runs windows analysis', () => {
    const v1 = sched(proj([act('A', 5), act('B', 3)], [rel('A', 'B')]));
    const p2 = structuredClone(v1);
    p2.activities[1].originalDuration = 64;
    p2.activities[1].remainingDuration = 64;
    p2.activities.push(act('C', 2));
    p2.relationships.push(rel('B', 'C'));
    const v2 = sched(p2);
    const cmp = compareSchedules(v2, v1, cals);
    expect(cmp.added.map((x) => x.code)).toEqual(['C']);
    expect(cmp.changed.find((x) => x.code === 'B')!.changes.some((c) => c.field.startsWith('Original Duration'))).toBe(true);
    expect(cmp.relAdded).toHaveLength(1);
    const w = windowsAnalysis([{ name: 'U0', project: v1 }, { name: 'U1', project: v2 }], cals);
    expect(w[0].delayDays).toBe(7);
  });
  it('baseline snapshot keeps the full project', () => {
    const s = sched(sampleProject());
    const b = makeBaseline(s, 'b', 'BL');
    expect(b.snapshot?.activities.length).toBe(s.activities.length);
    expect(b.scheduledFinish).toBe(s.scheduledFinish);
  });
});

describe('XER with codes, UDFs, steps and expenses', () => {
  it('round-trips the new tables', () => {
    const s = sched(sampleProject());
    const xer = exportXer(s, cals, sampleResources());
    expect(xer).toContain('%T\tACTVTYPE');
    expect(xer).toContain('%T\tTASKPROC');
    const p = importXer(xer).projects[0];
    expect(p.codeTypes?.map((t) => t.name)).toEqual(['Responsibility', 'Area']);
    const piles = p.activities.find((a) => a.code === 'A4000')!;
    expect(piles.steps?.length).toBe(3);
    expect(Object.keys(piles.codes || {})).toHaveLength(2);
    expect(p.udfs?.map((u) => u.name)).toEqual(['Subcontractor', 'Quantity']);
    expect(Object.values(piles.udf || {})).toContain('Gulf Piling Co.');
    expect(p.expenses?.length).toBe(2);
    expect(p.costAccounts?.length).toBe(3);
  });
});
