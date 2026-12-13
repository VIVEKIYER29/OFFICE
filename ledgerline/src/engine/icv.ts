/* In-Country Value (ICV) split of the estimate's cost: manpower by nationality, materials & services by origin. */
import { lineUsage, num, type Calc } from "./calc";
import type { IcvCat, Project, Resource, ResType } from "./types";

export const ICV_MANPOWER: [IcvCat, string][] = [["omani", "Omani"], ["expat", "Expat"]];
export const ICV_SUPPLY: [IcvCat, string][] = [
  ["sme_mio", "SME (MIO)"], ["nonsme_mio", "Non-SME (MIO & Local)"], ["nonsme_import", "Non-SME Import"], ["foreign", "Foreign"],
  ["excluded", "Not counted (finance / insurance / bonds)"]
];
export const ICV_LABEL: Record<string, string> = Object.fromEntries([...ICV_MANPOWER, ...ICV_SUPPLY, ["", "Not classified"]]);
/** Categories that fit a cost type: labour is manpower; everything else is materials & services. */
export const icvOptions = (t: ResType) => (t === "Labour" ? ICV_MANPOWER : ICV_SUPPLY);
export const icvValid = (t: ResType, v: IcvCat | undefined): IcvCat => (v && icvOptions(t).some(([k]) => k === v) ? v : "");
/** Finance charges, insurance and bonds are never services for ICV. */
export const isNotService = (text: string) =>
  /\b(insurances?|bonds?|guarantees?|finance|financing|finance charges?|interest|bank charges?|LC charges?|letters? of credit)\b/i.test(text);

export type IcvBucket = { cost: number; hours: number };
export interface IcvResult {
  manpower: Record<"omani" | "expat" | "", IcvBucket>;
  supply: Record<"sme_mio" | "nonsme_mio" | "nonsme_import" | "foreign" | "", IcvBucket>;
  excluded: number;
  manpowerTotal: number;
  supplyTotal: number; // excludes "not counted"
  omanisationCost: number; // % of manpower cost to Omanis
  omanisationHours: number; // % of manpower hours (resources measured in hours)
  localSupply: number; // % of materials & services from SME (MIO) + Non-SME (MIO & Local)
  unclassified: number; // cost with no category
  byResource: { res: Resource; cat: IcvCat; cost: number; qty: number }[];
  prelims: { desc: string; cat: IcvCat; cost: number; type: ResType }[];
}

const isHour = (u: string) => /^(hr|hrs|hour|hours|h|man-?hr|mhr)$/i.test(u.trim());

export function icv(p: Project, c: Calc): IcvResult {
  const byId: Record<string, Resource> = {};
  p.resources.forEach((r) => (byId[r.id] = r));
  const use: Record<string, { qty: number; cost: number }> = {};
  // gangs are split into their components so each person / supply is classified once
  const add = (id: string, qty: number, depth: number) => {
    const r = byId[id];
    if (!r || !qty) return;
    if (r.components.length && depth < 8) { r.components.forEach((cp) => add(cp.resId, qty * num(cp.qty), depth + 1)); return; }
    const u = (use[id] ??= { qty: 0, cost: 0 });
    u.qty += qty; u.cost += qty * (c.res[id]?.rate || 0);
  };
  for (const row of p.items) {
    if (row.kind !== "item" || row.flag === "pcsum") continue;
    const q = c.items[row.id].qty;
    for (const b of row.build) add(b.resId, lineUsage(b) * (1 + num(b.waste) / 100) * q, 0);
  }
  // preliminaries priced from a resource count as that resource; others use their own category
  const prelims: IcvResult["prelims"] = [];
  for (const pr of p.prelims) {
    const amt = c.prelims[pr.id]?.amount || 0;
    if (!amt) continue;
    const r = pr.resId ? byId[pr.resId] : undefined;
    if (r && !r.components.length) { const u = (use[r.id] ??= { qty: 0, cost: 0 }); u.cost += amt; continue; }
    const cat = isNotService(pr.desc) ? "excluded" : icvValid(pr.type, pr.icv);
    prelims.push({ desc: pr.desc, cat, cost: amt, type: pr.type });
  }
  const z = (): IcvBucket => ({ cost: 0, hours: 0 });
  const out: IcvResult = {
    manpower: { omani: z(), expat: z(), "": z() }, supply: { sme_mio: z(), nonsme_mio: z(), nonsme_import: z(), foreign: z(), "": z() },
    excluded: 0, manpowerTotal: 0, supplyTotal: 0, omanisationCost: 0, omanisationHours: 0, localSupply: 0, unclassified: 0, byResource: [], prelims
  };
  const put = (type: ResType, cat: IcvCat, cost: number, hours: number) => {
    if (cat === "excluded") { out.excluded += cost; return; }
    if (type === "Labour") { const b = out.manpower[(cat || "") as "omani"]; b.cost += cost; b.hours += hours; }
    else out.supply[(cat || "") as "sme_mio"].cost += cost;
  };
  for (const [id, u] of Object.entries(use)) {
    const r = byId[id];
    const cat = isNotService(`${r.desc} ${r.notes || ""}`) && r.type !== "Labour" ? "excluded" : icvValid(r.type, r.icv);
    out.byResource.push({ res: r, cat, cost: u.cost, qty: u.qty });
    put(r.type, cat, u.cost, r.type === "Labour" && isHour(r.unit) ? u.qty : 0);
  }
  for (const x of prelims) put(x.type, x.cat, x.cost, 0);
  const mp = out.manpower, sp = out.supply;
  out.manpowerTotal = mp.omani.cost + mp.expat.cost + mp[""].cost;
  out.supplyTotal = sp.sme_mio.cost + sp.nonsme_mio.cost + sp.nonsme_import.cost + sp.foreign.cost + sp[""].cost;
  const mc = mp.omani.cost + mp.expat.cost, mh = mp.omani.hours + mp.expat.hours;
  out.omanisationCost = mc ? (mp.omani.cost / mc) * 100 : 0;
  out.omanisationHours = mh ? (mp.omani.hours / mh) * 100 : 0;
  const sc = out.supplyTotal - sp[""].cost;
  out.localSupply = sc ? ((sp.sme_mio.cost + sp.nonsme_mio.cost) / sc) * 100 : 0;
  out.unclassified = mp[""].cost + sp[""].cost;
  out.byResource.sort((a, b) => b.cost - a.cost);
  return out;
}
