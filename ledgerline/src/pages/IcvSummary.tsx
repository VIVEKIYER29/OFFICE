import { useMemo } from "react";
import { icv, ICV_LABEL, ICV_MANPOWER, ICV_SUPPLY } from "../engine/icv";
import { REPORTS } from "../io/reports";
import { workbook } from "../io/excel";
import { downloadBlob, fmt, fq, pct, safeName, Stats, useModel } from "../ui/kit";

const COLORS: Record<string, string> = {
  omani: "var(--good)", expat: "var(--warn)", sme_mio: "var(--good)", nonsme_mio: "var(--accent)",
  nonsme_import: "var(--warn)", foreign: "var(--ddt)", "": "var(--muted)"
};

function Bar({ parts, total }: { parts: [string, number][]; total: number }) {
  return (
    <div className="icvbar" role="img" aria-label={parts.map(([k, v]) => `${ICV_LABEL[k]} ${total ? ((v / total) * 100).toFixed(1) : 0}%`).join(", ")}>
      {parts.filter(([, v]) => v > 0).map(([k, v]) => <i key={k} style={{ width: `${(v / (total || 1)) * 100}%`, background: COLORS[k] }} title={`${ICV_LABEL[k]}: ${((v / (total || 1)) * 100).toFixed(1)}%`} />)}
    </div>
  );
}

export default function IcvSummary() {
  const m = useModel();
  const { p, c } = m;
  const d = p.settings.dec;
  const r = useMemo(() => icv(p, c), [p, c]);
  const mp = r.manpower, sp = r.supply;
  const supplyRows: [string, number][] = [...ICV_SUPPLY.filter(([k]) => k !== "excluded").map(([k]) => [k, sp[k as "sme_mio"].cost] as [string, number]), ["", sp[""].cost]];
  const mpRows: [string, number, number][] = [...ICV_MANPOWER.map(([k]) => [k, mp[k as "omani"].cost, mp[k as "omani"].hours] as [string, number, number]), ["", mp[""].cost, mp[""].hours]];
  const unclassified = r.byResource.filter((x) => !x.cat);
  return (
    <div className="stack">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <p className="note" style={{ margin: 0 }}>Split of the estimate's direct cost and preliminaries by In-Country Value origin, from each resource's ICV origin (gangs are split into their parts). Finance charges, insurance and bonds are not counted as services.</p>
        <button onClick={async () => downloadBlob(`${safeName(p.settings.name)}_ICV.xlsx`, await workbook([REPORTS.find((x) => x.key === "icv")!.build(m)], d))}>Export ICV summary .xlsx</button>
      </div>
      <Stats items={[
        ["Omanisation (cost)", pct(r.omanisationCost), r.omanisationCost ? "good" : ""], ["Omanisation (hours)", mp.omani.hours + mp.expat.hours ? pct(r.omanisationHours) : "—"],
        ["Local materials & services", pct(r.localSupply), r.localSupply ? "good" : ""], ["Not classified", fmt(r.unclassified, d), r.unclassified ? "warn" : ""],
        ["Not counted (finance / insurance / bonds)", fmt(r.excluded, d)]
      ]} />
      <div className="cards" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(360px, 1fr))" }}>
        <div className="card">
          <h3>Manpower</h3>
          <Bar parts={mpRows.map(([k, v]) => [k, v])} total={r.manpowerTotal} />
          <table>
            <thead><tr><th>Origin</th><th className="num">Cost</th><th className="num">Share</th><th className="num">Hours</th></tr></thead>
            <tbody>
              {mpRows.map(([k, v, h]) => (
                <tr key={k || "none"} className={!k && v ? "warn" : ""}><td><i className="dot" style={{ background: COLORS[k] }} />{ICV_LABEL[k]}</td><td className="num">{fmt(v, d)}</td><td className="num">{pct(r.manpowerTotal ? (v / r.manpowerTotal) * 100 : 0)}</td><td className="num">{h ? fq(Math.round(h)) : ""}</td></tr>
              ))}
              <tr className="tot"><td>Total manpower</td><td className="num">{fmt(r.manpowerTotal, d)}</td><td className="num">100%</td><td className="num">{fq(Math.round(mp.omani.hours + mp.expat.hours + mp[""].hours))}</td></tr>
            </tbody>
          </table>
        </div>
        <div className="card">
          <h3>Materials & services</h3>
          <Bar parts={supplyRows} total={r.supplyTotal} />
          <table>
            <thead><tr><th>Origin</th><th className="num">Cost</th><th className="num">Share</th></tr></thead>
            <tbody>
              {supplyRows.map(([k, v]) => (
                <tr key={k || "none"} className={!k && v ? "warn" : ""}><td><i className="dot" style={{ background: COLORS[k] }} />{ICV_LABEL[k]}</td><td className="num">{fmt(v, d)}</td><td className="num">{pct(r.supplyTotal ? (v / r.supplyTotal) * 100 : 0)}</td></tr>
              ))}
              <tr className="tot"><td>Total materials & services</td><td className="num">{fmt(r.supplyTotal, d)}</td><td className="num">100%</td></tr>
              <tr><td className="muted">Not counted: finance, insurance, bonds</td><td className="num muted">{fmt(r.excluded, d)}</td><td></td></tr>
            </tbody>
          </table>
        </div>
      </div>
      {unclassified.length > 0 && (
        <div className="panel">
          <h3 style={{ marginBottom: 6 }}>Resources without an ICV origin ({unclassified.length})</h3>
          <p className="muted" style={{ margin: "0 0 8px" }}>Set them on the Resources tab, or tick them and use Set ICV origin.</p>
          <table><tbody>{unclassified.map((x) => <tr key={x.res.id}><td>{x.res.code}</td><td>{x.res.desc}</td><td>{x.res.type}</td><td className="num">{fmt(x.cost, d)}</td></tr>)}</tbody></table>
        </div>
      )}
      <div>
        <h3 style={{ marginBottom: 8 }}>By resource</h3>
        <div className="scroll tall">
          <table>
            <thead><tr><th>Code</th><th>Description</th><th>Section</th><th>Type</th><th>ICV origin</th><th className="num">Quantity</th><th className="num">Cost</th></tr></thead>
            <tbody>
              {r.byResource.map((x) => (
                <tr key={x.res.id}><td>{x.res.code}</td><td>{x.res.desc}</td><td>{x.res.section}</td><td>{x.res.type}</td>
                  <td className={x.cat ? "" : "warn"}><i className="dot" style={{ background: COLORS[x.cat] || "var(--muted)" }} />{ICV_LABEL[x.cat]}</td>
                  <td className="num">{x.qty ? `${fq(x.qty)} ${x.res.unit}` : <span className="muted">in prelims</span>}</td><td className="num">{fmt(x.cost, d)}</td></tr>
              ))}
              {r.prelims.map((x, k) => (
                <tr key={"p" + k}><td className="muted">Prelim</td><td>{x.desc}</td><td></td><td>{x.type}</td>
                  <td className={x.cat ? "" : "warn"}><i className="dot" style={{ background: COLORS[x.cat] || "var(--muted)" }} />{ICV_LABEL[x.cat]}</td><td></td><td className="num">{fmt(x.cost, d)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
