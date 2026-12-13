import { useMemo, useRef, useState } from "react";
import { num } from "../engine/calc";
import { buildBoq, DEFAULT_RULES, depth, previewTotals, rawBoqFromGrid, rowAmount, suggestHeads, suggestLevels, type HeadRules, type RawRow } from "../io/boqImport";
import { readGrid } from "../io/excel";
import { fmt, useNotify, useProject, useUpdate } from "./kit";

const LEVELS: [number, string][] = [[1, "1 · Bill / section"], [2, "2 · Head item"], [3, "3 · Sub-head"], [4, "4 · Sub-head"]];

/** "Import BOQ…" button that reads a client bill and opens a preview to choose the head items. */
export function BoqImportButton({ label = "Import BOQ…", id = "boq-file", primary = false }: { label?: string; id?: string; primary?: boolean }) {
  const notify = useNotify();
  const [data, setData] = useState<{ rows: RawRow[]; hasRate: boolean; file: string } | null>(null);
  const open = async (f: File) => {
    try {
      const r = rawBoqFromGrid(await readGrid(f));
      if (r.error) return notify(r.error);
      if (!r.rows.length) return notify("No BOQ rows were found under the header.");
      setData({ rows: r.rows, hasRate: r.hasRate, file: f.name });
    } catch (e) { notify(`That file couldn't be read (${(e as Error).message || "unknown error"}).`); }
  };
  return (
    <>
      <label className={"btn" + (primary ? " btn-pri" : "")} htmlFor={id}>{label}</label>
      <input id={id} type="file" accept=".xlsx,.csv,.txt" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) open(f); e.target.value = ""; }} />
      {data && <BoqImportDialog {...data} onClose={() => setData(null)} />}
    </>
  );
}

function BoqImportDialog({ rows, hasRate, file, onClose }: { rows: RawRow[]; hasRate: boolean; file: string; onClose: () => void }) {
  const p = useProject();
  const update = useUpdate();
  const notify = useNotify();
  const [rules, setRules] = useState<HeadRules>(DEFAULT_RULES);
  const [heads, setHeads] = useState<boolean[]>(() => suggestHeads(rows, DEFAULT_RULES));
  const [levels, setLevels] = useState<number[]>(() => suggestLevels(rows, suggestHeads(rows, DEFAULT_RULES)));
  const [replace, setReplace] = useState(false);
  const [useRates, setUseRates] = useState(false);
  const [last, setLast] = useState<number | null>(null);
  const shiftDown = useRef(false);
  const totals = useMemo(() => previewTotals(rows, heads, levels), [rows, heads, levels]);
  const nHeads = heads.filter(Boolean).length;
  // indent each row under the head it belongs to
  const indent = useMemo(() => {
    let cur = 0;
    return rows.map((_, i) => (heads[i] ? (cur = levels[i]) - 1 : levels[i] ? (cur = Math.min(cur, levels[i] - 1)) : cur));
  }, [rows, heads, levels]);
  const anyAmount = rows.some((r) => rowAmount(r));
  const reapply = (r: HeadRules) => {
    const h = suggestHeads(rows, r);
    setRules(r); setHeads(h); setLevels(suggestLevels(rows, h));
  };
  const toggle = (i: number, shift: boolean) => {
    const on = !heads[i];
    const lo = shift && last != null ? Math.min(last, i) : i, hi = shift && last != null ? Math.max(last, i) : i;
    const h = heads.map((v, k) => (k >= lo && k <= hi ? on : v));
    const auto = suggestLevels(rows, h);
    setHeads(h);
    setLevels(levels.map((lv, k) => (h[k] ? (k >= lo && k <= hi ? auto[k] : lv || auto[k]) : auto[k])));
    setLast(i);
  };
  const run = () => {
    const out = buildBoq(rows, heads, levels, useRates);
    update((x) => { x.items = replace ? out : [...x.items, ...out]; });
    notify(`Imported ${out.length - nHeads} items under ${nHeads} headings`);
    onClose();
    location.hash = "boq";
  };
  const maxD = Math.max(1, ...rows.map((r) => depth(r.ref)));
  return (
    <div className="modal-back" role="dialog" aria-modal="true" aria-label="Import BOQ">
      <div className="modal">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <div><div className="eyebrow">Import BOQ · {file}</div><h2>Choose the head items</h2></div>
          <button className="ghost" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <p className="muted" style={{ margin: 0 }}>Head items carry the rolled-up total of the items under them, down to the next head at the same or a higher level. Tick or untick <b>Head</b> on any row (shift-click for a range) and set its level.</p>
        <div className="row" style={{ gap: "6px 18px" }}>
          <label className="row"><input type="checkbox" checked={rules.noQty} onChange={(e) => reapply({ ...rules, noQty: e.target.checked })} /> Rows without unit or quantity are heads</label>
          <label className="row"><input type="checkbox" checked={rules.parents} onChange={(e) => reapply({ ...rules, parents: e.target.checked })} /> Numbered rows with sub-items are heads (3.2 over 3.2.1)</label>
          <label className="row">Numbers up to
            <select aria-label="Head numbering depth" value={rules.maxDepth} onChange={(e) => reapply({ ...rules, maxDepth: +e.target.value })}>
              <option value={0}>— off —</option>
              {Array.from({ length: maxD }, (_, k) => k + 1).map((k) => <option key={k} value={k}>{["1", "1.1", "1.1.1", "1.1.1.1", "1.1.1.1.1"][k - 1] || k + " levels"}</option>)}
            </select> are heads</label>
          <button className="ghost" onClick={() => { setHeads(rows.map(() => false)); setLevels(rows.map(() => 0)); }}>Clear all heads</button>
        </div>
        <div className="scroll" style={{ maxHeight: "52vh", overflowY: "auto" }}>
          <table>
            <thead><tr><th>Head</th><th>Level</th><th>Item</th><th>Description</th><th>Unit</th><th className="num">Qty</th>{hasRate && <th className="num">Rate</th>}{anyAmount && <th className="num">Amount</th>}{anyAmount && <th className="num">Head total</th>}</tr></thead>
            <tbody>
              {rows.map((r, i) => {
                const h = heads[i];
                return (
                  <tr key={i} className={h ? "headrow lv" + levels[i] : ""}>
                    <td style={{ textAlign: "center" }}><input type="checkbox" aria-label={`Row ${i + 1} is a head item`} checked={h} style={{ width: "auto" }}
                      onMouseDown={(e) => (shiftDown.current = e.shiftKey)} onChange={() => { toggle(i, shiftDown.current); shiftDown.current = false; }} /></td>
                    <td>{h && <select aria-label="Level" value={levels[i]} onChange={(e) => setLevels(levels.map((v, k) => (k === i ? +e.target.value : v)))} style={{ width: 150 }}>
                      {LEVELS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>}</td>
                    <td style={{ whiteSpace: "nowrap" }}>{r.ref}</td>
                    <td style={{ paddingLeft: 6 + indent[i] * 14 }}>{r.desc}
                      {h && (r.unit || num(r.qty) !== 0) && <span className="tag w" title="A head item has no quantity of its own" style={{ marginLeft: 6 }}>qty dropped</span>}</td>
                    <td>{h ? "" : r.unit}</td>
                    <td className="num">{h ? "" : r.qty}</td>
                    {hasRate && <td className="num">{h ? "" : r.rate}</td>}
                    {anyAmount && <td className="num">{h ? "" : rowAmount(r) ? fmt(rowAmount(r), p.settings.dec) : ""}</td>}
                    {anyAmount && <td className="num">{h ? fmt(totals[i], p.settings.dec) : ""}</td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <div className="row" style={{ gap: "6px 18px" }}>
            <label className="row"><input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} /> Replace the current BOQ</label>
            {hasRate && <label className="row"><input type="checkbox" checked={useRates} onChange={(e) => setUseRates(e.target.checked)} /> Keep the file's rates as manual rates</label>}
          </div>
          <div className="row">
            <span className="muted">{rows.length - nHeads} items · {nHeads} heads</span>
            <button onClick={onClose}>Cancel</button>
            <button className="pri" onClick={run}>Import</button>
          </div>
        </div>
      </div>
    </div>
  );
}
