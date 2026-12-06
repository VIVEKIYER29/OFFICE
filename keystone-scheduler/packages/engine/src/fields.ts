import { toMin, workBetween } from './calendar';
import { activityCosts, percentComplete, physicalPercentOf, plannedValueAt, stepsPercent } from './evm';
import { evalFormula, parseFormula, type FVal } from './formula';
import type { Activity, Baseline, BaselineActivity, Calendar, Project, Resource, UdfDef } from './types';

/**
 * Catalogue of activity columns (P6 column names). Used by the activity table, filters,
 * group/sort, Formula UDFs and Excel export, so every place computes values the same way.
 *
 * Raw units: durations & float in HOURS, dates as 'YYYY-MM-DDTHH:mm', percents 0-100, costs in currency.
 */
export type FieldType = 'text' | 'number' | 'date' | 'duration' | 'float' | 'pct' | 'cost' | 'units' | 'bool' | 'ratio';

export interface FieldDef {
  key: string;
  label: string;
  group: string;
  type: FieldType;
  width: number;
  get: (a: Activity, c: FieldCtx) => FVal;
  /** for Formula UDFs: display format */
  format?: UdfDef['format'];
  decimals?: number;
  description?: string;
  editable?: boolean;
}

export interface FieldCtx {
  project: Project;
  calendars: Map<string, Calendar>;
  defCal: Calendar;
  bl1: Map<string, BaselineActivity> | null;
  bl2: Map<string, BaselineActivity> | null;
  bl3: Map<string, BaselineActivity> | null;
  wbs: Map<string, { code: string; name: string; path: string }>;
  costs: (id: string) => ReturnType<typeof activityCosts>;
  calOf: (a: { calendarId: string }) => Calendar;
  hpd: (a: { calendarId: string }) => number;
  fields: Map<string, FieldDef>;
  byLabel: Map<string, FieldDef>;
}

const TYPE_LABEL: Record<string, string> = {
  TaskDependent: 'Task Dependent',
  ResourceDependent: 'Resource Dependent',
  StartMilestone: 'Start Milestone',
  FinishMilestone: 'Finish Milestone',
  LevelOfEffort: 'Level of Effort',
  WBSSummary: 'WBS Summary',
};
const STATUS_LABEL = { NotStarted: 'Not Started', InProgress: 'In Progress', Completed: 'Completed' } as const;
const DT_LABEL: Record<string, string> = {
  FixedDurationUnits: 'Fixed Duration and Units',
  FixedDurationUnitsTime: 'Fixed Duration and Units/Time',
  FixedUnits: 'Fixed Units',
  FixedUnitsTime: 'Fixed Units/Time',
};
export const constraintText = (c?: string) => (!c || c === 'None' ? '' : c.replace(/([A-Z])/g, ' $1').trim().replace('On Or', 'On or'));

const clamp = (x: number) => Math.max(0, Math.min(100, x));
const isMs = (a: Activity) => a.type === 'StartMilestone' || a.type === 'FinishMilestone';

function wd(c: FieldCtx, a: Activity, from?: string | null, to?: string | null): number | null {
  if (!from || !to) return null;
  return workBetween(c.calOf(a), toMin(from), toMin(to)) / 60;
}

/** Built-in fields (P6 names) */
export function builtinFields(): FieldDef[] {
  const F = (key: string, label: string, group: string, type: FieldType, width: number, get: FieldDef['get'], extra: Partial<FieldDef> = {}): FieldDef => ({
    key,
    label,
    group,
    type,
    width,
    get,
    ...extra,
  });
  const bl = (n: 1 | 2 | 3) => (c: FieldCtx) => (n === 1 ? c.bl1 : n === 2 ? c.bl2 : c.bl3);
  const blF = (n: 1 | 2 | 3, k: keyof BaselineActivity) => (a: Activity, c: FieldCtx) => (bl(n)(c)?.get(a.id)?.[k] as FVal) ?? null;
  const pfx = (n: 1 | 2 | 3) => (n === 1 ? 'BL Project' : `BL${n}`);
  const ev = (a: Activity, c: FieldCtx) => {
    const b = c.bl1?.get(a.id);
    const bac = b ? b.budgetCost : c.costs(a.id).budget;
    return (bac * percentComplete(a, c.project)) / 100;
  };
  const pv = (a: Activity, c: FieldCtx) => {
    const b = c.bl1?.get(a.id);
    if (!b) {
      // P6 uses the project itself as baseline when none is assigned
      return plannedValueAt({ id: a.id, code: a.code, start: a.start ?? null, finish: a.finish ?? null, originalDuration: a.originalDuration, budgetCost: c.costs(a.id).budget, calendarId: a.calendarId }, toMin(c.project.dataDate), c.calOf(a));
    }
    return plannedValueAt(b, toMin(c.project.dataDate), c.calOf(a));
  };
  const out: FieldDef[] = [
    // ---- General ----
    F('code', 'Activity ID', 'General', 'text', 96, (a) => a.code, { editable: true }),
    F('name', 'Activity Name', 'General', 'text', 250, (a) => a.name, { editable: true }),
    F('type', 'Activity Type', 'General', 'text', 110, (a) => TYPE_LABEL[a.type]),
    F('status', 'Activity Status', 'General', 'text', 90, (a) => STATUS_LABEL[a.status]),
    F('wbsCode', 'WBS Code', 'General', 'text', 80, (a, c) => (a.wbsId ? c.wbs.get(a.wbsId)?.code ?? '' : '')),
    F('wbsName', 'WBS Name', 'General', 'text', 160, (a, c) => (a.wbsId ? c.wbs.get(a.wbsId)?.name ?? '' : c.project.name)),
    F('wbsPath', 'WBS Path', 'General', 'text', 220, (a, c) => (a.wbsId ? c.wbs.get(a.wbsId)?.path ?? '' : '')),
    F('calendar', 'Calendar', 'General', 'text', 150, (a, c) => c.calOf(a).name),
    F('durationType', 'Duration Type', 'General', 'text', 150, (a) => DT_LABEL[a.durationType || 'FixedDurationUnits']),
    F('pctType', 'Percent Complete Type', 'General', 'text', 90, (a) => a.percentCompleteType),
    F('cstr', 'Primary Constraint', 'General', 'text', 120, (a) => constraintText(a.constraint)),
    F('cstrDate', 'Primary Constraint Date', 'General', 'date', 92, (a) => a.constraintDate ?? null),
    F('cstr2', 'Secondary Constraint', 'General', 'text', 120, (a) => constraintText(a.secondaryConstraint)),
    F('cstr2Date', 'Secondary Constraint Date', 'General', 'date', 92, (a) => a.secondaryConstraintDate ?? null),
    F('critical', 'Critical', 'General', 'bool', 56, (a) => !!a.critical),
    F('longestPath', 'Longest Path', 'General', 'bool', 56, (a) => !!a.longestPath),
    F('floatPath', 'Float Path', 'General', 'number', 56, (a) => a.floatPath ?? null),
    F('floatPathOrder', 'Float Path Order', 'General', 'number', 60, (a) => a.floatPathOrder ?? null),
    F('levelPri', 'Leveling Priority', 'General', 'number', 60, (a) => a.levelingPriority ?? 3),
    F('preds', 'Predecessors', 'General', 'text', 140, (a, c) => relList(c, a, 'pred')),
    F('succs', 'Successors', 'General', 'text', 140, (a, c) => relList(c, a, 'succ')),
    F('predCount', 'Number of Predecessors', 'General', 'number', 60, (a, c) => c.project.relationships.filter((r) => r.succId === a.id).length),
    F('succCount', 'Number of Successors', 'General', 'number', 60, (a, c) => c.project.relationships.filter((r) => r.predId === a.id).length),
    F('notes', 'Notebook', 'General', 'text', 200, (a) => a.notes || ''),
    F('stepsCount', 'Number of Steps', 'General', 'number', 56, (a) => (a.steps || []).length),

    // ---- Durations (hours) ----
    F('od', 'Original Duration', 'Durations', 'duration', 62, (a) => a.originalDuration, { editable: true }),
    F('rd', 'Remaining Duration', 'Durations', 'duration', 66, (a) => a.remainingDuration, { editable: true }),
    F('ad', 'Actual Duration', 'Durations', 'duration', 62, (a, c) =>
      a.actualStart ? wd(c, a, a.actualStart, a.actualFinish ?? (toMin(c.project.dataDate) > toMin(a.actualStart) ? c.project.dataDate : a.actualStart)) : 0,
    ),
    F('atd', 'At Completion Duration', 'Durations', 'duration', 66, (a, c) => {
      if (a.status === 'Completed') return wd(c, a, a.actualStart, a.actualFinish);
      if (a.status === 'InProgress') return (wd(c, a, a.actualStart, c.project.dataDate) ?? 0) + a.remainingDuration;
      return a.remainingDuration;
    }),
    F('bld', 'BL Duration', 'Durations', 'duration', 62, blF(1, 'originalDuration')),
    F('vbld', 'Variance - BL Duration', 'Durations', 'duration', 66, (a, c) => {
      const b = c.bl1?.get(a.id);
      if (!b) return null;
      const atc = c.fields.get('atd')!.get(a, c) as number | null;
      return atc == null ? null : b.originalDuration - atc;
    }),

    // ---- Dates ----
    F('start', 'Start', 'Dates', 'date', 92, (a) => a.start ?? null),
    F('finish', 'Finish', 'Dates', 'date', 92, (a) => a.finish ?? null),
    F('as', 'Actual Start', 'Dates', 'date', 92, (a) => a.actualStart ?? null),
    F('af', 'Actual Finish', 'Dates', 'date', 92, (a) => a.actualFinish ?? null),
    F('es', 'Early Start', 'Dates', 'date', 92, (a) => a.earlyStart ?? null),
    F('ef', 'Early Finish', 'Dates', 'date', 92, (a) => a.earlyFinish ?? null),
    F('ls', 'Late Start', 'Dates', 'date', 92, (a) => a.lateStart ?? null),
    F('lf', 'Late Finish', 'Dates', 'date', 92, (a) => a.lateFinish ?? null),
    F('res', 'Remaining Early Start', 'Dates', 'date', 92, (a) => (a.status === 'Completed' ? null : a.remainingEarlyStart ?? null)),
    F('ref', 'Remaining Early Finish', 'Dates', 'date', 92, (a) => (a.status === 'Completed' ? null : a.earlyFinish ?? null)),
    F('uls', 'Unleveled Start', 'Dates', 'date', 92, (a) => a.unleveledStart ?? null),
    F('ulf', 'Unleveled Finish', 'Dates', 'date', 92, (a) => a.unleveledFinish ?? null),
    F('suspend', 'Suspend Date', 'Dates', 'date', 92, (a) => a.suspendDate ?? null),
    F('resume', 'Resume Date', 'Dates', 'date', 92, (a) => a.resumeDate ?? null),

    // ---- Float ----
    F('tf', 'Total Float', 'Float', 'float', 56, (a) => a.totalFloat ?? null),
    F('ff', 'Free Float', 'Float', 'float', 56, (a) => a.freeFloat ?? null),

    // ---- Percent complete ----
    F('pct', 'Activity % Complete', 'Percent Complete', 'pct', 62, (a, c) => percentComplete(a, c.project), { editable: true }),
    F('durPct', 'Duration % Complete', 'Percent Complete', 'pct', 62, (a) =>
      a.originalDuration ? clamp(((a.originalDuration - a.remainingDuration) / a.originalDuration) * 100) : a.status === 'Completed' ? 100 : 0,
    ),
    F('physPct', 'Physical % Complete', 'Percent Complete', 'pct', 62, (a, c) => (a.status === 'Completed' && !a.steps?.length ? 100 : physicalPercentOf(a, c.project))),
    F('stepsPct', 'Steps % Complete', 'Percent Complete', 'pct', 62, (a) => stepsPercent(a)),
    F('unitsPct', 'Units % Complete', 'Percent Complete', 'pct', 62, (a, c) => {
      const k = c.costs(a.id);
      const atc = k.actualUnits + k.remainingUnits;
      return atc ? clamp((k.actualUnits / atc) * 100) : null;
    }),
    F('costPct', 'Cost % Complete', 'Percent Complete', 'pct', 62, (a, c) => {
      const k = c.costs(a.id);
      return k.atCompletion ? clamp((k.actual / k.atCompletion) * 100) : null;
    }),
    F('schedPct', 'Schedule % Complete', 'Percent Complete', 'pct', 62, (a, c) => {
      // % of the baseline duration that should have elapsed by the data date
      const b = c.bl1?.get(a.id);
      const s = b?.start ?? a.start;
      const f = b?.finish ?? a.finish;
      if (!s || !f) return null;
      const dd = toMin(c.project.dataDate);
      if (dd <= toMin(s)) return 0;
      if (dd >= toMin(f)) return 100;
      const tot = workBetween(c.calOf(a), toMin(s), toMin(f));
      return tot ? clamp((workBetween(c.calOf(a), toMin(s), dd) / tot) * 100) : 100;
    }),
    F('perfPct', 'Performance % Complete', 'Percent Complete', 'pct', 62, (a, c) => {
      const b = c.bl1?.get(a.id);
      const bac = b ? b.budgetCost : c.costs(a.id).budget;
      return bac ? clamp((ev(a, c) / bac) * 100) : percentComplete(a, c.project);
    }),

    // ---- Units ----
    F('bu', 'Budgeted Total Units', 'Units', 'units', 80, (a, c) => c.costs(a.id).budgetUnits),
    F('au', 'Actual Total Units', 'Units', 'units', 80, (a, c) => c.costs(a.id).actualUnits),
    F('ru', 'Remaining Total Units', 'Units', 'units', 80, (a, c) => c.costs(a.id).remainingUnits),
    F('atu', 'At Completion Total Units', 'Units', 'units', 80, (a, c) => c.costs(a.id).actualUnits + c.costs(a.id).remainingUnits),
    F('vu', 'Variance - Budgeted Units', 'Units', 'units', 80, (a, c) => c.costs(a.id).budgetUnits - (c.costs(a.id).actualUnits + c.costs(a.id).remainingUnits)),

    // ---- Costs ----
    F('bc', 'Budgeted Total Cost', 'Costs', 'cost', 100, (a, c) => c.costs(a.id).budget),
    F('ac', 'Actual Total Cost', 'Costs', 'cost', 100, (a, c) => c.costs(a.id).actual),
    F('rc', 'Remaining Total Cost', 'Costs', 'cost', 100, (a, c) => c.costs(a.id).remaining),
    F('atc', 'At Completion Total Cost', 'Costs', 'cost', 100, (a, c) => c.costs(a.id).atCompletion),
    F('vbc', 'Variance - BL Total Cost', 'Costs', 'cost', 100, (a, c) => {
      const b = c.bl1?.get(a.id);
      return b ? b.budgetCost - c.costs(a.id).atCompletion : null;
    }),
    F('bxc', 'Budgeted Expense Cost', 'Costs', 'cost', 100, (a, c) => c.costs(a.id).expenseBudget),
    F('axc', 'Actual Expense Cost', 'Costs', 'cost', 100, (a, c) => c.costs(a.id).expenseActual),
    F('rxc', 'Remaining Expense Cost', 'Costs', 'cost', 100, (a, c) => c.costs(a.id).expenseRemaining),

    // ---- Earned value ----
    F('pv', 'Planned Value Cost', 'Earned Value', 'cost', 100, pv),
    F('ev', 'Earned Value Cost', 'Earned Value', 'cost', 100, ev),
    F('bac', 'BL Budget at Completion', 'Earned Value', 'cost', 100, (a, c) => c.bl1?.get(a.id)?.budgetCost ?? c.costs(a.id).budget),
    F('sv', 'Schedule Variance', 'Earned Value', 'cost', 100, (a, c) => ev(a, c) - pv(a, c)),
    F('cv', 'Cost Variance', 'Earned Value', 'cost', 100, (a, c) => ev(a, c) - c.costs(a.id).actual),
    F('spi', 'Schedule Performance Index', 'Earned Value', 'ratio', 60, (a, c) => {
      const p = pv(a, c);
      return p ? ev(a, c) / p : null;
    }),
    F('cpi', 'Cost Performance Index', 'Earned Value', 'ratio', 60, (a, c) => {
      const k = c.costs(a.id).actual;
      return k ? ev(a, c) / k : null;
    }),
    F('etc', 'Estimate to Complete', 'Earned Value', 'cost', 100, (a, c) => c.costs(a.id).remaining),
    F('eac', 'Estimate at Completion', 'Earned Value', 'cost', 100, (a, c) => c.costs(a.id).atCompletion),
    F('vac', 'Variance at Completion', 'Earned Value', 'cost', 100, (a, c) => {
      const b = c.bl1?.get(a.id);
      return (b ? b.budgetCost : c.costs(a.id).budget) - c.costs(a.id).atCompletion;
    }),
  ];

  // ---- Baselines (primary + 2 others) ----
  for (const n of [1, 2, 3] as const) {
    const g = n === 1 ? 'Baseline' : `Baseline ${n}`;
    out.push(
      F(`bl${n}s`, `${pfx(n)} Start`, g, 'date', 92, blF(n, 'start')),
      F(`bl${n}f`, `${pfx(n)} Finish`, g, 'date', 92, blF(n, 'finish')),
      F(`bl${n}d`, `${pfx(n)} Duration`, g, 'duration', 62, blF(n, 'originalDuration')),
      F(`bl${n}c`, `${pfx(n)} Budgeted Total Cost`, g, 'cost', 100, blF(n, 'budgetCost')),
      F(`bl${n}tf`, `${pfx(n)} Total Float`, g, 'float', 56, blF(n, 'totalFloat')),
      F(`vbl${n}s`, `Variance - ${pfx(n)} Start Date`, g, 'duration', 66, (a, c) => {
        const b = bl(n)(c)?.get(a.id);
        return b?.start && a.start ? wd(c, a, a.start, b.start) : null;
      }),
      F(`vbl${n}f`, `Variance - ${pfx(n)} Finish Date`, g, 'duration', 66, (a, c) => {
        const b = bl(n)(c)?.get(a.id);
        return b?.finish && a.finish ? wd(c, a, a.finish, b.finish) : null;
      }),
    );
  }
  return out;
}

function relList(c: FieldCtx, a: Activity, side: 'pred' | 'succ'): string {
  const byId = new Map(c.project.activities.map((x) => [x.id, x.code]));
  return c.project.relationships
    .filter((r) => (side === 'pred' ? r.succId === a.id : r.predId === a.id))
    .map((r) => {
      const other = byId.get(side === 'pred' ? r.predId : r.succId);
      const h = c.hpd(a);
      const lag = r.lag ? `${r.lag > 0 ? '+' : ''}${Math.round((r.lag / h) * 10) / 10}d` : '';
      return `${other}${r.type === 'FS' && !lag ? '' : ':' + r.type}${lag}`;
    })
    .join(', ');
}

/** Code and UDF fields for a project */
export function projectFields(p: Project): FieldDef[] {
  const out: FieldDef[] = [];
  for (const t of p.codeTypes || []) {
    const vals = new Map(t.values.map((v) => [v.id, v]));
    out.push({
      key: `code:${t.id}`,
      label: t.name,
      group: 'Activity Codes',
      type: 'text',
      width: 110,
      get: (a) => vals.get(a.codes?.[t.id] ?? '')?.code ?? '',
    });
    out.push({
      key: `codedesc:${t.id}`,
      label: `${t.name} (Description)`,
      group: 'Activity Codes',
      type: 'text',
      width: 160,
      get: (a) => vals.get(a.codes?.[t.id] ?? '')?.description ?? '',
    });
  }
  for (const u of p.udfs || []) {
    if (u.dataType === 'Formula') {
      let node: ReturnType<typeof parseFormula> | null = null;
      let err = '';
      try {
        node = parseFormula(u.formula || '');
      } catch (e) {
        err = (e as Error).message;
      }
      out.push({
        key: `udf:${u.id}`,
        label: u.name,
        group: 'User Defined Fields',
        type: u.format === 'Percent' ? 'pct' : u.format === 'Cost' ? 'cost' : u.format === 'Days' ? 'number' : 'number',
        format: u.format,
        decimals: u.decimals,
        width: 90,
        description: err ? `Formula error: ${err}` : u.formula,
        get: (a, c) => (node ? evalFormula(node, (name) => formulaValue(name, a, c, u.id)) : `#ERR`),
      });
    } else {
      const type: FieldType = u.dataType === 'Number' ? 'number' : u.dataType === 'Cost' ? 'cost' : u.dataType === 'Date' ? 'date' : u.dataType === 'Indicator' ? 'text' : 'text';
      out.push({
        key: `udf:${u.id}`,
        label: u.name,
        group: 'User Defined Fields',
        type,
        width: 100,
        editable: true,
        get: (a) => (a.udf?.[u.id] as FVal) ?? null,
      });
    }
  }
  return out;
}

const evaluating = new Set<string>();
/** Value of a field as seen by formulas: durations/float in days, dates as day numbers */
function formulaValue(name: string, a: Activity, c: FieldCtx, selfId: string): FVal {
  const f = c.byLabel.get(name.toLowerCase()) ?? c.fields.get(name);
  if (!f) throw new Error(`Unknown field [${name}]`);
  const guard = `${selfId}|${a.id}`;
  if (evaluating.has(guard) && f.key === `udf:${selfId}`) throw new Error('Formula refers to itself');
  evaluating.add(guard);
  try {
    const v = f.get(a, c);
    if (v == null) return null;
    if (f.type === 'duration' || f.type === 'float') return (v as number) / c.hpd(a);
    if (f.type === 'date') return toMin(v as string) / 1440;
    if (f.type === 'bool') return v ? 1 : 0;
    return v;
  } finally {
    evaluating.delete(guard);
  }
}

export interface FieldContextInput {
  project: Project;
  calendars: Calendar[];
  baselines?: (Baseline | null | undefined)[];
  resources?: Resource[];
}

export function makeFieldCtx(input: FieldContextInput): FieldCtx {
  const { project } = input;
  const calendars = new Map(input.calendars.map((c) => [c.id, c]));
  const defCal = calendars.get(project.defaultCalendarId) || input.calendars[0];
  const blm = (b?: Baseline | null) => (b ? new Map(b.activities.map((x) => [x.id, x])) : null);
  const [b1, b2, b3] = input.baselines || [];
  const wbs = new Map<string, { code: string; name: string; path: string }>();
  const wbsById = new Map(project.wbs.map((w) => [w.id, w]));
  for (const w of project.wbs) {
    const names: string[] = [];
    let cur: typeof w | undefined = w;
    let g = 0;
    while (cur && g++ < 50) {
      names.unshift(cur.name);
      cur = cur.parentId ? wbsById.get(cur.parentId) : undefined;
    }
    wbs.set(w.id, { code: w.code, name: w.name, path: names.join(' / ') });
  }
  const costCache = new Map<string, ReturnType<typeof activityCosts>>();
  const all = [...builtinFields(), ...projectFields(project)];
  const ctx: FieldCtx = {
    project,
    calendars,
    defCal,
    bl1: blm(b1),
    bl2: blm(b2),
    bl3: blm(b3),
    wbs,
    costs: (id) => {
      let k = costCache.get(id);
      if (!k) costCache.set(id, (k = activityCosts(project, id)));
      return k;
    },
    calOf: (a) => calendars.get(a.calendarId) || defCal,
    hpd: (a) => (calendars.get(a.calendarId) || defCal)?.hoursPerDay || 8,
    fields: new Map(all.map((f) => [f.key, f])),
    byLabel: new Map(all.map((f) => [f.label.toLowerCase(), f])),
  };
  return ctx;
}

/** Safe getter: formula errors become '#ERR' instead of throwing */
export function fieldValue(f: FieldDef, a: Activity, c: FieldCtx): FVal {
  try {
    return f.get(a, c);
  } catch {
    return '#ERR';
  }
}

/** Test a formula against the first activity; returns an error message or null */
export function checkFormula(formula: string, c: FieldCtx): string | null {
  try {
    const node = parseFormula(formula);
    const a = c.project.activities[0];
    if (a) evalFormula(node, (name) => formulaValue(name, a, c, '__check'));
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

export { isMs as isMilestone };
