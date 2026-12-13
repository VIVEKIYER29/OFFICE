import { useState } from "react";
import { num } from "../engine/calc";
import { ipcs, variationValue } from "../engine/commercial";
import { uid } from "../engine/factory";
import { addDays, dayOffset, fmtDate, plannedTo } from "../engine/schedule";
import { Cell, DeleteButton, Empty, Field, fmt, fq, Head, pct, Sel, Stats, useModel, useUpdate } from "../ui/kit";

export default function Valuations() {
  const { p, c, t } = useModel();
  const update = useUpdate();
  const [sel, setSel] = useState<string>(p.valuations[p.valuations.length - 1]?.id || "");
  const d = p.settings.dec;
  const add = () => {
    const id = uid();
    update((x) => {
      const last = x.valuations[x.valuations.length - 1];
      const no = x.valuations.length + 1;
      const date = last ? addDays(last.date, 30) : addDays(x.settings.startDate, 30);
      x.valuations.push({ id, no, label: "IPC " + String(no).padStart(2, "0"), date, done: { ...(last?.done || {}) }, varPct: { ...(last?.varPct || {}) }, mos: 0, indices: { ...(last?.indices || {}) } });
    });
    setSel(id);
  };
  if (!p.valuations.length)
    return (<><Head eyebrow="Interim payment certificates" title="Valuations"><button className="pri" onClick={add}>Start valuation 1</button></Head>
      <Empty title="No valuations yet">Record cumulative quantities done each period. Ledgerline works out the gross value, variations, materials on site, price adjustment, retention, advance recovery, VAT and the amount due.</Empty></>);
  const v = p.valuations.find((x) => x.id === sel) || p.valuations[p.valuations.length - 1];
  const idx = p.valuations.indexOf(v);
  const prev = idx > 0 ? p.valuations[idx - 1] : undefined;
  const all = ipcs(p, c);
  const ip = all[idx];
  const mod = (fn: (x: typeof v) => void) => update((q) => { const y = q.valuations.find((z) => z.id === v.id); if (y) fn(y); });
  const pv = plannedTo(t, dayOffset(p.settings.startDate, v.date), true).sell;
  const spi = pv ? ip.work / pv : 0;
  const approved = p.variations.filter((x) => x.status === "approved");
  return (
    <>
      <Head eyebrow={`Valuation date ${fmtDate(v.date)}`} title={`Valuations · ${v.label}`}>
        <Sel label="Valuation" value={v.id} options={p.valuations.map((x) => [x.id, x.label] as [string, string])} onChange={setSel} />
        <button className="pri" onClick={add}>New valuation</button>
      </Head>
      <Stats items={[
        ["Gross cumulative", fmt(ip.gross, d)], ["Due this certificate", fmt(ip.due, d)], [`Payable incl. VAT ${p.settings.vat}%`, fmt(ip.payable, d)],
        ["Planned work to date", fmt(pv, d)], ["SPI (work ÷ plan)", spi ? spi.toFixed(2) : "—", spi && spi < 0.95 ? "ddt" : spi >= 1 ? "good" : ""]
      ]} />
      <div className="split">
        <div className="stack">
          <div className="panel row">
            <Field label="Label"><Cell label="Label" value={v.label} onCommit={(x) => mod((y) => (y.label = x))} /></Field>
            <Field label="Valuation date"><Cell label="Valuation date" type="date" value={v.date} onCommit={(x) => mod((y) => (y.date = x))} /></Field>
            <Field label="Materials on site"><Cell num label="Materials on site" value={v.mos} onCommit={(x) => mod((y) => (y.mos = x))} /></Field>
            {idx === p.valuations.length - 1 && <DeleteButton label="Delete valuation" what={v.label} onDelete={() => { update((q) => { q.valuations = q.valuations.filter((z) => z.id !== v.id); }); setSel(""); }} />}
          </div>
          <div className="scroll tall">
            <table>
              <thead><tr><th>Ref</th><th>Description</th><th>Unit</th><th className="num">BOQ qty</th><th className="num">Rate</th><th className="num">Cum. qty done</th><th className="num">%</th><th className="num">Cum. value</th><th className="num">This period</th></tr></thead>
              <tbody>
                {p.items.map((r) => {
                  if (r.kind === "heading") return <tr key={r.id} className="headrow"><td>{r.ref}</td><td colSpan={8}>{r.desc}</td></tr>;
                  if (c.items[r.id].secondary) return null; // Level 2 items are paid through their Level 1 item
                  const x = c.items[r.id], done = num(v.done[r.id]), pd = prev ? num(prev.done[r.id]) : 0, pc = x.qty ? (done / x.qty) * 100 : 0;
                  return (
                    <tr key={r.id}>
                      <td>{r.ref}</td><td>{r.desc}</td><td>{r.unit}</td><td className="num">{fq(x.qty)}</td><td className="num">{fmt(x.sellRate, d)}</td>
                      <td style={{ width: 120 }}><Cell num label="Cumulative quantity done" value={v.done[r.id] ?? ""} onCommit={(val) => mod((y) => { if (val === "") delete y.done[r.id]; else y.done[r.id] = val; })} /></td>
                      <td className={"num " + (pc > 100.001 ? "ddt" : "")}>{pct(pc, 0)}</td>
                      <td className="num">{fmt(done * x.sellRate, d)}</td>
                      <td className="num">{fmt((done - pd) * x.sellRate, d)}</td>
                    </tr>
                  );
                })}
                <tr className="tot"><td colSpan={7}>Measured work</td><td className="num">{fmt(ip.work, d)}</td><td className="num">{fmt(ip.work - (all[idx - 1]?.work || 0), d)}</td></tr>
              </tbody>
            </table>
          </div>
          {approved.length > 0 && (
            <div className="scroll">
              <table>
                <thead><tr><th>Variation</th><th>Title</th><th className="num">Value</th><th className="num">Cum. % done</th><th className="num">Cum. value</th></tr></thead>
                <tbody>
                  {approved.map((x) => (
                    <tr key={x.id}>
                      <td>{x.ref}</td><td>{x.title}</td><td className="num">{fmt(variationValue(x), d)}</td>
                      <td style={{ width: 110 }}><Cell num label="Percent complete" value={v.varPct[x.id] ?? ""} onCommit={(val) => mod((y) => { y.varPct[x.id] = val; })} /></td>
                      <td className="num">{fmt((variationValue(x) * num(v.varPct[x.id])) / 100, d)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <aside className="side">
          <div className="panel">
            <h3 style={{ marginBottom: 8 }}>Payment certificate {v.label}</h3>
            <table>
              <tbody>
                {([
                  ["Measured work", ip.work], ["Approved variations", ip.variations], ["Materials on site", ip.mos], [`Price adjustment (Pn ${ip.factor.toFixed(4)})`, ip.escalation],
                  ["Gross value", ip.gross, "tot"], [`Less retention ${p.settings.retention}%${num(p.settings.retentionLimit) ? ` (cap ${p.settings.retentionLimit}%)` : ""}`, -ip.retention],
                  [`Less advance recovery`, -ip.advanceRecovery], ["Net cumulative", ip.net, "tot"], ["Less previously certified", -ip.previous],
                  ["Amount due", ip.due, "tot"], [`VAT ${p.settings.vat}%`, ip.vat], ["Total payable", ip.payable, "tot"]
                ] as [string, number, string?][]).map(([k, val, cls]) => (
                  <tr key={k} className={cls}><td>{k}</td><td className="num">{fmt(val, d)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="scroll" style={{ marginTop: 12 }}>
            <table>
              <thead><tr><th>Cert.</th><th>Date</th><th className="num">Gross</th><th className="num">Due</th></tr></thead>
              <tbody>{p.valuations.map((x, k) => <tr key={x.id} className={x.id === v.id ? "sel" : ""}><td>{x.label}</td><td>{fmtDate(x.date)}</td><td className="num">{fmt(all[k].gross, d)}</td><td className="num">{fmt(all[k].due, d)}</td></tr>)}</tbody>
            </table>
          </div>
        </aside>
      </div>
    </>
  );
}
