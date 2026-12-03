import { toMin, workBetween } from './calendar';
import type { Baseline, Calendar, Project } from './types';

export interface CheckResult {
  id: string;
  name: string;
  description: string;
  count: number;
  total: number;
  value: number; // percentage or index
  threshold: string;
  pass: boolean | null;
  activityIds: string[];
}

/**
 * DCMA 14-Point Assessment (as commonly implemented in schedule-quality tools).
 * Counts exclude completed activities, LOE and WBS summaries, per the DCMA guideline.
 */
export function dcmaCheck(p: Project, calendars: Calendar[], baseline: Baseline | null): CheckResult[] {
  const calMap = new Map(calendars.map((c) => [c.id, c]));
  const def = calMap.get(p.defaultCalendarId) || calendars[0];
  const dd = toMin(p.dataDate);
  const all = p.activities.filter((a) => a.type !== 'WBSSummary' && a.type !== 'LevelOfEffort');
  const inc = all.filter((a) => a.status !== 'Completed');
  const n = inc.length || 1;
  const incIds = new Set(inc.map((a) => a.id));
  const rels = p.relationships.filter((r) => incIds.has(r.succId) || incIds.has(r.predId));
  const nr = rels.length || 1;
  const hpd = (id: string) => (calMap.get(id) || def).hoursPerDay || 8;
  const pct = (c: number, t: number) => (c / t) * 100;
  const res: CheckResult[] = [];
  const push = (r: Omit<CheckResult, 'value'> & { value?: number }) =>
    res.push({ ...r, value: r.value ?? pct(r.count, r.total || 1) });

  const missingLogic = inc.filter(
    (a) => !p.relationships.some((r) => r.succId === a.id) || !p.relationships.some((r) => r.predId === a.id),
  );
  push({ id: '1', name: 'Logic', description: 'Incomplete activities missing a predecessor or successor', count: missingLogic.length, total: n, threshold: '≤ 5%', pass: pct(missingLogic.length, n) <= 5, activityIds: missingLogic.map((a) => a.id) });

  const leads = rels.filter((r) => r.lag < 0);
  push({ id: '2', name: 'Leads', description: 'Relationships with negative lag', count: leads.length, total: nr, threshold: '0', pass: leads.length === 0, activityIds: leads.map((r) => r.succId) });

  const lags = rels.filter((r) => r.lag > 0);
  push({ id: '3', name: 'Lags', description: 'Relationships with positive lag', count: lags.length, total: nr, threshold: '≤ 5%', pass: pct(lags.length, nr) <= 5, activityIds: lags.map((r) => r.succId) });

  const nonFS = rels.filter((r) => r.type !== 'FS');
  push({ id: '4', name: 'Relationship types', description: 'Relationships that are not Finish-to-Start', count: nonFS.length, total: nr, threshold: 'FS ≥ 90%', pass: pct(nr - nonFS.length, nr) >= 90, activityIds: nonFS.map((r) => r.succId) });

  const hard = inc.filter((a) =>
    ['StartOnOrBefore', 'FinishOnOrBefore', 'StartOn', 'FinishOn', 'MandatoryStart', 'MandatoryFinish'].includes(a.constraint),
  );
  push({ id: '5', name: 'Hard constraints', description: 'Activities with hard (late-date / mandatory) constraints', count: hard.length, total: n, threshold: '≤ 5%', pass: pct(hard.length, n) <= 5, activityIds: hard.map((a) => a.id) });

  const highFloat = inc.filter((a) => (a.totalFloat ?? 0) / hpd(a.calendarId) > 44);
  push({ id: '6', name: 'High float', description: 'Total float greater than 44 working days', count: highFloat.length, total: n, threshold: '≤ 5%', pass: pct(highFloat.length, n) <= 5, activityIds: highFloat.map((a) => a.id) });

  const neg = inc.filter((a) => (a.totalFloat ?? 0) < 0);
  push({ id: '7', name: 'Negative float', description: 'Total float less than zero', count: neg.length, total: n, threshold: '0', pass: neg.length === 0, activityIds: neg.map((a) => a.id) });

  const highDur = inc.filter((a) => a.type !== 'StartMilestone' && a.type !== 'FinishMilestone' && a.originalDuration / hpd(a.calendarId) > 44);
  push({ id: '8', name: 'High duration', description: 'Original duration greater than 44 working days', count: highDur.length, total: n, threshold: '≤ 5%', pass: pct(highDur.length, n) <= 5, activityIds: highDur.map((a) => a.id) });

  const invalid = all.filter(
    (a) =>
      (a.actualStart && toMin(a.actualStart) > dd) ||
      (a.actualFinish && toMin(a.actualFinish) > dd) ||
      (a.status !== 'Completed' && a.earlyFinish && toMin(a.earlyFinish) < dd) ||
      (a.status === 'NotStarted' && a.earlyStart && toMin(a.earlyStart) < dd),
  );
  push({ id: '9', name: 'Invalid dates', description: 'Actuals after data date or forecasts before data date', count: invalid.length, total: all.length || 1, threshold: '0', pass: invalid.length === 0, activityIds: invalid.map((a) => a.id) });

  const noRes = inc.filter((a) => a.type !== 'StartMilestone' && a.type !== 'FinishMilestone' && !p.assignments.some((x) => x.activityId === a.id));
  push({ id: '10', name: 'Resources', description: 'Activities with duration but no resources / cost', count: noRes.length, total: n, threshold: 'Info', pass: null, activityIds: noRes.map((a) => a.id) });

  if (baseline) {
    const blMap = new Map(baseline.activities.map((b) => [b.id, b]));
    const due = all.filter((a) => {
      const b = blMap.get(a.id);
      return b?.finish && toMin(b.finish) <= dd;
    });
    const missed = due.filter((a) => {
      const b = blMap.get(a.id)!;
      return !a.actualFinish || toMin(a.actualFinish) > toMin(b.finish!);
    });
    push({ id: '11', name: 'Missed tasks', description: 'Baseline-due activities not finished on/before baseline finish', count: missed.length, total: due.length || 1, threshold: '≤ 5%', pass: due.length ? pct(missed.length, due.length) <= 5 : true, activityIds: missed.map((a) => a.id) });
  } else {
    push({ id: '11', name: 'Missed tasks', description: 'Requires an assigned baseline', count: 0, total: 0, threshold: '≤ 5%', pass: null, activityIds: [] });
  }

  // 12 Critical path test: is there a continuous driving path to project finish?
  const lp = inc.filter((a) => a.longestPath);
  const start = lp.filter((a) => !p.relationships.some((r) => r.succId === a.id && r.driving && lp.some((x) => x.id === r.predId)));
  push({ id: '12', name: 'Critical path test', description: 'Longest path is continuous (single driving chain start)', count: start.length, total: 1, threshold: 'Continuous path', value: start.length, pass: lp.length > 0 && start.length <= 1, activityIds: start.map((a) => a.id) });

  // 13 CPLI = (CP length + total float of project end) / CP length
  const finishAct = inc.reduce<typeof inc[number] | null>((m, a) => (a.earlyFinish && (!m || toMin(a.earlyFinish) > toMin(m.earlyFinish!)) ? a : m), null);
  let cpli = 1;
  if (finishAct?.earlyFinish) {
    const c = calMap.get(finishAct.calendarId) || def;
    const cpLen = workBetween(c, dd, toMin(finishAct.earlyFinish)) / 60;
    const tf = finishAct.totalFloat ?? 0;
    cpli = cpLen > 0 ? (cpLen + tf) / cpLen : 1;
  }
  push({ id: '13', name: 'CPLI', description: 'Critical Path Length Index', count: 0, total: 0, value: cpli, threshold: '≥ 0.95', pass: cpli >= 0.95, activityIds: [] });

  if (baseline) {
    const blMap = new Map(baseline.activities.map((b) => [b.id, b]));
    const due = all.filter((a) => blMap.get(a.id)?.finish && toMin(blMap.get(a.id)!.finish!) <= dd).length;
    const done = all.filter((a) => a.status === 'Completed').length;
    const bei = due ? done / due : 1;
    push({ id: '14', name: 'BEI', description: 'Baseline Execution Index (completed / baseline-due)', count: done, total: due, value: bei, threshold: '≥ 0.95', pass: bei >= 0.95, activityIds: [] });
  } else {
    push({ id: '14', name: 'BEI', description: 'Requires an assigned baseline', count: 0, total: 0, value: 0, threshold: '≥ 0.95', pass: null, activityIds: [] });
  }
  return res;
}
