import { fromMin, snapFinish, toMin, workBetween } from './calendar';
import { activityCosts, percentComplete } from './evm';
import type { Activity, Assignment, Calendar, PeriodRecord, Project } from './types';

const isMs = (a: Activity) => a.type === 'StartMilestone' || a.type === 'FinishMilestone';
const calFor = (p: Project, cals: Calendar[], id: string) => cals.find((c) => c.id === id) || cals.find((c) => c.id === p.defaultCalendarId) || cals[0];

/**
 * P6 "Update Progress": status every activity that was planned to happen before the new data
 * date exactly as scheduled. Actual start = scheduled start; activities scheduled to finish by the
 * new data date get an actual finish; others get remaining duration = scheduled work left after the
 * new data date. Resource actual units are set in proportion. Run Schedule (F9) afterwards.
 */
export function updateProgress(input: Project, newDataDate: string, calendars: Calendar[]): { project: Project; updated: string[] } {
  const p: Project = structuredClone(input);
  const nd = toMin(newDataDate);
  const updated: string[] = [];
  for (const a of p.activities) {
    if (a.type === 'WBSSummary' || a.status === 'Completed') continue;
    const c = calFor(p, calendars, a.calendarId);
    const start = a.status === 'InProgress' ? a.remainingEarlyStart : a.start;
    const finish = a.finish;
    if (!start || !finish || toMin(start) >= nd) continue;
    const s = toMin(start);
    const f = toMin(finish);
    if (a.status === 'NotStarted') a.actualStart = start;
    const total = a.remainingDuration * 60;
    if (f <= nd || isMs(a)) {
      a.actualFinish = isMs(a) && a.type === 'StartMilestone' ? a.actualStart : finish;
      a.remainingDuration = 0;
      a.status = 'Completed';
      a.physicalPercent = 100;
    } else {
      const left = workBetween(c, nd, f);
      a.remainingDuration = Math.max(0, left / 60);
      a.status = 'InProgress';
      if (a.originalDuration) a.physicalPercent = Math.round(((a.originalDuration - a.remainingDuration) / a.originalDuration) * 1000) / 10;
    }
    // resource units: move the elapsed share of remaining units into actuals
    const done = total > 0 ? Math.min(1, workBetween(c, s, Math.min(f, nd)) / total) : 1;
    for (const x of p.assignments.filter((y) => y.activityId === a.id)) {
      const moved = x.remainingUnits * (a.status === 'Completed' ? 1 : done);
      x.actualUnits = round(x.actualUnits + moved);
      x.remainingUnits = round(Math.max(0, x.remainingUnits - moved));
    }
    for (const e of (p.expenses || []).filter((y) => y.activityId === a.id)) {
      const moved = e.remainingCost * (a.status === 'Completed' ? 1 : done);
      e.actualCost = round(e.actualCost + moved);
      e.remainingCost = round(Math.max(0, e.remainingCost - moved));
    }
    updated.push(a.id);
  }
  p.dataDate = newDataDate;
  return { project: p, updated };
}
const round = (x: number) => Math.round(x * 1000) / 1000;

/** Activities in the "progress spotlight": should progress between the data date and the next period */
export function spotlightIds(p: Project, until: string): Set<string> {
  const dd = toMin(p.dataDate);
  const u = toMin(until);
  return new Set(
    p.activities
      .filter((a) => a.status !== 'Completed' && a.type !== 'WBSSummary')
      .filter((a) => (a.start && toMin(a.start) < u) || a.status === 'InProgress' || (a.finish && toMin(a.finish) <= u && toMin(a.finish) >= dd))
      .map((a) => a.id),
  );
}

/** P6 "Store Period Performance": capture cumulative actuals at the current data date */
export function storePeriodPerformance(input: Project, name: string, id: string): Project {
  const p: Project = structuredClone(input);
  const rec: PeriodRecord = { id, name, periodEnd: p.dataDate, createdAt: new Date().toISOString(), activities: {} };
  for (const a of p.activities) {
    if (a.type === 'WBSSummary') continue;
    const k = activityCosts(p, a.id);
    const pct = percentComplete(a, p);
    rec.activities[a.id] = { actualCost: k.actual, actualUnits: k.actualUnits, earnedValue: (k.budget * pct) / 100, percentComplete: pct };
  }
  p.periods = [...(p.periods || []).filter((x) => x.periodEnd !== p.dataDate), rec].sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));
  return p;
}

/** Per-period (not cumulative) actuals for each stored period */
export function periodSummary(p: Project) {
  const periods = [...(p.periods || [])].sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));
  let prev: PeriodRecord | null = null;
  return periods.map((rec) => {
    let cost = 0,
      units = 0,
      ev = 0,
      cumCost = 0,
      cumEv = 0;
    for (const [id, v] of Object.entries(rec.activities)) {
      const b = prev?.activities[id];
      cost += v.actualCost - (b?.actualCost ?? 0);
      units += v.actualUnits - (b?.actualUnits ?? 0);
      ev += v.earnedValue - (b?.earnedValue ?? 0);
      cumCost += v.actualCost;
      cumEv += v.earnedValue;
    }
    prev = rec;
    return { id: rec.id, name: rec.name, periodEnd: rec.periodEnd, periodActualCost: cost, periodActualUnits: units, periodEarnedValue: ev, cumActualCost: cumCost, cumEarnedValue: cumEv };
  });
}

/**
 * P6 duration types. Call after the user changes remaining duration (hours) of an activity.
 *  - Fixed Duration & Units / Fixed Units: units stay, units-per-time change (assignments unchanged)
 *  - Fixed Duration & Units/Time / Fixed Units/Time: units-per-time stay, so remaining units scale
 */
export function onDurationChanged(p: Project, activityId: string, oldRemH: number, newRemH: number): Assignment[] {
  const a = p.activities.find((x) => x.id === activityId);
  if (!a || oldRemH <= 0) return p.assignments;
  const dt = a.durationType || 'FixedDurationUnits';
  if (dt !== 'FixedDurationUnitsTime' && dt !== 'FixedUnitsTime') return p.assignments;
  const k = newRemH / oldRemH;
  return p.assignments.map((x) => {
    if (x.activityId !== activityId) return x;
    const rem = round(x.remainingUnits * k);
    return { ...x, remainingUnits: rem, budgetedUnits: a.status === 'NotStarted' ? rem : x.budgetedUnits };
  });
}

/**
 * Units changed on an assignment. For Fixed Units / Fixed Units/Time the duration is driven by the
 * work: Remaining Duration = Remaining Units / (units per hour), keeping the original units/time.
 * Returns the new remaining duration in hours, or null when the duration type keeps duration fixed.
 */
export function onUnitsChanged(p: Project, activityId: string, oldRemUnits: number, newRemUnits: number): number | null {
  const a = p.activities.find((x) => x.id === activityId);
  if (!a || oldRemUnits <= 0) return null;
  const dt = a.durationType || 'FixedDurationUnits';
  if (dt !== 'FixedUnitsTime' && a.type !== 'ResourceDependent') return null;
  return round(a.remainingDuration * (newRemUnits / oldRemUnits));
}

/** Snap a date to the end of the previous work period on the activity calendar (helper for UI) */
export function finishOn(cal: Calendar, iso: string) {
  return fromMin(snapFinish(cal, toMin(iso)));
}
