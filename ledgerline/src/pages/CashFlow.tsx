import { useState } from "react";
import { num } from "../engine/calc";
import { cashflow } from "../engine/schedule";
import { ComboChart } from "../ui/charts";
import { Field, fmt, Head, Stats, useModel } from "../ui/kit";

export default function CashFlow() {
  const { p, c, t } = useModel();
  const d = p.settings.dec;
  const [incomeLag, setIncomeLag] = useState("2");
  const [costLag, setCostLag] = useState("1");
  const cf = cashflow(t);
  const ret = num(p.settings.retention) / 100;
  const advance = (c.sell * num(p.settings.advance)) / 100;
  const recov = num(p.settings.advanceRecovery) / 100;
  const li = Math.max(0, Math.round(num(incomeLag))), lc = Math.max(0, Math.round(num(costLag)));
  // contractor's cash: receipts lag certification; retention held; advance received in month 1 and recovered from each certificate
  let recovered = 0, cumIn = 0, cumOut = 0, minPos = 0;
  const rows = cf.map((r, k) => {
    const src = cf[k - li];
    let income = 0;
    if (src) {
      const rec = Math.min(src.sell * recov, advance - recovered);
      recovered += rec;
      income = src.sell * (1 - ret) - rec;
    }
    if (k === 0) income += advance;
    const out = cf[k - lc]?.cost || 0;
    cumIn += income; cumOut += out;
    const pos = cumIn - cumOut;
    minPos = Math.min(minPos, pos);
    return { ...r, income, out, pos };
  });
  const peak = rows.reduce((a, r) => (r.sell > a.sell ? r : a), rows[0] || { sell: 0, month: { label: "—" } } as any);
  return (
    <>
      <Head eyebrow={`${t.months.length} months from ${t.months[0]?.label || ""}`} title="Cash flow" />
      <Stats items={[
        ["Contract value", fmt(c.sell, d)], ["Peak month", `${peak.month.label} · ${fmt(peak.sell, d)}`],
        ["Max. funding need", fmt(-minPos, d), minPos < 0 ? "ddt" : ""], ["Retention held at end", fmt(c.sell * ret, d)]
      ]} />
      <div className="panel chart" style={{ marginBottom: 16 }}>
        <ComboChart label="Monthly and cumulative value, cost and cash position" labels={rows.map((r) => r.month.label)} series={[
          { name: "Monthly value", values: rows.map((r) => r.sell), color: "var(--accent)", kind: "bar" },
          { name: "Cumulative value", values: rows.map((r) => r.cumSell), color: "var(--good)", kind: "line" },
          { name: "Cumulative cost", values: rows.map((r) => r.cumCost), color: "var(--warn)", kind: "line" }
        ]} />
      </div>
      <div className="panel row" style={{ marginBottom: 16 }}>
        <h3>Payment terms</h3>
        <Field label="Client pays after (months)"><input aria-label="Client payment delay" className="num" value={incomeLag} onChange={(e) => setIncomeLag(e.target.value)} style={{ width: 80 }} /></Field>
        <Field label="We pay costs after (months)"><input aria-label="Supplier credit" className="num" value={costLag} onChange={(e) => setCostLag(e.target.value)} style={{ width: 80 }} /></Field>
        <span className="muted">Retention {p.settings.retention}%, advance {p.settings.advance}% recovered at {p.settings.advanceRecovery}% (Projects & settings).</span>
      </div>
      <div className="scroll tall">
        <table>
          <thead><tr><th>Month</th><th className="num">Value</th><th className="num">Cost</th><th className="num">Cum. value</th><th className="num">Cum. cost</th><th className="num">Cash in</th><th className="num">Cash out</th><th className="num">Cash position</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.month.key}>
                <td>{r.month.label}</td><td className="num">{fmt(r.sell, d)}</td><td className="num">{fmt(r.cost, d)}</td>
                <td className="num">{fmt(r.cumSell, d)}</td><td className="num">{fmt(r.cumCost, d)}</td>
                <td className="num">{fmt(r.income, d)}</td><td className="num">{fmt(r.out, d)}</td>
                <td className={"num " + (r.pos < 0 ? "ddt" : "good")}>{fmt(r.pos, d)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="note" style={{ marginTop: 10 }}>The table stops at practical completion; retention release and any later payments fall after it.</p>
    </>
  );
}
