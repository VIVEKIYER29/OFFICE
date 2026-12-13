import { describe, expect, it } from "vitest";
import { calc } from "../engine/calc";
import { blankProject } from "../engine/factory";
import { buildBoq, DEFAULT_RULES, depth, previewTotals, rawBoqFromGrid, suggestHeads, suggestLevels } from "./boqImport";

// a typical client bill: bill heading, numbered head items, lettered sub-items, a descriptive head line, page totals
const grid = [
  ["Project: Berth 7", "", "", "", "", ""],
  ["Item No.", "Description", "Unit", "Qty", "Rate", "Amount"],
  ["3", "DREDGING", "", "", "", ""],
  ["3.1", "Capital dredging to -14.5 m CD", "", "", "", ""],
  ["3.1.1", "Soft material", "m3", "120000", "2.4", ""],
  ["3.1.2", "Hard material", "m3", "30000", "6.5", ""],
  ["3.2", "Disposal at approved offshore site", "m3", "150000", "0.8", ""],
  ["4", "BREAKWATER", "", "", "", ""],
  ["4.1", "Rock armour", "", "", "", ""],
  ["", "Supply and place rock, grading:", "", "", "", ""],
  ["a", "1–3 t", "t", "5000", "9", ""],
  ["b", "3–6 t", "t", "2000", "11", ""],
  ["", "Page total carried to collection", "", "", "", "1000"]
];

describe("BOQ upload with head items", () => {
  const { rows, hasRate } = rawBoqFromGrid(grid);
  it("reads rows under the header and drops page totals", () => {
    expect(hasRate).toBe(true);
    expect(rows.length).toBe(10);
    expect(rows.some((r) => /page total/i.test(r.desc))).toBe(false);
  });
  it("reads item-number depth", () => {
    expect([depth("3"), depth("3.1"), depth("3.1.2"), depth("a"), depth("(b)"), depth("iv"), depth("B.4.1"), depth("")]).toEqual([1, 2, 3, 0, 0, 0, 3, 0]);
  });
  const heads = suggestHeads(rows, DEFAULT_RULES);
  const levels = suggestLevels(rows, heads);
  it("suggests heads and levels from blank quantities and numbering", () => {
    const pick = rows.map((r, i) => (heads[i] ? `${r.ref || r.desc.slice(0, 6)}:${levels[i]}` : "")).filter(Boolean);
    expect(pick).toEqual(["3:1", "3.1:2", "4:1", "4.1:2", "Supply:3"]);
    expect(levels[rows.findIndex((r) => r.ref === "3.2")]).toBe(2); // numbered item closes head 3.1
    expect(levels[rows.findIndex((r) => r.ref === "a")]).toBe(0); // lettered item stays under the nearest head
  });
  it("rolls item amounts up into every head above them", () => {
    const t = previewTotals(rows, heads, levels);
    const at = (ref: string) => t[rows.findIndex((r) => r.ref === ref || r.desc.startsWith(ref))];
    expect(at("3.1")).toBeCloseTo(120000 * 2.4 + 30000 * 6.5, 6);
    expect(at("3")).toBeCloseTo(120000 * 2.4 + 30000 * 6.5 + 150000 * 0.8, 6);
    expect(at("Supply")).toBeCloseTo(5000 * 9 + 2000 * 11, 6);
    expect(at("4")).toBeCloseTo(at("4.1"), 6);
  });
  it("numbering-depth rule can make 3.2-level rows heads too", () => {
    const h2 = suggestHeads(rows, { noQty: false, parents: false, maxDepth: 1 });
    expect(rows.filter((_, i) => h2[i]).map((r) => r.ref)).toEqual(["3", "4"]);
  });
  it("imported BOQ totals match the file in the estimate", () => {
    const p = blankProject();
    p.items = buildBoq(rows, heads, levels, true);
    p.markup.roundRates = false;
    const c = calc(p);
    const h = (ref: string) => p.items.find((r) => r.kind === "heading" && r.ref === ref)!.id;
    expect(c.sections[h("3")].sell).toBeCloseTo(120000 * 2.4 + 30000 * 6.5 + 150000 * 0.8, 6);
    expect(c.sections[h("4.1")].sell).toBeCloseTo(5000 * 9 + 2000 * 11, 6);
    expect(c.sell).toBeCloseTo(120000 * 2.4 + 30000 * 6.5 + 150000 * 0.8 + 5000 * 9 + 2000 * 11, 6);
  });
});
