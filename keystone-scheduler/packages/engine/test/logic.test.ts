import { describe, expect, it } from 'vitest';
import { type Activity, type Project, drivingPredecessors, drivingSuccessors, schedule, standardCalendars, traceDriving, whyItSitsHere } from '../src';

const cals = standardCalendars();
const act = (code: string, days: number, extra: Partial<Activity> = {}): Activity => ({
  id: code, code, name: `Task ${code}`, wbsId: null, calendarId: 'cal-std5', type: 'TaskDependent', percentCompleteType: 'Duration',
  originalDuration: days * 8, remainingDuration: days * 8, status: 'NotStarted', physicalPercent: 0, constraint: 'None', ...extra,
});
const rel = (p: string, s: string, type: 'FS' | 'SS' = 'FS', lag = 0) => ({ id: `${p}${s}`, predId: p, succId: s, type, lag: lag * 8 });
const p0: Project = {
  id: 'p', code: 'P', name: 'T', plannedStart: '2026-11-16T08:00', dataDate: '2026-11-16T08:00', defaultCalendarId: 'cal-std5', wbs: [],
  activities: [act('A', 5), act('B', 3), act('C', 2), act('D', 1), act('E', 1, { constraint: 'StartOnOrAfter', constraintDate: '2026-12-07T08:00' })],
  relationships: [rel('A', 'C'), rel('B', 'C'), rel('C', 'D', 'SS', 1), rel('A', 'E')],
  assignments: [],
  scheduleOptions: { outOfSequence: 'RetainedLogic', criticalDefinition: 'TotalFloat', criticalFloatThreshold: 0, totalFloatMode: 'Finish', lagCalendar: 'Predecessor', makeOpenEndedCritical: false, ignoreExternalRelationships: true },
};
const p = schedule(p0, cals).project;

describe('driving logic', () => {
  it('finds driving predecessors and successors', () => {
    expect(drivingPredecessors(p, 'C').map((r) => r.predId)).toEqual(['A']); // A (5d) drives, B (3d) has float
    expect(drivingSuccessors(p, 'A').map((r) => r.succId)).toEqual(['C']); // E is held by its constraint
    expect(drivingPredecessors(p, 'A')).toEqual([]);
  });
  it('explains why an activity sits where it does', () => {
    expect(whyItSitsHere(p, 'D')).toBe('Driven by C Task C (SS plus 1d lag), starting 24-Nov-26.');
    expect(whyItSitsHere(p, 'E')).toMatch(/^Held by its Start On or After constraint \(07-Dec-26\)/);
    expect(whyItSitsHere(p, 'A')).toMatch(/^No predecessors/);
  });
  it('traces the driving path both ways', () => {
    expect(traceDriving(p, 'D', 'back')).toEqual(['D', 'C', 'A']);
    expect(traceDriving(p, 'A', 'forward')).toEqual(['A', 'C', 'D']);
  });
});
