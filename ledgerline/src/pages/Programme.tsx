import { useState } from "react";
import { num } from "../engine/calc";
import { uid } from "../engine/factory";
import { addDays, fmtDate, histogram } from "../engine/schedule";
import type { Activity, Pred } from "../engine/types";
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
  p.items.forEach((i) => { if (i.kind === "item" && i.activityId) { value[i.activityId] = (value[i.activityId] || 0) + c.items[i.id].amount; count[i.activityId] = (count[i.activityId] || 0) + 1; } });
  const unlinked = p.items.filter((i) => i.kind === "item" && !cp.acts[i.activityId]).length;
  const set = (id: string, f: string, v: unknown) => update((x) => { const r: any = x.activities.find((q) => q.id === id); if (r) r[f] = v; });
  const crit = p.activities.filter((a) => cp.acts[a.id]?.critical).length;
  const used = Object.keys(c.resourceUse).map((id) => p.resources.find((r) => r.id === id)).filter(Boolean) as typeof p.resources;
  const hrRes = used.filter((r) => /^(hr|hrs|hour|h)$/i.test(r.unit));
  const [resSel, setResSel] = useState<string>(hrRes[0]?.id || used[0]?.id || "");
  const hist = resSel ? histogram(t, [resSel])[resSel] : [];
  const resObj = p.resources.find((r) => r.id === resSel);
  return (
    <>
      <Head eyebrow={`Start ${fmtDate(start)} · finish ${fmtDate(addDays(start, cp.finish))}`} title="Programme">
        <button onClick={() => update((x) => { x.activities.push({ id: uid(), code: "M" + (x.activities.length + 1) * 10, name: "Milestone", dur: 0, preds: [] }); })}>+ Milestone</button>
        <button className="pri" onClick={() => update((x) => {
          const last = x.activities[x.activities.length - 1];
          x.activities.push({ id: uid(), code: "A" + (x.activities.length + 1) * 100, name: "New activity", dur: 10, preds: last ? [{ actId: last.id, type: "FS", lag: 0 }] : [] });
        })}>+ Activity</button>
      </Head>
      <Stats items={[["Duration", `${cp.finish} days`], ["Activities", String(p.activities.length)], ["Critical", String(crit)], ["Items not linked", String(unlinked), unlinked ? "warn" : ""]]} />
      {cp.cycle.length > 0 && <p className="note ddt" style={{ marginBottom: 12 }}>These activities form a loop and are left out of the dates: {cp.cycle.map((id) => p.activities.find((a) => a.id === id)?.code).join(", ")}. Remove one of the links.</p>}
      <div className="scroll tall">
        <table>
          <thead><tr><th>Code</th><th>Activity</th><th className="num">Days</th><th>Predecessors</th><th>Start</th><th>Finish</th><th className="num">Float</th><th className="num">Value</th><th style={{ minWidth: 320 }}>Bar</th><th></th></tr></thead>
          <tbody>
            {[...p.activities].sort((a, b) => (cp.acts[a.id]?.es ?? 1e9) - (cp.acts[b.id]?.es ?? 1e9)).map((a) => {
              const x = cp.acts[a.id];
              const F = Math.max(cp.finish, 1);
              return (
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
              );
            })}
            {!p.activities.length && <tr><td colSpan={10} className="muted">No activities yet. Without a programme, every item is spread evenly over the contract period.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="note" style={{ margin: "10px 0 20px" }}>Link types: FS (finish–start, default), SS, FF, SF, with a lag in days, e.g. <code>A200SS+20</code>. Red rows are critical. Link BOQ items to activities on each item's Details tab; their value is spent evenly over the activity.</p>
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
