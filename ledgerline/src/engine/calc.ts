import {
  RES_TYPES, type BoqRow, type BuildLine, type Dim, type Item, type NumLike, type Prelim, type Project,
  type ResType, type Resource
} from "./types";

export const num = (v: NumLike | undefined | null): number => {
  if (v === "" || v == null) return 0;
  const n = typeof v === "number" ? v : parseFloat(String(v).replace(/,/g, ""));
  return Number.isFinite(n) ? n : 0;
};
export const headingLevel = (h: { level?: number }) => Math.max(1, Math.min(4, Math.round(h.level || 1)));
export const blank = (v: unknown) => v === "" || v == null;
export const round = (v: number, d: number) => {
  const f = Math.pow(10, d);
  return Math.round((v + Number.EPSILON) * f) / f;
};
export const zeroTypes = (): Record<ResType, number> =>
  ({ Labour: 0, Plant: 0, Material: 0, Subcontract: 0, Other: 0 });

/** Signed quantity of one dimension row. Blank columns count as 1; a row with no figures is 0. */
export function dimQty(d: Dim): number {
  const v = [d.times, d.l, d.w, d.h].filter((x) => !blank(x));
  if (!v.length) return 0;
  const q = v.reduce<number>((a, b) => a * num(b), 1);
  return d.ddt ? -q : q;
}

export function itemQty(it: Item): number {
  if (it.flag === "pcsum") return 1;
  return it.qtyMode === "dims" ? it.dims.reduce((a, d) => a + dimQty(d), 0) : num(it.qty);
}

/** Resource units used per one item unit (before waste). */
export function lineUsage(b: BuildLine): number {
  return num(b.output) > 0 ? (num(b.count) || 1) / num(b.output) : num(b.usage);
}

export interface ResInfo {
  rate: number; // base currency per resource unit
  split: Record<ResType, number>; // base-currency cost per unit, by type (composites break down)
  error?: string;
}

/** Unit costs of every resource in base currency, with composite (gang) resources rolled up. */
export function resourceRates(p: Project): Record<string, ResInfo> {
  const byId: Record<string, Resource> = {};
  p.resources.forEach((r) => (byId[r.id] = r));
  const fx: Record<string, number> = {};
  p.currencies.forEach((c) => (fx[c.code.trim().toUpperCase()] = num(c.rate) || 1));
  const out: Record<string, ResInfo> = {};
  const visiting = new Set<string>();
  const solve = (id: string): ResInfo => {
    if (out[id]) return out[id];
    const r = byId[id];
    if (!r) return { rate: 0, split: zeroTypes(), error: "missing" };
    if (visiting.has(id)) return { rate: 0, split: zeroTypes(), error: "circular" };
    visiting.add(id);
    let info: ResInfo;
    if (r.components && r.components.length) {
      const split = zeroTypes();
      let rate = 0, error: string | undefined;
      for (const c of r.components) {
        const sub = solve(c.resId);
        if (sub.error) error = sub.error === "missing" ? "missing component" : "circular";
        const q = num(c.qty);
        rate += sub.rate * q;
        RES_TYPES.forEach((t) => (split[t] += sub.split[t] * q));
      }
      info = { rate, split, error };
    } else {
      const cur = (r.currency || "").trim().toUpperCase();
      const k = cur && cur !== p.settings.currency.trim().toUpperCase() ? fx[cur] ?? 1 : 1;
      const rate = num(r.rate) * k;
      const split = zeroTypes();
      split[r.type] = rate;
      info = { rate, split };
    }
    visiting.delete(id);
    out[id] = info;
    return info;
  };
  p.resources.forEach((r) => solve(r.id));
  return out;
}

/** Level 1 / Level 2 links: a Level 2 item points at a Level 1 item that is itself not Level 2 and not a PC sum. */
export function links(items: BoqRow[]) {
  const byId = new Map<string, Item>();
  items.forEach((i) => { if (i.kind === "item") byId.set(i.id, i); });
  const parentOf: Record<string, string> = {};
  const kids: Record<string, string[]> = {};
  for (const it of byId.values()) {
    if (!it.parentId || it.parentId === it.id || it.flag === "pcsum") continue;
    const par = byId.get(it.parentId);
    const parLinked = !!par?.parentId && par.parentId !== par.id && byId.has(par.parentId);
    if (!par || parLinked || par.flag === "pcsum") continue;
    parentOf[it.id] = par.id;
    (kids[par.id] ||= []).push(it.id);
  }
  return { parentOf, kids };
}

export interface ItemCalc {
  qty: number;
  costRate: number; // net direct cost per unit
  costByType: Record<ResType, number>; // per unit
  adjRate: number; // cost per unit after resource-type mark-ups
  prelimRate: number; // preliminaries allocated per unit (cost)
  autoRate: number; // calculated sell rate
  sellRate: number; // rate in the BOQ (manual or calculated, rounded)
  amount: number; // qty × sellRate
  costAmt: number; // qty × costRate
  manual: boolean;
  section: string | null;
  secondary: boolean; // Level 2 item: its amount is carried in its Level 1 item, not in the tender sum
  subAmount: number; // Level 1 item: total of its Level 2 items
}

export interface PrelimCalc {
  amount: number; // cost
  rate: number;
}

export interface Calc {
  items: Record<string, ItemCalc>;
  sections: Record<string, { cost: number; sell: number }>;
  prelims: Record<string, PrelimCalc>;
  res: Record<string, ResInfo>;
  measuredCost: number; // direct cost of measured items
  prelimCost: number;
  pcSums: number;
  cost: number; // total direct cost incl. prelims, excl. PC sums
  prelimSell: number; // prelims value when carried as a separate bill
  sell: number; // tender sum
  globalFactor: number;
  costByType: Record<ResType, number>;
  sellByType: Record<ResType, number>;
  resourceUse: Record<string, { qty: number; cost: number }>; // total resource requirement
  parentOf: Record<string, string>; // Level 2 item → Level 1 item
  kids: Record<string, string[]>; // Level 1 item → its Level 2 items
}

export function prelimAmount(pr: Prelim, res: Record<string, ResInfo>, measuredCost: number): PrelimCalc {
  const rate = pr.resId && res[pr.resId] ? res[pr.resId].rate : num(pr.rate);
  if (pr.kind === "value") return { amount: (measuredCost * num(pr.qty)) / 100, rate: 0 };
  return { amount: num(pr.qty) * rate, rate };
}

export function calc(p: Project): Calc {
  const res = resourceRates(p);
  const m = p.markup;
  const dec = p.settings.dec;
  const glob = 1 + (num(m.oh) + num(m.risk) + num(m.profit)) / 100;
  const typeK = (t: ResType) => 1 + num(m.byType[t]) / 100;

  const { parentOf, kids } = links(p.items);
  // pass 1: direct cost of every item
  const items: Record<string, ItemCalc> = {};
  const costByType = zeroTypes();
  const resourceUse: Record<string, { qty: number; cost: number }> = {};
  let measuredCost = 0, lpCost = 0, pcSums = 0;
  let section: string | null = null;
  const sections: Calc["sections"] = {};
  // open headings, outermost first: a heading closes every open heading at its level or deeper
  let open: { id: string; level: number }[] = [];
  const ancestors: Record<string, string[]> = {};
  for (const row of p.items) {
    if (row.kind === "heading") {
      const lv = headingLevel(row);
      open = open.filter((h) => h.level < lv);
      open.push({ id: row.id, level: lv });
      section = row.id;
      sections[row.id] = { cost: 0, sell: 0 };
      continue;
    }
    if (row.level) open = open.filter((h) => h.level < row.level!);
    ancestors[row.id] = open.map((h) => h.id);
    const it = row;
    const qty = itemQty(it);
    const ct = zeroTypes();
    let cr = 0;
    if (it.flag !== "pcsum") {
      for (const b of it.build) {
        const r = res[b.resId];
        if (!r) continue;
        const u = lineUsage(b) * (1 + num(b.waste) / 100);
        RES_TYPES.forEach((t) => (ct[t] += u * r.split[t]));
        cr += u * r.rate;
        const ru = (resourceUse[b.resId] ??= { qty: 0, cost: 0 });
        ru.qty += u * qty;
        ru.cost += u * r.rate * qty;
      }
    }
    let adj = 0;
    RES_TYPES.forEach((t) => (adj += ct[t] * typeK(t)));
    items[it.id] = {
      qty, costRate: cr, costByType: ct, adjRate: adj, prelimRate: 0, autoRate: 0, sellRate: 0,
      amount: 0, costAmt: qty * cr, manual: false, section, secondary: !!parentOf[it.id], subAmount: 0
    };
    if (it.flag === "pcsum") pcSums += num(it.rateOverride);
    else {
      measuredCost += qty * cr;
      lpCost += qty * (ct.Labour + ct.Plant);
      RES_TYPES.forEach((t) => (costByType[t] += ct[t] * qty));
    }
  }

  // Level 1 items take on the cost of their Level 2 items (totals above already count the Level 2 cost once)
  const own: Record<string, { costRate: number; adjRate: number; ct: Record<ResType, number> }> = {};
  for (const [pid, list] of Object.entries(kids)) {
    const x = items[pid];
    own[pid] = { costRate: x.costRate, adjRate: x.adjRate, ct: { ...x.costByType } };
    for (const kid of list) {
      const k = items[kid];
      x.costAmt += k.costAmt;
      if (x.qty) {
        x.adjRate += (k.adjRate * k.qty) / x.qty;
        RES_TYPES.forEach((t) => (x.costByType[t] += (k.costByType[t] * k.qty) / x.qty));
      }
    }
    x.costRate = x.qty ? x.costAmt / x.qty : 0;
  }

  // preliminaries
  const prelims: Record<string, PrelimCalc> = {};
  let prelimCost = 0;
  for (const pr of p.prelims) {
    const pc = prelimAmount(pr, res, measuredCost);
    prelims[pr.id] = pc;
    prelimCost += pc.amount;
    costByType[pr.type] += pc.amount;
  }

  // pass 2: allocate prelims, apply mark-ups, round rates
  const base = m.prelimSpread === "labourPlant" ? lpCost : measuredCost;
  const spread = m.prelimSpread !== "separate" && base > 0 ? prelimCost / base : 0;
  let sell = 0;
  const sellByType = zeroTypes();
  // Level 2 items are priced first, so their Level 1 items can carry their total
  const order = p.items.filter((r): r is Item => r.kind === "item").sort((a, b) => (parentOf[a.id] ? 0 : 1) - (parentOf[b.id] ? 0 : 1));
  for (const it of order) {
    const x = items[it.id];
    if (it.flag === "pcsum") {
      x.sellRate = x.autoRate = num(it.rateOverride);
      x.manual = true;
    } else {
      const o = own[it.id];
      const share = o ? (m.prelimSpread === "labourPlant" ? o.ct.Labour + o.ct.Plant : o.costRate)
        : m.prelimSpread === "labourPlant" ? x.costByType.Labour + x.costByType.Plant : x.costRate;
      x.prelimRate = share * spread;
      x.autoRate = ((o ? o.adjRate : x.adjRate) + x.prelimRate) * glob;
      if (o) {
        x.subAmount = kids[it.id].reduce((a, k) => a + items[k].amount, 0);
        if (x.qty) x.autoRate += x.subAmount / x.qty;
        x.prelimRate += kids[it.id].reduce((a, k) => a + items[k].prelimRate * items[k].qty, 0) / (x.qty || 1);
      }
      x.manual = !blank(it.rateOverride);
      const r = x.manual ? num(it.rateOverride) : x.autoRate;
      x.sellRate = m.roundRates ? round(r, dec) : r;
    }
    x.amount = x.qty * x.sellRate;
    if (x.secondary) continue; // carried in its Level 1 item
    sell += x.amount;
    for (const h of ancestors[it.id] || []) {
      sections[h].cost += x.costAmt;
      sections[h].sell += x.amount;
    }
    if (it.flag !== "pcsum" && x.costRate > 0) {
      const k = x.sellRate / x.costRate;
      RES_TYPES.forEach((t) => (sellByType[t] += x.costByType[t] * x.qty * k));
    }
  }
  let prelimSell = 0;
  if (m.prelimSpread === "separate") {
    prelimSell = prelimCost * glob;
    sell += prelimSell;
  }
  return {
    items, sections, prelims, res, measuredCost, prelimCost, pcSums,
    cost: measuredCost + prelimCost, prelimSell, sell, globalFactor: glob,
    costByType, sellByType, resourceUse, parentOf, kids
  };
}

/** Profit % that brings the tender sum to `target`, all else unchanged (ignores rounding and manual rates). */
export function profitForTarget(p: Project, target: number): number {
  const c = calc(p);
  let manualSell = c.pcSums;
  let autoBase = 0; // sum of qty × (adj + prelim) for auto-priced items
  for (const row of p.items) {
    if (row.kind !== "item" || row.flag === "pcsum") continue;
    const x = c.items[row.id];
    const par = c.parentOf[row.id];
    if (par && c.items[par].manual) continue; // a manual Level 1 rate fixes the whole amount
    if (x.manual) { manualSell += x.amount; continue; }
    if (c.kids[row.id]) {
      // own build-up only; its Level 2 items are counted on their own lines
      const ownAdj = x.adjRate - c.kids[row.id].reduce((a, k) => a + (c.items[k].adjRate * c.items[k].qty) / (x.qty || 1), 0);
      const ownPre = x.prelimRate - c.kids[row.id].reduce((a, k) => a + (c.items[k].prelimRate * c.items[k].qty) / (x.qty || 1), 0);
      autoBase += x.qty * (ownAdj + ownPre);
    } else autoBase += x.qty * (x.adjRate + x.prelimRate);
  }
  if (p.markup.prelimSpread === "separate") autoBase += c.prelimCost;
  if (autoBase <= 0) return num(p.markup.profit);
  const g = (target - manualSell) / autoBase;
  return (g - 1) * 100 - num(p.markup.oh) - num(p.markup.risk);
}
