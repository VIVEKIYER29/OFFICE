/* Schedule import: Primavera P6 XER (also written by Keystone Scheduler), P6 XML and MS Project XML.
   Everything is read into one neutral shape, then turned into Ledgerline's calendar-day programme. */
import { uid } from "../engine/factory";
import type { Activity, Pred, Project } from "../engine/types";

export type ActKind = "task" | "milestone" | "loe" | "summary";
export interface SchedAct {
  key: string; code: string; name: string; wbs: string; kind: ActKind;
  start?: string; finish?: string; // ISO "YYYY-MM-DDTHH:MM"
  durHrs: number; hpd: number; wd: number; // hours per day, working days per week of its calendar
  done?: boolean;
}
export interface SchedRel { pred: string; succ: string; type: Pred["type"]; lagHrs: number }
export interface SchedProject { key: string; code: string; name: string; start?: string; finish?: string; acts: SchedAct[]; rels: SchedRel[] }
export interface Schedule { source: string; projects: SchedProject[] }

const iso = (s: string | null | undefined): string | undefined => {
  if (!s) return undefined;
  const m = String(s).trim().match(/^(\d{4}-\d{2}-\d{2})(?:[ T](\d{1,2}):(\d{2}))?/);
  return m ? `${m[1]}T${(m[2] || "00").padStart(2, "0")}:${m[3] || "00"}` : undefined;
};
const n = (s: unknown) => { const v = parseFloat(String(s ?? "")); return Number.isFinite(v) ? v : 0; };

/** Decode a file as UTF-8, falling back to Windows-1252 (P6 often writes XER in the Windows code page). */
export async function readText(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  try { return new TextDecoder("utf-8", { fatal: true }).decode(buf); }
  catch { return new TextDecoder("windows-1252").decode(buf); }
}

/* ---------------- XER ---------------- */
function xerTables(text: string) {
  const t = new Map<string, Record<string, string>[]>();
  let fields: string[] = [], rows: Record<string, string>[] | null = null;
  for (const line of text.split(/\r?\n/)) {
    const parts = line.split("\t");
    if (parts[0] === "%T") { rows = []; t.set(parts[1].trim(), rows); fields = []; }
    else if (parts[0] === "%F") fields = parts.slice(1).map((x) => x.trim());
    else if (parts[0] === "%R" && rows) { const r: Record<string, string> = {}; fields.forEach((f, i) => (r[f] = parts[i + 1] ?? "")); rows.push(r); }
  }
  return t;
}

export function parseXer(text: string): Schedule {
  if (!/^%T\t/m.test(text)) throw new Error("not an XER file");
  const T = xerTables(text);
  const rows = (k: string) => T.get(k) || [];
  const cal = new Map<string, { hpd: number; wd: number }>();
  for (const c of rows("CALENDAR")) {
    const hpd = n(c.day_hr_cnt) || 8, wk = n(c.week_hr_cnt);
    cal.set(c.clndr_id, { hpd, wd: wk ? Math.min(7, Math.max(1, wk / hpd)) : 6 });
  }
  const defCal = rows("CALENDAR").find((c) => c.default_flag === "Y")?.clndr_id;
  const wbsById = new Map(rows("PROJWBS").map((w) => [w.wbs_id, w]));
  const wbsPath = (id: string) => {
    const out: string[] = [];
    for (let w = wbsById.get(id), g = 0; w && w.proj_node_flag !== "Y" && g < 30; w = wbsById.get(w.parent_wbs_id), g++)
      out.unshift(w.wbs_name || w.wbs_short_name);
    return out.join(" / ");
  };
  const TT: Record<string, ActKind> = { TT_Task: "task", TT_Rsrc: "task", TT_Mile: "milestone", TT_FinMile: "milestone", TT_LOE: "loe", TT_WBS: "summary" };
  const projects: SchedProject[] = rows("PROJECT").map((pr) => {
    const pc = pr.clndr_id || defCal || "";
    const acts: SchedAct[] = rows("TASK").filter((r) => r.proj_id === pr.proj_id).map((r) => {
      const c = cal.get(r.clndr_id) || cal.get(pc) || { hpd: 8, wd: 6 };
      const kind = TT[r.task_type] || "task";
      const start = iso(r.act_start_date) || iso(r.early_start_date) || iso(r.restart_date) || iso(r.target_start_date);
      const finish = iso(r.act_end_date) || iso(r.early_end_date) || iso(r.reend_date) || iso(r.target_end_date);
      return { key: r.task_id, code: r.task_code || r.task_id, name: r.task_name || "", wbs: wbsPath(r.wbs_id), kind,
        start: r.task_type === "TT_FinMile" ? finish || start : start, finish: r.task_type === "TT_Mile" ? start || finish : finish,
        durHrs: n(r.target_drtn_hr_cnt), hpd: c.hpd, wd: c.wd, done: r.status_code === "TK_Complete" };
    });
    const ids = new Set(acts.map((a) => a.key));
    const rels: SchedRel[] = rows("TASKPRED").filter((r) => ids.has(r.task_id) && ids.has(r.pred_task_id)).map((r) => ({
      pred: r.pred_task_id, succ: r.task_id, type: ((r.pred_type || "PR_FS").replace("PR_", "") as Pred["type"]), lagHrs: n(r.lag_hr_cnt)
    }));
    return { key: pr.proj_id, code: pr.proj_short_name || pr.proj_id, name: pr.proj_short_name || pr.proj_id,
      start: iso(pr.plan_start_date), finish: iso(pr.scd_end_date) || iso(pr.plan_end_date), acts, rels };
  });
  return { source: "Primavera P6 XER", projects };
}

/* ---------------- XML (P6 PMXML and MS Project) ---------------- */
const kids = (el: Element, tag: string) => Array.from(el.children).filter((c) => c.localName === tag);
const txt = (el: Element | null | undefined, tag: string) => (el ? kids(el, tag)[0]?.textContent?.trim() ?? "" : "");
const all = (root: Document | Element, tag: string) => Array.from(root.getElementsByTagNameNS("*", tag));

function parseP6Xml(doc: Document): Schedule {
  const cal = new Map<string, { hpd: number; wd: number }>();
  for (const c of all(doc, "Calendar")) {
    const hpd = n(txt(c, "HoursPerDay")) || 8, wk = n(txt(c, "HoursPerWeek"));
    cal.set(txt(c, "ObjectId"), { hpd, wd: wk ? Math.min(7, Math.max(1, wk / hpd)) : 6 });
  }
  const rels = all(doc, "Relationship").map((r) => ({
    pred: txt(r, "PredecessorActivityObjectId"), succ: txt(r, "SuccessorActivityObjectId"),
    type: ({ "Finish to Start": "FS", "Start to Start": "SS", "Finish to Finish": "FF", "Start to Finish": "SF" } as Record<string, Pred["type"]>)[txt(r, "Type")] || "FS",
    lagHrs: n(txt(r, "Lag"))
  }));
  const projects = all(doc, "Project").map((pr) => {
    const wbs = new Map(all(pr, "WBS").map((w) => [txt(w, "ObjectId"), w]));
    const pid = txt(pr, "ObjectId");
    const path = (id: string) => {
      const out: string[] = [];
      for (let w = wbs.get(id), g = 0; w && g < 30; w = wbs.get(txt(w, "ParentObjectId")), g++) out.unshift(txt(w, "Name") || txt(w, "Code"));
      return out.join(" / ");
    };
    const KT: Record<string, ActKind> = { "Start Milestone": "milestone", "Finish Milestone": "milestone", "Level of Effort": "loe", "WBS Summary": "summary" };
    const acts: SchedAct[] = all(pr, "Activity").map((a) => {
      const c = cal.get(txt(a, "CalendarObjectId")) || cal.get(txt(pr, "ActivityDefaultCalendarObjectId")) || { hpd: 8, wd: 6 };
      const type = txt(a, "Type");
      const start = iso(txt(a, "ActualStartDate")) || iso(txt(a, "StartDate")) || iso(txt(a, "PlannedStartDate"));
      const finish = iso(txt(a, "ActualFinishDate")) || iso(txt(a, "FinishDate")) || iso(txt(a, "PlannedFinishDate"));
      return { key: txt(a, "ObjectId"), code: txt(a, "Id"), name: txt(a, "Name"), wbs: path(txt(a, "WBSObjectId")), kind: KT[type] || "task",
        start: type === "Finish Milestone" ? finish || start : start, finish: type === "Start Milestone" ? start || finish : finish,
        durHrs: n(txt(a, "PlannedDuration")), hpd: c.hpd, wd: c.wd, done: txt(a, "Status") === "Completed" };
    });
    const ids = new Set(acts.map((a) => a.key));
    return { key: pid, code: txt(pr, "Id") || pid, name: txt(pr, "Name") || txt(pr, "Id"), start: iso(txt(pr, "PlannedStartDate")),
      finish: iso(txt(pr, "ScheduledFinishDate")), acts, rels: rels.filter((r) => ids.has(r.pred) && ids.has(r.succ)) };
  });
  return { source: "Primavera P6 XML", projects };
}

/** ISO-8601 duration (PT16H30M0S, P2DT4H) → hours. */
const isoDurHrs = (s: string) => {
  const m = (s || "").match(/P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?/);
  return m ? n(m[1]) * 24 + n(m[2]) + n(m[3]) / 60 + n(m[4]) / 3600 : 0;
};

function parseMsp(doc: Document): Schedule {
  const root = doc.documentElement;
  const hpd = (n(txt(root, "MinutesPerDay")) || 480) / 60, wd = Math.min(7, Math.max(1, ((n(txt(root, "MinutesPerWeek")) || 2400) / 60) / hpd));
  const tasks = all(doc, "Task").filter((t) => txt(t, "UID") !== "0" && txt(t, "IsNull") !== "1");
  const acts: SchedAct[] = tasks.map((t) => ({
    key: txt(t, "UID"), code: txt(t, "WBS") || txt(t, "ID"), name: txt(t, "Name"), wbs: txt(t, "OutlineNumber").split(".").slice(0, -1).join("."),
    kind: txt(t, "Summary") === "1" ? "summary" : txt(t, "Milestone") === "1" ? "milestone" : "task",
    start: iso(txt(t, "ActualStart")) || iso(txt(t, "Start")), finish: iso(txt(t, "ActualFinish")) || iso(txt(t, "Finish")),
    durHrs: isoDurHrs(txt(t, "Duration")), hpd, wd, done: n(txt(t, "PercentComplete")) >= 100
  }));
  // summary task names make a readable WBS path
  const byOutline = new Map(tasks.map((t) => [txt(t, "OutlineNumber"), txt(t, "Name")]));
  acts.forEach((a) => {
    if (!a.wbs) return;
    const parts = a.wbs.split(".");
    a.wbs = parts.map((_, i) => byOutline.get(parts.slice(0, i + 1).join(".")) || "").filter(Boolean).join(" / ");
  });
  const T: Record<string, Pred["type"]> = { "0": "FF", "1": "FS", "2": "SF", "3": "SS" };
  const rels: SchedRel[] = [];
  for (const t of tasks)
    for (const l of kids(t, "PredecessorLink"))
      rels.push({ pred: txt(l, "PredecessorUID"), succ: txt(t, "UID"), type: T[txt(l, "Type")] || "FS", lagHrs: n(txt(l, "LinkLag")) / 600 });
  const ids = new Set(acts.map((a) => a.key));
  return { source: "Microsoft Project XML", projects: [{ key: "1", code: txt(root, "Title") || txt(root, "Name") || "Project", name: txt(root, "Title") || txt(root, "Name") || "Project",
    start: iso(txt(root, "StartDate")), finish: iso(txt(root, "FinishDate")), acts, rels: rels.filter((r) => ids.has(r.pred) && ids.has(r.succ)) }] };
}

export function parseSchedule(text: string): Schedule {
  if (/^%T\t/m.test(text)) return parseXer(text);
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) throw new Error("the file is neither XER nor readable XML");
  const root = doc.documentElement.localName;
  if (root === "APIBusinessObjects") return parseP6Xml(doc);
  if (root === "Project" && all(doc, "Tasks").length) return parseMsp(doc);
  throw new Error("this XML is not a P6 or MS Project schedule export");
}

/* ---------------- into Ledgerline ---------------- */
const DAY = 86400000;
const dayOf = (s: string) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / DAY;
const minutes = (s: string) => +s.slice(11, 13) * 60 + +s.slice(14, 16);

export interface ImportOptions { mode: "replace" | "merge"; matchDates: boolean; setStart: boolean; skipLoe: boolean }
export interface ImportResult { added: number; updated: number; removed: number; links: number; milestones: number; skipped: number; unlinkedItems: number; startDate: string }

/** Earliest start among the activities that will be imported. */
export function scheduleStart(sp: SchedProject) {
  const s = sp.acts.filter((a) => a.kind !== "summary").map((a) => a.start).filter(Boolean).sort()[0];
  return (s || sp.start || new Date().toISOString()).slice(0, 10);
}

/** Calendar-day duration of an activity: from its dates when known, otherwise from its working-hour duration. */
export function calendarDays(a: SchedAct): number {
  if (a.kind === "milestone") return 0;
  if (a.start && a.finish) {
    const d = dayOf(a.finish) - dayOf(a.start);
    return Math.max(1, d + (minutes(a.finish) > 0 ? 1 : 0));
  }
  return Math.max(1, Math.round((a.durHrs / (a.hpd || 8)) * (7 / (a.wd || 6))));
}

/** Put the schedule into the project's programme. Activities with a matching code keep their identity, so BOQ links survive. Mutates p. */
export function applySchedule(p: Project, sp: SchedProject, o: ImportOptions): ImportResult {
  const start = o.setStart ? scheduleStart(sp) : p.settings.startDate;
  if (o.setStart) p.settings.startDate = start;
  const keep = sp.acts.filter((a) => a.kind !== "summary" && !(o.skipLoe && a.kind === "loe"));
  const skipped = sp.acts.length - keep.length;
  const byCode = new Map(p.activities.map((a) => [a.code.trim().toLowerCase(), a]));
  const idOf = new Map<string, string>();
  const out: Activity[] = [];
  let added = 0, updated = 0;
  for (const s of keep) {
    const ex = byCode.get(s.code.trim().toLowerCase());
    const notBefore = o.matchDates && s.start && dayOf(s.start.slice(0, 10)) > dayOf(start) ? s.start.slice(0, 10) : undefined;
    const act: Activity = { id: ex?.id || uid(), code: s.code, name: s.name, dur: calendarDays(s), preds: [], wbs: s.wbs || undefined, notBefore };
    if (ex) updated++; else added++;
    idOf.set(s.key, act.id);
    out.push(act);
  }
  const actByKey = new Map(keep.map((s) => [s.key, s]));
  let links = 0;
  const byId = new Map(out.map((a) => [a.id, a]));
  for (const r of sp.rels) {
    const succ = byId.get(idOf.get(r.succ) || ""), predId = idOf.get(r.pred);
    if (!succ || !predId || predId === succ.id) continue;
    const pa = actByKey.get(r.pred)!, sa = actByKey.get(r.succ)!;
    let lag = Math.round((r.lagHrs / (pa.hpd || 8)) * (7 / (pa.wd || 6)));
    if (o.matchDates && pa.start && pa.finish && sa.start && sa.finish) {
      // working-hour lags don't map exactly to calendar days: never let a lag push the successor past its scheduled date
      const S = (a: SchedAct) => dayOf(a.kind === "milestone" ? (a.start || a.finish)! : a.start!);
      const E = (a: SchedAct) => (a.kind === "milestone" ? S(a) : S(a) + calendarDays(a));
      const implied = r.type === "SS" ? S(sa) - S(pa) : r.type === "FF" ? E(sa) - E(pa) : r.type === "SF" ? E(sa) - S(pa) : S(sa) - E(pa);
      lag = Math.min(lag, implied);
    }
    succ.preds.push({ actId: predId, type: r.type, lag });
    links++;
  }
  let removed = 0;
  if (o.mode === "replace") {
    removed = p.activities.filter((a) => !byId.has(a.id)).length;
    p.activities = out;
  } else {
    const merged = p.activities.map((a) => byId.get(a.id) || a);
    for (const a of out) if (!merged.some((m) => m.id === a.id)) merged.push(a);
    p.activities = merged;
  }
  const live = new Set(p.activities.map((a) => a.id));
  p.activities.forEach((a) => (a.preds = a.preds.filter((x) => live.has(x.actId))));
  let unlinkedItems = 0;
  p.items.forEach((i) => { if (i.kind === "item" && i.activityId && !live.has(i.activityId)) { i.activityId = ""; unlinkedItems++; } });
  return { added, updated, removed, links, milestones: keep.filter((a) => a.kind === "milestone").length, skipped, unlinkedItems, startDate: start };
}
