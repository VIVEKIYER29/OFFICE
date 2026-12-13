import { describe, expect, it } from 'vitest';
import { type Activity, type Project, demoteActivity, demoteWbs, moveWbs, promoteActivity, promoteWbs, wbsLevel } from '../src';

const act = (code: string, wbsId: string | null): Activity => ({
  id: code, code, name: code, wbsId, calendarId: 'c', type: 'TaskDependent', percentCompleteType: 'Duration',
  originalDuration: 8, remainingDuration: 8, status: 'NotStarted', physicalPercent: 0, constraint: 'None',
});
const base = (): Project => ({
  id: 'p', code: 'P', name: 'P', plannedStart: '2026-11-16T08:00', dataDate: '2026-11-16T08:00', defaultCalendarId: 'c',
  wbs: [
    { id: 'w1', parentId: null, code: '1', name: 'Design', seq: 1 },
    { id: 'w2', parentId: null, code: '2', name: 'Build', seq: 2 },
    { id: 'w21', parentId: 'w2', code: '2.1', name: 'Piling', seq: 1 },
    { id: 'w22', parentId: 'w2', code: '2.2', name: 'Deck', seq: 2 },
    { id: 'w3', parentId: null, code: '3', name: 'Handover', seq: 3 },
  ],
  activities: [act('A', 'w2'), act('B', 'w21'), act('C', null)],
  relationships: [], assignments: [],
  scheduleOptions: { outOfSequence: 'RetainedLogic', criticalDefinition: 'TotalFloat', criticalFloatThreshold: 0, totalFloatMode: 'Finish', lagCalendar: 'Predecessor', makeOpenEndedCritical: false, ignoreExternalRelationships: true },
});
const kids = (p: Project, parent: string | null) => p.wbs.filter((w) => (w.parentId ?? null) === parent).sort((a, b) => a.seq - b.seq).map((w) => w.id);

describe('WBS level changes', () => {
  it('demotes under the element above and promotes back after the parent', () => {
    let p = demoteWbs(base(), 'w3'); // Handover goes under Build, after Deck
    expect(kids(p, 'w2')).toEqual(['w21', 'w22', 'w3']);
    expect(kids(p, null)).toEqual(['w1', 'w2']);
    expect(wbsLevel(p, 'w3')).toBe(2);
    p = promoteWbs(p, 'w22'); // Deck goes to level 1, right after Build
    expect(kids(p, null)).toEqual(['w1', 'w2', 'w22']);
    expect(kids(p, 'w2')).toEqual(['w21', 'w3']);
  });
  it('children and activities move with their WBS', () => {
    const p = demoteWbs(base(), 'w2'); // Build (with Piling, Deck, activity A) goes under Design
    expect(wbsLevel(p, 'w21')).toBe(3);
    expect(p.activities.find((a) => a.id === 'B')!.wbsId).toBe('w21');
  });
  it('moves up and down within a level', () => {
    expect(kids(moveWbs(base(), 'w3', 'up'), null)).toEqual(['w1', 'w3', 'w2']);
    expect(() => moveWbs(base(), 'w1', 'up')).toThrow(/already the first/);
  });
  it('renumbers WBS codes after a level change', () => {
    const codes = (p: Project) => Object.fromEntries(p.wbs.map((w) => [w.id, w.code]));
    let p = demoteWbs(base(), 'w2'); // Build under Design
    expect(codes(p)).toEqual({ w1: '1', w2: '1.1', w21: '1.1.1', w22: '1.1.2', w3: '2' });
    p = promoteWbs(p, 'w22'); // Deck back to level 2, after Build
    expect(codes(p)).toEqual({ w1: '1', w2: '1.1', w21: '1.1.1', w22: '1.2', w3: '2' });
    const custom = base();
    custom.wbs[0].code = 'DES';
    expect(codes(demoteWbs(custom, 'w2'))).toEqual({ w1: 'DES', w2: 'DES.1', w21: 'DES.1.1', w22: 'DES.1.2', w3: '2' });
  });
  it('refuses impossible moves', () => {
    expect(() => demoteWbs(base(), 'w1')).toThrow(/no WBS element above/);
    expect(() => promoteWbs(base(), 'w1')).toThrow(/already at level 1/);
  });
  it('promotes and demotes activities', () => {
    let p = promoteActivity(base(), 'B');
    expect(p.activities.find((a) => a.id === 'B')!.wbsId).toBe('w2');
    p = demoteActivity(p, 'A');
    expect(p.activities.find((a) => a.id === 'A')!.wbsId).toBe('w21');
    p = demoteActivity(p, 'C');
    expect(p.activities.find((a) => a.id === 'C')!.wbsId).toBe('w1');
    expect(() => promoteActivity(promoteActivity(base(), 'A'), 'A')).toThrow(/project level/);
    expect(() => demoteActivity(base(), 'B')).toThrow(/no WBS element below/);
  });
});
