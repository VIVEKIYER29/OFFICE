import { toMin, workBetween } from './calendar';
import type { Activity, Calendar, Project } from './types';

/**
 * Schedule comparison in the style of P6 "Claim Digger": compares a revised schedule with an
 * earlier one (a baseline snapshot or another project). Activities are matched by Activity ID.
 */
export interface FieldChange {
  field: string;
  before: string | number | null;
  after: string | number | null;
}
export interface CompareResult {
  project: FieldChange[];
  added: { code: string; name: string }[];
  deleted: { code: string; name: string }[];
  changed: { code: string; name: string; changes: FieldChange[] }[];
  relAdded: string[];
  relDeleted: string[];
  relChanged: { rel: string; before: string; after: string }[];
}

const FIELDS: { k: string; l: string; get: (a: Activity, hpd: number) => string | number | null }[] = [
  { k: 'name', l: 'Activity Name', get: (a) => a.name },
  { k: 'type', l: 'Activity Type', get: (a) => a.type },
  { k: 'od', l: 'Original Duration (d)', get: (a, h) => r1(a.originalDuration / h) },
  { k: 'rd', l: 'Remaining Duration (d)', get: (a, h) => r1(a.remainingDuration / h) },
  { k: 'as', l: 'Actual Start', get: (a) => a.actualStart ?? null },
  { k: 'af', l: 'Actual Finish', get: (a) => a.actualFinish ?? null },
  { k: 'start', l: 'Start', get: (a) => a.start ?? null },
  { k: 'finish', l: 'Finish', get: (a) => a.finish ?? null },
  { k: 'tf', l: 'Total Float (d)', get: (a, h) => (a.totalFloat == null ? null : r1(a.totalFloat / h)) },
  { k: 'cstr', l: 'Primary Constraint', get: (a) => (a.constraint === 'None' ? null : `${a.constraint}${a.constraintDate ? ' ' + a.constraintDate : ''}`) },
  { k: 'cal', l: 'Calendar', get: (a) => a.calendarId },
  { k: 'wbs', l: 'WBS', get: (a) => a.wbsId },
];
const r1 = (x: number) => Math.round(x * 10) / 10;

export function compareSchedules(after: Project, before: Project, calendars: Calendar[]): CompareResult {
  const hpd = (id: string) => calendars.find((c) => c.id === id)?.hoursPerDay || 8;
  const calName = (id: string | null) => (id ? calendars.find((c) => c.id === id)?.name ?? id : null);
  const wbsName = (p: Project, id: string | null) => (id ? (p.wbs.find((w) => w.id === id)?.code ?? id) : null);
  const A = new Map(after.activities.map((a) => [a.code, a]));
  const B = new Map(before.activities.map((a) => [a.code, a]));
  const res: CompareResult = { project: [], added: [], deleted: [], changed: [], relAdded: [], relDeleted: [], relChanged: [] };
  const pf = (l: string, b: string | number | null | undefined, a: string | number | null | undefined) => {
    if ((b ?? null) !== (a ?? null)) res.project.push({ field: l, before: b ?? null, after: a ?? null });
  };
  pf('Data Date', before.dataDate, after.dataDate);
  pf('Finish', before.scheduledFinish, after.scheduledFinish);
  pf('Must Finish By', before.mustFinishBy, after.mustFinishBy);
  pf('Number of Activities', before.activities.length, after.activities.length);
  pf('Number of Relationships', before.relationships.length, after.relationships.length);

  for (const [code, a] of A) {
    const b = B.get(code);
    if (!b) {
      res.added.push({ code, name: a.name });
      continue;
    }
    const changes: FieldChange[] = [];
    for (const f of FIELDS) {
      let x = f.get(b, hpd(b.calendarId));
      let y = f.get(a, hpd(a.calendarId));
      if (f.k === 'cal') (x = calName(x as string)), (y = calName(y as string));
      if (f.k === 'wbs') (x = wbsName(before, x as string)), (y = wbsName(after, y as string));
      if ((x ?? null) !== (y ?? null)) changes.push({ field: f.l, before: x ?? null, after: y ?? null });
    }
    if (changes.length) res.changed.push({ code, name: a.name, changes });
  }
  for (const [code, b] of B) if (!A.has(code)) res.deleted.push({ code, name: b.name });

  const relKey = (p: Project) => {
    const code = new Map(p.activities.map((a) => [a.id, a.code]));
    const m = new Map<string, string>();
    for (const r of p.relationships) {
      const k = `${code.get(r.predId)} → ${code.get(r.succId)}`;
      const h = hpd(p.activities.find((a) => a.id === r.predId)?.calendarId || p.defaultCalendarId);
      m.set(k, `${r.type}${r.lag ? ` ${r.lag > 0 ? '+' : ''}${r1(r.lag / h)}d` : ''}`);
    }
    return m;
  };
  const RA = relKey(after);
  const RB = relKey(before);
  for (const [k, v] of RA) {
    if (!RB.has(k)) res.relAdded.push(`${k} (${v})`);
    else if (RB.get(k) !== v) res.relChanged.push({ rel: k, before: RB.get(k)!, after: v });
  }
  for (const [k, v] of RB) if (!RA.has(k)) res.relDeleted.push(`${k} (${v})`);
  return res;
}

/**
 * Windows delay analysis from a series of schedule updates (baseline snapshots in data-date order).
 * For each window (previous update → this update) it reports how far the forecast completion moved,
 * the delay in working days on the project calendar, and the critical / longest path at the update.
 */
export interface WindowRow {
  name: string;
  from: string;
  to: string;
  finishBefore: string | null;
  finishAfter: string | null;
  delayDays: number | null;
  cumulativeDelayDays: number | null;
  criticalPath: string[];
  biggestSlips: { code: string; name: string; days: number }[];
}

export function windowsAnalysis(updates: { name: string; project: Project }[], calendars: Calendar[]): WindowRow[] {
  const sorted = [...updates].sort((a, b) => toMin(a.project.dataDate) - toMin(b.project.dataDate));
  const rows: WindowRow[] = [];
  const first = sorted[0];
  if (!first) return rows;
  const cal = calendars.find((c) => c.id === first.project.defaultCalendarId) || calendars[0];
  const hpd = cal?.hoursPerDay || 8;
  const wdays = (a: string | null | undefined, b: string | null | undefined) => (a && b && cal ? r1(workBetween(cal, toMin(a), toMin(b)) / 60 / hpd) : null);
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1].project;
    const cur = sorted[i].project;
    const prevById = new Map(prev.activities.map((a) => [a.code, a]));
    const slips = cur.activities
      .filter((a) => a.critical || a.longestPath)
      .map((a) => {
        const b = prevById.get(a.code);
        const d = b?.finish && a.finish ? wdays(b.finish, a.finish) : null;
        return { code: a.code, name: a.name, days: d ?? 0 };
      })
      .filter((x) => x.days > 0)
      .sort((x, y) => y.days - x.days)
      .slice(0, 5);
    rows.push({
      name: sorted[i].name,
      from: prev.dataDate,
      to: cur.dataDate,
      finishBefore: prev.scheduledFinish ?? null,
      finishAfter: cur.scheduledFinish ?? null,
      delayDays: wdays(prev.scheduledFinish, cur.scheduledFinish),
      cumulativeDelayDays: wdays(first.project.scheduledFinish, cur.scheduledFinish),
      criticalPath: cur.activities
        .filter((a) => a.longestPath && a.status !== 'Completed')
        .sort((a, b) => toMin(a.start || a.earlyStart || '1970-01-01') - toMin(b.start || b.earlyStart || '1970-01-01'))
        .map((a) => a.code),
      biggestSlips: slips,
    });
  }
  return rows;
}
