import { DAY, fromMin, intervalsFor, snapStart, toMin, workBetween } from './calendar';
import { schedule } from './cpm';
import type { Activity, Calendar, LogEntry, Project, Resource } from './types';

/**
 * Resource levelling (serial, priority based – the P6 approach):
 *  1. Schedule with CPM.
 *  2. Find the first day a resource is over its limit (Max Units/Time × working hours).
 *  3. Of the not-started activities using it that day, delay the lowest-priority one
 *     (Leveling Priority, then later early start, then more total float) to when the
 *     conflicting higher-priority work ends, by giving it a levelling start date.
 *  4. Reschedule and repeat until no over-allocation remains (or the iteration cap).
 * Logic, lags, calendars and constraints are always honoured because every step is a CPM run.
 */
export interface LevelResult {
  ok: boolean;
  project: Project;
  log: LogEntry[];
  delayed: { id: string; code: string; days: number }[];
  overAllocated: { resource: string; day: string; demand: number; limit: number }[];
}

const isMs = (a: Activity) => a.type === 'StartMilestone' || a.type === 'FinishMilestone';

export function levelResources(input: Project, calendars: Calendar[], resources: Resource[], opts: { withinFloat?: boolean; maxIterations?: number } = {}): LevelResult {
  const log: LogEntry[] = [];
  const base: Project = structuredClone(input);
  for (const a of base.activities) a.levelStart = null;
  let r = schedule(base, calendars);
  if (!r.ok) return { ok: false, project: input, log: r.log, delayed: [], overAllocated: [] };
  const unleveled = new Map(r.project.activities.map((a) => [a.id, { s: a.start, f: a.finish }]));
  const calMap = new Map(calendars.map((c) => [c.id, c]));
  const defCal = calMap.get(base.defaultCalendarId) || calendars[0];
  const resMap = new Map(resources.map((x) => [x.id, x]));
  const levelable = (x: Resource | undefined) => !!x && x.type !== 'Material' && x.maxUnitsPerHour > 0;
  const max = opts.maxIterations ?? 3000;
  let p = r.project;
  let it = 0;
  const skipped = new Set<string>(); // activity|day conflicts we could not resolve (float limit)

  for (; it < max; it++) {
    const usage = demandByDay(p, calMap, defCal, resMap, levelable);
    // first over-allocated (resource, day) that we can still try to fix
    let conflict: { rid: string; day: number; users: { a: Activity; units: number }[] } | null = null;
    const days = [...usage.keys()].sort((a, b) => a - b);
    outer: for (const day of days) {
      for (const [rid, u] of usage.get(day)!) {
        const res = resMap.get(rid)!;
        const limit = res.maxUnitsPerHour * (workBetween((res.calendarId && calMap.get(res.calendarId)) || defCal, day, day + DAY) / 60);
        if (u.total > limit + 1e-6) {
          const movable = u.users.filter((x) => x.a.status === 'NotStarted' && !skipped.has(`${x.a.id}|${day}`) && x.a.constraint !== 'MandatoryStart' && x.a.constraint !== 'MandatoryFinish');
          if (movable.length && u.users.length > 1) {
            conflict = { rid, day, users: u.users };
            break outer;
          }
        }
      }
    }
    if (!conflict) break;
    const pr = (a: Activity) => a.levelingPriority ?? 3;
    const cand = conflict.users
      .filter((x) => x.a.status === 'NotStarted' && !skipped.has(`${x.a.id}|${conflict!.day}`) && x.a.constraint !== 'MandatoryStart' && x.a.constraint !== 'MandatoryFinish')
      .sort((x, y) => pr(y.a) - pr(x.a) || toMin(y.a.start!) - toMin(x.a.start!) || (y.a.totalFloat ?? 0) - (x.a.totalFloat ?? 0) || y.a.code.localeCompare(x.a.code))[0];
    const others = conflict.users.filter((x) => x.a.id !== cand.a.id);
    // move to the earliest finish among the other users that are active on that day
    const nextFree = Math.min(...others.map((x) => toMin(x.a.finish!)));
    const cal = calMap.get(cand.a.calendarId) || defCal;
    let target = snapStart(cal, Math.max(nextFree, conflict.day + DAY));
    if (target <= toMin(cand.a.start!)) target = snapStart(cal, conflict.day + DAY);
    if (opts.withinFloat) {
      const delayH = workBetween(cal, toMin(cand.a.start!), target) / 60;
      if (delayH > (cand.a.totalFloat ?? 0) + 1e-6) {
        skipped.add(`${cand.a.id}|${conflict.day}`);
        continue;
      }
    }
    const next: Project = structuredClone(p);
    const act = next.activities.find((x) => x.id === cand.a.id)!;
    act.levelStart = fromMin(target);
    r = schedule(next, calendars);
    if (!r.ok) break;
    p = r.project;
  }

  // results
  const delayed: LevelResult['delayed'] = [];
  for (const a of p.activities) {
    const u = unleveled.get(a.id);
    a.unleveledStart = a.levelStart ? u?.s ?? null : null;
    a.unleveledFinish = a.levelStart ? u?.f ?? null : null;
    if (a.levelStart && u?.s && a.start) {
      const c = calMap.get(a.calendarId) || defCal;
      const d = workBetween(c, toMin(u.s), toMin(a.start)) / 60 / (c.hoursPerDay || 8);
      if (d > 0.001) delayed.push({ id: a.id, code: a.code, days: Math.round(d * 10) / 10 });
    }
  }
  const overAllocated: LevelResult['overAllocated'] = [];
  const usage = demandByDay(p, calMap, defCal, resMap, levelable);
  for (const [day, m] of [...usage.entries()].sort((a, b) => a[0] - b[0]))
    for (const [rid, u] of m) {
      const res = resMap.get(rid)!;
      const limit = res.maxUnitsPerHour * (workBetween((res.calendarId && calMap.get(res.calendarId)) || defCal, day, day + DAY) / 60);
      if (u.total > limit + 1e-6) overAllocated.push({ resource: res.code, day: fromMin(day).slice(0, 10), demand: round(u.total), limit: round(limit) });
    }
  p.leveled = true;
  log.push(...r.log.filter((l) => l.category !== 'Results'));
  log.push({
    level: overAllocated.length ? 'warning' : 'info',
    category: 'Levelling',
    message: `Resource levelling: ${delayed.length} activities delayed, ${it} iterations. ${
      overAllocated.length ? `${overAllocated.length} resource-days still over-allocated (in-progress work, mandatory constraints${opts.withinFloat ? ', float limit' : ''} or a single activity above the limit).` : 'No over-allocation remains.'
    } Project finish ${p.scheduledFinish?.replace('T', ' ')}.`,
    activityIds: delayed.map((d) => d.id),
  });
  return { ok: true, project: p, log, delayed, overAllocated };
}
const round = (x: number) => Math.round(x * 100) / 100;

/** Resource demand per calendar day (remaining work spread evenly over each activity's remaining working time) */
function demandByDay(
  p: Project,
  calMap: Map<string, Calendar>,
  defCal: Calendar,
  resMap: Map<string, Resource>,
  levelable: (r: Resource | undefined) => boolean,
): Map<number, Map<string, { total: number; users: { a: Activity; units: number }[] }>> {
  const out = new Map<number, Map<string, { total: number; users: { a: Activity; units: number }[] }>>();
  const acts = new Map(p.activities.map((a) => [a.id, a]));
  for (const x of p.assignments) {
    const a = acts.get(x.activityId);
    if (!a || a.status === 'Completed' || isMs(a) || a.type === 'LevelOfEffort' || a.type === 'WBSSummary') continue;
    if (!levelable(resMap.get(x.resourceId)) || x.remainingUnits <= 0) continue;
    const s = a.remainingEarlyStart || a.start;
    const f = a.earlyFinish || a.finish;
    if (!s || !f) continue;
    const c = calMap.get(a.calendarId) || defCal;
    const S = toMin(s);
    const Fn = toMin(f);
    const tot = workBetween(c, S, Fn);
    if (tot <= 0) continue;
    for (let d = Math.floor(S / DAY) * DAY; d < Fn; d += DAY) {
      if (!intervalsFor(c, d).length) continue;
      const w = workBetween(c, Math.max(S, d), Math.min(Fn, d + DAY));
      if (w <= 0) continue;
      const units = (x.remainingUnits * w) / tot;
      if (!out.has(d)) out.set(d, new Map());
      const m = out.get(d)!;
      if (!m.has(x.resourceId)) m.set(x.resourceId, { total: 0, users: [] });
      const e = m.get(x.resourceId)!;
      e.total += units;
      const prev = e.users.find((u) => u.a.id === a.id);
      if (prev) prev.units += units;
      else e.users.push({ a, units });
    }
  }
  return out;
}

