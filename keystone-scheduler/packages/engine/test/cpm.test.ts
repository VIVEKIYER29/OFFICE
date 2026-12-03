import { describe, expect, it } from 'vitest';
import {
  Activity,
  Project,
  RelType,
  addWork,
  exportXer,
  importXer,
  makeCalendar,
  sampleProject,
  sampleResources,
  schedule,
  standardCalendars,
  subWork,
  toMin,
  fromMin,
  workBetween,
  earnedValue,
  dcmaCheck,
  encodeCalendarData,
  parseCalendarData,
} from '../src';

// Mon-Fri 08-12, 13-17 (8h/day). 2026-11-16 is a Monday.
const cals = standardCalendars();
const STD = cals.find((c) => c.id === 'cal-std5')!;

function act(code: string, days: number, extra: Partial<Activity> = {}): Activity {
  return {
    id: code,
    code,
    name: code,
    wbsId: null,
    calendarId: 'cal-std5',
    type: 'TaskDependent',
    percentCompleteType: 'Duration',
    originalDuration: days * 8,
    remainingDuration: days * 8,
    status: 'NotStarted',
    physicalPercent: 0,
    constraint: 'None',
    ...extra,
  };
}
const rel = (p: string, s: string, type: RelType = 'FS', lagDays = 0) => ({ id: `${p}-${s}-${type}`, predId: p, succId: s, type, lag: lagDays * 8 });
function proj(activities: Activity[], relationships: ReturnType<typeof rel>[], extra: Partial<Project> = {}): Project {
  return {
    id: 'p',
    code: 'P',
    name: 'Test',
    plannedStart: '2026-11-16T08:00',
    dataDate: '2026-11-16T08:00',
    defaultCalendarId: 'cal-std5',
    wbs: [],
    activities,
    relationships,
    assignments: [],
    scheduleOptions: {
      outOfSequence: 'RetainedLogic',
      criticalDefinition: 'TotalFloat',
      criticalFloatThreshold: 0,
      totalFloatMode: 'Finish',
      lagCalendar: 'Predecessor',
      makeOpenEndedCritical: false,
      ignoreExternalRelationships: true,
    },
    ...extra,
  };
}
const run = (p: Project) => {
  const r = schedule(p, cals);
  expect(r.ok).toBe(true);
  return Object.fromEntries(r.project.activities.map((a) => [a.id, a]));
};

describe('calendar arithmetic', () => {
  it('adds working time skipping lunch and weekends', () => {
    expect(fromMin(addWork(STD, toMin('2026-11-16T08:00'), 40 * 60))).toBe('2026-11-20T17:00');
    expect(fromMin(addWork(STD, toMin('2026-11-20T17:00'), 0))).toBe('2026-11-23T08:00');
    expect(fromMin(addWork(STD, toMin('2026-11-16T10:00'), 4 * 60))).toBe('2026-11-16T15:00');
    expect(fromMin(subWork(STD, toMin('2026-11-23T08:00'), 0))).toBe('2026-11-20T17:00');
    expect(workBetween(STD, toMin('2026-11-20T17:00'), toMin('2026-11-23T08:00'))).toBe(0);
    expect(workBetween(STD, toMin('2026-11-16T08:00'), toMin('2026-11-23T08:00'))).toBe(40 * 60);
  });
  it('honours holiday exceptions', () => {
    const c = { ...STD, exceptions: { '2026-11-18': [] } };
    expect(fromMin(addWork(c, toMin('2026-11-16T08:00'), 24 * 60))).toBe('2026-11-19T17:00');
  });
});

describe('CPM forward / backward pass (P6 rules)', () => {
  it('computes early/late dates, total & free float, critical and longest path', () => {
    const r = run(
      proj([act('A', 5), act('B', 3), act('C', 4), act('D', 2)], [rel('A', 'B'), rel('A', 'C'), rel('B', 'D'), rel('C', 'D')]),
    );
    expect([r.A.earlyStart, r.A.earlyFinish]).toEqual(['2026-11-16T08:00', '2026-11-20T17:00']);
    expect([r.B.earlyStart, r.B.earlyFinish]).toEqual(['2026-11-23T08:00', '2026-11-25T17:00']);
    expect([r.C.earlyStart, r.C.earlyFinish]).toEqual(['2026-11-23T08:00', '2026-11-26T17:00']);
    expect([r.D.earlyStart, r.D.earlyFinish]).toEqual(['2026-11-27T08:00', '2026-11-30T17:00']);
    expect([r.B.lateStart, r.B.lateFinish]).toEqual(['2026-11-24T08:00', '2026-11-26T17:00']);
    expect(r.B.totalFloat).toBe(8);
    expect(r.B.freeFloat).toBe(8);
    expect(r.C.totalFloat).toBe(0);
    expect(r.A.critical && r.C.critical && r.D.critical).toBe(true);
    expect(r.B.critical).toBe(false);
    expect(r.A.longestPath && r.C.longestPath && r.D.longestPath && !r.B.longestPath).toBe(true);
  });

  it('handles SS and FF lags (lag on predecessor calendar)', () => {
    const r = run(proj([act('A', 10), act('B', 4), act('C', 3)], [rel('A', 'B', 'SS', 3), rel('A', 'C', 'FF', 2)]));
    expect(r.B.earlyStart).toBe('2026-11-19T08:00');
    expect(r.B.earlyFinish).toBe('2026-11-24T17:00');
    expect(r.A.earlyFinish).toBe('2026-11-27T17:00');
    expect(r.C.earlyFinish).toBe('2026-12-01T17:00');
    expect(r.C.earlyStart).toBe('2026-11-27T08:00');
    // B's finish is open => late finish = project finish (P6 dangling finish behaviour)
    expect(r.B.lateFinish).toBe('2026-12-01T17:00');
  });

  it('uses 24-hour lag calendar option', () => {
    const p = proj([act('A', 5), act('B', 1)], [rel('A', 'B', 'FS', 0)]);
    p.relationships[0].lag = 48; // 2 calendar days on a 24h lag calendar
    p.scheduleOptions.lagCalendar = '24Hour';
    const r = run(p);
    // A finishes Fri 17:00 + 48 elapsed hours = Sun 17:00 => next work time Mon 08:00
    expect(r.B.earlyStart).toBe('2026-11-23T08:00');
  });

  it('snaps milestones like P6 (finish milestone at 17:00, start milestone next morning)', () => {
    const r = run(
      proj(
        [act('A', 5), act('FM', 0, { type: 'FinishMilestone' }), act('SM', 0, { type: 'StartMilestone' })],
        [rel('A', 'FM'), rel('A', 'SM')],
      ),
    );
    expect(r.FM.earlyFinish).toBe('2026-11-20T17:00');
    expect(r.SM.earlyStart).toBe('2026-11-23T08:00');
    expect(r.FM.totalFloat).toBe(0);
  });

  it('applies Start On or After and Finish On or Before constraints (negative float)', () => {
    const r = run(
      proj(
        [
          act('A', 5),
          act('B', 5, { constraint: 'StartOnOrAfter', constraintDate: '2026-11-25T08:00' }),
          act('C', 0, { type: 'FinishMilestone', constraint: 'FinishOnOrBefore', constraintDate: '2026-11-27T17:00' }),
        ],
        [rel('A', 'B'), rel('B', 'C')],
      ),
    );
    expect(r.B.earlyStart).toBe('2026-11-25T08:00');
    expect(r.B.earlyFinish).toBe('2026-12-01T17:00');
    expect(r.C.totalFloat).toBe(-16);
    expect(r.B.totalFloat).toBe(-16);
    expect(r.A.totalFloat).toBe(0); // A's late finish is held by B's late start, not by the constraint
  });

  it('applies Mandatory Start over logic', () => {
    const r = run(
      proj([act('A', 5), act('B', 2, { constraint: 'MandatoryStart', constraintDate: '2026-11-18T08:00' })], [rel('A', 'B')]),
    );
    expect(r.B.earlyStart).toBe('2026-11-18T08:00');
    expect(r.B.lateStart).toBe('2026-11-18T08:00');
    expect(r.A.totalFloat).toBeLessThan(0);
  });

  it('Must Finish By sets late finish of open ends', () => {
    const r = run(proj([act('A', 5)], [], { mustFinishBy: '2026-11-24T17:00' }));
    expect(r.A.totalFloat).toBe(16);
  });

  it('start / finish / smallest total float modes', () => {
    const acts = [act('A', 5), act('B', 2), act('C', 10)];
    const rels = [rel('A', 'B', 'SS'), rel('B', 'C', 'FF')];
    const p = proj(acts, rels);
    const fin = run(p);
    p.scheduleOptions.totalFloatMode = 'Start';
    const st = run(p);
    expect(fin.B.totalFloat).toBe(64); // finish float: B EF 11-17 vs LF 11-27
    expect(st.B.totalFloat).toBe(64);
    expect(fin.A.totalFloat).toBe(40); // A open finish -> project finish
    p.scheduleOptions.totalFloatMode = 'Smallest';
    expect(run(p).A.totalFloat).toBe(40);
  });

  it('progress: retained logic vs progress override', () => {
    const acts = [
      act('X', 3),
      act('B', 5, { actualStart: '2026-11-11T08:00', remainingDuration: 16 }),
      act('Z', 1),
    ];
    const rels = [rel('X', 'B'), rel('B', 'Z')];
    const p = proj(acts, rels);
    const rl = run(p);
    expect(rl.B.remainingEarlyStart).toBe('2026-11-19T08:00');
    expect(rl.B.earlyFinish).toBe('2026-11-20T17:00');
    expect(rl.B.start).toBe('2026-11-11T08:00');
    p.scheduleOptions.outOfSequence = 'ProgressOverride';
    const po = run(p);
    expect(po.B.remainingEarlyStart).toBe('2026-11-16T08:00');
    expect(po.B.earlyFinish).toBe('2026-11-17T17:00');
    expect(po.Z.earlyStart).toBe('2026-11-18T08:00');
  });

  it('completed predecessors do not pull work before the data date', () => {
    const r = run(
      proj(
        [act('A', 5, { actualStart: '2026-11-02T08:00', actualFinish: '2026-11-06T17:00' }), act('B', 2)],
        [rel('A', 'B')],
      ),
    );
    expect(r.A.totalFloat).toBeNull();
    expect(r.B.earlyStart).toBe('2026-11-16T08:00');
  });

  it('detects loops', () => {
    const res = schedule(proj([act('A', 1), act('B', 1)], [rel('A', 'B'), rel('B', 'A')]), cals);
    expect(res.ok).toBe(false);
    expect(res.log.some((l) => l.category === 'Loops')).toBe(true);
  });

  it('Level of Effort spans its start and finish drivers', () => {
    const r = run(
      proj(
        [act('A', 5), act('B', 5), act('L', 1, { type: 'LevelOfEffort' })],
        [rel('A', 'B'), rel('A', 'L', 'SS'), rel('B', 'L', 'FF')],
      ),
    );
    expect(r.L.earlyStart).toBe('2026-11-16T08:00');
    expect(r.L.earlyFinish).toBe('2026-11-27T17:00');
    expect(r.L.remainingDuration).toBe(80);
  });

  it('As Late As Possible consumes free float', () => {
    const r = run(
      proj([act('A', 5), act('B', 2, { constraint: 'AsLateAsPossible' }), act('C', 1)], [rel('A', 'C'), rel('B', 'C')]),
    );
    expect(r.B.earlyStart).toBe('2026-11-19T08:00');
    expect(r.B.earlyFinish).toBe('2026-11-20T17:00');
  });
});

describe('sample project, EVM, DCMA, XER', () => {
  it('schedules the demo project', () => {
    const res = schedule(sampleProject(), cals);
    expect(res.ok).toBe(true);
    expect(res.project.scheduledFinish).toBeTruthy();
    const ev = earnedValue(res.project, null, cals);
    expect(ev.totals.bac).toBeGreaterThan(0);
    const checks = dcmaCheck(res.project, cals, null);
    expect(checks).toHaveLength(14);
  });
  it('round-trips through XER', () => {
    const res = schedule(sampleProject(), cals);
    const xer = exportXer(res.project, cals, sampleResources());
    const imp = importXer(xer);
    expect(imp.projects).toHaveLength(1);
    const p2 = imp.projects[0];
    expect(p2.activities).toHaveLength(res.project.activities.length);
    expect(p2.relationships).toHaveLength(res.project.relationships.length);
    const res2 = schedule(p2, imp.calendars);
    expect(res2.ok).toBe(true);
    expect(res2.project.scheduledFinish).toBe(res.project.scheduledFinish);
  });
  it('parses P6 calendar data', () => {
    const c = makeCalendar('x', 'x', [1, 2, 3, 4, 5]);
    c.exceptions['2026-12-25'] = [];
    const back = parseCalendarData(encodeCalendarData(c), 'x', 'x', 8);
    expect(back.week).toEqual(c.week);
    expect(back.exceptions).toEqual(c.exceptions);
    const p6 =
      '(0||CalendarData()(  (0||DaysOfWeek()(    (0||1()())    (0||2()(      (0||0(s|08:00|f|16:00)())))    (0||3()())    (0||4()())    (0||5()())    (0||6()())    (0||7()())))  (0||VIEW(ShowTotal|Y)())  (0||Exceptions()(    (0||0(d|46387)())))))';
    const pc = parseCalendarData(p6, 'y', 'y', 8);
    expect(pc.week[1]).toEqual([{ start: 480, end: 960 }]);
    expect(Object.keys(pc.exceptions)).toEqual(['2026-12-31']);
  });
});
