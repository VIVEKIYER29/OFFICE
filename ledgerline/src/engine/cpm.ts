import { num } from "./calc";
import type { Activity } from "./types";

export interface ActCalc {
  es: number; ef: number; ls: number; lf: number; tf: number; ff: number; critical: boolean; dur: number;
}
export interface CpmResult {
  acts: Record<string, ActCalc>;
  finish: number; // project duration in days
  order: string[]; // topological order
  cycle: string[]; // activity ids caught in a loop (empty if none)
}

/** Critical path method: forward and backward pass with FS / SS / FF / SF links and lags (days). */
export function cpm(list: Activity[], startDate?: string): CpmResult {
  const day0 = startDate ? Date.parse(startDate + "T00:00:00Z") : NaN;
  const snet = (a: Activity) => (a.notBefore && Number.isFinite(day0) ? Math.round((Date.parse(a.notBefore + "T00:00:00Z") - day0) / 86400000) : 0);
  const ids = new Set(list.map((a) => a.id));
  const byId: Record<string, Activity> = {};
  list.forEach((a) => (byId[a.id] = a));
  const succ: Record<string, { to: string; type: string; lag: number }[]> = {};
  const indeg: Record<string, number> = {};
  list.forEach((a) => { succ[a.id] = []; indeg[a.id] = 0; });
  list.forEach((a) =>
    a.preds.forEach((p) => {
      if (!ids.has(p.actId) || p.actId === a.id) return;
      succ[p.actId].push({ to: a.id, type: p.type, lag: num(p.lag) });
      indeg[a.id]++;
    })
  );
  const order: string[] = [];
  const q = list.filter((a) => indeg[a.id] === 0).map((a) => a.id);
  const deg = { ...indeg };
  while (q.length) {
    const id = q.shift()!;
    order.push(id);
    for (const s of succ[id]) if (--deg[s.to] === 0) q.push(s.to);
  }
  const cycle = list.filter((a) => !order.includes(a.id)).map((a) => a.id);
  const acts: Record<string, ActCalc> = {};
  const D = (id: string) => Math.max(0, num(byId[id].dur));
  for (const id of order) acts[id] = { es: 0, ef: 0, ls: 0, lf: 0, tf: 0, ff: 0, critical: false, dur: D(id) };
  // forward pass
  for (const id of order) {
    const a = acts[id];
    let es = Math.max(0, snet(byId[id]) || 0);
    for (const p of byId[id].preds) {
      const pa = acts[p.actId];
      if (!pa || p.actId === id) continue;
      const lag = num(p.lag);
      const v = p.type === "SS" ? pa.es + lag
        : p.type === "FF" ? pa.ef + lag - a.dur
        : p.type === "SF" ? pa.es + lag - a.dur
        : pa.ef + lag;
      es = Math.max(es, v);
    }
    a.es = es;
    a.ef = es + a.dur;
  }
  const finish = order.reduce((m, id) => Math.max(m, acts[id].ef), 0);
  // backward pass
  for (const id of [...order].reverse()) {
    const a = acts[id];
    let lf = finish;
    for (const s of succ[id]) {
      const sa = acts[s.to];
      if (!sa) continue;
      const v = s.type === "SS" ? sa.ls - s.lag + a.dur
        : s.type === "FF" ? sa.lf - s.lag
        : s.type === "SF" ? sa.lf - s.lag + a.dur
        : sa.ls - s.lag;
      lf = Math.min(lf, v);
    }
    a.lf = lf;
    a.ls = lf - a.dur;
    a.tf = a.ls - a.es;
    a.critical = a.tf <= 0.0001;
  }
  // free float: room before the earliest successor is delayed
  for (const id of order) {
    const a = acts[id];
    let ff = finish - a.ef;
    for (const s of succ[id]) {
      const sa = acts[s.to];
      if (!sa) continue;
      const v = s.type === "SS" ? sa.es - s.lag - a.es
        : s.type === "FF" ? sa.ef - s.lag - a.ef
        : s.type === "SF" ? sa.ef - s.lag - a.es
        : sa.es - s.lag - a.ef;
      ff = Math.min(ff, v);
    }
    a.ff = Math.max(0, ff);
  }
  return { acts, finish, order, cycle };
}
