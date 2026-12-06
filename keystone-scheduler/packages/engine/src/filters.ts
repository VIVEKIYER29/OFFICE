import { toMin } from './calendar';
import { fieldValue, type FieldCtx } from './fields';
import type { Activity, Filter, FilterRule } from './types';

/**
 * Filter rules evaluated against the field catalogue.
 * Date values: 'YYYY-MM-DD' or relative to the data date: '@DD', '@DD+14', '@DD-7' (calendar days).
 * Duration / float values are entered in DAYS (converted with the activity calendar's hours/day).
 */
export const FILTER_OPS: { v: FilterRule['op']; l: string; needsValue: boolean }[] = [
  { v: 'eq', l: 'equals', needsValue: true },
  { v: 'ne', l: 'is not equal to', needsValue: true },
  { v: 'gt', l: 'is greater than', needsValue: true },
  { v: 'ge', l: 'is greater than or equal to', needsValue: true },
  { v: 'lt', l: 'is less than', needsValue: true },
  { v: 'le', l: 'is less than or equal to', needsValue: true },
  { v: 'contains', l: 'contains', needsValue: true },
  { v: 'notcontains', l: 'does not contain', needsValue: true },
  { v: 'empty', l: 'is empty', needsValue: false },
  { v: 'notempty', l: 'is not empty', needsValue: false },
];

export const BUILTIN_FILTERS: Filter[] = [
  { id: 'f:critical', name: 'Critical', match: 'all', rules: [{ field: 'critical', op: 'eq', value: 'true' }] },
  { id: 'f:longest', name: 'Longest Path', match: 'all', rules: [{ field: 'longestPath', op: 'eq', value: 'true' }] },
  { id: 'f:near', name: 'Near Critical (TF ≤ 10d)', match: 'all', rules: [{ field: 'tf', op: 'le', value: '10' }, { field: 'status', op: 'ne', value: 'Completed' }] },
  { id: 'f:neg', name: 'Negative Float', match: 'all', rules: [{ field: 'tf', op: 'lt', value: '0' }] },
  { id: 'f:ns', name: 'Not Started', match: 'all', rules: [{ field: 'status', op: 'eq', value: 'Not Started' }] },
  { id: 'f:ip', name: 'In Progress', match: 'all', rules: [{ field: 'status', op: 'eq', value: 'In Progress' }] },
  { id: 'f:cp', name: 'Completed', match: 'all', rules: [{ field: 'status', op: 'eq', value: 'Completed' }] },
  { id: 'f:notdone', name: 'Not Completed', match: 'all', rules: [{ field: 'status', op: 'ne', value: 'Completed' }] },
  { id: 'f:ms', name: 'Milestones', match: 'all', rules: [{ field: 'type', op: 'contains', value: 'Milestone' }] },
  { id: 'f:cstr', name: 'Constrained Activities', match: 'all', rules: [{ field: 'cstr', op: 'notempty' }] },
  { id: 'f:nopred', name: 'Open Start (no predecessors)', match: 'all', rules: [{ field: 'predCount', op: 'eq', value: '0' }] },
  { id: 'f:nosucc', name: 'Open Finish (no successors)', match: 'all', rules: [{ field: 'succCount', op: 'eq', value: '0' }] },
  { id: 'f:shs', name: 'Should Have Started', match: 'all', rules: [{ field: 'status', op: 'eq', value: 'Not Started' }, { field: 'bl1s', op: 'lt', value: '@DD' }] },
  { id: 'f:shf', name: 'Should Have Finished', match: 'all', rules: [{ field: 'status', op: 'ne', value: 'Completed' }, { field: 'bl1f', op: 'le', value: '@DD' }] },
  { id: 'f:la2', name: 'Look Ahead – 2 Weeks', match: 'all', rules: [{ field: 'status', op: 'ne', value: 'Completed' }, { field: 'start', op: 'le', value: '@DD+14' }] },
  { id: 'f:la4', name: 'Look Ahead – 4 Weeks', match: 'all', rules: [{ field: 'status', op: 'ne', value: 'Completed' }, { field: 'start', op: 'le', value: '@DD+28' }] },
  { id: 'f:late', name: 'Behind Baseline Finish', match: 'all', rules: [{ field: 'vbl1f', op: 'lt', value: '0' }] },
  { id: 'f:nores', name: 'Without Resources or Cost', match: 'all', rules: [{ field: 'bc', op: 'eq', value: '0' }, { field: 'type', op: 'notcontains', value: 'Milestone' }] },
];

function dateValue(v: string, dd: string): number | null {
  const m = v.trim().match(/^@DD\s*([+-]\s*\d+)?$/i);
  if (m) return toMin(dd) + (m[1] ? Number(m[1].replace(/\s/g, '')) * 1440 : 0);
  if (/^\d{4}-\d{2}-\d{2}/.test(v.trim())) return toMin(v.trim().length === 10 ? v.trim() + 'T00:00' : v.trim());
  return null;
}

export function ruleMatches(rule: FilterRule, a: Activity, c: FieldCtx): boolean {
  const f = c.fields.get(rule.field);
  if (!f) return true;
  const raw = fieldValue(f, a, c);
  const empty = raw === null || raw === '' || (typeof raw === 'number' && isNaN(raw));
  if (rule.op === 'empty') return empty;
  if (rule.op === 'notempty') return !empty;
  const v = rule.value ?? '';
  if (f.type === 'bool') {
    const want = /^(true|yes|y|1)$/i.test(v.trim());
    const is = !!raw;
    return rule.op === 'ne' ? is !== want : is === want;
  }
  if (f.type === 'text' || typeof raw === 'string' && f.type !== 'date') {
    const s = String(raw ?? '').toLowerCase();
    const t = v.toLowerCase();
    switch (rule.op) {
      case 'eq':
        return s === t;
      case 'ne':
        return s !== t;
      case 'contains':
        return s.includes(t);
      case 'notcontains':
        return !s.includes(t);
      case 'gt':
        return s > t;
      case 'ge':
        return s >= t;
      case 'lt':
        return s < t;
      case 'le':
        return s <= t;
    }
    return true;
  }
  let x: number | null;
  let y: number | null;
  if (f.type === 'date') {
    x = empty ? null : toMin(String(raw));
    y = dateValue(v, c.project.dataDate);
    // compare by whole day for equality
    if (x != null && y != null && (rule.op === 'eq' || rule.op === 'ne')) {
      const same = Math.floor(x / 1440) === Math.floor(y / 1440);
      return rule.op === 'eq' ? same : !same;
    }
  } else {
    x = empty ? null : Number(raw);
    y = Number(v);
    if (f.type === 'duration' || f.type === 'float') y = y * c.hpd(a);
    if (isNaN(y)) y = null;
  }
  if (rule.op === 'contains' || rule.op === 'notcontains') {
    const has = String(raw ?? '').toLowerCase().includes(v.toLowerCase());
    return rule.op === 'contains' ? has : !has;
  }
  if (x == null || y == null) return rule.op === 'ne';
  switch (rule.op) {
    case 'eq':
      return Math.abs(x - y) < 1e-9;
    case 'ne':
      return Math.abs(x - y) >= 1e-9;
    case 'gt':
      return x > y;
    case 'ge':
      return x >= y;
    case 'lt':
      return x < y;
    case 'le':
      return x <= y;
  }
  return true;
}

export function filterMatches(f: Filter, a: Activity, c: FieldCtx): boolean {
  if (!f.rules.length) return true;
  return f.match === 'any' ? f.rules.some((r) => ruleMatches(r, a, c)) : f.rules.every((r) => ruleMatches(r, a, c));
}

/** Apply several filters combined with all / any (P6 "Filters" dialog) */
export function applyFilters(acts: Activity[], filters: Filter[], match: 'all' | 'any', c: FieldCtx): Activity[] {
  if (!filters.length) return acts;
  return acts.filter((a) => (match === 'any' ? filters.some((f) => filterMatches(f, a, c)) : filters.every((f) => filterMatches(f, a, c))));
}

/** Sort comparator over field keys */
export function sortActivities(acts: Activity[], sort: { key: string; dir: 'asc' | 'desc' }[], c: FieldCtx): Activity[] {
  if (!sort.length) return acts;
  const keyed = acts.map((a) => ({
    a,
    k: sort.map((s) => {
      const f = c.fields.get(s.key);
      const v = f ? fieldValue(f, a, c) : null;
      if (v == null || v === '') return null;
      if (f?.type === 'date') return toMin(String(v));
      if (typeof v === 'boolean') return v ? 1 : 0;
      return v;
    }),
  }));
  keyed.sort((x, y) => {
    for (let i = 0; i < sort.length; i++) {
      const A = x.k[i];
      const B = y.k[i];
      if (A === B) continue;
      if (A == null) return 1; // blanks last
      if (B == null) return -1;
      const r = typeof A === 'number' && typeof B === 'number' ? A - B : String(A).localeCompare(String(B), undefined, { numeric: true });
      if (r) return sort[i].dir === 'desc' ? -r : r;
    }
    return 0;
  });
  return keyed.map((x) => x.a);
}
