import type { Project, WBSNode } from './types';

/**
 * Changing the level of WBS elements and activities (P6 WBS "Promote / Demote / Move Up / Move Down").
 *
 *  WBS
 *   - Demote (level n → n+1): becomes the last child of the WBS element just above it (its previous sibling)
 *   - Promote (level n → n-1): becomes a sibling of its parent, placed directly after the parent
 *   - Move up / down: swaps places with the neighbouring element at the same level
 *   Children and activities move with the element.
 *  Activities
 *   - Promote: moves to the parent of its WBS element (one level up; level 1 → project level)
 *   - Demote: moves into the first WBS element one level below its current one
 *
 * All functions return a new project or throw WbsMoveError with a user-facing message.
 * WBS codes are kept as they are (like P6 WBS short codes); the WBS path updates automatically.
 */
export class WbsMoveError extends Error {}

const order = (a: WBSNode, b: WBSNode) => a.seq - b.seq || a.code.localeCompare(b.code, undefined, { numeric: true });

function siblings(p: Project, parentId: string | null): WBSNode[] {
  return p.wbs.filter((w) => (w.parentId ?? null) === parentId).sort(order);
}
/** rewrite seq 1..n in the given order */
function renumber(p: Project, list: WBSNode[]): Project {
  const seq = new Map(list.map((w, i) => [w.id, i + 1]));
  return { ...p, wbs: p.wbs.map((w) => (seq.has(w.id) ? { ...w, seq: seq.get(w.id)! } : w)) };
}
function getNode(p: Project, id: string): WBSNode {
  const n = p.wbs.find((w) => w.id === id);
  if (!n) throw new WbsMoveError('WBS element not found');
  return n;
}

export function wbsLevel(p: Project, id: string | null): number {
  let lvl = 0;
  let cur = id ? p.wbs.find((w) => w.id === id) : undefined;
  while (cur && lvl < 100) {
    lvl++;
    cur = cur.parentId ? p.wbs.find((w) => w.id === cur!.parentId) : undefined;
  }
  return lvl;
}

export function demoteWbs(p: Project, id: string): Project {
  const n = getNode(p, id);
  const sib = siblings(p, n.parentId ?? null);
  const i = sib.findIndex((w) => w.id === id);
  if (i <= 0) throw new WbsMoveError(`${n.code} ${n.name} has no WBS element above it at the same level to move under.`);
  const newParent = sib[i - 1];
  const kids = siblings(p, newParent.id);
  let q: Project = { ...p, wbs: p.wbs.map((w) => (w.id === id ? { ...w, parentId: newParent.id } : w)) };
  q = renumber(q, [...kids, { ...n, parentId: newParent.id }]);
  q = renumber(q, sib.filter((w) => w.id !== id));
  return q;
}

export function promoteWbs(p: Project, id: string): Project {
  const n = getNode(p, id);
  if (!n.parentId) throw new WbsMoveError(`${n.code} ${n.name} is already at level 1.`);
  const parent = getNode(p, n.parentId);
  const newParentId = parent.parentId ?? null;
  const oldSibs = siblings(p, n.parentId).filter((w) => w.id !== id);
  const target = siblings(p, newParentId);
  const at = target.findIndex((w) => w.id === parent.id) + 1;
  const moved = { ...n, parentId: newParentId };
  let q: Project = { ...p, wbs: p.wbs.map((w) => (w.id === id ? moved : w)) };
  q = renumber(q, [...target.slice(0, at), moved, ...target.slice(at)]);
  q = renumber(q, oldSibs);
  return q;
}

export function moveWbs(p: Project, id: string, dir: 'up' | 'down'): Project {
  const n = getNode(p, id);
  const sib = siblings(p, n.parentId ?? null);
  const i = sib.findIndex((w) => w.id === id);
  const j = dir === 'up' ? i - 1 : i + 1;
  if (j < 0 || j >= sib.length) throw new WbsMoveError(`${n.code} ${n.name} is already the ${dir === 'up' ? 'first' : 'last'} element at this level.`);
  const list = [...sib];
  [list[i], list[j]] = [list[j], list[i]];
  return renumber(p, list);
}

export function promoteActivity(p: Project, activityId: string): Project {
  const a = p.activities.find((x) => x.id === activityId);
  if (!a) throw new WbsMoveError('Activity not found');
  if (!a.wbsId) throw new WbsMoveError(`${a.code} is already at the project level.`);
  const w = p.wbs.find((x) => x.id === a.wbsId);
  return { ...p, activities: p.activities.map((x) => (x.id === activityId ? { ...x, wbsId: w?.parentId ?? null } : x)) };
}

export function demoteActivity(p: Project, activityId: string): Project {
  const a = p.activities.find((x) => x.id === activityId);
  if (!a) throw new WbsMoveError('Activity not found');
  const kids = siblings(p, a.wbsId ?? null);
  if (!kids.length) {
    const w = a.wbsId ? p.wbs.find((x) => x.id === a.wbsId) : null;
    throw new WbsMoveError(`${w ? `${w.code} ${w.name}` : 'The project level'} has no WBS element below it. Add one with "+ WBS" first.`);
  }
  return { ...p, activities: p.activities.map((x) => (x.id === activityId ? { ...x, wbsId: kids[0].id } : x)) };
}
