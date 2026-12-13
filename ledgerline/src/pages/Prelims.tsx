import { uid } from "../engine/factory";
import { RES_TYPES, type IcvCat, type Prelim } from "../engine/types";
import { icvOptions, icvValid, isNotService } from "../engine/icv";
import { Cell, DeleteButton, fmt, Head, Sel, Stats, useModel, useUpdate } from "../ui/kit";

const KINDS: [Prelim["kind"], string][] = [["fixed", "Fixed charge"], ["time", "Time-related"], ["value", "Value-related %"]];

export default function Prelims() {
  const { p, c, t } = useModel();
  const update = useUpdate();
  const d = p.settings.dec;
  const months = Math.round((t.finish / 30.44) * 10) / 10;
  const set = (id: string, f: string, v: unknown) => update((x) => { const r: any = x.prelims.find((q) => q.id === id); if (r) r[f] = v; });
  const resOpts: [string, string][] = [["", "— enter rate —"], ...p.resources.map((r) => [r.id, `${r.code} ${r.desc}`] as [string, string])];
  return (
    <>
      <Head eyebrow="General items / site overheads" title="Preliminaries">
        <button className="pri" onClick={() => update((x) => { x.prelims.push({ id: uid(), desc: "New preliminary", kind: "time", qty: months, rate: 0, resId: "", type: "Other" }); })}>+ Preliminary</button>
      </Head>
      <Stats items={[
        ["Preliminaries cost", fmt(c.prelimCost, d)], ["Share of direct cost", c.cost ? ((c.prelimCost / c.cost) * 100).toFixed(1) + "%" : "—"],
        ["Programme length", `${t.finish} days · ${months} months`],
        ["Priced in tender as", p.markup.prelimSpread === "separate" ? "Separate bill" : p.markup.prelimSpread === "proportional" ? "Spread on all items" : "Spread on labour & plant"]
      ]} />
      <div className="scroll">
        <table>
          <thead><tr><th>Description</th><th>Basis</th><th className="num">Qty / months / %</th><th>Rate from resource</th><th className="num">Rate</th><th>Cost type</th><th>ICV origin</th><th className="num">Amount</th><th></th></tr></thead>
          <tbody>
            {p.prelims.map((pr) => {
              const pc = c.prelims[pr.id];
              return (
                <tr key={pr.id}>
                  <td style={{ minWidth: 240 }}><Cell label="Description" value={pr.desc} onCommit={(v) => set(pr.id, "desc", v)} /></td>
                  <td style={{ width: 150 }}><Sel label="Basis" value={pr.kind} options={KINDS} onChange={(v) => set(pr.id, "kind", v)} /></td>
                  <td style={{ width: 120 }}><Cell num label={pr.kind === "time" ? "Months" : pr.kind === "value" ? "Percent of direct cost" : "Quantity"} value={pr.qty} onCommit={(v) => set(pr.id, "qty", v)} /></td>
                  <td style={{ minWidth: 160 }}>{pr.kind === "value" ? <span className="muted">% of measured cost</span> : <Sel label="Resource" value={pr.resId} options={resOpts} onChange={(v) => set(pr.id, "resId", v)} />}</td>
                  <td style={{ width: 120 }}>{pr.kind === "value" ? "" : pr.resId ? <div className="num muted">{fmt(pc.rate, d)}</div> : <Cell num label="Rate" value={pr.rate} onCommit={(v) => set(pr.id, "rate", v)} />}</td>
                  <td style={{ width: 120 }}><Sel label="Cost type" value={pr.type} options={[...RES_TYPES]} onChange={(v) => set(pr.id, "type", v)} /></td>
                  <td>{pr.resId ? <span className="muted" title="Uses the resource's ICV origin">from resource</span>
                    : isNotService(pr.desc) ? <span className="muted" title="Finance charges, insurance and bonds are not counted as services">not counted</span>
                    : <select aria-label="ICV origin" value={icvValid(pr.type, pr.icv)} className={icvValid(pr.type, pr.icv) ? "" : "warn"} onChange={(e) => set(pr.id, "icv", e.target.value as IcvCat)} style={{ width: 150 }}>
                      <option value="">— set ICV —</option>
                      {icvOptions(pr.type).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                    </select>}</td>
                  <td className="num">{fmt(pc.amount, d)}</td>
                  <td><DeleteButton onDelete={() => update((x) => { x.prelims = x.prelims.filter((q) => q.id !== pr.id); })} /></td>
                </tr>
              );
            })}
            {!p.prelims.length && <tr><td colSpan={9} className="muted">No preliminaries yet. Add site staff, facilities, insurances, bonds and mobilisation here.</td></tr>}
            <tr className="tot"><td colSpan={7}>Total preliminaries (cost)</td><td className="num">{fmt(c.prelimCost, d)}</td><td></td></tr>
          </tbody>
        </table>
      </div>
      <div className="row" style={{ marginTop: 12 }}>
        <button onClick={() => update((x) => x.prelims.forEach((q) => { if (q.kind === "time") q.qty = months; }))}>Set time-related items to {months} months</button>
        <span className="muted">Choose how preliminaries are priced in the tender on the Adjudication page.</span>
      </div>
    </>
  );
}
