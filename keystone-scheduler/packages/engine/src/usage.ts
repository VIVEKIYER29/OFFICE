/**
 * P6 Activity Usage Spreadsheet: time-phased costs, units, earned value and financial period
 * values per activity, by time interval or cumulative.
 */
import { fromMin, toMin } from './calendar';
import { buckets, spread, type Bucket, type Interval } from './evm';
import { percentComplete } from './evm';
import { BUILTIN_CURVES, type Activity, type Assignment, type Baseline, type Calendar, type Project, type Resource, type ResourceCurve } from './types';

export type UsageGroup = 'Costs' | 'Earned Value' | 'Financial Period Value' | 'Units';
export interface UsageField {
  /** 'ti:<id>' (time interval) or 'cum:<id>' (cumulative) */
  key: string;
  id: string;
  label: string;
  group: UsageGroup;
  kind: 'cost' | 'units';
  cumulative: boolean;
}

const COST_CATS = ['Expense', 'Labor', 'Material', 'Nonlabor', 'Total'] as const;
const UNIT_CATS = ['Labor', 'Nonlabor'] as const;
const MEASURES = ['Actual', 'At Completion', 'BL Project Actual', 'BL Project', 'BL1 Actual', 'BL1', 'Budgeted', 'Remaining', 'Remaining Late'] as const;
type Cat = (typeof COST_CATS)[number];
type Measure = (typeof MEASURES)[number];

/** P6 Fields dialog catalogue (Time Interval and Cumulative, each grouped Costs / Earned Value / Financial Period Value / Units) */
export const USAGE_FIELDS: UsageField[] = (() => {
  const base: Omit<UsageField, 'key' | 'cumulative'>[] = [];
  for (const m of MEASURES) for (const c of COST_CATS) base.push({ id: `${m}|${c}|cost`, label: `${m} ${c} Cost`, group: 'Costs', kind: 'cost' });
  for (const [id, label, kind] of [
    ['ev:ac', 'Actual Cost', 'cost'],
    ['ev:ev', 'Earned Value Cost', 'cost'],
    ['ev:evu', 'Earned Value Labor Units', 'units'],
    ['ev:eacu', 'Estimate At Completion - Labor Units', 'units'],
    ['ev:eac', 'Estimate At Completion Cost', 'cost'],
    ['ev:etc', 'Estimate To Complete', 'cost'],
    ['ev:etcu', 'Estimate To Complete Labor Units', 'units'],
    ['ev:pv', 'Planned Value Cost', 'cost'],
    ['ev:pvu', 'Planned Value Labor Units', 'units'],
  ] as const)
    base.push({ id, label, group: 'Earned Value', kind });
  for (const [id, label, kind] of [
    ['fp:ac', 'Past Period Actual Total Cost', 'cost'],
    ['fp:au', 'Past Period Actual Units', 'units'],
    ['fp:ev', 'Past Period Earned Value Cost', 'cost'],
  ] as const)
    base.push({ id, label, group: 'Financial Period Value', kind });
  for (const m of MEASURES) for (const c of UNIT_CATS) base.push({ id: `${m}|${c}|units`, label: `${m} ${c === 'Nonlabor' && m === 'Remaining Late' ? 'NonLabor' : c} Units`, group: 'Units', kind: 'units' });
  const sorted = base.sort((a, b) => a.label.localeCompare(b.label));
  return [
    ...sorted.map((f) => ({ ...f, key: `ti:${f.id}`, cumulative: false })),
    ...sorted.map((f) => ({ ...f, key: `cum:${f.id}`, label: `Cum ${f.label}`, cumulative: true })),
  ];
})();
export const USAGE_FIELD_MAP = new Map(USAGE_FIELDS.map((f) => [f.key, f]));
/** P6 default: Budgeted, Actual and Remaining Total Cost by time interval */
export const DEFAULT_USAGE_FIELDS = ['ti:Budgeted|Total|cost', 'ti:Actual|Total|cost', 'ti:Remaining|Total|cost'];
/** short row label shown in the spreadsheet (P6 shows e.g. "Budgeted Total") */
export function usageShortLabel(key: string): string {
  const f = USAGE_FIELD_MAP.get(key);
  if (!f) return key;
  return f.label.replace(/ Cost$/, '');
}

export interface UsageResult {
  buckets: Bucket[];
  /** activity id -> field key -> values per bucket */
  values: Map<string, Record<string, number[]>>;
}
export interface UsageOptions {
  from: string;
  to: string;
  interval: Interval;
  fields: string[];
  /** project baseline (BL Project) and primary baseline (BL1) */
  blProject?: Baseline | null;
  bl1?: Baseline | null;
  curves?: ResourceCurve[];
  /** only these activities (default all) */
  activityIds?: string[];
}

/**
 * Time-phased values for each activity. Actual units/costs spread over actual start → actual
 * finish (or the data date), remaining over the early (remaining) dates, remaining late over late
 * dates, budgeted over the planned dates; baselines use their snapshot. Resource curves apply.
 */
export function usageSpread(p: Project, calendars: Calendar[], resources: Resource[], o: UsageOptions): UsageResult {
  const bks = buckets(toMin(o.from), toMin(o.to), o.interval);
  const n = bks.length;
  const resType = new Map(resources.map((r) => [r.id, r.type]));
  const curveOf = (x: Assignment) => (x.curveId ? [...BUILTIN_CURVES, ...(o.curves || [])].find((c) => c.id === x.curveId)?.values ?? null : null);
  const calOf = (proj: Project, a: Activity) => calendars.find((c) => c.id === a.calendarId) || calendars.find((c) => c.id === proj.defaultCalendarId) || calendars[0];
  const dd = toMin(p.dataDate);
  const fields = o.fields.map((k) => USAGE_FIELD_MAP.get(k)).filter(Boolean) as UsageField[];
  const ids = o.activityIds ? new Set(o.activityIds) : null;
  const values = new Map<string, Record<string, number[]>>();
  const periods = [...(p.periods || [])].sort((a, b) => a.periodEnd.localeCompare(b.periodEnd));
  const bucketOf = (t: number) => bks.findIndex((b) => t >= b.s && t < b.e);

  /** series for one measure/category on a project (current or a baseline snapshot) */
  const series = (proj: Project, a: Activity, m: 'Actual' | 'Remaining' | 'Remaining Late' | 'Budgeted', cat: Cat, units: boolean, ddMin: number): number[] => {
    const out = new Array(n).fill(0);
    const cal = calOf(proj, a);
    const win = (): [number, number] | null => {
      if (m === 'Actual') return a.actualStart ? [toMin(a.actualStart), a.actualFinish ? toMin(a.actualFinish) : Math.max(toMin(a.actualStart), ddMin)] : null;
      if (m === 'Remaining') {
        if (a.status === 'Completed') return null;
        const s = a.earlyStart || a.start;
        const f = a.earlyFinish || a.finish;
        return s && f ? [Math.max(toMin(s), a.actualStart ? ddMin : toMin(s)), toMin(f)] : null;
      }
      if (m === 'Remaining Late') {
        if (a.status === 'Completed') return null;
        const s = a.lateStart || a.earlyStart || a.start;
        const f = a.lateFinish || a.earlyFinish || a.finish;
        return s && f ? [Math.max(toMin(s), a.actualStart ? ddMin : toMin(s)), toMin(f)] : null;
      }
      return a.start && a.finish ? [toMin(a.start), toMin(a.finish)] : null;
    };
    const w = win();
    if (!w || !cal) return out;
    const [s, f] = w[1] >= w[0] ? w : [w[0], w[0]];
    if (cat !== 'Expense') {
      for (const x of proj.assignments) {
        if (x.activityId !== a.id) continue;
        const t = resType.get(x.resourceId) ?? 'Labor';
        if (cat !== 'Total' && t !== cat) continue;
        if (units && t === 'Material') continue;
        const u = m === 'Actual' ? x.actualUnits : m === 'Budgeted' ? x.budgetedUnits : x.remainingUnits;
        spread(cal, s, f, units ? u : u * x.pricePerUnit, bks, out, curveOf(x));
      }
    }
    if (!units && (cat === 'Expense' || cat === 'Total')) {
      for (const e of proj.expenses || []) {
        if (e.activityId !== a.id) continue;
        const c = m === 'Actual' ? e.actualCost : m === 'Budgeted' ? e.budgetCost : e.remainingCost;
        spread(cal, s, f, c, bks, out);
      }
    }
    return out;
  };
  const add = (x: number[], y: number[]) => x.map((v, i) => v + y[i]);
  /** baseline series from the snapshot (or the baseline's own dates and total cost) */
  const blSeries = (bl: Baseline | null | undefined, a: Activity, actual: boolean, cat: Cat, units: boolean): number[] => {
    if (!bl) return new Array(n).fill(0);
    const snap = bl.snapshot;
    const sa = snap?.activities.find((x) => x.id === a.id);
    if (snap && sa) return series(snap, sa, actual ? 'Actual' : 'Budgeted', cat, units, toMin(bl.dataDate));
    const ba = bl.activities.find((x) => x.id === a.id);
    const out = new Array(n).fill(0);
    if (!ba || actual || units || (cat !== 'Total' && cat !== 'Labor') || !ba.start || !ba.finish) return out;
    if (cat === 'Total') spread(calOf(p, a), toMin(ba.start), toMin(ba.finish), ba.budgetCost, bks, out);
    return out;
  };
  const totalCost = (a: Activity, m: 'Actual' | 'Remaining' | 'Budgeted') => series(p, a, m, 'Total', false, dd);
  const laborUnits = (a: Activity, m: 'Actual' | 'Remaining' | 'Budgeted') => series(p, a, m, 'Labor', true, dd);
  /** earned value accrues over the work done so far (actual start → data date) */
  const evSeries = (a: Activity, units: boolean) => {
    const out = new Array(n).fill(0);
    if (!a.actualStart) return out;
    const cal = calOf(p, a);
    const budget = units
      ? p.assignments.filter((x) => x.activityId === a.id && (resType.get(x.resourceId) ?? 'Labor') === 'Labor').reduce((t, x) => t + x.budgetedUnits, 0)
      : p.assignments.filter((x) => x.activityId === a.id).reduce((t, x) => t + x.budgetedUnits * x.pricePerUnit, 0) + (p.expenses || []).filter((e) => e.activityId === a.id).reduce((t, e) => t + e.budgetCost, 0);
    const s = toMin(a.actualStart);
    const f = a.actualFinish ? toMin(a.actualFinish) : Math.max(s, dd);
    spread(cal, s, f, (budget * percentComplete(a, p)) / 100, bks, out);
    return out;
  };
  /** stored period performance (cumulative records) as per-period values in the bucket of each period end */
  const periodSeries = (a: Activity, k: 'actualCost' | 'actualUnits' | 'earnedValue') => {
    const out = new Array(n).fill(0);
    let prev = 0;
    for (const r of periods) {
      const v = r.activities[a.id]?.[k];
      if (v == null) continue;
      const i = bucketOf(toMin(r.periodEnd) - 1);
      if (i >= 0) out[i] += v - prev;
      prev = v;
    }
    return out;
  };

  for (const a of p.activities) {
    if (a.type === 'WBSSummary' || (ids && !ids.has(a.id))) continue;
    const rec: Record<string, number[]> = {};
    const cache = new Map<string, number[]>();
    for (const f of fields) {
      let v = cache.get(f.id);
      if (!v) {
        if (f.id.startsWith('ev:')) {
          const pv = (units: boolean) => (o.blProject ? blSeries(o.blProject, a, false, units ? 'Labor' : 'Total', units) : units ? laborUnits(a, 'Budgeted') : totalCost(a, 'Budgeted'));
          v =
            f.id === 'ev:ac' ? totalCost(a, 'Actual')
            : f.id === 'ev:ev' ? evSeries(a, false)
            : f.id === 'ev:evu' ? evSeries(a, true)
            : f.id === 'ev:etc' ? totalCost(a, 'Remaining')
            : f.id === 'ev:etcu' ? laborUnits(a, 'Remaining')
            : f.id === 'ev:eac' ? add(totalCost(a, 'Actual'), totalCost(a, 'Remaining'))
            : f.id === 'ev:eacu' ? add(laborUnits(a, 'Actual'), laborUnits(a, 'Remaining'))
            : f.id === 'ev:pv' ? pv(false)
            : pv(true);
        } else if (f.id.startsWith('fp:')) {
          v = periodSeries(a, f.id === 'fp:ac' ? 'actualCost' : f.id === 'fp:au' ? 'actualUnits' : 'earnedValue');
        } else {
          const [m, cat, kind] = f.id.split('|') as [Measure, Cat, 'cost' | 'units'];
          const units = kind === 'units';
          v =
            m === 'At Completion' ? add(series(p, a, 'Actual', cat, units, dd), series(p, a, 'Remaining', cat, units, dd))
            : m === 'BL Project' ? blSeries(o.blProject, a, false, cat, units)
            : m === 'BL Project Actual' ? blSeries(o.blProject, a, true, cat, units)
            : m === 'BL1' ? blSeries(o.bl1 ?? o.blProject, a, false, cat, units)
            : m === 'BL1 Actual' ? blSeries(o.bl1 ?? o.blProject, a, true, cat, units)
            : series(p, a, m, cat, units, dd);
        }
        cache.set(f.id, v);
      }
      if (f.cumulative) {
        let acc = 0;
        rec[f.key] = v.map((x) => (acc += x));
      } else rec[f.key] = v;
    }
    values.set(a.id, rec);
  }
  return { buckets: bks, values };
}

/** sum the values of several activities (WBS / group rows) */
export function sumUsage(values: Map<string, Record<string, number[]>>, ids: string[], key: string, n: number): number[] {
  const out = new Array(n).fill(0);
  for (const id of ids) {
    const v = values.get(id)?.[key];
    if (v) for (let i = 0; i < n; i++) out[i] += v[i];
  }
  return out;
}
/** total of a row: last value for cumulative fields, sum for time-interval fields */
export function usageTotal(key: string, v: number[]): number {
  if (!v.length) return 0;
  return USAGE_FIELD_MAP.get(key)?.cumulative ? v[v.length - 1] : v.reduce((t, x) => t + x, 0);
}
