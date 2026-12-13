import type { Activity, Project } from './types';
import { DEFAULT_PROJECT_DEFAULTS } from './types';

/**
 * P6 auto-numbering for new Activity IDs (Project → Defaults):
 *  - "Increment Activity ID based on selected activity": selected ID's number + increment
 *    (e.g. A1010 → A1020), skipping any ID already used
 *  - otherwise: highest number used with the prefix + increment; prefix + suffix when none exists
 */
export function nextActivityId(p: Project, selected?: Activity | null): string {
  const d = { ...DEFAULT_PROJECT_DEFAULTS, ...(p.defaults || {}) };
  const used = new Set(p.activities.map((a) => a.code.toLowerCase()));
  const inc = Math.max(1, Math.round(d.idIncrement || 10));
  const esc = d.idPrefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`^${esc}(\\d+)$`, 'i');
  const width = String(d.idSuffix).length;
  const make = (n: number) => `${d.idPrefix}${String(n).padStart(width, '0')}`;
  let n: number;
  const sm = selected?.code.match(re);
  if (d.incrementFromSelected && sm) n = Number(sm[1]) + inc;
  else {
    const nums = p.activities.map((a) => a.code.match(re)).filter(Boolean).map((m) => Number(m![1]));
    n = nums.length ? Math.max(...nums) + inc : d.idSuffix;
  }
  let guard = 0;
  while (used.has(make(n).toLowerCase()) && guard++ < 100000) n += sm && d.incrementFromSelected ? 1 : inc;
  return make(n);
}

/** Renumber Activity IDs of the given activities (in the given order): prefix + start, start + increment … */
export function renumberActivityIds(p: Project, ids: string[], prefix: string, start: number, increment: number): Project {
  const set = new Set(ids);
  const others = new Set(p.activities.filter((a) => !set.has(a.id)).map((a) => a.code.toLowerCase()));
  const width = String(start).length;
  const map = new Map<string, string>();
  let n = start;
  for (const id of ids) {
    let code = `${prefix}${String(n).padStart(width, '0')}`;
    while (others.has(code.toLowerCase())) {
      n += increment;
      code = `${prefix}${String(n).padStart(width, '0')}`;
    }
    map.set(id, code);
    n += increment;
  }
  return { ...p, activities: p.activities.map((a) => (map.has(a.id) ? { ...a, code: map.get(a.id)! } : a)) };
}
