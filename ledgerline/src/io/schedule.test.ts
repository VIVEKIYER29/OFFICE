// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cpm } from "../engine/cpm";
import { blankProject, newItem, sampleProject } from "../engine/factory";
import { addDays } from "../engine/schedule";
import { applySchedule, calendarDays, parseSchedule } from "./schedule";

const fx = (f: string) => readFileSync(new URL("./fixtures/" + f, import.meta.url), "utf8");
const opts = { mode: "replace" as const, matchDates: true, setStart: true, skipLoe: true };
const finishOf = (p: ReturnType<typeof blankProject>) => addDays(p.settings.startDate, cpm(p.activities, p.settings.startDate).finish - 1);

describe("Keystone / P6 XER import", () => {
  const s = parseSchedule(fx("keystone_sample.xer"));
  const sp = s.projects[0];
  it("reads activities, milestones, LOE, WBS and links", () => {
    expect(s.source).toMatch(/XER/);
    expect(sp.code).toBe("DEMO-BERTH");
    expect(sp.acts.length).toBe(15);
    expect(sp.rels.length).toBe(20);
    expect(sp.acts.some((a) => a.kind === "milestone")).toBe(true);
    expect(sp.acts.some((a) => a.kind === "loe")).toBe(true);
    expect(sp.acts.every((a) => a.start)).toBe(true); // completed activities use actual dates
    expect(sp.acts.some((a) => a.wbs)).toBe(true);
  });
  it("reproduces the schedule's finish date when keeping its dates", () => {
    const p = blankProject();
    const r = applySchedule(p, sp, opts);
    expect(r.skipped).toBe(1);
    expect(r.links).toBeLessThanOrEqual(20);
    const fileFinish = sp.acts.filter((a) => a.kind !== "loe").map((a) => a.finish!).sort().pop()!.slice(0, 10);
    expect(finishOf(p)).toBe(fileFinish);
    // every activity starts on its scheduled date
    const c = cpm(p.activities, p.settings.startDate);
    for (const a of p.activities) {
      const src = sp.acts.find((x) => x.code === a.code)!;
      expect(addDays(p.settings.startDate, c.acts[a.id].es)).toBe(src.start!.slice(0, 10));
    }
  });
  it("keeps BOQ links for activities with the same code and unlinks the rest", () => {
    const p = sampleProject();
    const keep = p.activities[0];
    keep.code = sp.acts.find((a) => a.kind === "task")!.code;
    const it1 = newItem({ activityId: keep.id }), it2 = newItem({ activityId: p.activities[1].id });
    p.items.push(it1, it2);
    const r = applySchedule(p, sp, opts);
    expect(p.activities.some((a) => a.id === keep.id)).toBe(true);
    expect((p.items.find((i) => i.id === it1.id) as any).activityId).toBe(keep.id);
    expect((p.items.find((i) => i.id === it2.id) as any).activityId).toBe("");
    expect(r.updated).toBe(1);
  });
  it("merge mode keeps activities that are not in the file", () => {
    const p = sampleProject();
    const n = p.activities.length;
    const r = applySchedule(p, sp, { ...opts, mode: "merge" });
    expect(p.activities.length).toBe(n + r.added);
  });
});

describe("P6 XML import", () => {
  const sp = parseSchedule(fx("p6_sample.xml")).projects[0];
  it("reads WBS, calendars and links with lags", () => {
    expect(sp.acts.map((a) => a.code)).toEqual(["Q100", "Q110", "Q120"]);
    expect(sp.acts[1].wbs).toBe("Quay wall / Piling");
    expect(sp.acts[0].kind).toBe("milestone");
    expect(calendarDays(sp.acts[1])).toBe(13);
    const p = blankProject();
    applySchedule(p, sp, opts);
    const cap = p.activities.find((a) => a.code === "Q120")!;
    expect(cap.preds[0]).toMatchObject({ type: "SS", lag: 7 }); // 48 h on an 8 h / 6-day calendar = 6 working days ≈ 7 calendar days
    expect(finishOf(p)).toBe("2027-02-20");
  });
});

describe("MS Project XML import", () => {
  const sp = parseSchedule(fx("msp_sample.xml")).projects[0];
  it("skips summaries, reads milestones, lags and outline WBS", () => {
    expect(sp.acts.filter((a) => a.kind !== "summary").map((a) => a.name)).toEqual(["Remove old fenders", "Install new fenders", "Handover"]);
    expect(sp.acts.find((a) => a.name === "Handover")!.kind).toBe("milestone");
    expect(sp.acts.find((a) => a.name === "Install new fenders")!.wbs).toBe("Marine works");
    expect(sp.rels.find((r) => r.succ === "4")!.lagHrs).toBe(8);
    const p = blankProject();
    applySchedule(p, sp, opts);
    expect(p.activities.length).toBe(3);
    expect(finishOf(p)).toBe("2027-03-12");
  });
});

it("rejects files that are not schedules", () => {
  expect(() => parseSchedule("hello")).toThrow();
  expect(() => parseSchedule("<root><a/></root>")).toThrow();
});
