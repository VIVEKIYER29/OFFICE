import { describe, expect, it } from 'vitest';
import { type Activity, type Project, makeFieldCtx, schedule, standardCalendars, summarizeField } from '../src';

const cals = standardCalendars();
const act = (code: string, days: number, extra: Partial<Activity> = {}): Activity => ({
  id: code, code, name: code, wbsId: 'w', calendarId: 'cal-std5', type: 'TaskDependent', percentCompleteType: 'Duration',
  originalDuration: days * 8, remainingDuration: days * 8, status: 'NotStarted', physicalPercent: 0, constraint: 'None', ...extra,
});
describe('WBS roll-ups', () => {
  const p0: Project = {
    id: 'p', code: 'P', name: 'T', plannedStart: '2026-11-09T08:00', dataDate: '2026-11-16T08:00', defaultCalendarId: 'cal-std5',
    wbs: [{ id: 'w', parentId: null, code: '1', name: 'W', seq: 1 }],
    activities: [act('A', 10, { actualStart: '2026-11-09T08:00', remainingDuration: 40 }), act('B', 5)],
    relationships: [{ id: 'r', predId: 'A', succId: 'B', type: 'FS', lag: 0 }],
    assignments: [
      { id: '1', activityId: 'A', resourceId: 'x', budgetedUnits: 100, actualUnits: 60, remainingUnits: 50, pricePerUnit: 10 },
      { id: '2', activityId: 'B', resourceId: 'x', budgetedUnits: 100, actualUnits: 0, remainingUnits: 100, pricePerUnit: 10 },
    ],
    scheduleOptions: { outOfSequence: 'RetainedLogic', criticalDefinition: 'TotalFloat', criticalFloatThreshold: 0, totalFloatMode: 'Finish', lagCalendar: 'Predecessor', makeOpenEndedCritical: false, ignoreExternalRelationships: true },
    udfs: [{ id: 'u', name: 'Gap', dataType: 'Formula', formula: '[Actual Total Cost] / [Budgeted Total Cost] * 100' }],
  };
  const p = schedule(p0, cals).project;
  const c = makeFieldCtx({ project: p, calendars: cals });
  const S = (k: string) => summarizeField(c.fields.get(k)!, p.activities, c);
  it('dates, spans and sums', () => {
    expect(S('start')).toBe('2026-11-09T08:00');
    expect(S('finish')).toBe('2026-11-27T17:00');
    expect(S('od')).toBe(15 * 8); // 3 weeks span
    expect(S('rd')).toBe(10 * 8); // data date -> finish
    expect(S('ad')).toBe(5 * 8);
    expect(S('bc')).toBe(2000);
    expect(S('ac')).toBe(600);
    expect(S('atc')).toBe(600 + 1500);
    expect(S('tf')).toBe(0);
  });
  it('percent and ratios come from totals', () => {
    expect(S('costPct')).toBeCloseTo((600 / 2100) * 100, 6);
    expect(S('unitsPct')).toBeCloseTo((60 / 210) * 100, 6);
    expect(S('pct')).toBeCloseTo(25, 6); // A 50% and B 0%, equal budgets
    expect(S('durPct')).toBeCloseTo((5 / 15) * 100, 6);
    expect(S('udf:u')).toBeCloseTo(30, 6); // formula on totals, not a sum of row ratios
  });
});
