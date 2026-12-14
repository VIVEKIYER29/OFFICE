/**
 * P6 Tools / Project menu functions: Global Change, Apply Actuals, Recalculate Assignment Costs,
 * Top Down Estimation, Monitor Thresholds, Project Checker, Summarize, Find / Replace.
 */
import { toMin, workBetween } from './calendar';
import { applyEdit, EditError, editorInitial, getEditor } from './edit';
import { activityCosts, percentComplete, plannedValueAt } from './evm';
import { fieldValue, makeFieldCtx, type FieldCtx } from './fields';
import { filterMatches } from './filters';
import { updateProgress } from './progress';
import type {
  Activity,
  Assignment,
  Baseline,
  Calendar,
  FilterRule,
  FinancialPeriod,
  Issue,
  Project,
  ProjectSummary,
  Resource,
  Role,
  Threshold,
  ThresholdParam,
} from './types';

const round = (x: number, d = 3) => Math.round(x * 10 ** d) / 10 ** d;
const isMs = (a: Activity) => a.type === 'StartMilestone' || a.type === 'FinishMilestone';
const isSummary = (a: Activity) => a.type === 'WBSSummary' || a.type === 'LevelOfEffort';
const today = () => new Date().toISOString().slice(0, 10);
let seq = 0;
const nid = (p: string) => `${p}-${Date.now().toString(36)}-${(seq++).toString(36)}`;

function calOf(p: Project, cals: Calendar[], a: Activity) {
  return cals.find((c) => c.id === a.calendarId) || cals.find((c) => c.id === p.defaultCalendarId) || cals[0];
}
/** activities under a WBS element (any depth); null = whole project */
export function activitiesUnderWbs(p: Project, wbsId: string | null | undefined): Activity[] {
  if (!wbsId) return p.activities;
  const ids = new Set([wbsId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const w of p.wbs) if (w.parentId && ids.has(w.parentId) && !ids.has(w.id)) (ids.add(w.id), (grew = true));
  }
  return p.activities.filter((a) => a.wbsId && ids.has(a.wbsId));
}

// --------------------------------------------------------------------------------------------
// Global Change
// --------------------------------------------------------------------------------------------
export type GlobalChangeOp = 'set' | 'add' | 'subtract' | 'multiply' | 'divide' | 'append' | 'prepend' | 'replace';
export interface GlobalChangeRule {
  /** editable field key, e.g. 'od', 'name', 'calendar', 'udf:x', 'code:t' */
  field: string;
  op: GlobalChangeOp;
  /** new value, number, or [Field Label] to copy another field */
  value: string;
  /** for op 'replace': the text to find */
  find?: string;
}
export interface GlobalChangeResult {
  project: Project;
  changes: { activityId: string; code: string; field: string; from: string; to: string }[];
  errors: { activityId: string; code: string; message: string }[];
  matched: number;
}
/** P6 Tools → Global Change: IF <filter> THEN <field> = <value / expression> on every matching activity */
export function globalChange(
  input: Project,
  calendars: Calendar[],
  where: { rules: FilterRule[]; match: 'all' | 'any' },
  rules: GlobalChangeRule[],
  opts: { baselines?: (Baseline | null)[]; resources?: Resource[]; onlyIds?: string[] } = {},
): GlobalChangeResult {
  const ctx = makeFieldCtx({ project: input, calendars, baselines: opts.baselines, resources: opts.resources });
  const only = opts.onlyIds ? new Set(opts.onlyIds) : null;
  const filter = { id: 'gc', name: 'Global Change', match: where.match, rules: where.rules };
  const targets = input.activities.filter(
    (a) => a.type !== 'WBSSummary' && (!only || only.has(a.id)) && (!where.rules.length || filterMatches(filter, a, ctx)),
  );
  let p = input;
  const changes: GlobalChangeResult['changes'] = [];
  const errors: GlobalChangeResult['errors'] = [];
  for (const t of targets) {
    for (const r of rules) {
      const a = p.activities.find((x) => x.id === t.id)!;
      try {
        const ed = getEditor(r.field, p, calendars, a);
        if (!ed) throw new EditError('field cannot be edited');
        const from = editorInitial(r.field, a, p, calendars);
        const to = newValue(r, from, a, ctx, p, calendars);
        if (to === from) continue;
        p = applyEdit(p, a.id, r.field, to, calendars);
        changes.push({ activityId: a.id, code: a.code, field: r.field, from, to });
      } catch (e) {
        errors.push({ activityId: t.id, code: t.code, message: (e as Error).message });
      }
    }
  }
  return { project: p, changes, errors, matched: targets.length };
}
function newValue(r: GlobalChangeRule, from: string, a: Activity, ctx: FieldCtx, p: Project, cals: Calendar[]): string {
  let v = r.value ?? '';
  const ref = /^\[(.+)\]$/.exec(v.trim());
  if (ref) {
    const f = ctx.byLabel.get(ref[1].toLowerCase()) || ctx.fields.get(ref[1]);
    if (!f) throw new EditError(`unknown field [${ref[1]}]`);
    v = getEditor(f.key, p, cals, a) ? editorInitial(f.key, a, p, cals) : String(fieldValue(f, a, ctx) ?? '');
  }
  const num = (s: string) => {
    const n = Number(String(s).replace(/[^0-9.+-eE]/g, ''));
    if (!Number.isFinite(n)) throw new EditError(`"${s}" is not a number`);
    return n;
  };
  switch (r.op) {
    case 'set':
      return v;
    case 'append':
      return from + v;
    case 'prepend':
      return v + from;
    case 'replace':
      return r.find ? from.split(r.find).join(v) : from;
    case 'add':
      return String(round(num(from || '0') + num(v)));
    case 'subtract':
      return String(round(num(from || '0') - num(v)));
    case 'multiply':
      return String(round(num(from || '0') * num(v)));
    case 'divide':
      if (num(v) === 0) throw new EditError('divide by zero');
      return String(round(num(from || '0') / num(v)));
  }
}

// --------------------------------------------------------------------------------------------
// Apply Actuals
// --------------------------------------------------------------------------------------------
/**
 * P6 Tools → Apply Actuals: optionally move the data date (statusing work planned before it, as
 * Update Progress does), then make every started activity's actual units and expense costs match
 * its % complete: Actual = At Completion × %, Remaining = the rest.
 */
export function applyActuals(input: Project, calendars: Calendar[], newDataDate?: string | null): { project: Project; updated: string[] } {
  let p = input;
  if (newDataDate && newDataDate > input.dataDate) p = updateProgress(input, newDataDate, calendars).project;
  else p = structuredClone(input);
  const updated: string[] = [];
  for (const a of p.activities) {
    if (a.status === 'NotStarted' || isSummary(a)) continue;
    const pct = percentComplete(a, p) / 100;
    let touched = false;
    for (const x of p.assignments) {
      if (x.activityId !== a.id) continue;
      const atc = x.actualUnits + x.remainingUnits || x.budgetedUnits;
      const act = round(atc * pct, 2);
      if (Math.abs(act - x.actualUnits) > 1e-6) {
        x.actualUnits = act;
        x.remainingUnits = round(atc - act, 2);
        touched = true;
      }
    }
    for (const e of p.expenses || []) {
      if (e.activityId !== a.id) continue;
      const atc = e.actualCost + e.remainingCost || e.budgetCost;
      const act = round(atc * pct, 2);
      if (Math.abs(act - e.actualCost) > 1e-6) {
        e.actualCost = act;
        e.remainingCost = round(atc - act, 2);
        touched = true;
      }
    }
    if (touched) updated.push(a.id);
  }
  return { project: p, updated };
}

// --------------------------------------------------------------------------------------------
// Recalculate Assignment Costs
// --------------------------------------------------------------------------------------------
/** P6 Tools → Recalculate Assignment Costs: price/unit of each assignment = its resource's (or role's) current price. */
export function recalcAssignmentCosts(input: Project, resources: Resource[], roles: Role[] = [], onlyActivityIds?: string[]): { project: Project; changed: number } {
  const only = onlyActivityIds ? new Set(onlyActivityIds) : null;
  const rmap = new Map(resources.map((r) => [r.id, r]));
  const rolemap = new Map(roles.map((r) => [r.id, r]));
  let changed = 0;
  const assignments = input.assignments.map((x): Assignment => {
    if (only && !only.has(x.activityId)) return x;
    const price = rmap.get(x.resourceId)?.pricePerUnit ?? (x.roleId ? rolemap.get(x.roleId)?.pricePerUnit : undefined);
    if (price == null || price === x.pricePerUnit) return x;
    changed++;
    return { ...x, pricePerUnit: price };
  });
  return { project: { ...input, assignments }, changed };
}

// --------------------------------------------------------------------------------------------
// Top Down Estimation
// --------------------------------------------------------------------------------------------
export interface TopDownOptions {
  wbsId: string | null;
  resourceId: string;
  /** units to distribute as remaining work */
  totalUnits: number;
  pricePerUnit?: number;
  /** weight each activity by its remaining duration, original duration, or equally */
  method: 'remainingDuration' | 'originalDuration' | 'equal';
  includeStarted: boolean;
}
/** P6 Tools → Top Down Estimation: spread a total estimate for a resource over the activities of a WBS. */
export function topDownEstimate(input: Project, o: TopDownOptions, resources: Resource[]): { project: Project; rows: { activityId: string; code: string; units: number }[] } {
  const res = resources.find((r) => r.id === o.resourceId);
  if (!res) throw new EditError('Choose a resource');
  const acts = activitiesUnderWbs(input, o.wbsId).filter(
    (a) => !isMs(a) && !isSummary(a) && a.status !== 'Completed' && (o.includeStarted || a.status === 'NotStarted'),
  );
  const w = (a: Activity) => (o.method === 'equal' ? 1 : o.method === 'originalDuration' ? a.originalDuration : a.remainingDuration);
  const total = acts.reduce((s, a) => s + w(a), 0);
  if (!acts.length || total <= 0) throw new EditError('No activities with duration in that WBS');
  const p = structuredClone(input);
  const price = o.pricePerUnit ?? res.pricePerUnit;
  const rows: { activityId: string; code: string; units: number }[] = [];
  for (const a of acts) {
    const units = round((o.totalUnits * w(a)) / total, 2);
    let x = p.assignments.find((y) => y.activityId === a.id && y.resourceId === res.id);
    if (!x) {
      x = { id: nid('asg'), activityId: a.id, resourceId: res.id, budgetedUnits: 0, actualUnits: 0, remainingUnits: 0, pricePerUnit: price };
      p.assignments.push(x);
    }
    x.remainingUnits = units;
    x.pricePerUnit = price;
    if (a.status === 'NotStarted') x.budgetedUnits = units;
    rows.push({ activityId: a.id, code: a.code, units });
  }
  return { project: p, rows };
}

// --------------------------------------------------------------------------------------------
// Thresholds
// --------------------------------------------------------------------------------------------
export const THRESHOLD_PARAMS: { v: ThresholdParam; l: string; unit: string }[] = [
  { v: 'TotalFloat', l: 'Total Float', unit: 'd' },
  { v: 'FreeFloat', l: 'Free Float', unit: 'd' },
  { v: 'RemainingDuration', l: 'Remaining Duration', unit: 'd' },
  { v: 'StartVariance', l: 'Start Date Variance (BL − current)', unit: 'd' },
  { v: 'FinishVariance', l: 'Finish Date Variance (BL − current)', unit: 'd' },
  { v: 'DurationVariance', l: 'Duration Variance (BL − current)', unit: 'd' },
  { v: 'CostVariance', l: 'Cost Variance (EV − AC)', unit: '$' },
  { v: 'ScheduleVariance', l: 'Schedule Variance (EV − PV)', unit: '$' },
  { v: 'CPI', l: 'Cost Performance Index', unit: '' },
  { v: 'SPI', l: 'Schedule Performance Index', unit: '' },
];
/** value of a threshold parameter for an activity (days for time, money for cost, ratio for indices); null = n/a */
export function thresholdValue(param: ThresholdParam, a: Activity, p: Project, calendars: Calendar[], baseline: Baseline | null): number | null {
  const cal = calOf(p, calendars, a);
  const hpd = cal?.hoursPerDay || 8;
  const bl = baseline?.activities.find((b) => b.id === a.id);
  const days = (fromIso: string, toIso: string) => {
    const f = toMin(fromIso);
    const t = toMin(toIso);
    return (t >= f ? 1 : -1) * (workBetween(cal, Math.min(f, t), Math.max(f, t)) / 60 / hpd);
  };
  const costs = activityCosts(p, a.id);
  const ev = (costs.budget * percentComplete(a, p)) / 100;
  const pv = bl ? plannedValueAt(bl, toMin(p.dataDate), cal) : null;
  switch (param) {
    case 'TotalFloat':
      return a.totalFloat == null ? null : round(a.totalFloat / hpd, 2);
    case 'FreeFloat':
      return a.freeFloat == null ? null : round(a.freeFloat / hpd, 2);
    case 'RemainingDuration':
      return a.status === 'Completed' ? null : round(a.remainingDuration / hpd, 2);
    case 'StartVariance':
      return bl?.start && a.start ? round(days(a.start, bl.start), 2) : null;
    case 'FinishVariance':
      return bl?.finish && a.finish ? round(days(a.finish, bl.finish), 2) : null;
    case 'DurationVariance':
      return bl ? round((bl.originalDuration - a.originalDuration) / hpd, 2) : null;
    case 'CostVariance':
      return a.status === 'NotStarted' ? null : round(ev - costs.actual, 2);
    case 'ScheduleVariance':
      return pv == null ? null : round(ev - pv, 2);
    case 'CPI':
      return costs.actual > 0 ? round(ev / costs.actual, 3) : null;
    case 'SPI':
      return pv && pv > 0 ? round(ev / pv, 3) : null;
  }
}
/**
 * P6 Tools → Monitor Thresholds: every enabled threshold is checked against the activities in its
 * WBS; a value below the lower or above the upper limit raises an Issue (one open issue per
 * threshold + activity, updated on later runs).
 */
export function monitorThresholds(input: Project, calendars: Calendar[], baseline: Baseline | null): { project: Project; raised: Issue[]; updated: number } {
  const p = structuredClone(input);
  p.issues = p.issues || [];
  const raised: Issue[] = [];
  let updated = 0;
  for (const t of (p.thresholds || []).filter((x) => x.enabled)) {
    const def = THRESHOLD_PARAMS.find((x) => x.v === t.parameter);
    for (const a of activitiesUnderWbs(p, t.wbsId)) {
      if (a.type === 'WBSSummary') continue;
      const v = thresholdValue(t.parameter, a, p, calendars, baseline);
      if (v == null) continue;
      const lowHit = t.lower != null && v < t.lower;
      const highHit = t.upper != null && v > t.upper;
      if (!lowHit && !highHit) continue;
      const existing = p.issues.find((i) => i.thresholdId === t.id && i.activityId === a.id && i.status !== 'Closed');
      if (existing) {
        if (existing.actual !== v) (existing.actual = v), updated++;
        continue;
      }
      const issue: Issue = {
        id: nid('iss'),
        name: `${a.code}: ${def?.l ?? t.parameter} ${v}${def?.unit === 'd' ? ' d' : ''} ${lowHit ? `below ${t.lower}` : `above ${t.upper}`}`,
        priority: t.priority,
        status: 'Open',
        activityId: a.id,
        wbsId: a.wbsId,
        responsible: t.responsible,
        identified: today(),
        thresholdId: t.id,
        actual: v,
      };
      p.issues.push(issue);
      raised.push(issue);
    }
  }
  return { project: p, raised, updated };
}
export function describeThreshold(t: Threshold): string {
  const d = THRESHOLD_PARAMS.find((x) => x.v === t.parameter);
  const lim = [t.lower != null ? `< ${t.lower}` : '', t.upper != null ? `> ${t.upper}` : ''].filter(Boolean).join(' or ');
  return `${d?.l ?? t.parameter} ${lim}`;
}

// --------------------------------------------------------------------------------------------
// Project Checker
// --------------------------------------------------------------------------------------------
export interface ProjectCheck {
  id: string;
  name: string;
  description: string;
  severity: 'error' | 'warning' | 'info';
  activityIds: string[];
  wbsIds?: string[];
}
/** P6 Tools → Project Checker: data completeness and consistency checks */
export function projectChecker(p: Project, calendars: Calendar[], resources: Resource[] = []): ProjectCheck[] {
  const acts = p.activities.filter((a) => a.type !== 'WBSSummary');
  const preds = new Map<string, number>();
  const succs = new Map<string, number>();
  for (const r of p.relationships) {
    succs.set(r.predId, (succs.get(r.predId) || 0) + 1);
    preds.set(r.succId, (preds.get(r.succId) || 0) + 1);
  }
  const calIds = new Set(calendars.map((c) => c.id));
  const resIds = new Set(resources.map((r) => r.id));
  const dd = p.dataDate;
  const hpd = (a: Activity) => calOf(p, calendars, a)?.hoursPerDay || 8;
  const byName = new Map<string, string[]>();
  for (const a of acts) {
    const k = `${a.wbsId}|${a.name.trim().toLowerCase()}`;
    byName.set(k, [...(byName.get(k) || []), a.id]);
  }
  const withAsg = new Set(p.assignments.map((x) => x.activityId));
  const withExp = new Set((p.expenses || []).map((x) => x.activityId));
  const wbsUsed = new Set<string>();
  for (const a of p.activities) if (a.wbsId) wbsUsed.add(a.wbsId);
  for (const w of p.wbs) if (w.parentId) wbsUsed.add(w.parentId);
  const ids = (f: (a: Activity) => boolean) => acts.filter(f).map((a) => a.id);
  const checks: ProjectCheck[] = [
    { id: 'nowbs', name: 'Activities not under a WBS', description: 'Activities assigned to the project root instead of a WBS element.', severity: 'warning', activityIds: ids((a) => !a.wbsId) },
    { id: 'emptywbs', name: 'Empty WBS elements', description: 'WBS elements with no activities and no child WBS.', severity: 'info', activityIds: [], wbsIds: p.wbs.filter((w) => !wbsUsed.has(w.id)).map((w) => w.id) },
    { id: 'dupname', name: 'Duplicate activity names', description: 'Two or more activities with the same name in the same WBS.', severity: 'warning', activityIds: [...byName.values()].filter((v) => v.length > 1).flat() },
    { id: 'nopred', name: 'No predecessor', description: 'Open start: activities without a predecessor (other than the first milestone).', severity: 'error', activityIds: ids((a) => !preds.get(a.id) && a.type !== 'LevelOfEffort').slice(1) },
    { id: 'nosucc', name: 'No successor', description: 'Open end: activities without a successor (other than the last milestone).', severity: 'error', activityIds: ids((a) => !succs.get(a.id) && a.type !== 'LevelOfEffort').slice(0, -1) },
    { id: 'nores', name: 'No resources or expenses', description: 'Task-dependent activities with no resource assignment and no expense (no cost or units).', severity: 'info', activityIds: ids((a) => !isMs(a) && !isSummary(a) && !withAsg.has(a.id) && !withExp.has(a.id)) },
    { id: 'badres', name: 'Assignments to missing resources', description: 'Assignments pointing to a resource that no longer exists in the dictionary.', severity: 'error', activityIds: resources.length ? [...new Set(p.assignments.filter((x) => !resIds.has(x.resourceId)).map((x) => x.activityId))] : [] },
    { id: 'badcal', name: 'Missing calendar', description: 'Activities using a calendar that does not exist (the project default is used).', severity: 'error', activityIds: ids((a) => !calIds.has(a.calendarId)) },
    { id: 'mswork', name: 'Milestones with units', description: 'Milestones carrying resource units (milestones have zero duration).', severity: 'warning', activityIds: ids((a) => isMs(a) && p.assignments.some((x) => x.activityId === a.id && x.budgetedUnits > 0)) },
    { id: 'steps0', name: 'Steps with zero weight', description: 'Activities whose steps have a total weight of zero, so physical % cannot be calculated.', severity: 'warning', activityIds: ids((a) => !!a.steps?.length && a.steps.reduce((s, x) => s + (x.weight || 0), 0) === 0) },
    { id: 'long', name: 'Long durations (> 44 days)', description: 'Remaining duration over 44 working days – consider breaking down.', severity: 'info', activityIds: ids((a) => !isSummary(a) && a.status !== 'Completed' && a.remainingDuration / hpd(a) > 44) },
    { id: 'cstr', name: 'Constrained activities', description: 'Activities with a primary or secondary constraint (review that each is needed).', severity: 'info', activityIds: ids((a) => (a.constraint && a.constraint !== 'None') || (!!a.secondaryConstraint && a.secondaryConstraint !== 'None')) },
    { id: 'asfuture', name: 'Actual dates after the data date', description: 'Actual start or finish later than the data date (invalid progress).', severity: 'error', activityIds: ids((a) => (!!a.actualStart && a.actualStart > dd) || (!!a.actualFinish && a.actualFinish > dd)) },
    { id: 'outofdate', name: 'Not started but planned before the data date', description: 'Not-started activities whose planned start is before the data date – update progress or reschedule (F9).', severity: 'warning', activityIds: ids((a) => a.status === 'NotStarted' && !!a.start && a.start < dd) },
    { id: 'rdzero', name: 'In progress with zero remaining duration', description: 'Started activities with no remaining duration that are not marked finished.', severity: 'warning', activityIds: ids((a) => a.status === 'InProgress' && a.remainingDuration <= 0 && !isMs(a)) },
    ...(p.codeTypes || []).map((t) => ({
      id: `code:${t.id}`,
      name: `No ${t.name} code`,
      description: `Activities without a value for the activity code "${t.name}".`,
      severity: 'info' as const,
      activityIds: ids((a) => !a.codes?.[t.id]),
    })),
  ];
  return checks;
}

// --------------------------------------------------------------------------------------------
// Summarize
// --------------------------------------------------------------------------------------------
/** P6 Tools → Summarize: project totals for the enterprise (Projects / Tracking) views */
export function summarizeProject(p: Project, calendars: Calendar[], baseline: Baseline | null): ProjectSummary {
  const acts = p.activities.filter((a) => a.type !== 'WBSSummary');
  let budget = 0,
    actual = 0,
    remaining = 0,
    ev = 0,
    pv = 0,
    durW = 0,
    durDone = 0;
  const dd = toMin(p.dataDate);
  for (const a of acts) {
    const c = activityCosts(p, a.id);
    budget += c.budget;
    actual += c.actual;
    remaining += c.remaining;
    const pct = percentComplete(a, p);
    ev += (c.budget * pct) / 100;
    const bl = baseline?.activities.find((b) => b.id === a.id);
    if (bl) pv += plannedValueAt(bl, dd, calOf(p, calendars, a));
    durW += a.originalDuration;
    durDone += (a.originalDuration * pct) / 100;
  }
  const starts = acts.map((a) => a.start).filter(Boolean) as string[];
  const finishes = acts.map((a) => a.finish).filter(Boolean) as string[];
  const tf = acts.filter((a) => a.status !== 'Completed' && a.totalFloat != null).map((a) => a.totalFloat! / (calOf(p, calendars, a)?.hoursPerDay || 8));
  return {
    summarizedAt: new Date().toISOString(),
    start: starts.sort()[0] ?? null,
    finish: finishes.sort().slice(-1)[0] ?? null,
    percentComplete: round(budget > 0 ? (ev / budget) * 100 : durW > 0 ? (durDone / durW) * 100 : 0, 1),
    budgetCost: round(budget, 2),
    actualCost: round(actual, 2),
    remainingCost: round(remaining, 2),
    atCompletionCost: round(actual + remaining, 2),
    earnedValue: round(ev, 2),
    plannedValue: round(pv, 2),
    activities: acts.length,
    notStarted: acts.filter((a) => a.status === 'NotStarted').length,
    inProgress: acts.filter((a) => a.status === 'InProgress').length,
    completed: acts.filter((a) => a.status === 'Completed').length,
    critical: acts.filter((a) => a.critical && a.status !== 'Completed').length,
    totalFloatDays: tf.length ? round(Math.min(...tf), 1) : null,
  };
}

// --------------------------------------------------------------------------------------------
// Find / Replace
// --------------------------------------------------------------------------------------------
export interface FindOptions {
  text: string;
  /** field key or 'any' (ID, name, notes) */
  field: string;
  matchCase?: boolean;
  wholeWord?: boolean;
}
const rx = (o: FindOptions) => {
  const esc = o.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(o.wholeWord ? `\\b${esc}\\b` : esc, o.matchCase ? 'g' : 'gi');
};
/** activity ids whose field contains the text, in the given order */
export function findActivities(p: Project, ctx: FieldCtx, o: FindOptions, order?: string[]): string[] {
  if (!o.text) return [];
  const r = rx(o);
  const val = (a: Activity) => {
    if (o.field === 'any') return [a.code, a.name, a.notes || ''].join('\n');
    const f = ctx.fields.get(o.field);
    return f ? String(fieldValue(f, a, ctx) ?? '') : '';
  };
  const byId = new Map(p.activities.map((a) => [a.id, a]));
  const list = order ? (order.map((id) => byId.get(id)).filter(Boolean) as Activity[]) : p.activities;
  return list.filter((a) => {
    r.lastIndex = 0;
    return r.test(val(a));
  }).map((a) => a.id);
}
/** P6 Edit → Replace: replace text in a text field (Activity Name, ID, notes, text UDFs) */
export function replaceInActivities(input: Project, calendars: Calendar[], o: FindOptions & { replace: string }, onlyIds?: string[]): { project: Project; count: number; errors: string[] } {
  const field = o.field === 'any' ? 'name' : o.field;
  const only = onlyIds ? new Set(onlyIds) : null;
  let p = input;
  let count = 0;
  const errors: string[] = [];
  for (const a0 of input.activities) {
    if (only && !only.has(a0.id)) continue;
    const a = p.activities.find((x) => x.id === a0.id)!;
    const ed = getEditor(field, p, calendars, a);
    if (!ed || ed.kind !== 'text') continue;
    const cur = editorInitial(field, a, p, calendars);
    const next = cur.replace(rx(o), o.replace);
    if (next === cur) continue;
    try {
      p = applyEdit(p, a.id, field, next, calendars);
      count++;
    } catch (e) {
      errors.push(`${a.code}: ${(e as Error).message}`);
    }
  }
  return { project: p, count, errors };
}

// --------------------------------------------------------------------------------------------
// Financial periods
// --------------------------------------------------------------------------------------------
/** Admin → Financial Period Calendars: generate monthly or weekly periods */
export function generatePeriods(start: string, count: number, kind: 'month' | 'week', weekEndsOn = 4): FinancialPeriod[] {
  const out: FinancialPeriod[] = [];
  const d = new Date(start + 'T00:00:00Z');
  const fmt = (x: Date) => x.toISOString().slice(0, 10);
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  if (kind === 'month') {
    for (let i = 0; i < count; i++) {
      const s = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + i, 1));
      const e = new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth() + 1, 0));
      out.push({ id: `fp-${fmt(s)}`, name: `${MON[s.getUTCMonth()]}-${String(s.getUTCFullYear()).slice(2)}`, start: fmt(s), end: fmt(e) });
    }
  } else {
    const s = new Date(d);
    while (s.getUTCDay() !== (weekEndsOn + 1) % 7) s.setUTCDate(s.getUTCDate() - 1);
    for (let i = 0; i < count; i++) {
      const a = new Date(s.getTime() + i * 7 * 86400000);
      const e = new Date(a.getTime() + 6 * 86400000);
      out.push({ id: `fp-${fmt(a)}`, name: `Wk ${fmt(e)}`, start: fmt(a), end: fmt(e) });
    }
  }
  return out;
}

