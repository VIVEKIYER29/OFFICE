/* Client BOQ upload: read rows, suggest which are head items (with levels), build Ledgerline BOQ rows. */
import { num } from "../engine/calc";
import { newHeading, newItem } from "../engine/factory";
import type { BoqRow } from "../engine/types";
import type { Grid } from "./excel";

export interface RawRow { ref: string; code: string; desc: string; unit: string; qty: string; rate: string; amount: string }
export interface HeadRules { noQty: boolean; parents: boolean; maxDepth: number /* 0 = off */ }
export const DEFAULT_RULES: HeadRules = { noQty: true, parents: true, maxDepth: 0 };

const s = (v: unknown) => String(v ?? "").trim();
const col = (h: string[], ...res: RegExp[]) => { for (const re of res) { const i = h.findIndex((v) => re.test(v)); if (i >= 0) return i; } return -1; };

export function rawBoqFromGrid(g: Grid): { rows: RawRow[]; hasRate: boolean; error?: string } {
  let hi = -1;
  for (let i = 0; i < Math.min(g.length, 40); i++) if ((g[i] || []).some((v) => /desc/i.test(s(v)))) { hi = i; break; }
  if (hi < 0) return { rows: [], hasRate: false, error: "No header row with a Description column was found in the first 40 rows." };
  const h = g[hi].map((v) => s(v).toLowerCase());
  const ci = col(h, /^(item|ref|no\.?|s\.?\s?no|sl\.?\s?no|bill|pos)/), cd = col(h, /desc/), cu = col(h, /^(unit|uom)/),
    cq = col(h, /^qty|quant/), cr = col(h, /^(unit )?rate/, /rate/), ca = col(h, /^amount|^total|value/), cc = col(h, /cesmm|class|measurement code|^code$/);
  const rows: RawRow[] = [];
  for (const r of g.slice(hi + 1)) {
    const desc = s(r[cd]), ref = ci >= 0 ? s(r[ci]) : "";
    if (!desc && !ref) continue;
    if (/^(total|sub-?total|carried (forward|to)|brought forward|page total|collection)/i.test(desc)) continue;
    rows.push({ ref, desc: desc || ref, code: cc >= 0 && cc !== ci ? s(r[cc]) : "", unit: cu >= 0 ? s(r[cu]) : "",
      qty: cq >= 0 ? s(r[cq]) : "", rate: cr >= 0 ? s(r[cr]) : "", amount: ca >= 0 && ca !== cr ? s(r[ca]) : "" });
  }
  return { rows, hasRate: cr >= 0 };
}

/** Numbering depth: "3" → 1, "3.2" → 2, "B.4.1" → 3; letter / roman sub-items such as "a", "(b)", "iv" → 0. */
export function depth(ref: string): number {
  const r = ref.trim().replace(/^\(|\)$/g, "");
  if (!r) return 0;
  if (/^([a-z]|[ivx]{1,4})$/.test(r)) return 0;
  return r.split(/[.\-/]/).filter(Boolean).length;
}

const hasQty = (r: RawRow) => r.unit !== "" || (r.qty !== "" && num(r.qty) !== 0);

/** Which rows look like head items. */
export function suggestHeads(rows: RawRow[], rules: HeadRules): boolean[] {
  return rows.map((r, i) => {
    if (rules.noQty && !hasQty(r)) return true;
    const d = depth(r.ref);
    if (rules.maxDepth > 0 && d > 0 && d <= rules.maxDepth) return true;
    if (rules.parents && r.ref && !hasQty(r)) return true;
    if (rules.parents && r.ref) {
      // a numbered row whose following rows are numbered under it (3.2 → 3.2.1) is a head
      const next = rows.slice(i + 1).find((x) => x.ref);
      if (next && new RegExp("^" + r.ref.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "[.\\-/]").test(next.ref)) return true;
    }
    return false;
  });
}

/** Outline levels: heads from their numbering depth (or one below the last numbered head); numbered items get
    their depth too so that "3.2" after head "3.1" closes 3.1. Unnumbered / lettered items get 0 (= under the nearest head). */
export function suggestLevels(rows: RawRow[], heads: boolean[]): number[] {
  const depths = rows.map((r, i) => (heads[i] ? depth(r.ref) : 0)).filter((d) => d > 0);
  const top = depths.length ? Math.min(...depths) : 1;
  let lastNumbered = 0, last = 0;
  return rows.map((r, i) => {
    if (!heads[i]) { const d = depth(r.ref); return d > 0 && d - top + 1 >= 1 ? Math.min(5, d - top + 1) : 0; }
    const d = depth(r.ref);
    let lv: number;
    if (d > 0) { lv = d - top + 1; lastNumbered = lv; }
    else lv = rows[i - 1] && heads[i - 1] && depth(rows[i - 1].ref) === 0 && last ? last : lastNumbered ? lastNumbered + 1 : 1;
    last = Math.max(1, Math.min(4, lv));
    return last;
  });
}

export const rowAmount = (r: RawRow) => (r.amount !== "" ? num(r.amount) : num(r.qty) * num(r.rate));

/** Rolled-up totals for head rows in the preview (from the file's own rates / amounts). */
export function previewTotals(rows: RawRow[], heads: boolean[], levels: number[]): number[] {
  const tot = rows.map(() => 0);
  let open: { i: number; lv: number }[] = [];
  rows.forEach((r, i) => {
    if (heads[i]) { open = open.filter((h) => h.lv < levels[i]); open.push({ i, lv: levels[i] }); return; }
    if (levels[i]) open = open.filter((h) => h.lv < levels[i]);
    const a = rowAmount(r);
    open.forEach((h) => (tot[h.i] += a));
  });
  return tot;
}

export function buildBoq(rows: RawRow[], heads: boolean[], levels: number[], useRates: boolean): BoqRow[] {
  return rows.map((r, i) => heads[i]
    ? newHeading({ ref: r.ref, desc: r.desc, level: levels[i] || 1 })
    : newItem({ ref: r.ref, desc: r.desc, unit: r.unit, qty: num(r.qty), code: r.code, rateOverride: useRates && r.rate !== "" ? num(r.rate) : "", ...(levels[i] ? { level: levels[i] } : {}) }));
}
