import { useState } from "react";
import { num } from "../engine/calc";
import { compareQuotes, quoteUnit } from "../engine/commercial";
import { uid } from "../engine/factory";
import { RES_TYPES, type Enquiry, type Project } from "../engine/types";
import { Cell, DeleteButton, Empty, fmt, Head, Sel, useModel, useNotify, useUpdate } from "../ui/kit";

export default function Quotations() {
  const { p } = useModel();
  const update = useUpdate();
  const [cur, setCur] = useState<string>(p.enquiries[0]?.id || "");
  const e = p.enquiries.find((x) => x.id === cur) || p.enquiries[0];
  const addEnquiry = () => {
    const id = uid();
    update((x) => { x.enquiries.push({ id, title: "New enquiry", trade: "Material", lines: [], quotes: [], selected: "" }); });
    setCur(id);
  };
  return (
    <>
      <Head eyebrow="Supplier & subcontractor enquiries" title="Quotation comparison">
        {p.enquiries.length > 0 && <Sel label="Enquiry" value={e?.id || ""} options={p.enquiries.map((x) => [x.id, x.title] as [string, string])} onChange={setCur} />}
        <button className="pri" onClick={addEnquiry}>+ Enquiry</button>
      </Head>
      {e ? <EnquiryView e={e} p={p} onDeleted={() => setCur("")} /> :
        <Empty title="No enquiries yet">Create an enquiry for a material package or subcontract, list the items you asked prices for, then enter each supplier's quote. Ledgerline ranks them, fills gaps with the highest price received, and writes the accepted prices into your resources.</Empty>}
    </>
  );
}

function EnquiryView({ e, p, onDeleted }: { e: Enquiry; p: Project; onDeleted: () => void }) {
  const update = useUpdate();
  const notify = useNotify();
  const d = p.settings.dec;
  const mod = (fn: (x: Enquiry) => void) => update((q) => { const t = q.enquiries.find((y) => y.id === e.id); if (t) fn(t); });
  const evals = compareQuotes(p, e);
  const best = [...evals].sort((a, b) => a.total - b.total)[0];
  const currencies = ["", ...p.currencies.map((x) => x.code)];
  const resOpts: [string, string][] = [["", "— none —"], ...p.resources.filter((r) => !r.components.length).map((r) => [r.id, `${r.code} ${r.desc}`] as [string, string])];
  const apply = () => {
    const q = e.quotes.find((x) => x.id === e.selected);
    if (!q) { notify("Select the quote to accept first."); return; }
    let n = 0;
    update((x) => {
      for (const l of e.lines) {
        const u = quoteUnit(p, q, l.id);
        const r = x.resources.find((y) => y.id === l.resId);
        if (u == null || !r) continue;
        r.rate = +u.toFixed(5); r.currency = ""; r.notes = `From ${q.supplier} (${e.title})`; n++;
      }
    });
    notify(n ? `Updated ${n} resource rate${n > 1 ? "s" : ""} from ${q.supplier}` : "No lines are linked to a resource.");
  };
  return (
    <div className="stack">
      <div className="panel row">
        <label className="f" style={{ flex: "1 1 240px" }}>Enquiry title<Cell label="Enquiry title" value={e.title} onCommit={(v) => mod((x) => (x.title = v))} /></label>
        <label className="f">Trade<Sel label="Trade" value={e.trade} options={[...RES_TYPES]} onChange={(v) => mod((x) => (x.trade = v))} /></label>
        <DeleteButton label="Delete enquiry" what="this enquiry" onDelete={() => { update((q) => { q.enquiries = q.enquiries.filter((y) => y.id !== e.id); }); onDeleted(); }} />
      </div>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>Description</th><th>Unit</th><th className="num">Qty</th><th>Writes rate to</th>
              {e.quotes.map((q) => <th key={q.id} className="num" style={{ minWidth: 120 }}>{q.supplier}</th>)}
              <th></th>
            </tr>
          </thead>
          <tbody>
            {e.lines.map((l) => {
              const prices = e.quotes.map((q) => quoteUnit(p, q, l.id)).filter((x): x is number => x != null);
              const low = prices.length ? Math.min(...prices) : null;
              return (
                <tr key={l.id}>
                  <td style={{ minWidth: 200 }}><Cell label="Line description" value={l.desc} onCommit={(v) => mod((x) => { x.lines.find((y) => y.id === l.id)!.desc = v; })} /></td>
                  <td style={{ width: 60 }}><Cell label="Unit" value={l.unit} onCommit={(v) => mod((x) => { x.lines.find((y) => y.id === l.id)!.unit = v; })} /></td>
                  <td style={{ width: 90 }}><Cell num label="Quantity" value={l.qty} onCommit={(v) => mod((x) => { x.lines.find((y) => y.id === l.id)!.qty = v; })} /></td>
                  <td style={{ minWidth: 150 }}><Sel label="Resource" value={l.resId} options={resOpts} onChange={(v) => mod((x) => { x.lines.find((y) => y.id === l.id)!.resId = v; })} /></td>
                  {e.quotes.map((q) => {
                    const u = quoteUnit(p, q, l.id);
                    return (
                      <td key={q.id} className={u != null && u === low ? "good" : ""}>
                        <Cell num label={`${q.supplier} price`} value={q.prices[l.id] ?? ""} placeholder="not quoted"
                          onCommit={(v) => mod((x) => { const t = x.quotes.find((y) => y.id === q.id)!; if (v === "") delete t.prices[l.id]; else t.prices[l.id] = v; })} />
                      </td>
                    );
                  })}
                  <td><button className="ghost danger" aria-label="Remove line" onClick={() => mod((x) => { x.lines = x.lines.filter((y) => y.id !== l.id); })}>×</button></td>
                </tr>
              );
            })}
            {!e.lines.length && <tr><td colSpan={5 + e.quotes.length} className="muted">Add the lines you asked suppliers to price.</td></tr>}
            {e.quotes.length > 0 && <>
              <tr className="tot"><td colSpan={4}>Currency</td>{e.quotes.map((q) => <td key={q.id}><Sel label="Quote currency" value={q.currency} options={currencies.map((x) => [x, x || p.settings.currency] as [string, string])} onChange={(v) => mod((x) => { x.quotes.find((y) => y.id === q.id)!.currency = v; })} /></td>)}<td></td></tr>
              <tr className="tot"><td colSpan={4}>Discount %</td>{e.quotes.map((q) => <td key={q.id}><Cell num label="Discount" value={q.discount} onCommit={(v) => mod((x) => { x.quotes.find((y) => y.id === q.id)!.discount = v; })} /></td>)}<td></td></tr>
              <tr className="tot"><td colSpan={4}>Gaps plugged at highest price ({p.settings.currency})</td>{evals.map((v) => <td key={v.quote.id} className="num warn">{v.plugged ? fmt(v.plugged, d) : "—"}</td>)}<td></td></tr>
              <tr className="tot"><td colSpan={4}>Adjusted total ({p.settings.currency})</td>{evals.map((v) => <td key={v.quote.id} className={"num" + (v === best ? " good" : "")}>{fmt(v.total, d)}</td>)}<td></td></tr>
              <tr className="tot"><td colSpan={4}>Rank</td>{evals.map((v) => <td key={v.quote.id} className="num">{v.rank} of {evals.length}</td>)}<td></td></tr>
              <tr><td colSpan={4}>Accept</td>{e.quotes.map((q) => <td key={q.id} style={{ textAlign: "right" }}><input type="radio" name={"sel" + e.id} aria-label={`Accept ${q.supplier}`} checked={e.selected === q.id} onChange={() => mod((x) => (x.selected = q.id))} style={{ width: "auto" }} /></td>)}<td></td></tr>
              <tr><td colSpan={4}>Supplier / notes</td>{e.quotes.map((q) => <td key={q.id}>
                <Cell label="Supplier name" value={q.supplier} onCommit={(v) => mod((x) => { x.quotes.find((y) => y.id === q.id)!.supplier = v; })} />
                <Cell label="Notes" value={q.notes} placeholder="notes" onCommit={(v) => mod((x) => { x.quotes.find((y) => y.id === q.id)!.notes = v; })} />
                <DeleteButton label="Remove" what="quote" onDelete={() => mod((x) => { x.quotes = x.quotes.filter((y) => y.id !== q.id); })} />
              </td>)}<td></td></tr>
            </>}
          </tbody>
        </table>
      </div>
      <div className="row">
        <button onClick={() => mod((x) => { x.lines.push({ id: uid(), desc: "", unit: "nr", qty: 1, resId: "" }); })}>+ Line</button>
        <button onClick={() => mod((x) => { x.quotes.push({ id: uid(), supplier: `Supplier ${String.fromCharCode(65 + x.quotes.length)}`, currency: "", discount: 0, prices: {}, notes: "" }); })}>+ Quote</button>
        <button className="pri" onClick={apply} disabled={!e.selected}>Apply accepted prices to resources</button>
        {best && <span className="muted">Lowest adjusted: {best.quote.supplier} at {p.settings.currency} {fmt(best.total, d)}{num(best.plugged) ? " (includes plugged gaps)" : ""}</span>}
      </div>
    </div>
  );
}
