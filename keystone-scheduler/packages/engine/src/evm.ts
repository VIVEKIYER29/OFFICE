import { DAY, fromMin, toMin, workBetween } from './calendar';
import { BUILTIN_CURVES, type Activity, type Assignment, type Baseline, type BaselineActivity, type Calendar, type Project, type Resource, type ResourceCurve } from './types';

export const assignmentBudgetCost = (x: Assignment) => x.budgetedUnits * x.pricePerUnit;
export const assignmentActualCost = (x: Assignment) => x.actualUnits * x.pricePerUnit;
export const assignmentRemainingCost = (x: Assignment) => x.remainingUnits * x.pricePerUnit;

/** Activity costs = resource assignment costs + expenses (P6 "Total Cost" fields) */
export function activityCosts(p: Project, activityId: string) {
  const asg = p.assignments.filter((x) => x.activityId === activityId);
  const sum = (f: (x: Assignment) => number) => asg.reduce((s, x) => s + f(x), 0);
  const ex = (p.expenses || []).filter((x) => x.activityId === activityId);
  const exBudget = ex.reduce((s, x) => s + (x.budgetCost || 0), 0);
  const exActual = ex.reduce((s, x) => s + (x.actualCost || 0), 0);
  const exRemaining = ex.reduce((s, x) => s + (x.remainingCost || 0), 0);
  const budget = sum(assignmentBudgetCost) + exBudget;
  const actual = sum(assignmentActualCost) + exActual;
  const remaining = sum(assignmentRemainingCost) + exRemaining;
  return {
    budget,
    actual,
    remaining,
    atCompletion: actual + remaining,
    expenseBudget: exBudget,
    expenseActual: exActual,
    expenseRemaining: exRemaining,
    budgetUnits: asg.reduce((s, x) => s + x.budgetedUnits, 0),
    actualUnits: asg.reduce((s, x) => s + x.actualUnits, 0),
    remainingUnits: asg.reduce((s, x) => s + x.remainingUnits, 0),
  };
}

/** Weighted % complete of activity steps (P6), or null when the activity has no steps */
export function stepsPercent(a: Activity): number | null {
  const st = a.steps || [];
  if (!st.length) return null;
  const w = st.reduce((s, x) => s + (x.weight || 0), 0);
  if (w <= 0) return clamp(st.reduce((s, x) => s + (x.percentComplete || 0), 0) / st.length);
  return clamp(st.reduce((s, x) => s + (x.weight || 0) * (x.percentComplete || 0), 0) / w);
}

/** P6 physical % complete: from steps when "activity % complete based on steps" is on */
export function physicalPercentOf(a: Activity, p?: Project): number {
  const fromSteps = p?.scheduleOptions?.percentFromSteps !== false ? stepsPercent(a) : null;
  return fromSteps ?? clamp(a.physicalPercent ?? 0);
}

/** Activity % complete per its percent-complete type (P6 "Activity % Complete"). 0..100 */
export function percentComplete(a: Activity, p?: Project): number {
  if (a.status === 'Completed') return 100;
  if (a.status === 'NotStarted' && a.percentCompleteType !== 'Physical') return 0;
  if (a.percentCompleteType === 'Physical') return physicalPercentOf(a, p);
  if (a.percentCompleteType === 'Units' && p) {
    const asg = p.assignments.filter((x) => x.activityId === a.id);
    const act = asg.reduce((s, x) => s + x.actualUnits, 0);
    const atc = asg.reduce((s, x) => s + x.actualUnits + x.remainingUnits, 0);
    return atc > 0 ? clamp((act / atc) * 100) : 0;
  }
  // Duration % = (OD - RD) / OD
  if (!a.originalDuration) return a.status === 'InProgress' ? 0 : 0;
  return clamp(((a.originalDuration - a.remainingDuration) / a.originalDuration) * 100);
}
const clamp = (x: number) => Math.max(0, Math.min(100, x));

// --------------------------- Spreads ---------------------------
export type Interval = 'Day' | 'Week' | 'Month' | 'Quarter' | 'Year';
export interface Bucket {
  start: string;
  end: string;
  s: number;
  e: number;
}

export function buckets(from: number, to: number, interval: Interval): Bucket[] {
  const out: Bucket[] = [];
  let s = Math.floor(from / DAY) * DAY;
  if (interval === 'Week') {
    const wd = new Date(s * 60000).getUTCDay(); // align to Monday
    s -= ((wd + 6) % 7) * DAY;
  }
  if (interval === 'Month' || interval === 'Quarter' || interval === 'Year') {
    const d = new Date(s * 60000);
    const m = interval === 'Month' ? d.getUTCMonth() : interval === 'Quarter' ? d.getUTCMonth() - (d.getUTCMonth() % 3) : 0;
    s = Date.UTC(d.getUTCFullYear(), m, 1) / 60000;
  }
  let guard = 0;
  while (s < to && guard++ < 5000) {
    let e: number;
    if (interval === 'Day') e = s + DAY;
    else if (interval === 'Week') e = s + 7 * DAY;
    else {
      const d = new Date(s * 60000);
      const step = interval === 'Year' ? 12 : interval === 'Quarter' ? 3 : 1;
      e = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + step, 1) / 60000;
    }
    out.push({ s, e, start: fromMin(s), end: fromMin(e) });
    s = e;
  }
  return out;
}

/** Distribute `amount` linearly over working time between start and finish into buckets (adds into `into`). */
export function spread(cal: Calendar, start: number, finish: number, amount: number, bks: Bucket[], into: number[], curve?: number[] | null) {
  if (!amount) return;
  const total = workBetween(cal, start, finish);
  if (total <= 0) {
    const i = bks.findIndex((b) => start >= b.s && start < b.e);
    if (i >= 0) into[i] += amount;
    return;
  }
  bks.forEach((b, i) => {
    const s = Math.max(b.s, start);
    const e = Math.min(b.e, finish);
    if (e <= s) return;
    if (!curve) into[i] += (amount * workBetween(cal, s, e)) / total;
    else into[i] += amount * (curveCumulative(curve, workBetween(cal, start, e) / total) - curveCumulative(curve, workBetween(cal, start, s) / total));
  });
}

// --------------------------------------------------------------------------------------------
// Resource curves
// --------------------------------------------------------------------------------------------
/** share of the total (0..1) reached at fraction x (0..1) of the duration, for a 21-point density curve */
export function curveCumulative(values: number[] | null | undefined, x: number): number {
  if (!values || values.length < 2) return Math.max(0, Math.min(1, x));
  const n = values.length - 1;
  const seg = (i: number) => (Math.max(0, values[i]) + Math.max(0, values[i + 1])) / 2 / n; // trapezoid area of segment i
  let total = 0;
  for (let i = 0; i < n; i++) total += seg(i);
  if (total <= 0) return Math.max(0, Math.min(1, x));
  const xx = Math.max(0, Math.min(1, x)) * n;
  let acc = 0;
  const k = Math.min(n - 1, Math.floor(xx));
  for (let i = 0; i < k; i++) acc += seg(i);
  // partial segment (linear density between the two points)
  const t = xx - k;
  const v0 = Math.max(0, values[k]);
  const v1 = Math.max(0, values[k + 1]);
  acc += ((v0 + (v0 + (v1 - v0) * t)) / 2) * t * (1 / n);
  return Math.max(0, Math.min(1, acc / total));
}


// --------------------------- Baselines ---------------------------
export function makeBaseline(p: Project, id: string, name: string): Baseline {
  return {
    id,
    projectId: p.id,
    name,
    createdAt: new Date().toISOString(),
    dataDate: p.dataDate,
    activities: p.activities.map(
      (a): BaselineActivity => ({
        id: a.id,
        code: a.code,
        start: a.start ?? a.earlyStart ?? null,
        finish: a.finish ?? a.earlyFinish ?? null,
        originalDuration: a.originalDuration,
        remainingDuration: a.remainingDuration,
        budgetCost: activityCosts(p, a.id).budget,
        calendarId: a.calendarId,
        totalFloat: a.totalFloat ?? null,
      }),
    ),
    snapshot: structuredClone({ ...p, layouts: undefined, periods: undefined }),
    scheduledFinish: p.scheduledFinish ?? null,
  };
}

/** Planned value of a baseline activity at time t: budget spread linearly over its working time */
export function plannedValueAt(b: BaselineActivity | undefined, t: number, cal: Calendar): number {
  if (!b || !b.start || !b.finish || !b.budgetCost) return 0;
  const s = toMin(b.start);
  const f = toMin(b.finish);
  if (t <= s) return 0;
  if (t >= f) return b.budgetCost;
  const tot = workBetween(cal, s, f);
  return tot > 0 ? (b.budgetCost * workBetween(cal, s, t)) / tot : b.budgetCost;
}

// --------------------------- Earned Value ---------------------------
export interface EvmRow {
  id: string;
  code: string;
  name: string;
  bac: number;
  pv: number;
  ev: number;
  ac: number;
  etc: number;
  eac: number;
  sv: number;
  cv: number;
  spi: number | null;
  cpi: number | null;
  pct: number;
  blStart: string | null;
  blFinish: string | null;
  varFinishDays: number | null;
}

export interface EvmResult {
  dataDate: string;
  baselineName: string;
  totals: Omit<EvmRow, 'id' | 'code' | 'name' | 'blStart' | 'blFinish' | 'varFinishDays'> & {
    tcpi: number | null;
    vac: number;
    eacCpi: number | null;
    bei: number | null;
    plannedComplete: number;
    actualComplete: number;
  };
  rows: EvmRow[];
  curve: { start: string; pvCum: number; forecastCum: number; acCum: number | null; evCum: number | null }[];
}

export function earnedValue(p: Project, baseline: Baseline | null, calendars: Calendar[], interval: Interval = 'Month'): EvmResult {
  const calMap = new Map(calendars.map((c) => [c.id, c]));
  const def = calMap.get(p.defaultCalendarId) || calendars[0];
  const calOf = (id: string) => calMap.get(id) || def;
  const bl: Baseline = baseline ?? makeBaseline(p, '__current', 'Current project (no baseline assigned)');
  const blMap = new Map(bl.activities.map((x) => [x.id, x]));
  const dd = toMin(p.dataDate);

  const pvAt = (b: BaselineActivity | undefined, t: number) => (b ? plannedValueAt(b, t, calOf(b.calendarId)) : 0);

  const rows: EvmRow[] = [];
  let blFinishedByDD = 0;
  let actuallyFinished = 0;
  for (const a of p.activities) {
    if (a.type === 'WBSSummary') continue;
    const b = blMap.get(a.id);
    const costs = activityCosts(p, a.id);
    const bac = b ? b.budgetCost : costs.budget;
    const pct = percentComplete(a, p);
    const ev = (bac * pct) / 100;
    const pv = pvAt(b, dd);
    const ac = costs.actual;
    const etc = costs.remaining;
    const eac = ac + etc;
    if (b?.finish && toMin(b.finish) <= dd) {
      blFinishedByDD++;
      if (a.status === 'Completed') actuallyFinished++;
    }
    const c = calOf(a.calendarId);
    const varFin = b?.finish && a.finish ? workBetween(c, toMin(a.finish), toMin(b.finish)) / 60 / (c.hoursPerDay || 8) : null;
    rows.push({
      id: a.id,
      code: a.code,
      name: a.name,
      bac,
      pv,
      ev,
      ac,
      etc,
      eac,
      sv: ev - pv,
      cv: ev - ac,
      spi: pv ? ev / pv : null,
      cpi: ac ? ev / ac : null,
      pct,
      blStart: b?.start ?? null,
      blFinish: b?.finish ?? null,
      varFinishDays: varFin,
    });
  }
  const sum = (k: keyof EvmRow) => rows.reduce((s, r) => s + (r[k] as number), 0);
  const BAC = sum('bac');
  const PV = sum('pv');
  const EV = sum('ev');
  const AC = sum('ac');
  const ETC = sum('etc');
  const EAC = AC + ETC;
  const CPI = AC ? EV / AC : null;

  // ---- S-curve ----
  const dates: number[] = [dd];
  for (const b of bl.activities) {
    if (b.start) dates.push(toMin(b.start));
    if (b.finish) dates.push(toMin(b.finish));
  }
  for (const a of p.activities) {
    if (a.start) dates.push(toMin(a.start));
    if (a.finish) dates.push(toMin(a.finish));
  }
  const from = Math.min(...dates);
  const to = Math.max(...dates) + DAY;
  const bks = buckets(from, to, interval);
  const pvB = new Array(bks.length).fill(0);
  const fcB = new Array(bks.length).fill(0);
  for (const b of bl.activities) if (b.start && b.finish) spread(calOf(b.calendarId), toMin(b.start), toMin(b.finish), b.budgetCost, bks, pvB);
  for (const a of p.activities) {
    if (a.type === 'WBSSummary') continue;
    const c = calOf(a.calendarId);
    const costs = activityCosts(p, a.id);
    if (a.actualStart) {
      const af = a.actualFinish ? toMin(a.actualFinish) : dd;
      spread(c, toMin(a.actualStart), Math.max(af, toMin(a.actualStart)), costs.actual, bks, fcB);
    }
    if (a.status !== 'Completed' && a.earlyStart && a.earlyFinish)
      spread(c, toMin(a.earlyStart), toMin(a.earlyFinish), costs.remaining, bks, fcB);
  }
  let pc = 0;
  let fc = 0;
  const curve = bks.map((b, i) => {
    pc += pvB[i];
    fc += fcB[i];
    return {
      start: b.start,
      pvCum: pc,
      forecastCum: fc,
      acCum: null as number | null,
      evCum: null as number | null,
    };
  });
  // Place AC/EV at the data date bucket
  const ddIdx = bks.findIndex((b) => dd >= b.s && dd < b.e);
  if (ddIdx >= 0) {
    curve[ddIdx].acCum = AC;
    curve[ddIdx].evCum = EV;
  }

  return {
    dataDate: p.dataDate,
    baselineName: bl.name,
    totals: {
      bac: BAC,
      pv: PV,
      ev: EV,
      ac: AC,
      etc: ETC,
      eac: EAC,
      sv: EV - PV,
      cv: EV - AC,
      spi: PV ? EV / PV : null,
      cpi: CPI,
      pct: BAC ? (EV / BAC) * 100 : 0,
      tcpi: BAC - AC ? (BAC - EV) / (BAC - AC) : null,
      vac: BAC - EAC,
      eacCpi: CPI ? BAC / CPI : null,
      bei: blFinishedByDD ? actuallyFinished / blFinishedByDD : null,
      plannedComplete: BAC ? (PV / BAC) * 100 : 0,
      actualComplete: BAC ? (EV / BAC) * 100 : 0,
    },
    rows,
    curve,
  };
}

// --------------------------- Resource histogram ---------------------------
export interface HistogramResult {
  resource: Resource;
  buckets: { start: string; actual: number; remaining: number; budgeted: number; limit: number }[];
}

export function resourceHistogram(
  p: Project,
  res: Resource,
  calendars: Calendar[],
  interval: Interval = 'Week',
  curves: ResourceCurve[] = [],
): HistogramResult {
  const curveOf = (x: Assignment) => (x.curveId ? [...BUILTIN_CURVES, ...curves].find((c) => c.id === x.curveId)?.values ?? null : null);
  const calMap = new Map(calendars.map((c) => [c.id, c]));
  const def = calMap.get(p.defaultCalendarId) || calendars[0];
  const dd = toMin(p.dataDate);
  const asg = p.assignments.filter((x) => x.resourceId === res.id);
  const acts = new Map(p.activities.map((a) => [a.id, a]));
  const dates: number[] = [dd];
  for (const x of asg) {
    const a = acts.get(x.activityId);
    if (a?.start) dates.push(toMin(a.start));
    if (a?.finish) dates.push(toMin(a.finish));
  }
  const bks = buckets(Math.min(...dates), Math.max(...dates) + DAY, interval);
  const act = new Array(bks.length).fill(0);
  const rem = new Array(bks.length).fill(0);
  const bud = new Array(bks.length).fill(0);
  for (const x of asg) {
    const a = acts.get(x.activityId);
    if (!a || !a.start || !a.finish) continue;
    const c = calMap.get(a.calendarId) || def;
    const cv = curveOf(x);
    if (a.actualStart) spread(c, toMin(a.actualStart), a.actualFinish ? toMin(a.actualFinish) : dd, x.actualUnits, bks, act, cv);
    if (a.status !== 'Completed' && a.earlyStart && a.earlyFinish) spread(c, toMin(a.earlyStart), toMin(a.earlyFinish), x.remainingUnits, bks, rem, cv);
    spread(c, toMin(a.start), toMin(a.finish), x.budgetedUnits, bks, bud, cv);
  }
  const rc = (res.calendarId && calMap.get(res.calendarId)) || def;
  return {
    resource: res,
    buckets: bks.map((b, i) => ({
      start: b.start,
      actual: act[i],
      remaining: rem[i],
      budgeted: bud[i],
      limit: res.type === 'Material' ? 0 : (res.maxUnitsPerHour || 0) * (workBetween(rc, b.s, b.e) / 60),
    })),
  };
}
