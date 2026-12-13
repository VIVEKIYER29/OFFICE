import { calc as calcFn, lineUsage, num, type Calc } from "./calc";
import { cpm, type CpmResult } from "./cpm";
import type { Project } from "./types";

const DAY = 86400000;
export const parseDate = (s: string) => {
  const [y, m, d] = (s || "").split("-").map(Number);
  return y ? new Date(Date.UTC(y, (m || 1) - 1, d || 1)) : new Date(Date.UTC(2027, 0, 1));
};
export const isoDate = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (s: string, n: number) => isoDate(new Date(parseDate(s).getTime() + Math.round(n) * DAY));
export const dayOffset = (start: string, date: string) => Math.round((parseDate(date).getTime() - parseDate(start).getTime()) / DAY);
export const fmtDate = (s: string) =>
  parseDate(s).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "2-digit", timeZone: "UTC" });

/** A value spent evenly between two day offsets (end exclusive); a zero-length span is spent at `start`. */
export interface Span { start: number; end: number; sell: number; cost: number; itemId?: string; resId?: string; qty?: number; prelim?: boolean }

export interface Month { label: string; start: number; end: number; key: string }

export function monthsBetween(start: string, days: number): Month[] {
  const s = parseDate(start);
  const out: Month[] = [];
  let y = s.getUTCFullYear(), m = s.getUTCMonth();
  const endT = s.getTime() + Math.max(days, 1) * DAY;
  for (let guard = 0; guard < 600; guard++) {
    const a = Date.UTC(y, m, 1), b = Date.UTC(y, m + 1, 1);
    if (a >= endT) break;
    out.push({
      label: new Date(a).toLocaleDateString("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" }),
      key: new Date(a).toISOString().slice(0, 7),
      start: Math.round((Math.max(a, s.getTime()) - s.getTime()) / DAY),
      end: Math.round((b - s.getTime()) / DAY)
    });
    m++; if (m > 11) { m = 0; y++; }
  }
  return out;
}

/** Fraction of a span that falls in [a, b). */
export function overlap(sp: Span, a: number, b: number): number {
  if (sp.end <= sp.start) return sp.start >= a && sp.start < b ? 1 : 0;
  const lo = Math.max(sp.start, a), hi = Math.min(sp.end, b);
  return hi > lo ? (hi - lo) / (sp.end - sp.start) : 0;
}

export interface Timeline {
  c: Calc;
  cp: CpmResult;
  finish: number; // days
  spans: Span[]; // money
  resSpans: Span[]; // resource quantities (qty field), one per item × resource
  months: Month[];
}

export function timeline(p: Project, c: Calc = calcFn(p)): Timeline {
  const cp = cpm(p.activities, p.settings.startDate);
  const finish = Math.max(cp.finish, 30);
  const spans: Span[] = [];
  const resSpans: Span[] = [];
  const byRes: Record<string, Project["resources"][number]> = {};
  p.resources.forEach((r) => (byRes[r.id] = r));
  const when = (actId: string) => {
    const a = cp.acts[actId];
    return a ? { start: a.es, end: a.ef } : { start: 0, end: finish };
  };
  for (const row of p.items) {
    if (row.kind !== "item") continue;
    const x = c.items[row.id];
    const par = c.parentOf[row.id];
    // a Level 2 item is carried out in its own activity, or else its Level 1 item's
    const parAct = par ? (p.items.find((i) => i.id === par) as typeof row | undefined)?.activityId || "" : "";
    const w = when(row.activityId || parAct);
    if (!x.secondary) {
      // a Level 1 item's money follows its Level 2 items where they have their own activities
      const kidSpans = (c.kids[row.id] || []).map((k) => p.items.find((i) => i.id === k) as typeof row).filter((k) => k.activityId && cp.acts[k.activityId]);
      let restSell = x.amount, restCost = x.costAmt;
      const whole = Math.max(x.qty * x.autoRate, x.subAmount) || 1; // own build-up + Level 2 total, before any manual rate
      for (const k of kidSpans) {
        const kx = c.items[k.id];
        const sell = x.amount * (kx.amount / whole);
        spans.push({ ...when(k.activityId), sell, cost: kx.costAmt, itemId: row.id });
        restSell -= sell; restCost -= kx.costAmt;
      }
      spans.push({ ...w, sell: restSell, cost: restCost, itemId: row.id });
    }
    for (const b of row.build) {
      const u = lineUsage(b) * (1 + num(b.waste) / 100) * x.qty;
      if (u) explode(b.resId, u, 0, (resId, qty) => resSpans.push({ ...w, sell: 0, cost: 0, qty, resId, itemId: row.id }));
    }
  }
  // composite resources (gangs) count both as themselves and as their components
  function explode(resId: string, qty: number, depth: number, push: (id: string, q: number) => void) {
    push(resId, qty);
    const r = byRes[resId];
    if (!r || depth > 8) return;
    for (const comp of r.components) explode(comp.resId, qty * num(comp.qty), depth + 1, push);
  }
  const sep = p.markup.prelimSpread === "separate";
  for (const pr of p.prelims) {
    const a = c.prelims[pr.id].amount;
    const sell = sep ? a * c.globalFactor : 0;
    if (pr.kind === "fixed") spans.push({ start: 0, end: 0, sell, cost: a, prelim: true });
    else spans.push({ start: 0, end: finish, sell, cost: a, prelim: true });
  }
  return { c, cp, finish, spans, resSpans, months: monthsBetween(p.settings.startDate, finish) };
}

export interface CashRow { month: Month; sell: number; cost: number; cumSell: number; cumCost: number }

export function cashflow(t: Timeline): CashRow[] {
  let cs = 0, cc = 0;
  return t.months.map((m) => {
    let sell = 0, cost = 0;
    for (const sp of t.spans) {
      const f = overlap(sp, m.start, m.end);
      if (f) { sell += sp.sell * f; cost += sp.cost * f; }
    }
    cs += sell; cc += cost;
    return { month: m, sell, cost, cumSell: cs, cumCost: cc };
  });
}

/** Planned (sell, cost) value of work up to a day offset — the PV in earned-value terms. */
export function plannedTo(t: Timeline, day: number, measuredOnly = false) {
  let sell = 0, cost = 0;
  for (const sp of t.spans) {
    if (measuredOnly && sp.prelim) continue;
    const f = sp.end <= sp.start ? (sp.start < day ? 1 : 0)
      : Math.max(0, Math.min(1, (day - sp.start) / (sp.end - sp.start)));
    sell += sp.sell * f; cost += sp.cost * f;
  }
  return { sell, cost };
}

/** Monthly quantity of each resource needed (e.g. labour hours) from the programme. */
export function histogram(t: Timeline, resIds: string[]): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  resIds.forEach((id) => (out[id] = t.months.map(() => 0)));
  for (const sp of t.resSpans) {
    const arr = out[sp.resId!];
    if (!arr) continue;
    t.months.forEach((m, k) => (arr[k] += (sp.qty || 0) * overlap(sp, m.start, m.end)));
  }
  return out;
}
