import { useState } from "react";
import { num, profitForTarget } from "../engine/calc";
import { RES_TYPES, type Item, type Markup } from "../engine/types";
import { Cell, Field, fmt, Head, pct, Sel, Stats, useModel, useNotify, useUpdate } from "../ui/kit";

const SPREAD: [Markup["prelimSpread"], string][] = [
  ["separate", "Separate preliminaries bill"], ["proportional", "Spread over all items by cost"], ["labourPlant", "Spread over items by labour + plant"]
];

export default function Adjudication() {
  const { p, c } = useModel();
  const update = useUpdate();
  const notify = useNotify();
  const [target, setTarget] = useState("");
  const d = p.settings.dec, m = p.markup;
  const net = c.sell - c.pcSums;
  const margin = net - c.cost;
  const items = p.items.filter((i): i is Item => i.kind === "item" && !c.items[i.id].secondary).map((i) => ({ i, x: c.items[i.id] })).sort((a, b) => b.x.amount - a.x.amount);
  let cum = 0;
  return (
    <>
      <Head eyebrow="Tender adjudication" title="Mark-ups and margin review" />
      <Stats items={[
        ["Direct cost", fmt(c.cost, d)], ["Mark-up value", fmt(margin, d)], ["Margin on sell", pct(net ? (margin / net) * 100 : 0)],
        ["PC & provisional", fmt(c.pcSums, d)], ["Tender sum", `${p.settings.currency} ${fmt(c.sell, d)}`]
      ]} />
      <div className="split">
        <div className="stack">
          <div className="scroll">
            <table>
              <thead><tr><th>Resource type</th><th className="num">Type mark-up %</th><th className="num">Direct cost</th><th className="num">Sell value</th><th className="num">Share of cost</th></tr></thead>
              <tbody>
                {RES_TYPES.map((t) => (
                  <tr key={t}>
                    <td>{t}</td>
                    <td style={{ width: 110 }}><Cell num label={`${t} mark-up`} value={m.byType[t]} onCommit={(v) => update((x) => { x.markup.byType[t] = v; })} /></td>
                    <td className="num">{fmt(c.costByType[t], d)}</td>
                    <td className="num">{fmt(c.sellByType[t], d)}</td>
                    <td className="num">{pct(c.cost ? (c.costByType[t] / c.cost) * 100 : 0)}</td>
                  </tr>
                ))}
                <tr className="tot"><td>Total (incl. preliminaries)</td><td></td><td className="num">{fmt(c.cost, d)}</td><td className="num">{fmt(net, d)}</td><td className="num">100%</td></tr>
              </tbody>
            </table>
          </div>
          <div>
            <h3 style={{ marginBottom: 8 }}>Items by value</h3>
            <div className="scroll tall">
              <table>
                <thead><tr><th>Ref</th><th>Description</th><th className="num">Cost</th><th className="num">Amount</th><th className="num">Cum. %</th><th className="num">Margin %</th></tr></thead>
                <tbody>
                  {items.map(({ i, x }) => {
                    cum += x.amount;
                    const mg = x.amount && i.flag !== "pcsum" ? ((x.amount - x.costAmt) / x.amount) * 100 : 0;
                    return (
                      <tr key={i.id}>
                        <td>{i.ref}</td><td>{i.desc}</td><td className="num">{fmt(x.costAmt, d)}</td><td className="num">{fmt(x.amount, d)}</td>
                        <td className="num">{pct(c.sell ? (cum / (c.sell - c.prelimSell)) * 100 : 0)}</td>
                        <td className={"num" + (mg < 0 ? " ddt" : x.manual && i.flag !== "pcsum" ? " warn" : "")}>{i.flag === "pcsum" ? "PC" : pct(mg)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
        <aside className="side stack">
          <div className="panel stack">
            <h3>Global mark-ups</h3>
            <div className="grid2">
              {([["oh", "Overheads %"], ["risk", "Risk & contingency %"], ["profit", "Profit %"]] as const).map(([k, l]) => (
                <Field key={k} label={l}><Cell num label={l} value={m[k]} onCommit={(v) => update((x) => { (x.markup as any)[k] = v; })} /></Field>
              ))}
            </div>
            <Field label="Preliminaries in the tender"><Sel label="Preliminaries pricing" value={m.prelimSpread} options={SPREAD} onChange={(v) => update((x) => { x.markup.prelimSpread = v; })} /></Field>
            <label className="row"><input type="checkbox" checked={m.roundRates} onChange={(e) => update((x) => { x.markup.roundRates = e.target.checked; })} /> Round rates to {d} decimals</label>
            <p className="note">Rate = Σ(cost by type × (1 + type mark-up)) × (1 + overheads + risk + profit). Manual rates and PC sums are not affected.</p>
          </div>
          <div className="panel stack">
            <h3>Price to a target</h3>
            <Field label={`Target tender sum (${p.settings.currency})`}><input aria-label="Target tender sum" className="num" value={target} onChange={(e) => setTarget(e.target.value)} placeholder={fmt(c.sell, d)} /></Field>
            {num(target) > 0 && <p className="muted">Needs profit of {pct(profitForTarget(p, num(target)), 2)} (now {pct(num(m.profit), 2)}).</p>}
            <button disabled={!(num(target) > 0)} onClick={() => {
              const pr = profitForTarget(p, num(target));
              update((x) => { x.markup.profit = +pr.toFixed(4); });
              notify(`Profit set to ${pr.toFixed(2)}%`);
            }}>Set profit to reach target</button>
          </div>
        </aside>
      </div>
    </>
  );
}
