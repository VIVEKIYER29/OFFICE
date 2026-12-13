import { blank, num, type Calc } from "./calc";
import { dayOffset, plannedTo, type Timeline } from "./schedule";
import {
  RES_TYPES, type Enquiry, type Project, type Quote, type ResType, type Subcontract, type Valuation, type Variation
} from "./types";

/* ---------------- variations ---------------- */
export const variationValue = (v: Variation) => v.lines.reduce((a, l) => a + num(l.qty) * num(l.rate), 0);

export function variationSummary(p: Project) {
  const s = { pending: 0, submitted: 0, approved: 0, rejected: 0, eotApproved: 0, eotClaimed: 0 };
  for (const v of p.variations) {
    s[v.status] += variationValue(v);
    if (v.status === "approved") s.eotApproved += num(v.eotDays);
    if (v.status !== "rejected") s.eotClaimed += num(v.eotDays);
  }
  return s;
}

/* ---------------- price adjustment (escalation) ---------------- */
/** Pn = a + Σ wᵢ·(Iᵢ/I₀ᵢ), with a = 1 − Σ wᵢ. Returns Pn for a valuation (1 = no change). */
export function escalationFactor(p: Project, v: Valuation): number {
  if (!p.indices.length) return 1;
  let sumW = 0, f = 0;
  for (const ix of p.indices) {
    const w = num(ix.weight), b = num(ix.base), cur = v.indices[ix.id];
    sumW += w;
    f += w * (b > 0 && !blank(cur) ? num(cur) / b : 1);
  }
  return 1 - sumW + f;
}

/* ---------------- interim payment certificates ---------------- */
export interface Ipc {
  work: number; // cumulative value of BOQ work
  variations: number;
  mos: number;
  escalation: number; // cumulative price adjustment
  gross: number;
  retention: number;
  advanceRecovery: number;
  net: number; // cumulative net before VAT
  previous: number; // net certified previously
  due: number; // this certificate before VAT
  vat: number;
  payable: number;
  factor: number; // escalation Pn for this period
  periodWork: number;
}

export function workValue(p: Project, c: Calc, v: Valuation | undefined): number {
  if (!v) return 0;
  let s = 0;
  for (const row of p.items) if (row.kind === "item" && !c.items[row.id].secondary) s += num(v.done[row.id]) * c.items[row.id].sellRate;
  return s;
}
export function varValue(p: Project, v: Valuation | undefined): number {
  if (!v) return 0;
  return p.variations.filter((x) => x.status === "approved")
    .reduce((a, x) => a + (variationValue(x) * num(v.varPct[x.id])) / 100, 0);
}

export function ipcs(p: Project, c: Calc): Ipc[] {
  const st = p.settings;
  const contract = c.sell;
  const advance = (contract * num(st.advance)) / 100;
  const retCap = num(st.retentionLimit) > 0 ? (contract * num(st.retentionLimit)) / 100 : Infinity;
  const out: Ipc[] = [];
  let esc = 0, prevNet = 0, prevBase = 0;
  for (const v of p.valuations) {
    const work = workValue(p, c, v);
    const variations = varValue(p, v);
    const base = work + variations;
    const factor = escalationFactor(p, v);
    esc += (base - prevBase) * (factor - 1);
    const periodWork = base - prevBase;
    prevBase = base;
    const mos = num(v.mos);
    const gross = base + mos + esc;
    const retention = Math.min((gross * num(st.retention)) / 100, retCap);
    const advanceRecovery = Math.min((gross * num(st.advanceRecovery)) / 100, advance);
    const net = gross - retention - advanceRecovery;
    const due = net - prevNet;
    const vat = (due * num(st.vat)) / 100;
    out.push({
      work, variations, mos, escalation: esc, gross, retention, advanceRecovery, net, previous: prevNet,
      due, vat, payable: due + vat, factor, periodWork
    });
    prevNet = net;
  }
  return out;
}

/* ---------------- subcontracts ---------------- */
export function subcontractCalc(p: Project, c: Calc, s: Subcontract) {
  let order = 0, mainValue = 0;
  const lines = s.lines.map((l) => {
    const x = c.items[l.itemId];
    const qty = blank(l.qty) ? x?.qty ?? 0 : num(l.qty);
    const value = qty * num(l.rate);
    const main = qty * (x?.sellRate ?? 0);
    order += value; mainValue += main;
    return { line: l, qty, value, main };
  });
  const vals = s.valuations.map((v, k) => {
    const gross = s.lines.reduce((a, l) => a + num(v.done[l.id]) * num(l.rate), 0);
    const ret = (gross * num(s.retention)) / 100;
    return { v, gross, ret, net: gross - ret, prev: 0 };
  });
  vals.forEach((x, k) => (x.prev = k ? vals[k - 1].net : 0));
  return { lines, order, mainValue, margin: mainValue - order, vals };
}

/* ---------------- cost control & earned value ---------------- */
export interface ItemControl {
  budget: number; // BAC: allowable cost = qty × cost rate
  earned: number; // EV: done qty × cost rate
  actual: number; // AC
  pct: number;
  cpi: number;
  etc: number;
  eac: number;
  vac: number;
  manualEtc: boolean;
}
export interface Control {
  items: Record<string, ItemControl>;
  general: number; // costs not allocated to a BOQ item
  prelimBudget: number;
  bac: number; ev: number; ac: number; pv: number;
  cpi: number; spi: number; cv: number; sv: number;
  etc: number; eac: number; vac: number;
  revenue: number; // contract value + approved variations
  forecastMargin: number;
  byType: Record<ResType, { budget: number; actual: number }>;
  asAt: string;
  byMonth: { key: string; actual: number }[];
}

export function control(p: Project, t: Timeline): Control {
  const c = t.c;
  const last = p.valuations[p.valuations.length - 1];
  const actualBy: Record<string, number> = {};
  let general = 0;
  const byType: Control["byType"] = {} as any;
  RES_TYPES.forEach((tp) => (byType[tp] = { budget: c.costByType[tp], actual: 0 }));
  const monthMap: Record<string, number> = {};
  for (const e of p.costs) {
    const a = num(e.amount);
    if (e.itemId && c.items[e.itemId]) actualBy[e.itemId] = (actualBy[e.itemId] || 0) + a;
    else general += a;
    byType[e.type].actual += a;
    const k = (e.date || "").slice(0, 7);
    if (k) monthMap[k] = (monthMap[k] || 0) + a;
  }
  const items: Record<string, ItemControl> = {};
  let bac = 0, ev = 0, ac = general, etcSum = 0;
  for (const row of p.items) {
    if (row.kind !== "item" || row.flag === "pcsum" || c.items[row.id].secondary) continue; // Level 2 cost sits in its Level 1 budget
    const x = c.items[row.id];
    const budget = x.costAmt;
    const done = last ? num(last.done[row.id]) : 0;
    const earned = done * x.costRate;
    const actual = actualBy[row.id] || 0;
    const cpi = actual > 0 ? earned / actual : 1;
    const manualEtc = !blank(p.etc[row.id]);
    const etc = manualEtc ? num(p.etc[row.id]) : Math.max(0, budget - earned) / (cpi > 0 ? cpi : 1);
    items[row.id] = {
      budget, earned, actual, pct: x.qty ? (done / x.qty) * 100 : 0, cpi, etc,
      eac: actual + etc, vac: budget - (actual + etc), manualEtc
    };
    bac += budget; ev += earned; ac += actual; etcSum += etc;
  }
  // preliminaries are earned in proportion to time elapsed
  const asAt = last?.date || p.settings.startDate;
  const day = dayOffset(p.settings.startDate, asAt);
  const prelimBudget = c.prelimCost;
  const prelimEarned = prelimBudget * Math.max(0, Math.min(1, day / t.finish));
  bac += prelimBudget; ev += prelimEarned;
  const prelimEtc = Math.max(0, prelimBudget - prelimEarned);
  etcSum += prelimEtc;
  const pv = plannedTo(t, day).cost;
  const cpi = ac > 0 ? ev / ac : 1;
  const spi = pv > 0 ? ev / pv : 1;
  const eac = ac + etcSum;
  const approved = p.variations.filter((v) => v.status === "approved");
  const revenue = c.sell + approved.reduce((a, v) => a + variationValue(v), 0);
  const varCost = approved.reduce((a, v) => a + num(v.costEstimate), 0);
  return {
    items, general, prelimBudget, bac, ev, ac, pv, cpi, spi, cv: ev - ac, sv: ev - pv,
    etc: etcSum, eac: eac + varCost, vac: bac - eac, revenue, forecastMargin: revenue - (eac + varCost),
    byType, asAt, byMonth: Object.keys(monthMap).sort().map((k) => ({ key: k, actual: monthMap[k] }))
  };
}

/* ---------------- enquiries & quotation comparison ---------------- */
export interface QuoteEval {
  quote: Quote;
  total: number; // after discount, in base currency, with gaps plugged
  quoted: number; // lines priced
  plugged: number; // value added for unpriced lines
  rank: number;
}
export function compareQuotes(p: Project, e: Enquiry): QuoteEval[] {
  const fx = (cur: string) => {
    const k = (cur || "").trim().toUpperCase();
    if (!k || k === p.settings.currency.trim().toUpperCase()) return 1;
    return num(p.currencies.find((c) => c.code.trim().toUpperCase() === k)?.rate) || 1;
  };
  const unit = (q: Quote, lineId: string) =>
    blank(q.prices[lineId]) ? null : num(q.prices[lineId]) * (1 - num(q.discount) / 100) * fx(q.currency);
  const evals = e.quotes.map((q) => {
    let total = 0, quoted = 0, plugged = 0;
    for (const l of e.lines) {
      const u = unit(q, l.id);
      if (u != null) { total += u * num(l.qty); quoted++; continue; }
      // plug a gap with the highest price received for that line
      const others = e.quotes.map((o) => unit(o, l.id)).filter((x): x is number => x != null);
      const plug = others.length ? Math.max(...others) * num(l.qty) : 0;
      plugged += plug; total += plug;
    }
    return { quote: q, total, quoted, plugged, rank: 0 };
  });
  [...evals].sort((a, b) => a.total - b.total).forEach((x, k) => (x.rank = k + 1));
  return evals;
}

/** Net unit price (base currency) a quote offers for one line, or null if not priced. */
export function quoteUnit(p: Project, q: Quote, lineId: string): number | null {
  if (blank(q.prices[lineId])) return null;
  const k = (q.currency || "").trim().toUpperCase();
  const fx = !k || k === p.settings.currency.trim().toUpperCase() ? 1
    : num(p.currencies.find((c) => c.code.trim().toUpperCase() === k)?.rate) || 1;
  return num(q.prices[lineId]) * (1 - num(q.discount) / 100) * fx;
}
