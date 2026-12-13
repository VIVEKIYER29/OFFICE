import { describe, expect, it } from 'vitest';
import { type Activity, type Project, copyActivities, deleteActivities, dissolveActivities, linkActivities, moveActivities, pasteActivities, unlinkActivities } from '../src';

const act = (code: string, extra: Partial<Activity> = {}): Activity => ({
  id: code, code, name: code, wbsId: 'w1', calendarId: 'c', type: 'TaskDependent', percentCompleteType: 'Duration',
  originalDuration: 40, remainingDuration: 40, status: 'NotStarted', physicalPercent: 0, constraint: 'None', ...extra,
});
const base = (): Project => ({
  id: 'p', code: 'P', name: 'P', plannedStart: '2026-11-16T08:00', dataDate: '2026-11-16T08:00', defaultCalendarId: 'c',
  wbs: [{ id: 'w1', parentId: null, code: '1', name: 'A', seq: 1 }, { id: 'w2', parentId: null, code: '2', name: 'B', seq: 2 }],
  activities: [act('A1000'), act('A1010', { status: 'InProgress', actualStart: '2026-11-10T08:00', remainingDuration: 16 }), act('A1020')],
  relationships: [
    { id: 'r1', predId: 'A1000', succId: 'A1010', type: 'FS', lag: 0 },
    { id: 'r2', predId: 'A1010', succId: 'A1020', type: 'SS', lag: 8 },
  ],
  assignments: [{ id: 'x', activityId: 'A1010', resourceId: 'r', budgetedUnits: 40, actualUnits: 24, remainingUnits: 16, pricePerUnit: 1 }],
  scheduleOptions: { outOfSequence: 'RetainedLogic', criticalDefinition: 'TotalFloat', criticalFloatThreshold: 0, totalFloatMode: 'Finish', lagCalendar: 'Predecessor', makeOpenEndedCritical: false, ignoreExternalRelationships: true },
});
describe('activity table commands', () => {
  it('copy + paste makes not-started copies with new IDs and internal logic', () => {
    const p = base();
    const clip = copyActivities(p, ['A1000', 'A1010']);
    const { project, newIds } = pasteActivities(p, clip, 'w2', p.activities[2]);
    const copies = newIds.map((id) => project.activities.find((a) => a.id === id)!);
    expect(copies.map((a) => a.code)).toEqual(['A1030', 'A1040']);
    expect(copies.every((a) => a.wbsId === 'w2' && a.status === 'NotStarted' && a.remainingDuration === 40)).toBe(true);
    expect(project.relationships.filter((r) => newIds.includes(r.predId))).toHaveLength(1); // only the link between the two copies
    expect(project.assignments.find((x) => x.activityId === newIds[1])).toMatchObject({ actualUnits: 0, remainingUnits: 40 });
  });
  it('cut + paste moves the activities', () => {
    const p = moveActivities(base(), ['A1020'], 'w2');
    expect(p.activities.find((a) => a.id === 'A1020')!.wbsId).toBe('w2');
  });
  it('dissolve keeps the logic flowing through the removed activity', () => {
    const p = dissolveActivities(base(), ['A1010']);
    expect(p.activities.map((a) => a.id)).toEqual(['A1000', 'A1020']);
    expect(p.relationships).toHaveLength(1);
    expect(p.relationships[0]).toMatchObject({ predId: 'A1000', succId: 'A1020', type: 'FS', lag: 8 });
  });
  it('links, unlinks and deletes', () => {
    const l = linkActivities(base(), ['A1000', 'A1010', 'A1020']);
    expect(l.added).toBe(0); // A1000→A1010 and A1010→A1020 are already linked
    const l2 = linkActivities(base(), ['A1020', 'A1000']);
    expect(l2.added).toBe(1);
    expect(l2.project.relationships.slice(-1)[0]).toMatchObject({ predId: 'A1020', succId: 'A1000', type: 'FS' });
    const u = unlinkActivities(base(), ['A1000', 'A1010', 'A1020']);
    expect(u.removed).toBe(2);
    const d = deleteActivities(base(), ['A1010']);
    expect(d.relationships).toHaveLength(0);
    expect(d.assignments).toHaveLength(0);
  });
});
