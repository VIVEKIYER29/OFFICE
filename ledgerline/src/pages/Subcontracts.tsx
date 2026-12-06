import { useState } from "react";
import { num } from "../engine/calc";
import { subcontractCalc } from "../engine/commercial";
import { uid } from "../engine/factory";
import type { Item } from "../engine/types";
import { Cell, DeleteButton, Empty, Field, fmt, fq, Head, Sel, Stats, useModel, useUpdate } from "../ui/kit";

export default function Subcontracts() {
  const { p, c } = useModel();
  const update = useUpdate();
  const [sel, setSel] = useState(p.subcontracts[0]?.id || "");
  const [vsel, setVsel] = useState("");
  const d = p.settings.dec;
  const s = p.subcontracts.find((x) => x.id === sel) || p.subcontracts[0];
  const addSub = () => {
    const id = uid();
    update((x) => { x.subcontracts.push({ id, ref: "SC-" + String(x.subcontracts.length + 1).padStart(2, "0"), name: "New subcontract", party: "", retention: 5, lines: [], valuations: [] }); });
    setSel(id);
  };
  const head = (
    <Head eyebrow="Subcontract management" title={s ? `${s.ref} · ${s.name}` : "Subcontracts"}>
      {p.subcontracts.length > 0 && <Sel label="Subcontract" value={s?.id || ""} options={p.subcontracts.map((x) => [x.id, `${x.ref} ${x.name}`] as [string, string])} onChange={setSel} />}
      <button className="pri" onClick={addSub}>+ Subcontract</button>
    </Head>
  );
  if (!s) return <>{head}<Empty title="No subcontracts yet">Let a package of BOQ items to a subcontractor at agreed rates. Ledgerline shows your margin against the main-contract rates and values the subcontractor's work each period.</Empty></>;
  const sc = subcontractCalc(p, c, s);
  const mod = (fn: (x: typeof s) => void) => update((q) => { const y = q.subcontracts.find((z) => z.id === s.id); if (y) fn(y); });
  const items = p.items.filter((i): i is Item => i.kind === "item");
  const v = s.valuations.find((x) => x.id === vsel) || s.valuations[s.valuations.length - 1];
  const vi = v ? s.valuations.indexOf(v) : -1;
  const vc = vi >= 0 ? sc.vals[vi] : null;
  return (
    <>
      {head}
      <Stats items={[["Order value", fmt(sc.order, d)], ["Main-contract value", fmt(sc.mainValue, d)], ["Margin", fmt(sc.margin, d), sc.margin < 0 ? "ddt" : "good"], ["Certified to date (net)", fmt(vc?.net || 0, d)]]} />
      <div className="panel row" style={{ marginBottom: 12 }}>
        <Field label="Reference"><Cell label="Reference" value={s.ref} onCommit={(x) => mod((y) => (y.ref = x))} width={100} /></Field>
        <Field label="Package"><Cell label="Package name" value={s.name} onCommit={(x) => mod((y) => (y.name = x))} /></Field>
        <Field label="Subcontractor"><Cell label="Subcontractor" value={s.party} onCommit={(x) => mod((y) => (y.party = x))} /></Field>
        <Field label="Retention %"><Cell num label="Retention" value={s.retention} onCommit={(x) => mod((y) => (y.retention = x))} width={80} /></Field>
        <DeleteButton label="Delete subcontract" what={s.ref} onDelete={() => { update((q) => { q.subcontracts = q.subcontracts.filter((z) => z.id !== s.id); }); setSel(""); }} />
      </div>
      <h3 style={{ marginBottom: 8 }}>Scope and rates</h3>
      <div className="scroll">
        <table>
          <thead><tr><th>BOQ item</th><th className="num">Qty</th><th className="num">Sub rate</th><th className="num">Sub value</th><th className="num">Our rate</th><th className="num">Margin</th><th></th></tr></thead>
          <tbody>
            {sc.lines.map(({ line, qty, value, main }) => (
              <tr key={line.id}>
                <td style={{ minWidth: 240 }}><Sel label="BOQ item" value={line.itemId} options={items.map((i) => [i.id, `${i.ref} ${i.desc.slice(0, 60)}`] as [string, string])} onChange={(x) => mod((y) => { y.lines.find((z) => z.id === line.id)!.itemId = x; })} /></td>
                <td style={{ width: 110 }}><Cell num label="Quantity" value={line.qty} placeholder={fq(qty)} onCommit={(x) => mod((y) => { y.lines.find((z) => z.id === line.id)!.qty = x; })} /></td>
                <td style={{ width: 110 }}><Cell num label="Subcontract rate" value={line.rate} onCommit={(x) => mod((y) => { y.lines.find((z) => z.id === line.id)!.rate = x; })} /></td>
                <td className="num">{fmt(value, d)}</td>
                <td className="num muted">{fmt(c.items[line.itemId]?.sellRate || 0, d)}</td>
                <td className={"num " + (main - value < 0 ? "ddt" : "")}>{fmt(main - value, d)}</td>
                <td><button className="ghost danger" aria-label="Remove line" onClick={() => mod((y) => { y.lines = y.lines.filter((z) => z.id !== line.id); })}>×</button></td>
              </tr>
            ))}
            {!s.lines.length && <tr><td colSpan={7} className="muted">Add the BOQ items in this package.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="row" style={{ margin: "8px 0 20px" }}>
        <button disabled={!items.length} onClick={() => mod((y) => { y.lines.push({ id: uid(), itemId: items[0].id, qty: "", rate: 0 }); })}>+ Item</button>
        <span className="muted">Leave Qty blank to use the BOQ quantity.</span>
      </div>
      <div className="head">
        <h3>Subcontract valuations</h3>
        <div className="row">
          {s.valuations.length > 0 && <Sel label="Subcontract valuation" value={v?.id || ""} options={s.valuations.map((x) => [x.id, `Valuation ${x.no}`] as [string, string])} onChange={setVsel} />}
          <button onClick={() => { const id = uid(); mod((y) => { const last = y.valuations[y.valuations.length - 1]; y.valuations.push({ id, no: y.valuations.length + 1, date: new Date().toISOString().slice(0, 10), done: { ...(last?.done || {}) } }); }); setVsel(id); }}>+ Valuation</button>
        </div>
      </div>
      {v && vc ? (
        <div className="split">
          <div className="scroll">
            <table>
              <thead><tr><th>Item</th><th className="num">Qty</th><th className="num">Cum. done</th><th className="num">Value</th></tr></thead>
              <tbody>
                {sc.lines.map(({ line, qty }) => {
                  const it = p.items.find((i) => i.id === line.itemId) as Item | undefined;
                  return (
                    <tr key={line.id}>
                      <td>{it ? `${it.ref} ${it.desc}` : "—"}</td><td className="num">{fq(qty)}</td>
                      <td style={{ width: 120 }}><Cell num label="Cumulative done" value={v.done[line.id] ?? ""} onCommit={(x) => mod((y) => { y.valuations.find((z) => z.id === v.id)!.done[line.id] = x; })} /></td>
                      <td className="num">{fmt(num(v.done[line.id]) * num(line.rate), d)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <aside className="side panel">
            <h3 style={{ marginBottom: 8 }}>Valuation {v.no}</h3>
            <Field label="Date"><Cell type="date" label="Date" value={v.date} onCommit={(x) => mod((y) => { y.valuations.find((z) => z.id === v.id)!.date = x; })} /></Field>
            <table style={{ marginTop: 8 }}><tbody>
              <tr><td>Gross value</td><td className="num">{fmt(vc.gross, d)}</td></tr>
              <tr><td>Less retention {s.retention}%</td><td className="num">{fmt(-vc.ret, d)}</td></tr>
              <tr className="tot"><td>Net cumulative</td><td className="num">{fmt(vc.net, d)}</td></tr>
              <tr><td>Less previous</td><td className="num">{fmt(-vc.prev, d)}</td></tr>
              <tr className="tot"><td>Due to subcontractor</td><td className="num">{fmt(vc.net - vc.prev, d)}</td></tr>
            </tbody></table>
          </aside>
        </div>
      ) : <p className="muted">No subcontract valuations yet.</p>}
    </>
  );
}
