import type { Project, Relationship } from './types';

/**
 * Driving logic helpers (P6 "Trace Logic" / driving predecessor & successor).
 * A relationship is driving when it sets the successor's date (relationship free float = 0),
 * as calculated by the scheduler (Relationship.driving).
 */
const byCode = (p: Project) => {
  const m = new Map(p.activities.map((a) => [a.id, a]));
  return (id: string) => m.get(id);
};

export function drivingPredecessors(p: Project, id: string): Relationship[] {
  const get = byCode(p);
  return p.relationships.filter((r) => r.succId === id && r.driving).sort((x, y) => (get(x.predId)?.code ?? '').localeCompare(get(y.predId)?.code ?? '', undefined, { numeric: true }));
}

export function drivingSuccessors(p: Project, id: string): Relationship[] {
  const get = byCode(p);
  return p.relationships.filter((r) => r.predId === id && r.driving).sort((x, y) => (get(x.succId)?.code ?? '').localeCompare(get(y.succId)?.code ?? '', undefined, { numeric: true }));
}

const fmt = (iso?: string | null) => {
  if (!iso) return '';
  const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}-${M[Number(m) - 1]}-${y.slice(2)}`;
};
const relText = (r: Relationship, hpd: number) => {
  const lag = Math.round((r.lag / hpd) * 100) / 100;
  return `${r.type}${lag ? ` ${lag > 0 ? 'plus' : 'minus'} ${Math.abs(lag)}d lag` : ''}`;
};

/** Plain-language reason for an activity's dates ("Why it sits here") */
export function whyItSitsHere(p: Project, id: string, hpd = 8): string {
  const get = byCode(p);
  const a = get(id);
  if (!a) return '';
  if (a.status === 'Completed') return `Completed: actual start ${fmt(a.actualStart)}, actual finish ${fmt(a.actualFinish)}.`;
  const drv = drivingPredecessors(p, id);
  const when = a.status === 'InProgress' ? `remaining work from ${fmt(a.remainingEarlyStart)}` : `starting ${fmt(a.start)}`;
  if (drv.length) {
    const parts = drv.map((r) => {
      const o = get(r.predId);
      return `${o?.code} ${o?.name} (${relText(r, hpd)})`;
    });
    return `Driven by ${parts.join(' and ')}, ${when}.`;
  }
  if (a.levelStart) return `Delayed by resource levelling, ${when}.`;
  const c = [
    { t: a.constraint, d: a.constraintDate },
    { t: a.secondaryConstraint, d: a.secondaryConstraintDate },
  ].find((k) => k.t && k.t !== 'None' && k.d && (k.d === a.start || k.d === a.finish || k.t.startsWith('Mandatory')));
  if (c) return `Held by its ${c.t!.replace(/([A-Z])/g, ' $1').trim().replace('On Or', 'On or')} constraint (${fmt(c.d)}), ${when}.`;
  if (a.status === 'InProgress') return `In progress since ${fmt(a.actualStart)}; no predecessor drives the remaining work, which continues from the data date (${fmt(p.dataDate)}).`;
  const preds = p.relationships.filter((r) => r.succId === id).length;
  if (!preds) return `No predecessors (open start): it starts as early as the data date allows, ${when}.`;
  return `Not driven by any predecessor: it starts at the data date (${fmt(p.dataDate)}) because all its predecessors are complete or have float to it, ${when}.`;
}

/** Activities on the driving path backward (to its start) or forward (to its end), in path order */
export function traceDriving(p: Project, id: string, dir: 'back' | 'forward'): string[] {
  const seen = new Set<string>([id]);
  const order: string[] = [id];
  const queue = [id];
  while (queue.length) {
    const cur = queue.shift()!;
    const next = dir === 'back' ? drivingPredecessors(p, cur).map((r) => r.predId) : drivingSuccessors(p, cur).map((r) => r.succId);
    for (const n of next)
      if (!seen.has(n)) {
        seen.add(n);
        order.push(n);
        queue.push(n);
      }
  }
  return order;
}


