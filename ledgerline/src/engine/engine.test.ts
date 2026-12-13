import { describe, expect, it } from "vitest";
import { calc, dimQty, profitForTarget, resourceRates } from "./calc";
import { compareQuotes, control, escalationFactor, ipcs } from "./commercial";
import { cpm } from "./cpm";
import { blankProject, newDim, newItem, newLine, newResource, sampleProject, uid } from "./factory";
import { cashflow, timeline } from "./schedule";
import type { Activity } from "./types";

describe("quantities", () => {
  it("multiplies dimension columns, treats blanks as 1 and deducts", () => {
    expect(dimQty(newDim({ times: 2, l: 3, w: 4, h: "" }))).toBe(24);
    expect(dimQty(newDim({ times: 1, l: 2, w: 2, h: 1, ddt: true }))).toBe(-4);
    expect(dimQty(newDim({ times: "", l: "", w: "", h: "" }))).toBe(0);
  });
});

describe("pricing", () => {
  const p = blankProject();
  p.markup = { oh: 10, risk: 0, profit: 0, byType: { Labour: 0, Plant: 0, Material: 5, Subcontract: 0, Other: 0 }, prelimSpread: "separate", roundRates: false };
  const lab = newResource({ code: "L", type: "Labour", rate: 2 });
  const mat = newResource({ code: "M", type: "Material", rate: 100, currency: "USD" });
  p.currencies = [{ code: "USD", rate: 0.385 }];
  p.resources = [lab, mat];
  const item = newItem({ qty: 10, build: [newLine(lab.id, { usage: "", output: 4, count: 2 }), newLine(mat.id, { usage: 1, waste: 10 })] });
  p.items = [item];
  const c = calc(p);
  it("converts currency and applies output-based usage and waste", () => {
    // labour: 2 men / 4 per hr = 0.5 hr × 2 = 1.0 ; material: 1.1 × 38.5 = 42.35
    expect(c.items[item.id].costRate).toBeCloseTo(43.35, 6);
  });
  it("applies type mark-up then global mark-up", () => {
    expect(c.items[item.id].sellRate).toBeCloseTo((1 + 42.35 * 1.05) * 1.1, 6);
    expect(c.sell).toBeCloseTo(10 * (1 + 42.35 * 1.05) * 1.1, 6);
  });
  it("solves the profit needed for a target tender sum", () => {
    const target = 600;
    const prof = profitForTarget(p, target);
    const q = structuredClone(p);
    q.markup.profit = prof;
    expect(calc(q).sell).toBeCloseTo(target, 6);
  });
  it("rolls up composite resources and flags loops", () => {
    const g = newResource({ code: "G", type: "Labour", components: [{ resId: lab.id, qty: 3 }, { resId: mat.id, qty: 0.5 }] });
    const q = structuredClone(p);
    q.resources.push(g);
    expect(resourceRates(q)[g.id].rate).toBeCloseTo(3 * 2 + 0.5 * 38.5, 6);
    g.components.push({ resId: g.id, qty: 1 });
    const q2 = structuredClone(p); q2.resources.push(g);
    expect(resourceRates(q2)[g.id].error).toBe("circular");
  });
});

describe("prelims spreading", () => {
  it("keeps the tender sum the same whether prelims are separate or spread", () => {
    const p = sampleProject();
    p.markup.roundRates = false;
    const sep = calc(p).sell;
    p.markup.prelimSpread = "proportional";
    expect(calc(p).sell).toBeCloseTo(sep, 4);
    p.markup.prelimSpread = "labourPlant";
    expect(calc(p).sell).toBeCloseTo(sep, 4);
  });
});

describe("critical path", () => {
  const A = (dur: number): Activity => ({ id: uid(), code: "", name: "", dur, preds: [] });
  it("handles FS/SS links with lags and finds float", () => {
    const a = A(10), b = A(5), c = A(20), d = A(3);
    b.preds = [{ actId: a.id, type: "FS", lag: 2 }];
    c.preds = [{ actId: a.id, type: "SS", lag: 4 }];
    d.preds = [{ actId: b.id, type: "FS", lag: 0 }, { actId: c.id, type: "FS", lag: 0 }];
    const r = cpm([a, b, c, d]);
    expect(r.acts[b.id].es).toBe(12);
    expect(r.acts[c.id].es).toBe(4);
    expect(r.finish).toBe(27);
    expect(r.acts[c.id].critical).toBe(true);
    expect(r.acts[b.id].tf).toBe(7);
    expect(r.acts[a.id].critical).toBe(true);
  });
  it("reports loops", () => {
    const a = A(1), b = A(1);
    a.preds = [{ actId: b.id, type: "FS", lag: 0 }];
    b.preds = [{ actId: a.id, type: "FS", lag: 0 }];
    expect(cpm([a, b]).cycle.length).toBe(2);
  });
});

describe("sample project", () => {
  const p = sampleProject();
  const c = calc(p);
  const t = timeline(p, c);
  it("cash flow totals equal the tender sum and cost", () => {
    const cf = cashflow(t);
    expect(cf[cf.length - 1].cumSell).toBeCloseTo(c.sell, 2);
    expect(cf[cf.length - 1].cumCost).toBeCloseTo(c.cost + 0 * c.pcSums, 2);
  });
  it("certificates chain: due = net − previous", () => {
    const xs = ipcs(p, c);
    expect(xs.length).toBe(2);
    expect(xs[1].previous).toBeCloseTo(xs[0].net, 6);
    expect(xs[1].due).toBeCloseTo(xs[1].net - xs[0].net, 6);
    expect(xs[1].escalation).not.toBe(0);
  });
  it("escalation factor follows the formula", () => {
    const f = escalationFactor(p, p.valuations[1]);
    expect(f).toBeCloseTo(1 - 0.5 + 0.25 * 1.015 + 0.15 * 1.04 + 0.1 * 0.98, 9);
  });
  it("earned value figures are consistent", () => {
    const k = control(p, t);
    expect(k.cpi).toBeCloseTo(k.ev / k.ac, 9);
    expect(k.eac).toBeGreaterThan(k.ac);
  });
  it("ranks quotes with plugged gaps", () => {
    const ev = compareQuotes(p, p.enquiries[0]);
    expect(ev.find((x) => x.quote.supplier === "Supplier B")!.plugged).toBeGreaterThan(0);
    expect(new Set(ev.map((x) => x.rank)).size).toBe(3);
  });
});

describe("head items roll up", () => {
  it("totals each heading over everything until the next heading at its level or above", () => {
    const p = sampleProject();
    const lab = p.resources[0];
    const mk = (qty: number) => newItem({ qty, build: [newLine(lab.id, { usage: 1 })] });
    const sec = { id: uid(), kind: "heading" as const, ref: "X", desc: "Bill X", level: 1 };
    const head1 = { id: uid(), kind: "heading" as const, ref: "X.1", desc: "Excavation", level: 2 };
    const a = mk(10), b = mk(20);
    const head2 = { id: uid(), kind: "heading" as const, ref: "X.2", desc: "Fill", level: 2 };
    const c2 = mk(5);
    const next = { id: uid(), kind: "heading" as const, ref: "Y", desc: "Bill Y", level: 1 };
    const d = mk(1);
    p.items = [sec, head1, a, b, head2, c2, next, d];
    const c = calc(p);
    const amt = (i: { id: string }) => c.items[i.id].amount;
    expect(c.sections[head1.id].sell).toBeCloseTo(amt(a) + amt(b), 9);
    expect(c.sections[head2.id].sell).toBeCloseTo(amt(c2), 9);
    expect(c.sections[sec.id].sell).toBeCloseTo(amt(a) + amt(b) + amt(c2), 9);
    expect(c.sections[next.id].sell).toBeCloseTo(amt(d), 9);
  });
});

describe("Level 1 / Level 2 BOQ", () => {
  const build = () => {
    const p = sampleProject();
    p.markup.roundRates = false;
    p.markup.prelimSpread = "proportional";
    const lab = p.resources.find((r) => r.code === "L03")!, rock = p.resources.find((r) => r.code === "M04")!;
    const primary = newItem({ ref: "9.1", desc: "Rock armour 1–3 t, placed", unit: "t", qty: 1000 });
    const s1 = newItem({ ref: "9.1-a", desc: "Supply rock", unit: "t", qty: 1050, parentId: primary.id, build: [newLine(rock.id, { usage: 1 })] });
    const s2 = newItem({ ref: "9.1-b", desc: "Place rock", unit: "hr", qty: 400, parentId: primary.id, build: [newLine(lab.id, { usage: 1 })] });
    p.items.push(primary, s1, s2);
    return { p, primary, s1, s2 };
  };
  it("carries the Level 2 total in the Level 1 rate and counts it once in the tender", () => {
    const { p, primary, s1, s2 } = build();
    const c = calc(p);
    const a = c.items[s1.id].amount + c.items[s2.id].amount;
    expect(c.items[primary.id].subAmount).toBeCloseTo(a, 9);
    expect(c.items[primary.id].amount).toBeCloseTo(a, 6);
    expect(c.items[primary.id].sellRate).toBeCloseTo(a / 1000, 9);
    expect(c.items[primary.id].costAmt).toBeCloseTo(c.items[s1.id].costAmt + c.items[s2.id].costAmt, 9);
    // unlinking gives the same tender sum: the Level 2 amounts are then counted directly and the Level 1 item is zero
    const q = structuredClone(p);
    q.items.forEach((i) => { if (i.kind === "item") delete i.parentId; });
    expect(calc(p).sell).toBeCloseTo(calc(q).sell, 6);
    expect(c.items[s1.id].secondary).toBe(true);
  });
  it("adds the Level 1 item's own build-up to its Level 2 items", () => {
    const { p, primary } = build();
    const lab = p.resources.find((r) => r.code === "L01")!;
    const before = calc(p).items[primary.id].costAmt;
    (p.items.find((i) => i.id === primary.id) as any).build = [newLine(lab.id, { usage: 0.1 })];
    expect(calc(p).items[primary.id].costAmt).toBeCloseTo(before + 1000 * 0.1 * 3.2, 9);
  });
  it("ignores broken or nested links", () => {
    const { p, s1, s2 } = build();
    (p.items.find((i) => i.id === s2.id) as any).parentId = s1.id; // Level 2 under a Level 2 item
    (p.items.find((i) => i.id === s1.id) as any).parentId = "missing";
    const c = calc(p);
    expect(c.items[s1.id].secondary).toBe(false);
    expect(c.items[s2.id].secondary).toBe(true);
  });
  it("profit-for-target still hits the target with Level 2 items", () => {
    const { p } = build();
    const prof = profitForTarget(p, 2_000_000);
    p.markup.profit = prof;
    expect(calc(p).sell).toBeCloseTo(2_000_000, 2);
  });
});

describe("Level 2 items in programme and cost control", () => {
  it("cash flow still totals the tender sum and cost, with Level 2 items in their own activities", () => {
    const p = sampleProject();
    const lab = p.resources.find((r) => r.code === "L03")!;
    const primary = newItem({ ref: "9.1", unit: "t", qty: 100, activityId: p.activities[1].id });
    const s1 = newItem({ ref: "9.1a", unit: "hr", qty: 50, parentId: primary.id, activityId: p.activities[3].id, build: [newLine(lab.id, { usage: 1 })] });
    const s2 = newItem({ ref: "9.1b", unit: "hr", qty: 20, parentId: primary.id, build: [newLine(lab.id, { usage: 1 })] });
    p.items.push(primary, s1, s2);
    const c = calc(p), t = timeline(p, c), cf = cashflow(t);
    expect(cf[cf.length - 1].cumSell).toBeCloseTo(c.sell, 2);
    expect(cf[cf.length - 1].cumCost).toBeCloseTo(c.cost, 2);
    const k = control(p, t);
    expect(k.items[s1.id]).toBeUndefined();
    expect(k.items[primary.id].budget).toBeCloseTo(c.items[s1.id].costAmt + c.items[s2.id].costAmt, 9);
  });
});
