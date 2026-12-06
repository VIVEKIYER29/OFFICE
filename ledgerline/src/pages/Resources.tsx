import { useState } from "react";
import { num } from "../engine/calc";
import { newResource } from "../engine/factory";
import { RES_TYPES, type ResType } from "../engine/types";
import { exportResources, importResources } from "../io/resourceActions";
import { Cell, DeleteButton, Field, fmt, fq, Head, Sel, useModel, useNotify, useUpdate } from "../ui/kit";

export default function Resources() {
  const { p, c } = useModel();
  const update = useUpdate();
  const notify = useNotify();
  const [open, setOpen] = useState<string | null>(null);
  const [filter, setFilter] = useState<ResType | "">("");
  const [adjType, setAdjType] = useState<ResType | "All">("Labour");
  const [adjPct, setAdjPct] = useState("5");
  const d = p.settings.dec;
  const used: Record<string, number> = {};
  p.items.forEach((i) => i.kind === "item" && i.build.forEach((b) => (used[b.resId] = (used[b.resId] || 0) + 1)));
  p.resources.forEach((r) => r.components.forEach((cp) => (used[cp.resId] = (used[cp.resId] || 0) + 1)));
  p.prelims.forEach((pr) => pr.resId && (used[pr.resId] = (used[pr.resId] || 0) + 1));
  const set = (id: string, f: string, v: unknown) => update((x) => { const r: any = x.resources.find((q) => q.id === id); if (r) r[f] = v; });
  const list = p.resources.filter((r) => !filter || r.type === filter);
  const currencies = ["", ...p.currencies.map((x) => x.code)];
  return (
    <>
      <Head eyebrow="Resource library" title="Labour, plant, materials & subcontract">
        <label className="btn" htmlFor="res-import" title="Excel or CSV: Code, Description, Type, Unit, Rate, Currency">Import…</label>
        <input id="res-import" type="file" accept=".xlsx,.csv,.txt" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) importResources(f, p, update, notify); e.target.value = ""; }} />
        <button onClick={() => exportResources(p, "xlsx")} disabled={!p.resources.length}>Export .xlsx</button>
        <button onClick={() => exportResources(p, "csv")} disabled={!p.resources.length}>Export .csv</button>
        <Sel label="Filter by type" value={filter} options={[["", "All types"], ...RES_TYPES.map((t) => [t, t] as [ResType, string])]} onChange={setFilter} />
        <button onClick={() => update((x) => { x.resources.push(newResource({ code: "G" + String(x.resources.length + 1).padStart(2, "0"), desc: "New gang", type: "Labour", unit: "hr", components: [] })); })}>+ Composite (gang)</button>
        <button className="pri" onClick={() => update((x) => { x.resources.push(newResource({ code: "R" + String(x.resources.length + 1).padStart(2, "0"), type: filter || "Material" })); })}>+ Resource</button>
      </Head>
      <p className="note" style={{ marginBottom: 12 }}>Change a rate and every item that uses it re-prices. Foreign-currency rates convert at the exchange rates on Projects & settings. Composite resources (gangs, crews, mixes) take their rate from their components. Import updates resources with a matching code and adds the rest; the Excel export includes a Gang components sheet that imports back.</p>
      <div className="scroll tall">
        <table>
          <thead><tr><th>Code</th><th>Description</th><th>Type</th><th>Unit</th><th className="num">Rate</th><th>Cur.</th><th className="num">Rate ({p.settings.currency})</th><th className="num">Total qty</th><th className="num">Total cost</th><th className="num">Used</th><th></th></tr></thead>
          <tbody>
            {list.map((r) => {
              const info = c.res[r.id];
              const comp = r.components.length > 0;
              const ru = c.resourceUse[r.id];
              return [
                <tr key={r.id} className={open === r.id ? "sel" : ""}>
                  <td style={{ width: 80 }}><Cell label="Code" value={r.code} onCommit={(v) => set(r.id, "code", v)} /></td>
                  <td style={{ minWidth: 220 }}><Cell label="Description" value={r.desc} onCommit={(v) => set(r.id, "desc", v)} /></td>
                  <td style={{ width: 120 }}><Sel label="Type" value={r.type} options={[...RES_TYPES]} onChange={(v) => set(r.id, "type", v)} /></td>
                  <td style={{ width: 70 }}><Cell label="Unit" value={r.unit} onCommit={(v) => set(r.id, "unit", v)} /></td>
                  <td style={{ width: 110 }}>{comp ? <div className="num muted">gang</div> : <Cell num label="Rate" value={r.rate} onCommit={(v) => set(r.id, "rate", v)} />}</td>
                  <td style={{ width: 80 }}>{comp ? "" : <Sel label="Currency" value={r.currency} options={currencies.map((x) => [x, x || p.settings.currency] as [string, string])} onChange={(v) => set(r.id, "currency", v)} />}</td>
                  <td className="num">{info?.error ? <span className="ddt">{info.error}</span> : fmt(info?.rate || 0, d)}</td>
                  <td className="num muted">{ru ? fq(ru.qty) : ""}</td>
                  <td className="num">{ru ? fmt(ru.cost, d) : ""}</td>
                  <td className="num muted">{used[r.id] || 0}</td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <button className="ghost" onClick={() => setOpen(open === r.id ? null : r.id)}>{comp ? "Gang" : "+ Parts"}</button>
                    {!used[r.id] && <DeleteButton onDelete={() => update((x) => { x.resources = x.resources.filter((q) => q.id !== r.id); })} />}
                  </td>
                </tr>,
                open === r.id && (
                  <tr key={r.id + "-c"}>
                    <td></td>
                    <td colSpan={10}>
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
                )
              ];
            })}
            {!list.length && <tr><td colSpan={11} className="muted">No resources yet.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="panel row" style={{ marginTop: 16 }}>
        <h3>Adjust rates</h3>
        <Field label="Resource type"><Sel label="Type to adjust" value={adjType} options={["All", ...RES_TYPES] as (ResType | "All")[]} onChange={setAdjType} /></Field>
        <Field label="Change %"><input aria-label="Change percent" className="num" value={adjPct} onChange={(e) => setAdjPct(e.target.value)} style={{ width: 90 }} /></Field>
        <button onClick={() => {
          const k = 1 + num(adjPct) / 100;
          update((x) => x.resources.forEach((r) => { if (!r.components.length && (adjType === "All" || r.type === adjType)) r.rate = +(num(r.rate) * k).toFixed(4); }));
          notify(`${adjType === "All" ? "All" : adjType} rates changed by ${adjPct}%`);
        }}>Apply</button>
        <span className="muted">Use for escalation to tender date or a revised rate basis. Undo reverses it.</span>
      </div>
    </>
  );
}
