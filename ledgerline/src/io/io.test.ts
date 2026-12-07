import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { calc } from "../engine/calc";
import { blankProject, sampleProject } from "../engine/factory";
import { parseDxf, unitM } from "./cad";
import { mergeResources, resourceSheets, type Sheet } from "./excel";

const len = (p: { x: number; y: number }[], closed = false) => {
  const q = closed ? [...p, p[0]] : p;
  return q.slice(1).reduce((a, b, i) => a + Math.hypot(b.x - q[i].x, b.y - q[i].y), 0);
};
const area = (p: { x: number; y: number }[]) => Math.abs(p.reduce((a, q, i) => { const r = p[(i + 1) % p.length]; return a + q.x * r.y - r.x * q.y; }, 0)) / 2;

describe("DXF reader", () => {
  const m = parseDxf(readFileSync(new URL("./fixtures/sample.dxf", import.meta.url), "utf8"));
  it("reads units and layers", () => {
    expect(m.insunits).toBe(6);
    expect(unitM(m.insunits)).toBe(1);
    expect(m.layers.map((l) => l.name)).toEqual(expect.arrayContaining(["WALLS", "SLAB"]));
  });
  it("measures lines, closed polylines and circles in drawing units", () => {
    const wall = m.paths.find((p) => p.layer === "WALLS")!;
    expect(len(wall.pts)).toBeCloseTo(10, 9);
    const slab = m.paths.find((p) => p.layer === "SLAB")!;
    expect(slab.closed).toBe(true);
    expect(area(slab.pts)).toBeCloseTo(200, 9);
    expect(len(slab.pts, true)).toBeCloseTo(60, 9);
    const circle = m.paths.find((p) => p.closed && Math.abs(p.snaps[0].x - 30) < 1e-9)!;
    expect(area(circle.pts) / (Math.PI * 4)).toBeGreaterThan(0.999);
  });
  it("follows polyline bulges and arcs", () => {
    const semi = m.paths.find((p) => Math.abs(p.pts[0].x - 50) < 1e-9 && !p.closed)!;
    expect(len(semi.pts) / (Math.PI * 2)).toBeGreaterThan(0.999);
    const arc = m.paths.find((p) => p.snaps.length === 3 && Math.abs(p.snaps[2].x - 40) < 1e-9)!;
    expect(len(arc.pts) / ((Math.PI / 2) * 3)).toBeGreaterThan(0.999);
  });
  it("places every block insert", () => {
    const pileCircles = m.paths.filter((p) => p.closed && p.pts.length > 20 && Math.abs(p.snaps[0].y - 15) < 1e-9);
    expect(pileCircles.map((p) => Math.round(p.snaps[0].x)).sort((a, b) => a - b)).toEqual([2, 6, 10, 14, 18]);
  });
});

describe("resource import / export", () => {
  const toGrid = (sh: Sheet) => [sh.columns, ...sh.rows].map((r) => r.map((v) => (v == null ? "" : v)));
  it("round-trips resources and gang components into an empty estimate", () => {
    const src = sampleProject();
    const sheets = resourceSheets(src, calc(src).res).map((s) => ({ name: s.name, grid: toGrid(s) }));
    const dst = blankProject();
    const r = mergeResources(dst, sheets) as { added: number; comps: number; missing: string[] };
    expect(r.added).toBe(src.resources.length);
    expect(r.comps).toBe(2);
    expect(r.missing).toEqual([]);
    const a = calc(src).res, b = calc(dst).res;
    for (const res of src.resources) {
      const twin = dst.resources.find((x) => x.code === res.code)!;
      expect(b[twin.id].rate).toBeCloseTo(a[res.id].rate, 9);
    }
  });
  it("updates matching codes instead of duplicating them", () => {
    const p = sampleProject();
    const n = p.resources.length;
    const r = mergeResources(p, [{ name: "Rates", grid: [["Code", "Description", "Type", "Unit", "Rate"], ["L03", "General labour", "Labour", "hr", 1.6], ["X99", "New item", "Material", "nr", 5]] }]) as any;
    expect(r.updated).toBe(1); expect(r.added).toBe(1);
    expect(p.resources.length).toBe(n + 1);
    expect(p.resources.find((x) => x.code === "L03")!.rate).toBe(1.6);
  });
});

describe("resource sections", () => {
  const toGrid = (sh: Sheet) => [sh.columns, ...sh.rows].map((r) => r.map((v) => (v == null ? "" : v)));
  it("exports and re-imports the section of every resource", () => {
    const src = sampleProject();
    const sheets = resourceSheets(src, calc(src).res).map((s) => ({ name: s.name, grid: toGrid(s) }));
    const dst = blankProject();
    mergeResources(dst, sheets);
    for (const r of src.resources) expect(dst.resources.find((x) => x.code === r.code)!.section).toBe(r.section);
    expect(src.resources.find((x) => x.code === "M04")!.section).toBe("Breakwater");
  });
  it("keeps existing sections when the import file has no Section column", () => {
    const p = sampleProject();
    mergeResources(p, [{ name: "Rates", grid: [["Code", "Description", "Type", "Unit", "Rate"], ["M04", "Rock armour", "Material", "t", 8.4]] }]);
    const r = p.resources.find((x) => x.code === "M04")!;
    expect(r.section).toBe("Breakwater");
    expect(r.rate).toBe(8.4);
  });
  it("sets sections from a Section column on import", () => {
    const p = sampleProject();
    mergeResources(p, [{ name: "Rates", grid: [["Section", "Code", "Description", "Type", "Unit", "Rate"], ["Dredging", "D01", "Cutter suction dredger", "Plant", "hr", 950], ["Breakwater", "M04", "Rock armour", "Material", "t", 7.9]] }]);
    expect(p.resources.find((x) => x.code === "D01")!.section).toBe("Dredging");
  });
});
