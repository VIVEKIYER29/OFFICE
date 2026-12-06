import { toMin } from './calendar';
import type { Activity, Project } from './types';

/**
 * P6 "Calculate multiple float paths".
 * Works backwards from the end activity (chosen, or the activity finishing last).
 *  - Free Float mode: relative float of an activity = smallest (relationship free float + relative
 *    float of the successor) along any chain to the end activity. Path 1 = relative float 0
 *    (the driving path), path 2 = next smallest, and so on.
 *  - Total Float mode: paths are grouped by total float, smallest first.
 * Only activities that lead to the end activity get a path. Path order = order by early start.
 * Mutates the project's activities (floatPath, floatPathOrder).
 */
export function computeFloatPaths(p: Project): string | null {
  const opt = p.scheduleOptions;
  for (const a of p.activities) {
    a.floatPath = null;
    a.floatPathOrder = null;
  }
  if (!opt.calcMultipleFloatPaths) return null;
  const live = p.activities.filter((a) => a.status !== 'Completed' && a.type !== 'WBSSummary' && a.type !== 'LevelOfEffort');
  const byId = new Map(live.map((a) => [a.id, a]));
  let end: Activity | undefined = opt.floatPathEndActivityId ? byId.get(opt.floatPathEndActivityId) : undefined;
  if (!end)
    end = live.reduce<Activity | undefined>((m, a) => (a.earlyFinish && (!m || toMin(a.earlyFinish) > toMin(m.earlyFinish!)) ? a : m), undefined);
  if (!end) return null;
  const succs = new Map<string, { s: string; gap: number }[]>();
  for (const r of p.relationships) {
    if (!byId.has(r.predId) || !byId.has(r.succId) || r.relFreeFloat == null) continue;
    if (!succs.has(r.predId)) succs.set(r.predId, []);
    succs.get(r.predId)!.push({ s: r.succId, gap: Math.max(0, r.relFreeFloat) });
  }
  // relative float by memoised DFS towards the end activity
  const rf = new Map<string, number | null>();
  const visiting = new Set<string>();
  const calc = (id: string): number | null => {
    if (id === end!.id) return 0;
    if (rf.has(id)) return rf.get(id)!;
    if (visiting.has(id)) return null;
    visiting.add(id);
    let best: number | null = null;
    for (const e of succs.get(id) || []) {
      const v = calc(e.s);
      if (v != null && (best == null || v + e.gap < best)) best = v + e.gap;
    }
    visiting.delete(id);
    rf.set(id, best);
    return best;
  };
  const members: { a: Activity; key: number }[] = [];
  for (const a of live) {
    const r = calc(a.id);
    if (r == null) continue;
    const key = opt.floatPathMode === 'TotalFloat' ? Math.round((a.totalFloat ?? 0) * 100) / 100 : Math.round(r * 100) / 100;
    members.push({ a, key });
  }
  const distinct = [...new Set(members.map((m) => m.key))].sort((x, y) => x - y).slice(0, Math.max(1, opt.floatPathCount ?? 10));
  for (let i = 0; i < distinct.length; i++) {
    const group = members.filter((m) => m.key === distinct[i]).map((m) => m.a);
    group.sort((x, y) => toMin(x.earlyStart || x.start || '1970-01-01') - toMin(y.earlyStart || y.start || '1970-01-01') || x.code.localeCompare(y.code));
    group.forEach((a, j) => {
      a.floatPath = i + 1;
      a.floatPathOrder = j + 1;
    });
  }
  return `Multiple float paths (${opt.floatPathMode === 'TotalFloat' ? 'total float' : 'free float'}) to ${end.code}: ${distinct.length} paths, ${members.length} activities.`;
}
