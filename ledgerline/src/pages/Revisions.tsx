import { useMemo, useState } from "react";
import { calc } from "../engine/calc";
import type { Project } from "../engine/types";
import { useStore } from "../store";
import { DeleteButton, Empty, fmt, Head, useModel, useUpdate } from "../ui/kit";

export default function Revisions() {
  const { p, c } = useModel();
  const update = useUpdate();
  const { saveRevision, restoreRevision } = useStore();
  const [label, setLabel] = useState("");
  const [cmp, setCmp] = useState<string>("");
  const d = p.settings.dec;
  const rev = p.revisions.find((r) => r.id === cmp);
  const diff = useMemo(() => {
    if (!rev) return null;
    const old: Project = { ...p, ...JSON.parse(rev.snapshot) };
    const oc = calc(old);
    const key = (r: any) => r.ref || r.desc;
    const oldBy: Record<string, { amount: number; qty: number; rate: number; desc: string }> = {};
    old.items.forEach((r) => { if (r.kind === "item" && !oc.items[r.id].secondary) oldBy[key(r)] = { amount: oc.items[r.id].amount, qty: oc.items[r.id].qty, rate: oc.items[r.id].sellRate, desc: r.desc }; });
    const rows: { ref: string; desc: string; was: number; now: number; wasQty: number; nowQty: number; wasRate: number; nowRate: number }[] = [];
    const seen = new Set<string>();
    p.items.forEach((r) => {
      if (r.kind !== "item" || c.items[r.id].secondary) return;
      const k = key(r); seen.add(k);
      const o = oldBy[k], x = c.items[r.id];
      rows.push({ ref: r.ref, desc: r.desc, was: o?.amount ?? 0, now: x.amount, wasQty: o?.qty ?? 0, nowQty: x.qty, wasRate: o?.rate ?? 0, nowRate: x.sellRate });
    });
    Object.entries(oldBy).forEach(([k, o]) => { if (!seen.has(k)) rows.push({ ref: k, desc: o.desc + " (removed)", was: o.amount, now: 0, wasQty: o.qty, nowQty: 0, wasRate: o.rate, nowRate: 0 }); });
    return { rows: rows.filter((r) => Math.abs(r.now - r.was) > 0.0005), total: oc.sell };
  }, [rev, p, c]);
  return (
    <>
      <Head eyebrow="Estimate history" title="Revisions">
        <input aria-label="Revision label" placeholder="e.g. Rev B — after clarifications" value={label} onChange={(e) => setLabel(e.target.value)} style={{ width: 260 }} />
        <button className="pri" onClick={() => { saveRevision(label.trim() || `Rev ${String.fromCharCode(65 + p.revisions.length)}`); setLabel(""); }}>Save revision</button>
      </Head>
      {!p.revisions.length ? <Empty title="No revisions saved">Save a revision at each tender stage (first pass, after clarifications, final). You can compare the current estimate with any revision item by item, or go back to it.</Empty> : (
        <div className="scroll">
          <table>
            <thead><tr><th>Revision</th><th>Saved</th><th className="num">Cost</th><th className="num">Tender sum</th><th className="num">Change to now</th><th></th></tr></thead>
            <tbody>
              {[...p.revisions].reverse().map((r) => (
                <tr key={r.id} className={cmp === r.id ? "sel" : ""}>
                  <td>{r.label}</td>
                  <td className="muted">{new Date(r.date).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</td>
                  <td className="num">{fmt(r.cost, d)}</td><td className="num">{fmt(r.sell, d)}</td>
                  <td className={"num " + (c.sell - r.sell < 0 ? "ddt" : "")}>{fmt(c.sell - r.sell, d)}</td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <button onClick={() => setCmp(cmp === r.id ? "" : r.id)}>{cmp === r.id ? "Hide" : "Compare"}</button>{" "}
                    <button onClick={() => restoreRevision(r.id)}>Restore</button>{" "}
                    <DeleteButton onDelete={() => update((x) => { x.revisions = x.revisions.filter((q) => q.id !== r.id); })} />
                  </td>
                </tr>
              ))}
              <tr className="tot"><td>Current</td><td></td><td className="num">{fmt(c.cost, d)}</td><td className="num">{fmt(c.sell, d)}</td><td></td><td></td></tr>
            </tbody>
          </table>
        </div>
      )}
      {diff && (
        <div style={{ marginTop: 16 }}>
          <h3 style={{ marginBottom: 8 }}>Changed items since {rev!.label}</h3>
          <div className="scroll">
            <table>
              <thead><tr><th>Ref</th><th>Description</th><th className="num">Qty was</th><th className="num">Qty now</th><th className="num">Rate was</th><th className="num">Rate now</th><th className="num">Amount was</th><th className="num">Amount now</th><th className="num">Change</th></tr></thead>
              <tbody>
                {diff.rows.map((r, k) => (
                  <tr key={k}><td>{r.ref}</td><td>{r.desc}</td><td className="num">{fmt(r.wasQty, 3)}</td><td className="num">{fmt(r.nowQty, 3)}</td><td className="num">{fmt(r.wasRate, d)}</td><td className="num">{fmt(r.nowRate, d)}</td><td className="num">{fmt(r.was, d)}</td><td className="num">{fmt(r.now, d)}</td><td className={"num " + (r.now - r.was < 0 ? "ddt" : "good")}>{fmt(r.now - r.was, d)}</td></tr>
                ))}
                {!diff.rows.length && <tr><td colSpan={9} className="muted">No item amounts changed. Differences come from preliminaries or mark-ups.</td></tr>}
                <tr className="tot"><td colSpan={6}>Tender sum</td><td className="num">{fmt(diff.total, d)}</td><td className="num">{fmt(c.sell, d)}</td><td className="num">{fmt(c.sell - diff.total, d)}</td></tr>
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
