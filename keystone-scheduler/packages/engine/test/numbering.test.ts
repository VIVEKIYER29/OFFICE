import { describe, expect, it } from 'vitest';
import { type Activity, type Project, nextActivityId, renumberActivityIds } from '../src';

const act = (code: string): Activity => ({
  id: code, code, name: code, wbsId: null, calendarId: 'c', type: 'TaskDependent', percentCompleteType: 'Duration',
  originalDuration: 8, remainingDuration: 8, status: 'NotStarted', physicalPercent: 0, constraint: 'None',
});
const proj = (codes: string[], defaults?: Project['defaults']): Project => ({
  id: 'p', code: 'P', name: 'P', plannedStart: '2026-11-16T08:00', dataDate: '2026-11-16T08:00', defaultCalendarId: 'c', wbs: [],
  activities: codes.map(act), relationships: [], assignments: [], defaults,
  scheduleOptions: { outOfSequence: 'RetainedLogic', criticalDefinition: 'TotalFloat', criticalFloatThreshold: 0, totalFloatMode: 'Finish', lagCalendar: 'Predecessor', makeOpenEndedCritical: false, ignoreExternalRelationships: true },
});
describe('Activity ID auto-numbering', () => {
  it('uses prefix + suffix for the first activity, then highest + increment', () => {
    expect(nextActivityId(proj([]))).toBe('A1000');
    expect(nextActivityId(proj(['A1000', 'A1050', 'B9999']))).toBe('A1060');
  });
  it('increments from the selected activity and skips used IDs', () => {
    const p = proj(['A1000', 'A1010', 'A1020']);
    expect(nextActivityId(p, p.activities[0])).toBe('A1011'); // A1010 is taken, so the next free one
    const q = proj(['A1000', 'A1020']);
    expect(nextActivityId(q, q.activities[0])).toBe('A1010');
  });
  it('honours custom prefix / suffix / increment', () => {
    const d = { durationType: 'FixedDurationUnits' as const, percentCompleteType: 'Duration' as const, activityType: 'TaskDependent' as const, idPrefix: 'CIV-', idSuffix: 100, idIncrement: 5, incrementFromSelected: false, durationDays: 5 };
    expect(nextActivityId(proj(['A1000'], d))).toBe('CIV-100');
    expect(nextActivityId(proj(['CIV-100', 'CIV-105'], d))).toBe('CIV-110');
  });
  it('renumbers selected activities', () => {
    const p = renumberActivityIds(proj(['X', 'Y', 'A1010']), ['X', 'Y'], 'A', 1000, 10);
    expect(p.activities.map((a) => a.code)).toEqual(['A1000', 'A1020', 'A1010']);
  });
});
