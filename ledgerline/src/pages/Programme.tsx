import { useState } from "react";
import { num } from "../engine/calc";
import { uid } from "../engine/factory";
import { addDays, fmtDate, histogram } from "../engine/schedule";
import type { Activity, Pred, Project } from "../engine/types";
import { cpm } from "../engine/cpm";
import { applySchedule, calendarDays, parseSchedule, readText, scheduleStart, type ImportOptions, type Schedule } from "../io/schedule";
import { BarChart } from "../ui/charts";
import { Cell, DeleteButton, Field, fmt, fq, Head, Sel, Stats, useModel, useNotify, useUpdate } from "../ui/kit";

const predText = (a: Activity, acts: Activity[]) =>
  a.preds.map((p) => {
    const o = acts.find((x) => x.id === p.actId);
    if (!o) return "";
    const lag = num(p.lag);
    return `${o.code}${p.type === "FS" && !lag ? "" : p.type}${lag ? (lag > 0 ? "+" : "") + lag : ""}`;
  }).filter(Boolean).join(", ");

function parsePreds(s: string, acts: Activity[], self: string): { preds: Pred[]; bad: string[] } {
  const preds: Pred[] = [], bad: string[] = [];
  for (const tok of s.split(/[,;]/).map((x) => x.trim()).filter(Boolean)) {
    const m = tok.match(/^(.+?)(FS|SS|FF|SF)?\s*([+-]\s*\d+(?:\.\d+)?)?$/i);
    const code = m?.[1]?.trim();
    const a = acts.find((x) => x.code.toLowerCase() === (code || "").toLowerCase() && x.id !== self);
    if (!m || !a) { bad.push(tok); continue; }
    preds.push({ actId: a.id, type: ((m[2] || "FS").toUpperCase() as Pred["type"]), lag: m[3] ? num(m[3].replace(/\s/g, "")) : 0 });
  }
  return { preds, bad };
}

export default function Programme() {
  const { p, c, t } = useModel();
  const update = useUpdate();
  const notify = useNotify();
  const d = p.settings.dec;
  const start = p.settings.startDate;
  const cp = t.cp;
  const value: Record<string, number> = {}, count: Record<string, number> = {};
  p.items.forEach((i) => { if (i.kind === "item" && i.activityId && !c.items[i.id].secondary) { value[i.activityId] = (value[i.activityId] || 0) + c.items[i.id].amount; count[i.activityId] = (count[i.activityId] || 0) + 1; } });
  const unlinked = p.items.filter((i) => i.kind === "item" && !c.items[i.id].secondary && !cp.acts[i.activityId]).length;
  const set = (id: string, f: string, v: unknown) => update((x) => { const r: any = x.activities.find((q) => q.id === id); if (r) r[f] = v; });
  const crit = p.activities.filter((a) => cp.acts[a.id]?.critical).length;
  const used = Object.keys(c.resourceUse).map((id) => p.resources.find((r) => r.id === id)).filter(Boolean) as typeof p.resources;
  const hrRes = used.filter((r) => /^(hr|hrs|hour|h)$/i.test(r.unit));
  const [resSel, setResSel] = useState<string>(hrRes[0]?.id || used[0]?.id || "");
  const hist = resSel ? histogram(t, [resSel])[resSel] : [];
  const resObj = p.resources.find((r) => r.id === resSel);
  const [imp, setImp] = useState<{ sched: Schedule; file: string } | null>(null);
  const [q, setQ] = useState("");
  const hasWbs = p.activities.some((a) => a.wbs);
  const [byWbs, setByWbs] = useState(true);
  const openFile = async (f: File) => {
    try {
      const sched = parseSchedule(await readText(f));
      if (!sched.projects.length || !sched.projects.some((x) => x.acts.length)) { notify("No activities were found in that file."); return; }
      setImp({ sched, file: f.name });
    } catch (e) { notify(`That schedule couldn't be read: ${(e as Error).message}. Export from P6 or Keystone as XER (or P6 / MS Project XML).`); }
  };
  const ql = q.trim().toLowerCase();
  // WBS groups follow the programme: earliest start first
  const wbsStart = new Map<string, number>();
  p.activities.forEach((a) => { const es = cp.acts[a.id]?.es ?? 1e9, k = a.wbs || ""; wbsStart.set(k, Math.min(wbsStart.get(k) ?? 1e9, es)); });
  const shown = [...p.activities]
    .filter((a) => !ql || `${a.code} ${a.name} ${a.wbs || ""}`.toLowerCase().includes(ql))
    .sort((a, b) => (hasWbs && byWbs ? (wbsStart.get(a.wbs || "") ?? 1e9) - (wbsStart.get(b.wbs || "") ?? 1e9) || (a.wbs || "").localeCompare(b.wbs || "") : 0)
      || (cp.acts[a.id]?.es ?? 1e9) - (cp.acts[b.id]?.es ?? 1e9));
  let lastWbs: string | null = null;
  return (
    <>
      <Head eyebrow={`Start ${fmtDate(start)} · finish ${fmtDate(addDays(start, Math.max(0, cp.finish - 1)))}`} title="Programme">
        <label className="btn" htmlFor="sched-file" title="Primavera P6 or Keystone XER, P6 XML or MS Project XML">Import P6 / Keystone…</label>
        <input id="sched-file" type="file" accept=".xer,.xml" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) openFile(f); e.target.value = ""; }} />
        <button onClick={() => update((x) => { x.activities.push({ id: uid(), code: "M" + (x.activities.length + 1) * 10, name: "Milestone", dur: 0, preds: [] }); })}>+ Milestone</button>
        <button className="pri" onClick={() => update((x) => {
          const last = x.activities[x.activities.length - 1];
          x.activities.push({ id: uid(), code: "A" + (x.activities.length + 1) * 100, name: "New activity", dur: 10, preds: last ? [{ actId: last.id, type: "FS", lag: 0 }] : [] });
        })}>+ Activity</button>
      </Head>
      <Stats items={[["Duration", `${cp.finish} days`], ["Activities", String(p.activities.length)], ["Critical", String(crit)], ["Items not linked", String(unlinked), unlinked ? "warn" : ""]]} />
      {imp && <ImportPanel imp={imp} p={p} onClose={() => setImp(null)} />}
      {p.activities.length > 12 && (
        <div className="row" style={{ marginBottom: 10 }}>
          <input aria-label="Find activity" placeholder="Find activity, code or WBS…" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 260 }} />
          {hasWbs && <label className="row muted"><input type="checkbox" checked={byWbs} onChange={(e) => setByWbs(e.target.checked)} /> Group by WBS</label>}
          <span className="muted">{shown.length} of {p.activities.length} activities</span>
        </div>
      )}
      {cp.cycle.length > 0 && <p className="note ddt" style={{ marginBottom: 12 }}>These activities form a loop and are left out of the dates: {cp.cycle.map((id) => p.activities.find((a) => a.id === id)?.code).join(", ")}. Remove one of the links.</p>}
      <div className="scroll tall">
        <table>
          <thead><tr><th>Code</th><th>Activity</th><th className="num">Days</th><th>Predecessors</th><th>Not before</th><th>Start</th><th>Finish</th><th className="num">Float</th><th className="num">Value</th><th style={{ minWidth: 320 }}>Bar</th><th></th></tr></thead>
          <tbody>
            {shown.map((a) => {
              const x = cp.acts[a.id];
              const F = Math.max(cp.finish, 1);
              const head = hasWbs && byWbs && (a.wbs || "") !== lastWbs;
              lastWbs = a.wbs || "";
              return [
                head && <tr key={"w-" + a.id} className="headrow"><td colSpan={11}>{a.wbs || "No WBS"}</td></tr>,
                <tr key={a.id} className={x?.critical ? "crit" : ""}>
                  <td style={{ width: 80 }}><Cell label="Activity code" value={a.code} onCommit={(v) => set(a.id, "code", v)} /></td>
                  <td style={{ minWidth: 200 }}><Cell label="Activity name" value={a.name} onCommit={(v) => set(a.id, "name", v)} /></td>
                  <td style={{ width: 70 }}><Cell num label="Duration days" value={a.dur} onCommit={(v) => set(a.id, "dur", v)} /></td>
                  <td style={{ minWidth: 150 }}>
                    <Cell label="Predecessors" value={predText(a, p.activities)} placeholder="e.g. A100, A200SS+5"
                      onCommit={(v) => {
                        const r = parsePreds(v, p.activities, a.id);
                        if (r.bad.length) notify(`Not recognised: ${r.bad.join(", ")}. Use activity codes, e.g. A100FS+3.`);
                        set(a.id, "preds", r.preds);
                      }} />
                  </td>
                  <td><Cell type="date" label="Start no earlier than" value={a.notBefore || ""} onCommit={(v) => set(a.id, "notBefore", v || undefined)} width={128} /></td>
                  <td className="muted" style={{ whiteSpace: "nowrap" }}>{x ? fmtDate(addDays(start, x.es)) : "—"}</td>
                  <td className="muted" style={{ whiteSpace: "nowrap" }}>{x ? fmtDate(addDays(start, Math.max(x.es, x.ef - 1))) : "—"}</td>
                  <td className={"num " + (x?.critical ? "ddt" : "")}>{x ? fq(x.tf) : ""}</td>
                  <td className="num" style={{ whiteSpace: "nowrap" }}>{value[a.id] ? fmt(value[a.id], d) : ""}{count[a.id] ? <span className="muted"> · {count[a.id]}</span> : ""}</td>
                  <td>
                    {x && <div className="gantt">
                      {x.dur === 0 ? <span className="ms" style={{ left: `calc(${(x.es / F) * 100}% - 5px)` }} /> :
                        <span className={"b" + (x.critical ? " crit" : "")} style={{ left: `${(x.es / F) * 100}%`, width: `${Math.max(0.5, (x.dur / F) * 100)}%` }} />}
                      {x.tf > 0 && <span className="fl" style={{ left: `${(x.ef / F) * 100}%`, width: `${(x.tf / F) * 100}%` }} />}
                    </div>}
                  </td>
                  <td><DeleteButton onDelete={() => update((y) => {
                    y.activities = y.activities.filter((q) => q.id !== a.id);
                    y.activities.forEach((q) => (q.preds = q.preds.filter((pp) => pp.actId !== a.id)));
                    y.items.forEach((i) => { if (i.kind === "item" && i.activityId === a.id) i.activityId = ""; });
                  })} /></td>
                </tr>
              ];
            })}
            {!p.activities.length && <tr><td colSpan={11} className="muted">No activities yet. Without a programme, every item is spread evenly over the contract period.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="note" style={{ margin: "10px 0 20px" }}>Link types: FS (finish–start, default), SS, FF, SF, with a lag in days, e.g. <code>A200SS+20</code>. Red rows are critical. "Not before" holds an activity to a date (imported P6 start dates use it). Link BOQ items to activities on each item's Details tab; their value is spent evenly over the activity.</p>
      <div className="panel chart">
        <div className="row" style={{ justifyContent: "space-between", marginBottom: 8 }}>
          <h3>Resource histogram</h3>
          <Field label="Resource">
            <Sel label="Resource" value={resSel} onChange={setResSel} options={used.map((r) => [r.id, `${r.code} ${r.desc} (${r.unit})`] as [string, string])} />
          </Field>
        </div>
        {resObj ? <BarChart labels={t.months.map((m) => m.label)} values={hist} unit={resObj.unit}
          note={/^(hr|hrs|hour|h)$/i.test(resObj.unit) ? `≈ peak ${fq(Math.max(0, ...hist) / 208)} people / units at 208 hr per month` : undefined} /> :
          <p className="muted">Price items from resources to see how many hours or units each month needs.</p>}
      </div>
    </>
  );
}

function ImportPanel({ imp, p, onClose }: { imp: { sched: Schedule; file: string }; p: Project; onClose: () => void }) {
  const update = useUpdate();
  const notify = useNotify();
  const [pk, setPk] = useState(imp.sched.projects.find((x) => x.acts.length)!.key);
  const [o, setO] = useState<ImportOptions>({ mode: p.activities.length ? "replace" : "replace", matchDates: true, setStart: true, skipLoe: true });
  const sp = imp.sched.projects.find((x) => x.key === pk)!;
  const kinds = { task: 0, milestone: 0, loe: 0, summary: 0 };
  sp.acts.forEach((a) => kinds[a.kind]++);
  const codes = new Set(p.activities.map((a) => a.code.trim().toLowerCase()));
  const matching = sp.acts.filter((a) => codes.has(a.code.trim().toLowerCase())).length;
  const linkedItems = p.items.filter((i) => i.kind === "item" && i.activityId).length;
  const p6Finish = sp.acts.map((a) => a.finish).filter(Boolean).sort().pop()?.slice(0, 10);
  const run = () => {
    // dry run to compare the finish Ledgerline calculates with the schedule's own finish
    const trial = structuredClone(p);
    const r0 = applySchedule(trial, sp, o);
    const tc = cpm(trial.activities, trial.settings.startDate);
    const codes = new Set(sp.acts.map((a) => a.code.trim().toLowerCase()));
    const lastEf = trial.activities.filter((a) => codes.has(a.code.trim().toLowerCase())).reduce((m, a) => Math.max(m, tc.acts[a.id]?.ef ?? 0), 0);
    const fin = addDays(trial.settings.startDate, Math.max(0, lastEf - 1));
    let res = r0;
    update((x) => { res = applySchedule(x, sp, o); });
    notify(`Imported ${res.added + res.updated} activities (${res.updated} updated, ${res.milestones} milestones) and ${res.links} links` +
      (res.skipped ? `; ${res.skipped} LOE / WBS summary skipped` : "") + (res.removed ? `; ${res.removed} old activities removed` : "") +
      (res.unlinkedItems ? `; ${res.unlinkedItems} BOQ items lost their activity` : "") +
      (p6Finish ? `. Finish ${fmtDate(fin)} (schedule file: ${fmtDate(p6Finish)})` : ""));
    onClose();
  };
  return (
    <div className="panel stack" style={{ marginBottom: 16, borderColor: "var(--accent)" }}>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h3>Import schedule · {imp.file}</h3>
        <span className="tag b">{imp.sched.source}</span>
      </div>
      {imp.sched.projects.length > 1 && (
        <Field label="Project in the file">
          <Sel label="Project in the file" value={pk} onChange={setPk} options={imp.sched.projects.map((x) => [x.key, `${x.code} — ${x.acts.length} activities`] as [string, string])} />
        </Field>
      )}
      <Stats items={[
        ["Activities", String(kinds.task)], ["Milestones", String(kinds.milestone)], ["Relationships", String(sp.rels.length)],
        ["LOE / WBS summary", String(kinds.loe + kinds.summary)], ["Start → finish", `${fmtDate(scheduleStart(sp))} → ${p6Finish ? fmtDate(p6Finish) : "—"}`],
        ["Codes already in programme", String(matching)]
      ]} />
      <div className="stack" style={{ gap: 6 }}>
        <label className="row"><input type="radio" name="imp-mode" checked={o.mode === "replace"} onChange={() => setO({ ...o, mode: "replace" })} /> Replace the programme
          <span className="muted">— activities with the same code keep their BOQ links{linkedItems ? `; items linked to other activities are unlinked` : ""}</span></label>
        <label className="row"><input type="radio" name="imp-mode" checked={o.mode === "merge"} onChange={() => setO({ ...o, mode: "merge" })} /> Update and add
          <span className="muted">— update activities with the same code, add new ones, keep the rest</span></label>
        <label className="row"><input type="checkbox" checked={o.matchDates} onChange={(e) => setO({ ...o, matchDates: e.target.checked })} /> Keep the schedule's dates
          <span className="muted">— sets "Not before" to each activity's P6 start, so working calendars, constraints and progress are respected</span></label>
        <label className="row"><input type="checkbox" checked={o.setStart} onChange={(e) => setO({ ...o, setStart: e.target.checked })} /> Set the programme start to {fmtDate(scheduleStart(sp))}
          <span className="muted">(now {fmtDate(p.settings.startDate)})</span></label>
        <label className="row"><input type="checkbox" checked={o.skipLoe} onChange={(e) => setO({ ...o, skipLoe: e.target.checked })} /> Leave out level-of-effort activities</label>
      </div>
      <p className="note">Durations become calendar days from each activity's start and finish dates (for example {sp.acts.find((a) => a.kind === "task") ? `${sp.acts.find((a) => a.kind === "task")!.code}: ${calendarDays(sp.acts.find((a) => a.kind === "task")!)} days` : "—"}); lags convert from working hours to calendar days and are capped so no activity moves past its scheduled date (finish milestones get an FS−1 link so they sit on their predecessor's finish day). WBS paths are kept for grouping. Undo reverses the import.</p>
      <div className="row">
        <button className="pri" onClick={run}>Import {kinds.task + kinds.milestone + (o.skipLoe ? 0 : kinds.loe)} activities</button>
        <button onClick={onClose}>Cancel</button>
      </div>
    </div>
  );
}
