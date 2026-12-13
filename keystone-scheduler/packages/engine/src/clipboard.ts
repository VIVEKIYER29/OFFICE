import { nextActivityId } from './numbering';
import type { Activity, Assignment, Expense, Project, RelType, Relationship } from './types';

/**
 * Activity table commands from the P6 right-click menu: copy / paste, move (cut + paste), delete,
 * dissolve, link and unlink.
 */
export interface ActivityClip {
  activities: Activity[];
  relationships: Relationship[];
  assignments: Assignment[];
  expenses: Expense[];
}

const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

/** Copy activities with the relationships between them, their resource assignments and expenses */
export function copyActivities(p: Project, ids: string[]): ActivityClip {
  const set = new Set(ids);
  const order = new Map(ids.map((id, i) => [id, i]));
  return structuredClone({
    activities: p.activities.filter((a) => set.has(a.id)).sort((a, b) => order.get(a.id)! - order.get(b.id)!),
    relationships: p.relationships.filter((r) => set.has(r.predId) && set.has(r.succId)),
    assignments: p.assignments.filter((x) => set.has(x.activityId)),
    expenses: (p.expenses || []).filter((x) => set.has(x.activityId)),
  });
}

/**
 * Paste copies into a WBS element. Copies get new Activity IDs (project auto-numbering) and start
 * as not started (actuals cleared, remaining = budget); relationships among the copied activities,
 * resource assignments and expenses come along.
 */
export function pasteActivities(p: Project, clip: ActivityClip, wbsId: string | null, after?: Activity | null): { project: Project; newIds: string[] } {
  let q: Project = { ...p, activities: [...p.activities], relationships: [...p.relationships], assignments: [...p.assignments], expenses: [...(p.expenses || [])] };
  const map = new Map<string, string>();
  let prev = after ?? null;
  for (const src of clip.activities) {
    const id = uid();
    map.set(src.id, id);
    const a: Activity = {
      ...structuredClone(src),
      id,
      code: nextActivityId(q, prev),
      wbsId,
      status: 'NotStarted',
      actualStart: null,
      actualFinish: null,
      remainingDuration: src.originalDuration,
      physicalPercent: 0,
      steps: src.steps?.map((s) => ({ ...s, id: uid(), percentComplete: 0 })),
      levelStart: null,
      unleveledStart: null,
      unleveledFinish: null,
    };
    q.activities.push(a);
    prev = a;
  }
  for (const r of clip.relationships) q.relationships.push({ ...r, id: uid(), predId: map.get(r.predId)!, succId: map.get(r.succId)!, driving: false });
  for (const x of clip.assignments) q.assignments.push({ ...x, id: uid(), activityId: map.get(x.activityId)!, actualUnits: 0, remainingUnits: x.budgetedUnits });
  for (const e of clip.expenses) q.expenses!.push({ ...e, id: uid(), activityId: map.get(e.activityId)!, actualCost: 0, remainingCost: e.budgetCost });
  q = { ...q };
  return { project: q, newIds: clip.activities.map((a) => map.get(a.id)!) };
}

/** Cut + paste = move the activities themselves (IDs and logic kept) into a WBS element */
export function moveActivities(p: Project, ids: string[], wbsId: string | null): Project {
  const set = new Set(ids);
  return { ...p, activities: p.activities.map((a) => (set.has(a.id) ? { ...a, wbsId } : a)) };
}

export function deleteActivities(p: Project, ids: string[]): Project {
  const set = new Set(ids);
  return {
    ...p,
    activities: p.activities.filter((a) => !set.has(a.id)),
    relationships: p.relationships.filter((r) => !set.has(r.predId) && !set.has(r.succId)),
    assignments: p.assignments.filter((x) => !set.has(x.activityId)),
    expenses: (p.expenses || []).filter((x) => !set.has(x.activityId)),
  };
}

/**
 * P6 Dissolve: delete the activity but keep the logic flowing through it. Each predecessor is linked
 * to each successor; the new relationship starts like the predecessor's link (F or S of the
 * predecessor) and ends like the successor's link (S or F of the successor); lags are added.
 */
export function dissolveActivities(p: Project, ids: string[]): Project {
  let q = p;
  for (const id of ids) {
    const preds = q.relationships.filter((r) => r.succId === id);
    const succs = q.relationships.filter((r) => r.predId === id);
    const added: Relationship[] = [];
    for (const a of preds)
      for (const b of succs) {
        if (a.predId === b.succId) continue;
        const type = `${a.type[0]}${b.type[1]}` as RelType;
        const exists = [...q.relationships, ...added].some((r) => r.predId === a.predId && r.succId === b.succId && r.type === type);
        if (!exists) added.push({ id: uid(), predId: a.predId, succId: b.succId, type, lag: a.lag + b.lag });
      }
    q = deleteActivities({ ...q, relationships: [...q.relationships, ...added] }, [id]);
  }
  return q;
}

/** Link activities in the given order with Finish-to-Start relationships (P6 Link Activities) */
export function linkActivities(p: Project, ids: string[]): { project: Project; added: number } {
  const rels = [...p.relationships];
  let added = 0;
  for (let i = 1; i < ids.length; i++) {
    const predId = ids[i - 1];
    const succId = ids[i];
    if (rels.some((r) => r.predId === predId && r.succId === succId)) continue;
    rels.push({ id: uid(), predId, succId, type: 'FS', lag: 0 });
    added++;
  }
  return { project: { ...p, relationships: rels }, added };
}

/** Remove every relationship between the given activities (P6 Unlink Activities) */
export function unlinkActivities(p: Project, ids: string[]): { project: Project; removed: number } {
  const set = new Set(ids);
  const keep = p.relationships.filter((r) => !(set.has(r.predId) && set.has(r.succId)));
  return { project: { ...p, relationships: keep }, removed: p.relationships.length - keep.length };
}
