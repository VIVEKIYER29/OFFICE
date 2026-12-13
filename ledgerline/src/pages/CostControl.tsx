import { useState } from "react";
import { control } from "../engine/commercial";
import { uid } from "../engine/factory";
import { cashflow, fmtDate } from "../engine/schedule";
import { RES_TYPES, type Item, type ResType } from "../engine/types";
import { ComboChart } from "../ui/charts";
import { Cell, DeleteButton, fmt, Head, pct, Sel, Stats, useModel, useUpdate } from "../ui/kit";

export default function CostControl() {
  const { p, c, t } = useModel();
  const update = useUpdate();
  const [tab, setTab] = useState<"items" | "ledger" | "types">("items");
  const [filterItem, setFilterItem] = useState("");
  const d = p.settings.dec;
  const k = control(p, t);
  const cf = cashflow(t);
  const actualByMonth: Record<string, number> = {};
  k.byMonth.forEach((m) => (actualByMonth[m.key] = m.actual));
  let cumA = 0;
  const lastKey = k.byMonth[k.byMonth.length - 1]?.key || "";
  const acSeries = cf.map((r) => { cumA += actualByMonth[r.month.key] || 0; return r.month.key <= lastKey ? cumA : NaN; });
  const items = p.items.filter((i): i is Item => i.kind === "item" && i.flag !== "pcsum" && !c.items[i.id].secondary);
  const itemOpts: [string, string][] = [["", "General / unallocated"], ...items.map((i) => [i.id, `${i.ref} ${i.desc.slice(0, 50)}`] as [string, string])];
  const setCost = (id: string, f: string, v: unknown) => update((x) => { const r: any = x.costs.find((q) => q.id === id); if (r) r[f] = v; });
  const ledger = p.costs.filter((e) => !filterItem || e.itemId === filterItem).sort((a, b) => a.date.localeCompare(b.date));
  return (
    <>
      <Head eyebrow={`As at last valuation · ${fmtDate(k.asAt)}`} title="Cost control & forecast" />
      <Stats items={[
        ["Budget (BAC)", fmt(k.bac, d)], ["Earned (EV)", fmt(k.ev, d)], ["Actual (AC)", fmt(k.ac, d)], ["Planned (PV)", fmt(k.pv, d)],
        ["CPI · SPI", `${k.cpi.toFixed(2)} · ${k.spi.toFixed(2)}`, k.cpi < 0.95 || k.spi < 0.95 ? "warn" : "good"],
        ["Forecast cost (EAC)", fmt(k.eac, d)], ["Forecast revenue", fmt(k.revenue, d)],
        ["Forecast margin", `${fmt(k.forecastMargin, d)} · ${pct(k.revenue ? (k.forecastMargin / k.revenue) * 100 : 0)}`, k.forecastMargin < 0 ? "ddt" : "good"]
      ]} />
      <div className="panel chart" style={{ marginBottom: 16 }}>
        <ComboChart label="Planned cost against actual cost" labels={cf.map((r) => r.month.label)} series={[
          { name: "Planned cost (cumulative)", values: cf.map((r) => r.cumCost), color: "var(--accent)", kind: "line" },
          { name: "Actual cost (cumulative)", values: acSeries.map((v) => (Number.isNaN(v) ? 0 : v)).slice(0, acSeries.findIndex((v) => Number.isNaN(v)) === -1 ? undefined : acSeries.findIndex((v) => Number.isNaN(v))), color: "var(--ddt)", kind: "line" }
        ]} />
      </div>
      <div className="subtabs" role="tablist">
        {([["items", "By BOQ item"], ["types", "By cost type"], ["ledger", `Cost ledger (${p.costs.length})`]] as const).map(([key, l]) =>
          <button key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>{l}</button>)}
      </div>
      {tab === "items" && (
        <div className="scroll tall">
          <table>
            <thead><tr><th>Ref</th><th>Description</th><th className="num">Budget</th><th className="num">% done</th><th className="num">Earned</th><th className="num">Actual</th><th className="num">CPI</th><th className="num">To complete</th><th className="num">Final cost</th><th className="num">Variance</th></tr></thead>
            <tbody>
              {items.map((i) => {
                const x = k.items[i.id];
                return (
                  <tr key={i.id}>
                    <td>{i.ref}</td><td>{i.desc}</td><td className="num">{fmt(x.budget, d)}</td><td className="num">{pct(x.pct, 0)}</td>
                    <td className="num">{fmt(x.earned, d)}</td><td className="num">{fmt(x.actual, d)}</td>
                    <td className={"num " + (x.actual && x.cpi < 0.95 ? "ddt" : "")}>{x.actual ? x.cpi.toFixed(2) : "—"}</td>
                    <td style={{ width: 120 }}><Cell num label="Estimate to complete" value={p.etc[i.id] ?? ""} placeholder={fmt(x.manualEtc ? 0 : x.etc, d)}
                      onCommit={(v) => update((q) => { if (v === "") delete q.etc[i.id]; else q.etc[i.id] = v; })} /></td>
                    <td className="num">{fmt(x.eac, d)}</td>
                    <td className={"num " + (x.vac < 0 ? "ddt" : "")}>{fmt(x.vac, d)}</td>
                  </tr>
                );
              })}
              <tr><td></td><td>Preliminaries (earned with time)</td><td className="num">{fmt(k.prelimBudget, d)}</td><td colSpan={7}></td></tr>
              <tr><td></td><td>General costs not allocated to an item</td><td></td><td></td><td></td><td className="num">{fmt(k.general, d)}</td><td colSpan={4}></td></tr>
              <tr className="tot"><td></td><td>Total</td><td className="num">{fmt(k.bac, d)}</td><td></td><td className="num">{fmt(k.ev, d)}</td><td className="num">{fmt(k.ac, d)}</td><td className="num">{k.cpi.toFixed(2)}</td><td className="num">{fmt(k.etc, d)}</td><td className="num">{fmt(k.eac, d)}</td><td className={"num " + (k.bac - k.eac < 0 ? "ddt" : "")}>{fmt(k.bac - k.eac, d)}</td></tr>
            </tbody>
          </table>
        </div>
      )}
      {tab === "types" && (
        <div className="scroll">
          <table>
            <thead><tr><th>Cost type</th><th className="num">Budget</th><th className="num">Actual to date</th><th className="num">Spent of budget</th></tr></thead>
            <tbody>
              {RES_TYPES.map((tp) => {
                const b = k.byType[tp];
                const f = b.budget ? (b.actual / b.budget) * 100 : 0;
                return <tr key={tp}><td>{tp}</td><td className="num">{fmt(b.budget, d)}</td><td className="num">{fmt(b.actual, d)}</td>
                  <td><div className="row" style={{ flexWrap: "nowrap" }}><div className="bar-cell" style={{ flex: 1 }}><i style={{ width: Math.min(100, f) + "%", background: f > 100 ? "var(--ddt)" : undefined }} /></div><span className="num" style={{ width: 60 }}>{pct(f, 0)}</span></div></td></tr>;
              })}
            </tbody>
          </table>
        </div>
      )}
      {tab === "ledger" && (
        <>
          <div className="row" style={{ marginBottom: 8 }}>
            <Sel label="Filter by item" value={filterItem} options={[["", "All entries"], ...itemOpts.slice(1)]} onChange={setFilterItem} />
            <button className="pri" onClick={() => update((x) => { x.costs.push({ id: uid(), date: new Date().toISOString().slice(0, 10), ref: "", desc: "", itemId: filterItem, type: "Labour", amount: 0 }); })}>+ Cost entry</button>
          </div>
          <div className="scroll tall">
            <table>
              <thead><tr><th>Date</th><th>Ref</th><th>Description</th><th>BOQ item</th><th>Type</th><th className="num">Amount</th><th></th></tr></thead>
              <tbody>
                {ledger.map((e) => (
                  <tr key={e.id}>
                    <td style={{ width: 140 }}><Cell type="date" label="Date" value={e.date} onCommit={(v) => setCost(e.id, "date", v)} /></td>
                    <td style={{ width: 100 }}><Cell label="Reference" value={e.ref} onCommit={(v) => setCost(e.id, "ref", v)} /></td>
                    <td style={{ minWidth: 180 }}><Cell label="Description" value={e.desc} onCommit={(v) => setCost(e.id, "desc", v)} /></td>
                    <td style={{ minWidth: 180 }}><Sel label="BOQ item" value={e.itemId} options={itemOpts} onChange={(v) => setCost(e.id, "itemId", v)} /></td>
                    <td style={{ width: 120 }}><Sel label="Cost type" value={e.type} options={[...RES_TYPES] as ResType[]} onChange={(v) => setCost(e.id, "type", v)} /></td>
                    <td style={{ width: 120 }}><Cell num label="Amount" value={e.amount} onCommit={(v) => setCost(e.id, "amount", v)} /></td>
                    <td><DeleteButton onDelete={() => update((x) => { x.costs = x.costs.filter((q) => q.id !== e.id); })} /></td>
                  </tr>
                ))}
                {!ledger.length && <tr><td colSpan={7} className="muted">No cost entries. Add invoices, timesheets and plant hire, or import them on Import / export.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
      <p className="note" style={{ marginTop: 10 }}>Earned value uses the cumulative quantities in the latest valuation × the budget cost rate. To-complete defaults to remaining budget ÷ CPI; type your own figure to override it. Forecast cost includes the cost estimates of approved variations.</p>
    </>
  );
}
