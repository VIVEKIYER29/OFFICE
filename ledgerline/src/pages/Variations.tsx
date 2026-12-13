import { useState } from "react";
import { num } from "../engine/calc";
import { variationSummary, variationValue } from "../engine/commercial";
import { uid } from "../engine/factory";
import type { Variation } from "../engine/types";
import { Cell, DeleteButton, fmt, Head, Sel, Stats, useModel, useUpdate } from "../ui/kit";

const STATUS: Variation["status"][] = ["pending", "submitted", "approved", "rejected"];
const tagFor = { pending: "", submitted: "w", approved: "d", rejected: "r" } as const;

export default function Variations() {
  const { p, c } = useModel();
  const update = useUpdate();
  const [open, setOpen] = useState<string | null>(null);
  const d = p.settings.dec;
  const s = variationSummary(p);
  const set = (id: string, f: string, v: unknown) => update((x) => { const r: any = x.variations.find((q) => q.id === id); if (r) r[f] = v; });
  const rateOpts: [string, string][] = [["", "Insert a BOQ rate…"], ...p.items.filter((i) => i.kind === "item" && !c.items[i.id].secondary).map((i) => [i.id, `${i.ref} ${i.desc.slice(0, 40)} @ ${fmt(c.items[i.id].sellRate, d)}`] as [string, string])];
  return (
    <>
      <Head eyebrow="Change control" title="Variations & claims">
        <button className="pri" onClick={() => {
          const id = uid();
          update((x) => { x.variations.push({ id, ref: "VO-" + String(x.variations.length + 1).padStart(3, "0"), title: "New variation", status: "pending", date: new Date().toISOString().slice(0, 10), eotDays: 0, lines: [], costEstimate: "", notes: "" }); });
          setOpen(id);
        }}>+ Variation</button>
      </Head>
      <Stats items={[
        ["Approved", fmt(s.approved, d), "good"], ["Submitted", fmt(s.submitted, d), "warn"], ["Pending", fmt(s.pending, d)],
        ["Revised contract sum", fmt(c.sell + s.approved, d)], ["EoT approved / claimed", `${s.eotApproved} / ${s.eotClaimed} days`]
      ]} />
      <div className="scroll">
        <table>
          <thead><tr><th>Ref</th><th>Title</th><th>Status</th><th>Date</th><th className="num">Value</th><th className="num">Our cost</th><th className="num">Margin</th><th className="num">EoT days</th><th></th></tr></thead>
          <tbody>
            {p.variations.map((v) => {
              const val = variationValue(v);
              return [
                <tr key={v.id} className={open === v.id ? "sel" : ""}>
                  <td style={{ width: 90 }}><Cell label="Reference" value={v.ref} onCommit={(x) => set(v.id, "ref", x)} /></td>
                  <td style={{ minWidth: 220 }}><Cell label="Title" value={v.title} onCommit={(x) => set(v.id, "title", x)} /></td>
                  <td style={{ width: 130 }}><Sel label="Status" value={v.status} options={STATUS} onChange={(x) => set(v.id, "status", x)} /> </td>
                  <td style={{ width: 140 }}><Cell type="date" label="Date" value={v.date} onCommit={(x) => set(v.id, "date", x)} /></td>
                  <td className="num"><span className={"tag " + tagFor[v.status]}>{v.status}</span> {fmt(val, d)}</td>
                  <td style={{ width: 110 }}><Cell num label="Our cost estimate" value={v.costEstimate} onCommit={(x) => set(v.id, "costEstimate", x)} /></td>
                  <td className={"num " + (val - num(v.costEstimate) < 0 ? "ddt" : "")}>{v.costEstimate === "" ? "" : fmt(val - num(v.costEstimate), d)}</td>
                  <td style={{ width: 80 }}><Cell num label="EoT days" value={v.eotDays} onCommit={(x) => set(v.id, "eotDays", x)} /></td>
                  <td style={{ whiteSpace: "nowrap" }}><button className="ghost" onClick={() => setOpen(open === v.id ? null : v.id)}>{open === v.id ? "Close" : "Lines"}</button>
                    <DeleteButton onDelete={() => update((x) => { x.variations = x.variations.filter((q) => q.id !== v.id); })} /></td>
                </tr>,
                open === v.id && (
                  <tr key={v.id + "-l"}><td></td><td colSpan={8}>
                    <div className="panel stack" style={{ margin: "6px 0" }}>
                      <table>
                        <thead><tr><th>Description</th><th>Unit</th><th className="num">Qty</th><th className="num">Rate</th><th className="num">Amount</th><th></th></tr></thead>
                        <tbody>
                          {v.lines.map((l) => {
                            const sl = (f: string, x: unknown) => update((q) => { const ln: any = q.variations.find((y) => y.id === v.id)!.lines.find((y) => y.id === l.id); ln[f] = x; });
                            return (
                              <tr key={l.id}>
                                <td><Cell label="Description" value={l.desc} onCommit={(x) => sl("desc", x)} /></td>
                                <td style={{ width: 60 }}><Cell label="Unit" value={l.unit} onCommit={(x) => sl("unit", x)} /></td>
                                <td style={{ width: 90 }}><Cell num label="Quantity" value={l.qty} onCommit={(x) => sl("qty", x)} /></td>
                                <td style={{ width: 100 }}><Cell num label="Rate" value={l.rate} onCommit={(x) => sl("rate", x)} /></td>
                                <td className="num">{fmt(num(l.qty) * num(l.rate), d)}</td>
                                <td><button className="ghost danger" aria-label="Remove line" onClick={() => update((q) => { const y = q.variations.find((z) => z.id === v.id)!; y.lines = y.lines.filter((z) => z.id !== l.id); })}>×</button></td>
                              </tr>
                            );
                          })}
                          <tr className="tot"><td colSpan={4}>Variation value</td><td className="num">{fmt(val, d)}</td><td></td></tr>
                        </tbody>
                      </table>
                      <div className="row">
                        <button onClick={() => update((q) => { q.variations.find((y) => y.id === v.id)!.lines.push({ id: uid(), desc: "", unit: "nr", qty: 1, rate: 0 }); })}>+ Line</button>
                        <select aria-label="Insert a BOQ rate" value="" onChange={(e) => {
                          const it = p.items.find((i) => i.id === e.target.value);
                          if (!it || it.kind !== "item") return;
                          update((q) => { q.variations.find((y) => y.id === v.id)!.lines.push({ id: uid(), desc: `${it.desc} (BOQ ${it.ref})`, unit: it.unit, qty: 0, rate: +c.items[it.id].sellRate.toFixed(d) }); });
                        }}>{rateOpts.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                      </div>
                      <label className="f">Notes / basis of valuation<Cell multiline label="Notes" value={v.notes} onCommit={(x) => set(v.id, "notes", x)} /></label>
                    </div>
                  </td></tr>
                )
              ];
            })}
            {!p.variations.length && <tr><td colSpan={9} className="muted">No variations yet. Record instructions, their value, your cost and any extension of time claimed.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="note" style={{ marginTop: 10 }}>Approved variations appear in valuations, where you enter their percentage complete, and raise the forecast revenue in cost control.</p>
    </>
  );
}
