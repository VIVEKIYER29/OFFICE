import { num } from "../engine/calc";
import { escalationFactor, ipcs } from "../engine/commercial";
import { uid } from "../engine/factory";
import { Cell, DeleteButton, fmt, Head, Stats, useModel, useUpdate } from "../ui/kit";

export default function Escalation() {
  const { p, c } = useModel();
  const update = useUpdate();
  const d = p.settings.dec;
  const sumW = p.indices.reduce((a, x) => a + num(x.weight), 0);
  const all = ipcs(p, c);
  const set = (id: string, f: string, v: unknown) => update((x) => { const r: any = x.indices.find((q) => q.id === id); if (r) r[f] = v; });
  return (
    <>
      <Head eyebrow="Contract price adjustment" title="Price adjustment formula">
        <button className="pri" onClick={() => update((x) => { x.indices.push({ id: uid(), name: "New index", weight: 0.1, base: 100 }); })}>+ Index</button>
      </Head>
      <Stats items={[
        ["Fixed portion (a)", (1 - sumW).toFixed(3), sumW > 1 ? "ddt" : ""], ["Adjustable weights", sumW.toFixed(3)],
        ["Adjustment to date", fmt(all[all.length - 1]?.escalation || 0, d)]
      ]} />
      <p className="note" style={{ marginBottom: 12 }}>Pn = a + Σ wᵢ × (Iᵢ ÷ I₀ᵢ), with a = 1 − Σ wᵢ (FIDIC 13.8 style). Each period's adjustment is (Pn − 1) × the value of work done in that period, and is added to the payment certificate.</p>
      <div className="scroll">
        <table>
          <thead>
            <tr><th>Index</th><th className="num">Weight</th><th className="num">Base I₀</th>{p.valuations.map((v) => <th key={v.id} className="num">{v.label}</th>)}<th></th></tr>
          </thead>
          <tbody>
            {p.indices.map((ix) => (
              <tr key={ix.id}>
                <td style={{ minWidth: 180 }}><Cell label="Index name" value={ix.name} onCommit={(v) => set(ix.id, "name", v)} /></td>
                <td style={{ width: 90 }}><Cell num label="Weight" value={ix.weight} onCommit={(v) => set(ix.id, "weight", v)} /></td>
                <td style={{ width: 90 }}><Cell num label="Base index" value={ix.base} onCommit={(v) => set(ix.id, "base", v)} /></td>
                {p.valuations.map((v) => (
                  <td key={v.id} style={{ width: 100 }}>
                    <Cell num label={`${ix.name} at ${v.label}`} value={v.indices[ix.id] ?? ""} placeholder="base"
                      onCommit={(val) => update((x) => { const y = x.valuations.find((z) => z.id === v.id)!; if (val === "") delete y.indices[ix.id]; else y.indices[ix.id] = val; })} />
                  </td>
                ))}
                <td><DeleteButton onDelete={() => update((x) => { x.indices = x.indices.filter((q) => q.id !== ix.id); })} /></td>
              </tr>
            ))}
            {!p.indices.length && <tr><td colSpan={4 + p.valuations.length} className="muted">No indices. Add the labour, material and fuel indices named in the contract with their weightings.</td></tr>}
            {p.indices.length > 0 && <>
              <tr className="tot"><td colSpan={3}>Pn</td>{p.valuations.map((v) => <td key={v.id} className="num">{escalationFactor(p, v).toFixed(4)}</td>)}<td></td></tr>
              <tr className="tot"><td colSpan={3}>Work in period</td>{all.map((x, k) => <td key={k} className="num">{fmt(x.periodWork, d)}</td>)}<td></td></tr>
              <tr className="tot"><td colSpan={3}>Adjustment in period</td>{all.map((x, k) => <td key={k} className={"num " + (x.escalation - (all[k - 1]?.escalation || 0) < 0 ? "ddt" : "")}>{fmt(x.escalation - (all[k - 1]?.escalation || 0), d)}</td>)}<td></td></tr>
            </>}
          </tbody>
        </table>
      </div>
      {!p.valuations.length && <p className="muted" style={{ marginTop: 10 }}>Create valuations to enter current index values for each period.</p>}
    </>
  );
}
