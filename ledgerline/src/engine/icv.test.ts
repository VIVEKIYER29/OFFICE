import { describe, expect, it } from "vitest";
import { calc } from "./calc";
import { newItem, newLine, newResource, sampleProject } from "./factory";
import { icv, isNotService } from "./icv";
import { icvFromText, mergeResources, resourceSheets } from "../io/excel";
import { blankProject } from "./factory";

describe("ICV split", () => {
  const p = sampleProject();
  const c = calc(p);
  const r = icv(p, c);
  it("accounts for all direct cost and preliminaries exactly once", () => {
    expect(r.manpowerTotal + r.supplyTotal + r.excluded).toBeCloseTo(c.cost, 4);
  });
  it("splits gangs into their parts (dive team = expat divers + SME boat)", () => {
    const divers = r.byResource.find((x) => x.res.code === "L04")!, boat = r.byResource.find((x) => x.res.code === "P05")!;
    expect(divers.cat).toBe("expat");
    expect(boat.cat).toBe("sme_mio");
    expect(r.byResource.some((x) => x.res.code === "G01")).toBe(false);
    expect(divers.cost / boat.cost).toBeCloseTo((3 * 14) / 18, 9);
  });
  it("never counts finance charges, insurance or bonds as services", () => {
    const ins = r.byResource.find((x) => x.res.code === "O02")!;
    expect(ins.cat).toBe("excluded");
    expect(r.prelims.find((x) => /bond/i.test(x.desc))!.cat).toBe("excluded");
    expect(r.excluded).toBeGreaterThan(9500);
    // even if someone tags an insurance line as a service
    const q = sampleProject();
    q.resources.find((x) => x.code === "O02")!.icv = "sme_mio";
    expect(icv(q, calc(q)).excluded).toBeCloseTo(r.excluded, 6);
    expect(isNotService("Performance bond charges")).toBe(true);
    expect(isNotService("Bonded warehouse rent")).toBe(false);
  });
  it("works out Omanisation by cost and hours", () => {
    const q = blankProject();
    const om = newResource({ code: "A", type: "Labour", unit: "hr", rate: 3, icv: "omani" });
    const ex = newResource({ code: "B", type: "Labour", unit: "hr", rate: 1, icv: "expat" });
    q.resources = [om, ex];
    q.items.push(newItem({ qty: 100, build: [newLine(om.id, { usage: 1 }), newLine(ex.id, { usage: 3 })] }));
    const x = icv(q, calc(q));
    expect(x.omanisationCost).toBeCloseTo(50, 9); // 300 vs 300
    expect(x.omanisationHours).toBeCloseTo(25, 9); // 100 h vs 300 h
  });
  it("flags resources with no ICV origin", () => {
    const q = sampleProject();
    q.resources.find((x) => x.code === "M01")!.icv = "";
    const x = icv(q, calc(q));
    expect(x.unclassified).toBeGreaterThan(0);
    expect(x.supply[""].cost).toBeCloseTo(x.unclassified - x.manpower[""].cost, 6);
  });
});

describe("ICV in resource import / export", () => {
  it("reads ICV text in common spellings", () => {
    expect(["Omani", "expat", "SME (MIO)", "Non-SME (MIO & Local)", "Non SME - Import", "Foreign", "Not counted (finance / insurance / bonds)", ""].map(icvFromText))
      .toEqual(["omani", "expat", "sme_mio", "nonsme_mio", "nonsme_import", "foreign", "excluded", ""]);
  });
  it("round-trips the ICV origin", () => {
    const src = sampleProject();
    const toGrid = (rows: any[][], cols: string[]) => [cols, ...rows].map((r) => r.map((v: any) => (v == null ? "" : v)));
    const sheets = resourceSheets(src, calc(src).res).map((s) => ({ name: s.name, grid: toGrid(s.rows, s.columns) }));
    const dst = blankProject();
    mergeResources(dst, sheets);
    for (const r of src.resources.filter((x) => !x.components.length)) expect(dst.resources.find((x) => x.code === r.code)!.icv || "").toBe(r.icv || "");
  });
});
