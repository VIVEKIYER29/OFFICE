import { blankProject, sampleProject, uid } from "../engine/factory";
import { useStore } from "../store";
import { Cell, DeleteButton, Field, fmt, Head, useModel, useUpdate } from "../ui/kit";

export default function Projects() {
  const { p, c } = useModel();
  const update = useUpdate();
  const { metas, open, create, remove } = useStore();
  const s = p.settings;
  const setS = (k: keyof typeof s, v: unknown) => update((x) => { (x.settings as any)[k] = v; });
  const list = [...metas].sort((a, b) => b.updated - a.updated);
  return (
    <>
      <Head eyebrow="Estimate register" title="Projects & settings">
        <button onClick={() => create(blankProject())}>New estimate</button>
        <button onClick={() => create(sampleProject())}>New from sample</button>
        <button onClick={() => { const q = structuredClone(p); q.id = uid(); q.settings.name += " (copy)"; q.created = q.updated = Date.now(); create(q); }}>Duplicate this estimate</button>
      </Head>
      <div className="panel stack" style={{ marginBottom: 16 }}>
        <h3>This estimate</h3>
        <div className="grid2">
          <Field label="Estimate / contract name"><Cell label="Name" value={s.name} onCommit={(v) => setS("name", v)} /></Field>
          <Field label="Client / employer"><Cell label="Client" value={s.client} onCommit={(v) => setS("client", v)} /></Field>
          <Field label="Tender / contract ref."><Cell label="Contract reference" value={s.contractRef} onCommit={(v) => setS("contractRef", v)} /></Field>
          <Field label="Base currency"><Cell label="Base currency" value={s.currency} onCommit={(v) => setS("currency", v.toUpperCase())} /></Field>
          <Field label="Decimals in rates">
            <select aria-label="Decimals" value={s.dec} onChange={(e) => setS("dec", +e.target.value)}>{[0, 2, 3].map((x) => <option key={x}>{x}</option>)}</select>
          </Field>
          <Field label="Start date (programme day 0)"><Cell type="date" label="Start date" value={s.startDate} onCommit={(v) => setS("startDate", v)} /></Field>
        </div>
        <h3>Payment terms</h3>
        <div className="grid2">
          <Field label="Retention %"><Cell num label="Retention" value={s.retention} onCommit={(v) => setS("retention", v)} /></Field>
          <Field label="Retention limit, % of contract" hint="0 = no limit"><Cell num label="Retention limit" value={s.retentionLimit} onCommit={(v) => setS("retentionLimit", v)} /></Field>
          <Field label="Advance payment %"><Cell num label="Advance payment" value={s.advance} onCommit={(v) => setS("advance", v)} /></Field>
          <Field label="Advance recovery, % of each IPC"><Cell num label="Advance recovery" value={s.advanceRecovery} onCommit={(v) => setS("advanceRecovery", v)} /></Field>
          <Field label="VAT %"><Cell num label="VAT" value={s.vat} onCommit={(v) => setS("vat", v)} /></Field>
        </div>
        <h3>Exchange rates</h3>
        <div className="scroll" style={{ maxWidth: 460 }}>
          <table>
            <thead><tr><th>Currency</th><th className="num">{s.currency} per 1 unit</th><th></th></tr></thead>
            <tbody>
              {p.currencies.map((cu, k) => (
                <tr key={k}>
                  <td><Cell label="Currency code" value={cu.code} onCommit={(v) => update((x) => { x.currencies[k].code = v.toUpperCase(); })} /></td>
                  <td><Cell num label="Exchange rate" value={cu.rate} onCommit={(v) => update((x) => { x.currencies[k].rate = v; })} /></td>
                  <td><button className="ghost danger" aria-label="Remove currency" onClick={() => update((x) => { x.currencies.splice(k, 1); })}>×</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div><button onClick={() => update((x) => { x.currencies.push({ code: "XXX", rate: 1 }); })}>+ Currency</button></div>
        <p className="note">Tender sum {s.currency} {fmt(c.sell, s.dec)} · {p.items.filter((i) => i.kind === "item").length} items · {p.resources.length} resources · {p.activities.length} activities</p>
      </div>
      <h3 style={{ marginBottom: 8 }}>All estimates</h3>
      <div className="cards">
        {list.map((m) => (
          <div key={m.id} className={"card" + (m.id === p.id ? " cur" : "")}>
            <h3>{m.name}</h3>
            <div className="meta">{m.client || "No client"} · updated {new Date(m.updated).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</div>
            <div className="row">
              {m.id === p.id ? <span className="tag b">Open</span> : <button onClick={() => open(m.id)}>Open</button>}
              <DeleteButton label="Delete" what="permanently" onDelete={() => remove(m.id)} />
            </div>
          </div>
        ))}
      </div>
      <p className="note" style={{ marginTop: 16 }}>Estimates are saved in this browser's storage. Export a backup from Import / export to move an estimate to another computer or keep a copy.</p>
    </>
  );
}
