import { DAY, fromMin, snapFinish, snapStart, toMin, workBetween } from './calendar';
import { onDurationChanged } from './progress';
import { constraintText } from './fields';
import type { Activity, ActivityType, Calendar, ConstraintType, DurationType, PercentCompleteType, Project, RelType, Relationship } from './types';

/**
 * In-place editing of activity table cells, following P6 behaviour.
 *
 *  - Start on a not-started activity  -> "Start On or After" constraint (snapped to the calendar)
 *  - Start on a started activity      -> Actual Start
 *  - Finish on a not-started / in-progress activity -> remaining (and original) duration change
 *  - Finish on a completed activity   -> Actual Finish
 *  - Actual Start / Actual Finish     -> status changes (Not Started / In Progress / Completed)
 *  - Activity Status                   -> sets or clears actuals at the data date
 *  - Predecessors / Successors         -> "A1000, A1010:SS+2d, A1020:FF-1d" (lags in days)
 *  - Activity code, UDF, WBS, calendar, constraint, type, duration type ... -> as typed / picked
 *
 * Values arrive as strings from the editor. Throws EditError with a user-facing message.
 */
export class EditError extends Error {}

export type EditorKind = 'text' | 'days' | 'pct' | 'number' | 'date' | 'select' | 'relations';
export interface Editor {
  kind: EditorKind;
  options?: { value: string; label: string }[];
}

const TYPES: [ActivityType, string][] = [
  ['TaskDependent', 'Task Dependent'],
  ['ResourceDependent', 'Resource Dependent'],
  ['StartMilestone', 'Start Milestone'],
  ['FinishMilestone', 'Finish Milestone'],
  ['LevelOfEffort', 'Level of Effort'],
  ['WBSSummary', 'WBS Summary'],
];
const CSTR: ConstraintType[] = ['None', 'StartOnOrAfter', 'StartOnOrBefore', 'FinishOnOrAfter', 'FinishOnOrBefore', 'StartOn', 'FinishOn', 'MandatoryStart', 'MandatoryFinish', 'AsLateAsPossible'];
const DT: [DurationType, string][] = [
  ['FixedDurationUnits', 'Fixed Duration and Units'],
  ['FixedDurationUnitsTime', 'Fixed Duration and Units/Time'],
  ['FixedUnits', 'Fixed Units'],
  ['FixedUnitsTime', 'Fixed Units/Time'],
];

/** Which editor a column uses; null = read-only (calculated) */
export function getEditor(key: string, p: Project, calendars: Calendar[], a?: Activity): Editor | null {
  switch (key) {
    case 'code':
    case 'name':
    case 'notes':
      return { kind: 'text' };
    case 'od':
    case 'rd':
      return { kind: 'days' };
    case 'pct':
      return { kind: 'pct' };
    case 'physPct':
      return a && a.steps?.length ? null : { kind: 'pct' };
    case 'levelPri':
      return { kind: 'select', options: [1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: ['', '1 – Top', '2 – High', '3 – Normal', '4 – Low', '5 – Lowest'][n] })) };
    case 'start':
    case 'finish':
    case 'as':
    case 'af':
    case 'cstrDate':
    case 'cstr2Date':
    case 'suspend':
    case 'resume':
      return { kind: 'date' };
    case 'type':
      return { kind: 'select', options: TYPES.map(([v, l]) => ({ value: v, label: l })) };
    case 'status':
      return { kind: 'select', options: ['Not Started', 'In Progress', 'Completed'].map((x) => ({ value: x, label: x })) };
    case 'calendar':
      return { kind: 'select', options: calendars.map((c) => ({ value: c.id, label: c.name })) };
    case 'durationType':
      return { kind: 'select', options: DT.map(([v, l]) => ({ value: v, label: l })) };
    case 'pctType':
      return { kind: 'select', options: ['Duration', 'Physical', 'Units'].map((x) => ({ value: x, label: x })) };
    case 'cstr':
      return { kind: 'select', options: CSTR.map((c) => ({ value: c, label: c === 'None' ? '<None>' : constraintText(c) })) };
    case 'cstr2':
      return { kind: 'select', options: CSTR.filter((c) => !['MandatoryStart', 'MandatoryFinish', 'AsLateAsPossible'].includes(c)).map((c) => ({ value: c, label: c === 'None' ? '<None>' : constraintText(c) })) };
    case 'wbsCode':
    case 'wbsName':
    case 'wbsPath':
      return { kind: 'select', options: [{ value: '', label: `${p.code} (project root)` }, ...p.wbs.map((w) => ({ value: w.id, label: `${w.code}  ${w.name}` }))] };
    case 'preds':
    case 'succs':
      return { kind: 'relations' };
  }
  if (key.startsWith('code:') || key.startsWith('codedesc:')) {
    const t = (p.codeTypes || []).find((x) => key.endsWith(':' + x.id));
    return t ? { kind: 'select', options: [{ value: '', label: '—' }, ...t.values.map((v) => ({ value: v.id, label: `${v.code} – ${v.description}` }))] } : null;
  }
  if (key.startsWith('udf:')) {
    const u = (p.udfs || []).find((x) => x.id === key.slice(4));
    if (!u || u.dataType === 'Formula') return null;
    if (u.dataType === 'Number' || u.dataType === 'Cost') return { kind: 'number' };
    if (u.dataType === 'Date') return { kind: 'date' };
    if (u.dataType === 'Indicator') return { kind: 'select', options: ['', 'Red', 'Yellow', 'Green', 'Blue'].map((x) => ({ value: x, label: x || '—' })) };
    return { kind: 'text' };
  }
  return null;
}

/** Value shown in the editor when it opens */
export function editorInitial(key: string, a: Activity, p: Project, calendars: Calendar[]): string {
  const hpd = (calendars.find((c) => c.id === a.calendarId) || calendars.find((c) => c.id === p.defaultCalendarId))?.hoursPerDay || 8;
  const r = (x: number) => String(Math.round(x * 100) / 100);
  switch (key) {
    case 'code':
      return a.code;
    case 'name':
      return a.name;
    case 'notes':
      return a.notes || '';
    case 'od':
      return r(a.originalDuration / hpd);
    case 'rd':
      return r(a.remainingDuration / hpd);
    case 'physPct':
      return r(a.physicalPercent || 0);
    case 'levelPri':
      return String(a.levelingPriority ?? 3);
    case 'start':
      return a.start ?? '';
    case 'finish':
      return a.finish ?? '';
    case 'as':
      return a.actualStart ?? '';
    case 'af':
      return a.actualFinish ?? '';
    case 'cstrDate':
      return a.constraintDate ?? '';
    case 'cstr2Date':
      return a.secondaryConstraintDate ?? '';
    case 'suspend':
      return a.suspendDate ?? '';
    case 'resume':
      return a.resumeDate ?? '';
    case 'type':
      return a.type;
    case 'status':
      return a.status === 'NotStarted' ? 'Not Started' : a.status === 'InProgress' ? 'In Progress' : 'Completed';
    case 'calendar':
      return a.calendarId;
    case 'durationType':
      return a.durationType || 'FixedDurationUnits';
    case 'pctType':
      return a.percentCompleteType;
    case 'cstr':
      return a.constraint || 'None';
    case 'cstr2':
      return a.secondaryConstraint || 'None';
    case 'wbsCode':
    case 'wbsName':
    case 'wbsPath':
      return a.wbsId || '';
    case 'preds':
    case 'succs':
      return relationText(p, a, key === 'preds' ? 'pred' : 'succ', hpd);
  }
  if (key.startsWith('code:') || key.startsWith('codedesc:')) {
    const tid = key.slice(key.indexOf(':') + 1);
    return a.codes?.[tid] || '';
  }
  if (key.startsWith('udf:')) {
    const v = a.udf?.[key.slice(4)];
    return v == null ? '' : String(v);
  }
  return '';
}

export function relationText(p: Project, a: Activity, side: 'pred' | 'succ', hpd: number): string {
  const code = new Map(p.activities.map((x) => [x.id, x.code]));
  return p.relationships
    .filter((r) => (side === 'pred' ? r.succId === a.id : r.predId === a.id))
    .map((r) => {
      const other = code.get(side === 'pred' ? r.predId : r.succId);
      const lag = r.lag ? `${r.lag > 0 ? '+' : ''}${Math.round((r.lag / hpd) * 100) / 100}d` : '';
      return r.type === 'FS' && !lag ? `${other}` : `${other}:${r.type}${lag}`;
    })
    .join(', ');
}

/** Parse "A1000, A1010:SS+2d, A1020:FF-1" into relationship specs */
export function parseRelations(text: string, p: Project, self: Activity, hpd: number): { otherId: string; type: RelType; lag: number }[] {
  const byCode = new Map(p.activities.map((x) => [x.code.toLowerCase(), x]));
  const out: { otherId: string; type: RelType; lag: number }[] = [];
  for (const raw of text.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean)) {
    const m = raw.match(/^(.+?)(?:\s*[:\s]\s*(FS|SS|FF|SF))?\s*(?:([+-])\s*(\d+(?:\.\d+)?)\s*([dhw])?)?$/i);
    if (!m) throw new EditError(`Cannot read "${raw}". Use e.g. A1000, A1010:SS+2d, A1020:FF-1d`);
    const other = byCode.get(m[1].trim().toLowerCase());
    if (!other) throw new EditError(`No activity with ID "${m[1].trim()}"`);
    if (other.id === self.id) throw new EditError('An activity cannot be linked to itself');
    const unit = (m[5] || 'd').toLowerCase();
    const n = m[4] ? Number(m[4]) * (m[3] === '-' ? -1 : 1) : 0;
    const lagH = unit === 'h' ? n : unit === 'w' ? n * hpd * 5 : n * hpd;
    out.push({ otherId: other.id, type: ((m[2] || 'FS').toUpperCase() as RelType), lag: lagH });
  }
  return out;
}

const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

function parseDate(v: string, kind: 'start' | 'finish', cal: Calendar | undefined): string | null {
  const s = v.trim();
  if (!s) return null;
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2}))?$/);
  let t: number;
  if (m) {
    const day = toMin(`${m[1]}-${m[2]}-${m[3]}T00:00`);
    if (isNaN(day)) throw new EditError('Invalid date');
    if (m[4] !== undefined) t = day + Number(m[4]) * 60 + Number(m[5]);
    // date only: start of the first work period that day / end of the last one
    else if (cal) t = kind === 'start' ? snapStart(cal, day) : snapFinish(cal, day + DAY);
    else t = day + (kind === 'start' ? 8 * 60 : 17 * 60);
  } else {
    // dd-Mon-yy / dd-Mon-yyyy (P6 display format)
    const d = s.match(/^(\d{1,2})[-\s/]([A-Za-z]{3})[-\s/](\d{2,4})$/);
    const MON = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    if (!d || MON.indexOf(d[2].toLowerCase()) < 0) throw new EditError('Enter a date as YYYY-MM-DD or 15-Jan-27');
    const y = d[3].length === 2 ? 2000 + Number(d[3]) : Number(d[3]);
    return parseDate(`${y}-${String(MON.indexOf(d[2].toLowerCase()) + 1).padStart(2, '0')}-${d[1].padStart(2, '0')}`, kind, cal);
  }
  return fromMin(t);
}

/** Apply one cell edit. Returns the new project (input is not mutated). */
export function applyEdit(input: Project, activityId: string, key: string, value: string, calendars: Calendar[]): Project {
  const p: Project = structuredClone(input);
  const a = p.activities.find((x) => x.id === activityId);
  if (!a) throw new EditError('Activity not found');
  const cal = calendars.find((c) => c.id === a.calendarId) || calendars.find((c) => c.id === p.defaultCalendarId) || calendars[0];
  const hpd = cal?.hoursPerDay || 8;
  const v = value.trim();
  const isMs = (t = a.type) => t === 'StartMilestone' || t === 'FinishMilestone';
  const num = (x: string) => {
    const n = Number(x.replace(/[%d,\s]/gi, ''));
    if (x.trim() === '' || isNaN(n)) throw new EditError('Enter a number');
    return n;
  };
  const setRemaining = (h: number) => {
    const old = a.remainingDuration;
    a.remainingDuration = Math.max(0, h);
    if (a.status === 'NotStarted') a.originalDuration = a.remainingDuration;
    p.assignments = onDurationChanged({ ...p, activities: p.activities }, a.id, old, a.remainingDuration);
  };
  const dd = p.dataDate;
  /**
   * % complete drives the rest of the progress (P6 "recalculate actual units and costs when
   * duration % complete changes"): RD = OD × (100 − %), and each resource's units at completion
   * are split into actual = AtC × % and remaining = AtC × (100 − %). Costs follow the units.
   */
  const rdFromPct = (n: number) => {
    a.remainingDuration = Math.max(0, (a.originalDuration * (100 - n)) / 100);
    p.assignments = p.assignments.map((x) => {
      if (x.activityId !== a.id) return x;
      const atc = x.actualUnits + x.remainingUnits || x.budgetedUnits;
      const act = Math.round(atc * n * 100) / 10000;
      return { ...x, actualUnits: act, remainingUnits: Math.round((atc - act) * 100) / 100 };
    });
  };
  const autoStart = () => {
    if (a.status === 'NotStarted') {
      a.actualStart = a.start && a.start < dd ? a.start : dd;
      a.status = 'InProgress';
    }
  };
  /** finished = 100 % everywhere: physical %, steps, resource units and expenses all actual */
  const markComplete = () => {
    a.remainingDuration = 0;
    a.physicalPercent = 100;
    a.status = 'Completed';
    if (a.steps?.length) a.steps = a.steps.map((st) => ({ ...st, percentComplete: 100 }));
    p.assignments = p.assignments.map((x) => (x.activityId === a.id ? { ...x, actualUnits: x.actualUnits + x.remainingUnits, remainingUnits: 0 } : x));
    p.expenses = (p.expenses || []).map((x) => (x.activityId === a.id ? { ...x, actualCost: x.actualCost + x.remainingCost, remainingCost: 0 } : x));
  };

  switch (key) {
    case 'code': {
      if (!v) throw new EditError('Activity ID cannot be blank');
      if (p.activities.some((x) => x.id !== a.id && x.code.toLowerCase() === v.toLowerCase())) throw new EditError(`Activity ID ${v} already exists`);
      a.code = v;
      break;
    }
    case 'name':
      a.name = value;
      break;
    case 'notes':
      a.notes = value;
      break;
    case 'od': {
      if (isMs()) throw new EditError('Milestones have zero duration');
      const h = num(v) * hpd;
      if (h < 0) throw new EditError('Duration cannot be negative');
      if (a.status === 'NotStarted') setRemaining(h);
      else a.originalDuration = h;
      break;
    }
    case 'rd': {
      if (isMs()) throw new EditError('Milestones have zero duration');
      if (a.status === 'Completed') throw new EditError('Completed activities have no remaining duration');
      const h = num(v) * hpd;
      if (h < 0) throw new EditError('Duration cannot be negative');
      setRemaining(h);
      break;
    }
    case 'pct': {
      // Activity % Complete: editable for every % complete type; remaining duration follows it
      const n = Math.max(0, Math.min(100, num(v)));
      if (a.percentCompleteType === 'Physical' && a.steps?.length && p.scheduleOptions.percentFromSteps !== false)
        throw new EditError('This activity has steps: its % complete comes from the Steps tab');
      if (n > 0) autoStart();
      if (n >= 100) {
        a.actualFinish = a.actualFinish || (a.finish && a.finish <= dd && a.actualStart && a.finish >= a.actualStart ? a.finish : dd);
        markComplete();
        break;
      }
      if (a.status === 'Completed') {
        a.actualFinish = null;
        a.status = 'InProgress';
      }
      if (a.percentCompleteType === 'Physical') a.physicalPercent = n;
      rdFromPct(n);
      break;
    }
    case 'physPct': {
      // Physical % Complete: editable once started; remaining duration follows it
      if (a.steps?.length && p.scheduleOptions.percentFromSteps !== false) throw new EditError('This activity has steps: physical % comes from the Steps tab');
      const n = Math.max(0, Math.min(100, num(v)));
      if (a.status === 'Completed' && n < 100) {
        a.actualFinish = null;
        a.status = 'InProgress';
      }
      if (n > 0) autoStart();
      a.physicalPercent = n;
      if (a.status !== 'Completed') rdFromPct(n);
      break;
    }
    case 'levelPri':
      a.levelingPriority = Math.max(1, Math.min(5, Math.round(num(v))));
      break;
    case 'type': {
      const t = v as ActivityType;
      if (!TYPES.some(([x]) => x === t)) throw new EditError('Unknown activity type');
      a.type = t;
      if (isMs(t)) {
        a.originalDuration = 0;
        a.remainingDuration = 0;
      }
      break;
    }
    case 'status': {
      if (v === 'Not Started') {
        a.actualStart = null;
        a.actualFinish = null;
        a.status = 'NotStarted';
        a.remainingDuration = a.originalDuration;
        a.physicalPercent = 0;
      } else if (v === 'In Progress') {
        a.actualStart = a.actualStart || (a.start && a.start < dd ? a.start : dd);
        a.actualFinish = null;
        if (a.status === 'Completed') a.remainingDuration = Math.min(a.originalDuration, hpd);
        a.status = 'InProgress';
      } else if (v === 'Completed') {
        a.actualStart = a.actualStart || (a.start && a.start < dd ? a.start : dd);
        a.actualFinish = a.actualFinish || (a.finish && a.finish <= dd && a.finish >= a.actualStart ? a.finish : dd);
        markComplete();
      } else throw new EditError('Unknown status');
      break;
    }
    case 'calendar':
      if (!calendars.some((c) => c.id === v)) throw new EditError('Unknown calendar');
      a.calendarId = v;
      break;
    case 'durationType':
      a.durationType = v as DurationType;
      break;
    case 'pctType':
      a.percentCompleteType = v as PercentCompleteType;
      break;
    case 'cstr':
      a.constraint = (v || 'None') as ConstraintType;
      if (a.constraint === 'None' || a.constraint === 'AsLateAsPossible') a.constraintDate = null;
      else if (!a.constraintDate) a.constraintDate = a.constraint.includes('Finish') ? a.finish ?? null : a.start ?? null;
      break;
    case 'cstr2':
      a.secondaryConstraint = (v || 'None') as ConstraintType;
      if (a.secondaryConstraint === 'None') a.secondaryConstraintDate = null;
      else if (!a.secondaryConstraintDate) a.secondaryConstraintDate = a.secondaryConstraint.includes('Finish') ? a.finish ?? null : a.start ?? null;
      break;
    case 'cstrDate':
      a.constraintDate = parseDate(v, a.constraint.includes('Finish') ? 'finish' : 'start', cal);
      if (a.constraintDate && (!a.constraint || a.constraint === 'None')) a.constraint = 'StartOnOrAfter';
      break;
    case 'cstr2Date':
      a.secondaryConstraintDate = parseDate(v, a.secondaryConstraint?.includes('Finish') ? 'finish' : 'start', cal);
      if (a.secondaryConstraintDate && (!a.secondaryConstraint || a.secondaryConstraint === 'None')) a.secondaryConstraint = 'FinishOnOrBefore';
      break;
    case 'suspend':
      a.suspendDate = parseDate(v, 'finish', cal);
      break;
    case 'resume':
      a.resumeDate = parseDate(v, 'start', cal);
      break;
    case 'start': {
      const d = parseDate(v, 'start', cal);
      if (!d) throw new EditError('Enter a start date');
      if (a.status === 'NotStarted') {
        // P6: typing a start on a not-started activity sets a Start On or After constraint
        if (!a.constraint || a.constraint === 'None' || a.constraint === 'StartOnOrAfter') {
          a.constraint = 'StartOnOrAfter';
          a.constraintDate = d;
        } else {
          a.secondaryConstraint = 'StartOnOrAfter';
          a.secondaryConstraintDate = d;
        }
      } else {
        if (toMin(d) > toMin(dd)) throw new EditError('Actual start cannot be after the data date');
        a.actualStart = d;
      }
      break;
    }
    case 'finish': {
      const d = parseDate(v, 'finish', cal);
      if (!d) throw new EditError('Enter a finish date');
      if (a.status === 'Completed') {
        if (toMin(d) > toMin(dd)) throw new EditError('Actual finish cannot be after the data date');
        if (a.actualStart && toMin(d) < toMin(a.actualStart)) throw new EditError('Actual finish is before actual start');
        a.actualFinish = d;
      } else {
        if (isMs()) {
          a.constraint = a.type === 'FinishMilestone' ? 'FinishOnOrAfter' : 'StartOnOrAfter';
          a.constraintDate = d;
          break;
        }
        const from = a.status === 'InProgress' ? a.remainingEarlyStart || dd : a.start;
        if (!from) throw new EditError('Schedule first (F9), then edit the finish');
        if (!cal) throw new EditError('No calendar');
        const h = workBetween(cal, snapStart(cal, toMin(from)), toMin(d)) / 60;
        if (h <= 0) throw new EditError('Finish must be after the start');
        setRemaining(h);
      }
      break;
    }
    case 'as': {
      const d = parseDate(v, 'start', cal);
      if (!d) {
        a.actualStart = null;
        a.actualFinish = null;
        a.status = 'NotStarted';
        a.remainingDuration = a.originalDuration;
        break;
      }
      if (toMin(d) > toMin(dd)) throw new EditError('Actual start cannot be after the data date');
      a.actualStart = d;
      if (a.status === 'NotStarted') a.status = 'InProgress';
      break;
    }
    case 'af': {
      const d = parseDate(v, 'finish', cal);
      if (!d) {
        if (a.actualFinish) {
          a.actualFinish = null;
          a.status = a.actualStart ? 'InProgress' : 'NotStarted';
          a.remainingDuration = Math.min(a.originalDuration, hpd);
        }
        break;
      }
      if (toMin(d) > toMin(dd)) throw new EditError('Actual finish cannot be after the data date');
      a.actualStart = a.actualStart || a.start || d;
      if (toMin(d) < toMin(a.actualStart)) throw new EditError('Actual finish is before actual start');
      a.actualFinish = d;
      markComplete();
      break;
    }
    case 'wbsCode':
    case 'wbsName':
    case 'wbsPath':
      if (v && !p.wbs.some((w) => w.id === v)) throw new EditError('Unknown WBS');
      a.wbsId = v || null;
      break;
    case 'preds':
    case 'succs': {
      const side = key === 'preds' ? 'pred' : 'succ';
      const specs = parseRelations(value, p, a, hpd);
      const keep = p.relationships.filter((r) => (side === 'pred' ? r.succId !== a.id : r.predId !== a.id));
      const existing = p.relationships.filter((r) => (side === 'pred' ? r.succId === a.id : r.predId === a.id));
      const next: Relationship[] = specs.map((s) => {
        const predId = side === 'pred' ? s.otherId : a.id;
        const succId = side === 'pred' ? a.id : s.otherId;
        const old = existing.find((r) => r.predId === predId && r.succId === succId && r.type === s.type);
        return { id: old?.id || uid(), predId, succId, type: s.type, lag: s.lag };
      });
      p.relationships = [...keep, ...next];
      break;
    }
    default: {
      if (key.startsWith('code:') || key.startsWith('codedesc:')) {
        const tid = key.slice(key.indexOf(':') + 1);
        const t = (p.codeTypes || []).find((x) => x.id === tid);
        if (!t) throw new EditError('Unknown activity code');
        const val = t.values.find((x) => x.id === v) || t.values.find((x) => x.code.toLowerCase() === v.toLowerCase());
        const c = { ...(a.codes || {}) };
        if (val) c[tid] = val.id;
        else if (!v) delete c[tid];
        else throw new EditError(`"${v}" is not a value of ${t.name}`);
        a.codes = c;
        break;
      }
      if (key.startsWith('udf:')) {
        const id = key.slice(4);
        const u = (p.udfs || []).find((x) => x.id === id);
        if (!u) throw new EditError('Unknown field');
        if (u.dataType === 'Formula') throw new EditError(`${u.name} is calculated by its formula`);
        let val: string | number | null = value;
        if (u.dataType === 'Number' || u.dataType === 'Cost') val = v === '' ? null : num(v);
        if (u.dataType === 'Date') val = parseDate(v, 'start', cal);
        if (u.dataType === 'Text' || u.dataType === 'Indicator') val = value === '' ? null : value;
        a.udf = { ...(a.udf || {}), [id]: val };
        break;
      }
      throw new EditError('This column is calculated and cannot be edited');
    }
  }
  return p;
}

/** Fields whose change can move dates (used to decide whether to reschedule automatically) */
export function editAffectsDates(key: string): boolean {
  return ['od', 'rd', 'pct', 'type', 'status', 'calendar', 'cstr', 'cstr2', 'cstrDate', 'cstr2Date', 'start', 'finish', 'as', 'af', 'preds', 'succs', 'physPct'].includes(key);
}
