import { useRef, useState } from "react";
import { num } from "../engine/calc";
import { newResource, sectionsOf } from "../engine/factory";
import { RES_TYPES, type Resource, type ResType } from "../engine/types";
import { exportResources, importResources } from "../io/resourceActions";
import { icvOptions, icvValid, ICV_LABEL, ICV_MANPOWER, ICV_SUPPLY } from "../engine/icv";
import type { IcvCat } from "../engine/types";
import IcvSummary from "./IcvSummary";
import { Cell, DeleteButton, Field, fmt, fq, Head, Sel, useModel, useNotify, useUpdate } from "../ui/kit";

const UNASSIGNED = "\u0000";
const secName = (s: string) => (s === UNASSIGNED || !s ? "Unassigned" : s);

export default function Resources() {
  const { p, c } = useModel();
  const update = useUpdate();
  const notify = useNotify();
  const [open, setOpen] = useState<string | null>(null);
  const [filter, setFilter] = useState<ResType | "">("");
  const [secFilter, setSecFilter] = useState<string>("");
  const [grouped, setGrouped] = useState(true);
  const [adjType, setAdjType] = useState<ResType | "All">("All");
  const [adjSec, setAdjSec] = useState<string>("");
  const [adjPct, setAdjPct] = useState("5");
  const d = p.settings.dec;
  const used: Record<string, number> = {};
  p.items.forEach((i) => i.kind === "item" && i.build.forEach((b) => (used[b.resId] = (used[b.resId] || 0) + 1)));
  p.resources.forEach((r) => r.components.forEach((cp) => (used[cp.resId] = (used[cp.resId] || 0) + 1)));
  p.prelims.forEach((pr) => pr.resId && (used[pr.resId] = (used[pr.resId] || 0) + 1));
  const set = (id: string, f: string, v: unknown) => update((x) => { const r: any = x.resources.find((q) => q.id === id); if (r) r[f] = typeof v === "string" && f === "section" ? v.trim() : v; });
  const key = (r: Resource) => (r.section || "").trim() || UNASSIGNED;
  const present = [...new Set(p.resources.map(key))].sort((a, b) => (a === UNASSIGNED ? 1 : b === UNASSIGNED ? -1 : a.localeCompare(b)));
  const list = p.resources
    .filter((r) => (!filter || r.type === filter) && (!secFilter || key(r) === secFilter))
    .sort((a, b) => (grouped ? (key(a) === UNASSIGNED ? 1 : key(b) === UNASSIGNED ? -1 : key(a).localeCompare(key(b))) : 0) || a.code.localeCompare(b.code, undefined, { numeric: true }));
  const currencies = ["", ...p.currencies.map((x) => x.code)];
  const suggestions = sectionsOf(p.resources);
  const newSection = secFilter && secFilter !== UNASSIGNED ? secFilter : "";
  const cols = 14;
  const [view, setView] = useState<"list" | "icv">("list");
  // ---- selection (tick boxes, shift-click ranges, section heading = whole section)
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [lastCheck, setLastCheck] = useState<string | null>(null);
  const [ask, setAsk] = useState(false);
  const shiftDown = useRef(false);
  const check = (ids: string[], anchor: string) => {
    const on = !ids.every((k) => checked.has(k));
    let range = ids;
    if (shiftDown.current && lastCheck && ids.length === 1) {
      const a = list.findIndex((r) => r.id === lastCheck), b = list.findIndex((r) => r.id === anchor);
      if (a >= 0 && b >= 0) range = list.slice(Math.min(a, b), Math.max(a, b) + 1).map((r) => r.id);
    }
    const next = new Set(checked);
    range.forEach((k) => (on ? next.add(k) : next.delete(k)));
    setChecked(next); setLastCheck(anchor); setAsk(false); shiftDown.current = false;
  };
  const box = (ids: string[], anchor: string, label: string) => (
    <input type="checkbox" aria-label={label} checked={ids.length > 0 && ids.every((k) => checked.has(k))}
      onMouseDown={(e) => (shiftDown.current = e.shiftKey)} onChange={() => check(ids, anchor)} />
  );
  const selRes = p.resources.filter((r) => checked.has(r.id));
  const selUsed = selRes.filter((r) => used[r.id]);
  const allShown = list.length > 0 && list.every((r) => checked.has(r.id));
  /** Delete resources; with `strip`, also take them out of build-ups, gangs, prelims and enquiry lines. */
  const removeResources = (ids: Set<string>, strip: boolean) => {
    let lines = 0;
    update((x) => {
      if (strip) {
        x.items.forEach((i) => { if (i.kind === "item") { const n = i.build.length; i.build = i.build.filter((b) => !ids.has(b.resId)); lines += n - i.build.length; } });
        x.resources.forEach((r) => (r.components = r.components.filter((cp) => !ids.has(cp.resId))));
        // a preliminary priced from a deleted resource keeps today's rate as a typed rate
        x.prelims.forEach((pr) => { if (ids.has(pr.resId)) { pr.rate = +(c.res[pr.resId]?.rate || 0).toFixed(4); pr.resId = ""; } });
        x.enquiries.forEach((e) => e.lines.forEach((l) => { if (ids.has(l.resId)) l.resId = ""; }));
      }
      x.resources = x.resources.filter((r) => !ids.has(r.id));
    });
    notify(`Deleted ${ids.size} resource${ids.size === 1 ? "" : "s"}` + (lines ? ` and ${lines} build-up line${lines === 1 ? "" : "s"} that used them` : ""));
    setChecked(new Set()); setAsk(false);
  };

  const rows: JSX.Element[] = [];
  let lastSec: string | null = null;
  for (const r of list) {
    const sk = key(r);
    if (grouped && sk !== lastSec) {
      lastSec = sk;
      const members = list.filter((x) => key(x) === sk);
      const cost = members.reduce((a, x) => a + (c.resourceUse[x.id]?.cost || 0), 0);
      rows.push(
        <tr key={"sec-" + sk} className="headrow">
          <td className="sel-cell">{box(members.map((x) => x.id), members[0].id, `Select section ${secName(sk)}`)}</td>
          <td colSpan={2}>
            {sk === UNASSIGNED ? <span style={{ padding: "4px 5px", display: "inline-block" }}>Unassigned</span> :
              <Cell label={`Rename section ${sk}`} value={sk} onCommit={(v) => {
                const name = v.trim();
                update((x) => x.resources.forEach((q) => { if ((q.section || "").trim() === sk) q.section = name; }));
                if (secFilter === sk) setSecFilter(name || UNASSIGNED);
              }} />}
          </td>
          <td colSpan={7} className="muted" style={{ fontWeight: 400 }}>{members.length} resource{members.length === 1 ? "" : "s"}</td>
          <td className="num">{cost ? fmt(cost, d) : ""}</td>
          <td colSpan={2}></td>
          <td><button className="ghost" title="Add a resource to this section" onClick={() => update((x) => { x.resources.push(newResource({ code: "R" + String(x.resources.length + 1).padStart(2, "0"), section: sk === UNASSIGNED ? "" : sk, type: filter || "Material" })); })}>+ Add</button></td>
        </tr>
      );
    }
    const info = c.res[r.id];
    const comp = r.components.length > 0;
    const ru = c.resourceUse[r.id];
    rows.push(
      <tr key={r.id} className={open === r.id || checked.has(r.id) ? "sel" : ""}>
        <td className="sel-cell">{box([r.id], r.id, `Select ${r.code || r.desc}`)}</td>
        <td><Cell label="Code" value={r.code} onCommit={(v) => set(r.id, "code", v)} width={62} /></td>
        <td style={{ minWidth: 200 }}><Cell label="Description" value={r.desc} onCommit={(v) => set(r.id, "desc", v)} /></td>
        <td><Cell label="Section" value={r.section || ""} list="res-sections" placeholder="Unassigned" onCommit={(v) => set(r.id, "section", v)} width={160} /></td>
        <td><Sel label="Type" value={r.type} options={[...RES_TYPES]} onChange={(v) => set(r.id, "type", v)} width={108} /></td>
        <td>{comp ? <span className="muted" title="Gangs are split into their components for ICV">from parts</span> :
          <select aria-label="ICV origin" value={icvValid(r.type, r.icv)} onChange={(e) => set(r.id, "icv", e.target.value)} style={{ width: 150 }}
            className={icvValid(r.type, r.icv) ? "" : "warn"}>
            <option value="">— set ICV —</option>
            {icvOptions(r.type).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>}</td>
        <td><Cell label="Unit" value={r.unit} onCommit={(v) => set(r.id, "unit", v)} width={52} /></td>
        <td>{comp ? <div className="num muted">gang</div> : <Cell num label="Rate" value={r.rate} onCommit={(v) => set(r.id, "rate", v)} width={86} />}</td>
        <td>{comp ? "" : <Sel label="Currency" value={r.currency} options={currencies.map((x) => [x, x || p.settings.currency] as [string, string])} onChange={(v) => set(r.id, "currency", v)} width={72} />}</td>
        <td className="num">{info?.error ? <span className="ddt">{info.error}</span> : fmt(info?.rate || 0, d)}</td>
        <td className="num">{ru ? fmt(ru.cost, d) : ""}</td>
        <td className="num muted">{ru ? fq(ru.qty) : ""}</td>
        <td className="num muted">{used[r.id] || 0}</td>
        <td style={{ whiteSpace: "nowrap" }}>
          <button className="ghost" onClick={() => setOpen(open === r.id ? null : r.id)}>{comp ? "Gang" : "+ Parts"}</button>
          {!used[r.id] && <DeleteButton onDelete={() => update((x) => { x.resources = x.resources.filter((q) => q.id !== r.id); })} />}
        </td>
      </tr>
    );
    if (open === r.id)
      rows.push(
        <tr key={r.id + "-c"}>
          <td></td><td></td>
          <td colSpan={cols - 2}>
            <div className="panel" style={{ margin: "6px 0" }}>
              <h3 style={{ marginBottom: 6 }}>Components per 1 {r.unit} of {r.desc}</h3>
              <table>
                <tbody>
                  {r.components.map((cp, k) => (
                    <tr key={k}>
                      <td><Sel label="Component" value={cp.resId}
                        options={p.resources.filter((o) => o.id !== r.id).map((o) => [o.id, `${o.code} ${o.desc}`] as [string, string])}
                        onChange={(v) => update((x) => { x.resources.find((q) => q.id === r.id)!.components[k].resId = v; })} /></td>
                      <td style={{ width: 100 }}><Cell num label="Quantity" value={cp.qty} onCommit={(v) => update((x) => { x.resources.find((q) => q.id === r.id)!.components[k].qty = v; })} /></td>
                      <td className="num" style={{ width: 110 }}>{fmt((c.res[cp.resId]?.rate || 0) * num(cp.qty), d)}</td>
                      <td style={{ width: 30 }}><button className="ghost danger" aria-label="Remove component" onClick={() => update((x) => { x.resources.find((q) => q.id === r.id)!.components.splice(k, 1); })}>×</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="row" style={{ marginTop: 8 }}>
                <button onClick={() => update((x) => { const o = x.resources.find((q) => q.id !== r.id); if (o) x.resources.find((q) => q.id === r.id)!.components.push({ resId: o.id, qty: 1 }); })}>+ Component</button>
                <span className="muted">{r.components.length ? `Rate ${fmt(info?.rate || 0, d)} per ${r.unit}` : "Adding a component turns this into a composite resource."}</span>
              </div>
            </div>
          </td>
        </tr>
      );
  }
  const secOpts: [string, string][] = [["", "All sections"], ...present.map((s) => [s, secName(s)] as [string, string])];
  return (
    <>
      <Head eyebrow="Resource library" title="Labour, plant, materials & subcontract">
        <label className="btn" htmlFor="res-import" title="Excel or CSV: Section, Code, Description, Type, Unit, Rate, Currency">Import…</label>
        <input id="res-import" type="file" accept=".xlsx,.csv,.txt" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) importResources(f, p, update, notify); e.target.value = ""; }} />
        <button onClick={() => exportResources(p, "xlsx")} disabled={!p.resources.length}>Export .xlsx</button>
        <button onClick={() => exportResources(p, "csv")} disabled={!p.resources.length}>Export .csv</button>
        <button onClick={() => update((x) => { x.resources.push(newResource({ code: "G" + String(x.resources.length + 1).padStart(2, "0"), desc: "New gang", type: "Labour", section: newSection, unit: "hr", components: [] })); })}>+ Composite (gang)</button>
        <button className="pri" onClick={() => update((x) => { x.resources.push(newResource({ code: "R" + String(x.resources.length + 1).padStart(2, "0"), type: filter || "Material", section: newSection })); })}>+ Resource</button>
      </Head>
      <div className="subtabs" role="tablist" style={{ marginTop: 0 }}>
        <button role="tab" aria-selected={view === "list"} onClick={() => setView("list")}>Resources</button>
        <button role="tab" aria-selected={view === "icv"} onClick={() => setView("icv")}>ICV summary</button>
      </div>
      {view === "icv" ? <IcvSummary /> : <>
      <div className="row" style={{ marginBottom: 10 }}>
        <Sel label="Filter by section" value={secFilter} options={secOpts} onChange={setSecFilter} />
        <Sel label="Filter by type" value={filter} options={[["", "All types"], ...RES_TYPES.map((t) => [t, t] as [ResType, string])]} onChange={setFilter} />
        <label className="row muted"><input type="checkbox" checked={grouped} onChange={(e) => setGrouped(e.target.checked)} /> Group by section</label>
        <span className="muted">{list.length} of {p.resources.length} resources</span>
      </div>
      {checked.size > 0 && (
        <div className="selbar" role="region" aria-label="Selected resources">
          <b>{checked.size} selected</b>
          <span>{selUsed.length ? `${selUsed.length} used in build-ups, gangs or prelims` : "none in use"}</span>
          <span style={{ flex: 1 }} />
          <input list="res-sections" aria-label="Move selected to section" placeholder="Move to section…" style={{ width: 180 }}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              const v = (e.target as HTMLInputElement).value.trim();
              update((x) => x.resources.forEach((r) => { if (checked.has(r.id)) r.section = v; }));
              notify(`${checked.size} resource${checked.size === 1 ? "" : "s"} moved to ${v || "Unassigned"}`);
              (e.target as HTMLInputElement).value = "";
            }} />
          <select aria-label="Set type of selected" value="" onChange={(e) => { const t = e.target.value as ResType; if (t) update((x) => x.resources.forEach((r) => { if (checked.has(r.id)) r.type = t; })); }} style={{ width: "auto" }}>
            <option value="">Set type…</option>
            {RES_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <select aria-label="Set ICV origin of selected" value="" style={{ width: "auto" }} onChange={(e) => {
            const v = e.target.value as IcvCat; if (!v) return;
            let n = 0;
            update((x) => x.resources.forEach((r) => { if (checked.has(r.id) && !r.components.length && icvOptions(r.type).some(([k]) => k === v)) { r.icv = v; n++; } }));
            notify(`ICV origin set to ${ICV_LABEL[v]} for ${n} resource${n === 1 ? "" : "s"}` + (n < checked.size ? ` (${checked.size - n} skipped: wrong type or gang)` : ""));
          }}>
            <option value="">Set ICV origin…</option>
            <optgroup label="Manpower (Labour)">{ICV_MANPOWER.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</optgroup>
            <optgroup label="Materials & services">{ICV_SUPPLY.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</optgroup>
          </select>
          {!ask ? <button className="danger-solid" onClick={() => setAsk(true)}>Delete selected</button>
            : selUsed.length === 0 ? (
              <>
                <span>Delete {checked.size}?</span>
                <button className="danger-solid" onClick={() => removeResources(new Set(checked), false)}>Delete</button>
                <button onClick={() => setAsk(false)}>Keep</button>
              </>
            ) : (
              <>
                <span>{selUsed.length} in use:</span>
                {selRes.length > selUsed.length && <button onClick={() => removeResources(new Set(selRes.filter((r) => !used[r.id]).map((r) => r.id)), false)}>Delete the {selRes.length - selUsed.length} unused only</button>}
                <button className="danger-solid" onClick={() => removeResources(new Set(checked), true)} title="Their build-up lines, gang components and enquiry links are removed; prelims keep the rate as typed">Delete all and remove from build-ups</button>
                <button onClick={() => setAsk(false)}>Keep</button>
              </>
            )}
          <button onClick={() => { setChecked(new Set()); setAsk(false); }}>Clear</button>
        </div>
      )}
      <datalist id="res-sections">{suggestions.map((s) => <option key={s} value={s} />)}</datalist>
      <p className="note" style={{ marginBottom: 12 }}>Give each resource a section (Project management, Dredging, Breakwater …): type a new name or pick one from the list. Rename a section from its heading row. Change a rate and every item that uses it re-prices; foreign-currency rates convert at the exchange rates on Projects & settings; gangs take their rate from their components. Import and export include the Section column.</p>
      <div className="scroll tall">
        <table>
          <thead><tr><th className="sel-cell"><input type="checkbox" aria-label={allShown ? "Clear selection" : "Select all shown resources"} checked={allShown}
            onChange={() => { setChecked(allShown ? new Set() : new Set(list.map((r) => r.id))); setAsk(false); }} /></th><th>Code</th><th>Description</th><th>Section</th><th>Type</th><th>ICV origin</th><th>Unit</th><th className="num">Rate</th><th>Cur.</th><th className="num">Rate ({p.settings.currency})</th><th className="num">Total cost</th><th className="num">Total qty</th><th className="num">Used</th><th></th></tr></thead>
          <tbody>
            {rows}
            {!list.length && <tr><td colSpan={cols} className="muted">{p.resources.length ? "No resources match the filters." : "No resources yet."}</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="panel row" style={{ marginTop: 16 }}>
        <h3>Adjust rates</h3>
        <Field label="Section"><Sel label="Section to adjust" value={adjSec} options={secOpts} onChange={setAdjSec} /></Field>
        <Field label="Resource type"><Sel label="Type to adjust" value={adjType} options={["All", ...RES_TYPES] as (ResType | "All")[]} onChange={setAdjType} /></Field>
        <Field label="Change %"><input aria-label="Change percent" className="num" value={adjPct} onChange={(e) => setAdjPct(e.target.value)} style={{ width: 90 }} /></Field>
        <button onClick={() => {
          const k = 1 + num(adjPct) / 100;
          let n = 0;
          update((x) => x.resources.forEach((r) => {
            if (r.components.length || (adjType !== "All" && r.type !== adjType) || (adjSec && key(r) !== adjSec)) return;
            r.rate = +(num(r.rate) * k).toFixed(4); n++;
          }));
          notify(`${n} rate${n === 1 ? "" : "s"} changed by ${adjPct}%${adjSec ? ` in ${secName(adjSec)}` : ""}`);
        }}>Apply</button>
        <span className="muted">Use for escalation to tender date or a revised rate basis. Undo reverses it.</span>
      </div>
      </>}
    </>
  );
}
