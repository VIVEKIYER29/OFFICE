import { DEFAULT_PROJECT_DEFAULTS, nextActivityId, type Activity, type Calendar, type ConstraintType, type Project } from '@keystone/engine';

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** P6-style date: 08-Nov-26 (optionally with time) */
export function fmtDate(s: string | null | undefined, withTime = false): string {
  if (!s) return '';
  const [d, t] = s.split('T');
  const [y, m, dd] = d.split('-');
  return `${dd}-${MON[Number(m) - 1]}-${y.slice(2)}${withTime && t ? ' ' + t : ''}`;
}
export const dateOnly = (s?: string | null) => (s ? s.slice(0, 10) : '');
export const timeOnly = (s?: string | null) => (s ? s.slice(11, 16) : '');
export const joinDT = (d: string, t: string) => (d ? `${d}T${t || '08:00'}` : null);

export const hpdOf = (cals: Calendar[], id: string) => cals.find((c) => c.id === id)?.hoursPerDay || 8;
export const toDays = (h: number | null | undefined, hpd: number) => (h == null ? '' : round(h / hpd, 2).toString());
export const round = (x: number, n = 2) => Math.round(x * 10 ** n) / 10 ** n;

export function money(x: number | null | undefined, cur = '') {
  if (x == null || isNaN(x)) return '';
  return (cur ? cur + ' ' : '') + x.toLocaleString(undefined, { maximumFractionDigits: 0 });
}
export const ratio = (x: number | null | undefined) => (x == null || !isFinite(x) ? '—' : x.toFixed(2));

export const uid = () =>
  (crypto as Crypto & { randomUUID?: () => string }).randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36);

export const CONSTRAINTS: { v: ConstraintType; l: string }[] = [
  { v: 'None', l: '<None>' },
  { v: 'StartOnOrAfter', l: 'Start On or After' },
  { v: 'StartOnOrBefore', l: 'Start On or Before' },
  { v: 'FinishOnOrAfter', l: 'Finish On or After' },
  { v: 'FinishOnOrBefore', l: 'Finish On or Before' },
  { v: 'StartOn', l: 'Start On' },
  { v: 'FinishOn', l: 'Finish On' },
  { v: 'MandatoryStart', l: 'Mandatory Start' },
  { v: 'MandatoryFinish', l: 'Mandatory Finish' },
  { v: 'AsLateAsPossible', l: 'As Late As Possible' },
];
export const constraintLabel = (c?: ConstraintType) => CONSTRAINTS.find((x) => x.v === c)?.l ?? '';

export const TYPES = [
  { v: 'TaskDependent', l: 'Task Dependent' },
  { v: 'ResourceDependent', l: 'Resource Dependent' },
  { v: 'StartMilestone', l: 'Start Milestone' },
  { v: 'FinishMilestone', l: 'Finish Milestone' },
  { v: 'LevelOfEffort', l: 'Level of Effort' },
  { v: 'WBSSummary', l: 'WBS Summary' },
] as const;

export function nextActivityCode(p: Project, selected?: Activity | null): string {
  return nextActivityId(p, selected);
}

/** New activity using the project's Defaults (P6 Project → Defaults tab) */
export function newActivity(p: Project, wbsId: string | null, selected?: Activity | null): Activity {
  const d = { ...DEFAULT_PROJECT_DEFAULTS, ...(p.defaults || {}) };
  const hpd = 8;
  const ms = d.activityType === 'StartMilestone' || d.activityType === 'FinishMilestone';
  const h = ms ? 0 : d.durationDays * hpd;
  return {
    id: uid(),
    code: nextActivityId(p, selected),
    name: 'New Activity',
    wbsId,
    calendarId: p.defaultCalendarId,
    type: d.activityType,
    percentCompleteType: d.percentCompleteType,
    durationType: d.durationType,
    originalDuration: h,
    remainingDuration: h,
    status: 'NotStarted',
    physicalPercent: 0,
    constraint: 'None',
  };
}

export function downloadText(name: string, text: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------------- field formatting ----------------
import type { FieldDef } from '@keystone/engine';
import { toMin as _toMin } from '@keystone/engine';

/** Format a field value for the grid (durations/float in days using the activity calendar). */
export function fmtField(f: FieldDef, v: unknown, hpd: number, cur = ''): string {
  if (v === null || v === undefined || v === '') return '';
  if (v === '#ERR') return '#ERR';
  switch (f.type) {
    case 'duration':
    case 'float':
      return String(round((v as number) / hpd, 2));
    case 'date':
      return fmtDate(String(v));
    case 'pct':
      return `${round(v as number, f.decimals ?? 1)}%`;
    case 'cost':
      return money(v as number, cur);
    case 'units':
      return (v as number).toLocaleString(undefined, { maximumFractionDigits: 2 });
    case 'ratio':
      return ratio(v as number);
    case 'bool':
      return v ? '✔' : '';
    case 'number':
      if (typeof v === 'number') return round(v, f.decimals ?? 2).toLocaleString(undefined, { maximumFractionDigits: f.decimals ?? 2 });
      return String(v);
  }
  if (typeof v === 'number') return round(v, f.decimals ?? 2).toLocaleString(undefined, { maximumFractionDigits: f.decimals ?? 2 });
  return String(v);
}

/** Value for Excel export: numbers stay numbers, durations in days, dates as JS Date */
export function excelValue(f: FieldDef, v: unknown, hpd: number): string | number | Date | null {
  if (v === null || v === undefined || v === '') return null;
  switch (f.type) {
    case 'duration':
    case 'float':
      return round((v as number) / hpd, 2);
    case 'date':
      return new Date(_toMin(String(v)) * 60000);
    case 'bool':
      return v ? 'Yes' : 'No';
  }
  return typeof v === 'number' ? v : String(v);
}
export const isNumericType = (t: FieldDef['type']) => !['text', 'date', 'bool'].includes(t);
