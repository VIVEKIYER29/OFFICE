import { describe, expect, it } from 'vitest';
import { type Activity, type Project, applyEdit, editorInitial, getEditor, schedule, standardCalendars } from '../src';

const cals = standardCalendars();
const act = (code: string, days: number, extra: Partial<Activity> = {}): Activity => ({
  id: code, code, name: code, wbsId: null, calendarId: 'cal-std5', type: 'TaskDependent', percentCompleteType: 'Duration',
  originalDuration: days * 8, remainingDuration: days * 8, status: 'NotStarted', physicalPercent: 0, constraint: 'None', ...extra,
});
function proj(): Project {
  const p: Project = {
    id: 'p', code: 'P', name: 'T', plannedStart: '2026-11-16T08:00', dataDate: '2026-11-16T08:00', defaultCalendarId: 'cal-std5',
    wbs: [{ id: 'w1', parentId: null, code: '1', name: 'Civil', seq: 1 }],
    activities: [act('A', 5), act('B', 3), act('C', 2)],
    relationships: [{ id: 'r1', predId: 'A', succId: 'B', type: 'FS', lag: 0 }],
    assignments: [],
    scheduleOptions: { outOfSequence: 'RetainedLogic', criticalDefinition: 'TotalFloat', criticalFloatThreshold: 0, totalFloatMode: 'Finish', lagCalendar: 'Predecessor', makeOpenEndedCritical: false, ignoreExternalRelationships: true },
    codeTypes: [{ id: 'ct', name: 'Resp', values: [{ id: 'v1', code: 'CIV', description: 'Civil' }] }],
    udfs: [{ id: 'u1', name: 'Qty', dataType: 'Number' }],
  };
  return schedule(p, cals).project;
}
const get = (p: Project, id: string) => p.activities.find((a) => a.id === id)!;
const resched = (p: Project) => schedule(p, cals).project;

describe('in-place editing (P6 rules)', () => {
  it('start on a not-started activity sets Start On or After, snapped to the calendar', () => {
    const p = resched(applyEdit(proj(), 'C', 'start', '2026-11-21', cals)); // a Saturday
    expect(get(p, 'C').constraint).toBe('StartOnOrAfter');
    expect(get(p, 'C').start).toBe('2026-11-23T08:00');
  });
  it('finish changes the duration', () => {
    const p = resched(applyEdit(proj(), 'A', 'finish', '2026-11-25', cals));
    expect(get(p, 'A').originalDuration).toBe(64);
    expect(get(p, 'A').finish).toBe('2026-11-25T17:00');
    expect(get(p, 'B').start).toBe('2026-11-26T08:00');
  });
  it('accepts P6 display dates', () => {
    const p = applyEdit(proj(), 'C', 'start', '24-Nov-26', cals);
    expect(get(p, 'C').constraintDate).toBe('2026-11-24T08:00');
  });
  it('status, actual dates and % complete', () => {
    let p = applyEdit(proj(), 'A', 'status', 'In Progress', cals);
    expect(get(p, 'A').actualStart).toBe('2026-11-16T08:00');
    p = applyEdit(p, 'A', 'pct', '40', cals);
    expect(get(p, 'A').remainingDuration).toBe(24);
    expect(() => applyEdit(p, 'A', 'af', '2026-12-01', cals)).toThrow(/after the data date/);
    p.dataDate = '2026-11-20T17:00';
    p = applyEdit(p, 'A', 'af', '2026-11-19', cals);
    expect(get(p, 'A').status).toBe('Completed');
    expect(get(p, 'A').actualFinish).toBe('2026-11-19T17:00');
  });
  it('% complete drives remaining duration; finishing sets 100 %', () => {
    let p = applyEdit(proj(), 'A', 'status', 'In Progress', cals);
    p = applyEdit(p, 'A', 'physPct', '30', cals); // 5 days -> 3.5 days remaining
    expect(get(p, 'A').physicalPercent).toBe(30);
    expect(get(p, 'A').remainingDuration).toBeCloseTo(28, 6);
    p.activities = p.activities.map((a) => (a.id === 'B' ? { ...a, percentCompleteType: 'Physical' } : a));
    p = applyEdit(p, 'B', 'pct', '50', cals); // not started -> auto-started
    expect(get(p, 'B').status).toBe('InProgress');
    expect(get(p, 'B').physicalPercent).toBe(50);
    expect(get(p, 'B').remainingDuration).toBe(12);
    // units follow % complete: 80 h at completion, 30 % -> 24 actual / 56 remaining
    p.assignments = [{ id: 'x1', activityId: 'A', resourceId: 'R', budgetedUnits: 80, actualUnits: 0, remainingUnits: 80, pricePerUnit: 10 }];
    p = applyEdit(p, 'A', 'physPct', '30', cals);
    expect(p.assignments[0]).toMatchObject({ actualUnits: 24, remainingUnits: 56 });
    p.dataDate = '2026-11-20T17:00';
    p = applyEdit(p, 'A', 'status', 'Completed', cals);
    expect(p.assignments[0]).toMatchObject({ actualUnits: 80, remainingUnits: 0 });
    expect(get(p, 'A')).toMatchObject({ status: 'Completed', physicalPercent: 100, remainingDuration: 0 });
    p = applyEdit(p, 'B', 'pct', '100', cals);
    expect(get(p, 'B')).toMatchObject({ status: 'Completed', physicalPercent: 100, remainingDuration: 0 });
  });
  it('predecessors typed as text replace the logic', () => {
    const p = proj();
    expect(editorInitial('preds', get(p, 'B'), p, cals)).toBe('A');
    const q = resched(applyEdit(p, 'C', 'preds', 'A:SS+2d, B', cals));
    const rels = q.relationships.filter((r) => r.succId === 'C');
    expect(rels.map((r) => `${r.predId}${r.type}${r.lag}`).sort()).toEqual(['ASS16', 'BFS0']);
    expect(() => applyEdit(p, 'C', 'preds', 'ZZZ', cals)).toThrow(/No activity/);
    expect(() => applyEdit(p, 'C', 'preds', 'C', cals)).toThrow(/itself/);
  });
  it('codes, UDFs, WBS and duplicate IDs', () => {
    let p = applyEdit(proj(), 'A', 'code:ct', 'civ', cals);
    expect(get(p, 'A').codes).toEqual({ ct: 'v1' });
    p = applyEdit(p, 'A', 'udf:u1', '125', cals);
    expect(get(p, 'A').udf).toEqual({ u1: 125 });
    p = applyEdit(p, 'A', 'wbsName', 'w1', cals);
    expect(get(p, 'A').wbsId).toBe('w1');
    expect(() => applyEdit(p, 'A', 'code', 'B', cals)).toThrow(/already exists/);
    expect(getEditor('tf', p, cals)).toBeNull();
    expect(getEditor('calendar', p, cals)?.kind).toBe('select');
  });
});
