import { useMemo, useRef, useState } from "react";
import { dimQty, headingLevel, lineUsage, num } from "../engine/calc";
import { newDim, newHeading, newItem, newLine, toLibrary, uid } from "../engine/factory";
import { RES_TYPES, type Item, type ItemFlag, type Project } from "../engine/types";
import type { Calc } from "../engine/calc";
import { useStore } from "../store";
import { BoqImportButton } from "../ui/BoqImport";
import { Cell, DeleteButton, Field, fmt, fq, Head, pct, Sel, Stats, useModel, useNotify, useUpdate } from "../ui/kit";

const LEVELS: [string, string][] = [["1", "Bill / section"], ["2", "Head item"], ["3", "Sub-head (level 3)"], ["4", "Sub-head (level 4)"]];

const FLAGS: [ItemFlag, string][] = [["measured", "Measured"], ["provisional", "Provisional qty"], ["pcsum", "PC / provisional sum"], ["daywork", "Daywork"]];

export default function Boq() {
  const { p, c } = useModel();
  const update = useUpdate();
  const [sel, setSel] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const d = p.settings.dec, cur = p.settings.currency;
  const margin = c.sell - c.cost - c.pcSums;
  const filter = q.trim().toLowerCase();
  const rows = useMemo(() => p.items.filter((r) => !filter || r.kind === "heading" ||
    `${r.ref} ${r.desc} ${r.code}`.toLowerCase().includes(filter)), [p.items, filter]);

  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [lastCheck, setLastCheck] = useState<string | null>(null);
  const shiftDown = useRef(false); // shift-click selects a range
  const [askDelete, setAskDelete] = useState(false);
  // indentation: headings by level, items under the innermost open heading
  const indent = useMemo(() => {
    const m: Record<string, number> = {};
    let cur = 0;
    for (const r of p.items) {
      if (r.kind === "heading") { cur = headingLevel(r); m[r.id] = cur - 1; }
      else { if (r.level) cur = Math.min(cur, r.level - 1); m[r.id] = cur; }
    }
    return m;
  }, [p.items]);
  /** A heading's block: itself and every row up to the next heading at its level or above. */
  const block = (id: string) => {
    const i = p.items.findIndex((r) => r.id === id), h = p.items[i];
    if (!h || h.kind !== "heading") return [id];
    const lv = headingLevel(h), out = [id];
    for (let k = i + 1; k < p.items.length; k++) { const r = p.items[k]; if (r.kind === "heading" ? headingLevel(r) <= lv : (r.level || 99) <= lv) break; out.push(r.id); }
    return out;
  };
  const check = (id: string, shift: boolean) => {
    const next = new Set(checked);
    const on = !checked.has(id);
    let ids: string[];
    if (shift && lastCheck) {
      const a = rows.findIndex((r) => r.id === lastCheck), b = rows.findIndex((r) => r.id === id);
      ids = a < 0 ? [id] : rows.slice(Math.min(a, b), Math.max(a, b) + 1).map((r) => r.id);
    } else ids = block(id);
    ids.forEach((k) => (on ? next.add(k) : next.delete(k)));
    setChecked(next); setLastCheck(id); setAskDelete(false);
  };
  const allShown = rows.length > 0 && rows.every((r) => checked.has(r.id));
  const nItems = p.items.filter((r) => checked.has(r.id) && r.kind === "item").length;
  const nHeads = p.items.filter((r) => checked.has(r.id) && r.kind === "heading").length;
  const selAmount = p.items.reduce((a, r) => a + (checked.has(r.id) && r.kind === "item" ? c.items[r.id].amount : 0), 0);
  const deleteChecked = () => {
    update((x) => { x.items = x.items.filter((r) => !checked.has(r.id)); });
    if (sel && checked.has(sel)) setSel(null);
    setChecked(new Set()); setAskDelete(false);
  };
  const setLevel = (lv: number) => update((x) => x.items.forEach((r) => { if (checked.has(r.id) && r.kind === "heading") r.level = lv; }));

  const add = (kind: "item" | "heading" | "head") => {
    const selRow = sel ? p.items.find((r) => r.id === sel) : undefined;
    const lv = kind === "head" ? (selRow?.kind === "heading" ? Math.min(4, headingLevel(selRow) + 1) : 2) : 1;
    const n = kind === "item" ? newItem() : newHeading(kind === "head" ? { desc: "New head item", level: lv } : {});
    update((x) => {
      const ix = sel ? x.items.findIndex((r) => r.id === sel) + 1 : x.items.length;
      x.items.splice(ix || x.items.length, 0, n);
    });
    setSel(n.id);
  };
  const renumber = () => update((x) => {
    let sec = "", k = 0;
    for (const r of x.items) {
      if (r.kind === "heading") { sec = r.ref || sec; k = 0; continue; } // items number under the innermost heading
      k++; r.ref = sec ? `${sec}.${k}` : String(k);
    }
  });
  const edit = (id: string, f: string, v: unknown) => update((x) => { const r: any = x.items.find((i) => i.id === id); if (r) r[f] = v; });

  return (
    <>
      <Head eyebrow={p.settings.client || "Bill of quantities"} title={p.settings.name}>
        <input aria-label="Filter items" placeholder="Filter items…" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 170 }} />
        <button onClick={renumber} title="Number items within each section, e.g. B.1, B.2">Renumber</button>
        <BoqImportButton />
        <button onClick={() => add("heading")}>+ Section</button>
        <button onClick={() => add("head")} title="A heading inside a section that totals the items under it">+ Head item</button>
        <button className="pri" onClick={() => add("item")}>+ Item</button>
      </Head>
      <Stats items={[
        ["Tender sum", `${cur} ${fmt(c.sell, d)}`], ["Direct cost", `${cur} ${fmt(c.cost, d)}`],
        ["PC & provisional sums", fmt(c.pcSums, d)], ["Margin", `${fmt(margin, d)} · ${pct(c.sell - c.pcSums ? (margin / (c.sell - c.pcSums)) * 100 : 0)}`]
      ]} />
      {checked.size > 0 && (
        <div className="selbar" role="region" aria-label="Selected rows">
          <b>{checked.size} selected</b>
          <span>{nItems} item{nItems === 1 ? "" : "s"}{nHeads ? ` · ${nHeads} heading${nHeads === 1 ? "" : "s"}` : ""} · {cur} {fmt(selAmount, d)}</span>
          <span style={{ flex: 1 }} />
          {nHeads > 0 && (
            <select aria-label="Set level of selected headings" value="" onChange={(e) => e.target.value && setLevel(+e.target.value)} style={{ width: "auto" }}>
              <option value="">Set heading level…</option>
              {LEVELS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          )}
          {askDelete ? (
            <>
              <span>Delete {checked.size} row{checked.size === 1 ? "" : "s"}?</span>
              <button className="danger-solid" onClick={deleteChecked}>Delete</button>
              <button onClick={() => setAskDelete(false)}>Keep</button>
            </>
          ) : <button className="danger-solid" onClick={() => setAskDelete(true)}>Delete selected</button>}
          <button onClick={() => { setChecked(new Set()); setAskDelete(false); }}>Clear</button>
        </div>
      )}
      <div className="split">
        <div className="scroll tall">
          <table>
            <thead><tr><th className="sel-cell"><input type="checkbox" aria-label={allShown ? "Clear selection" : "Select all shown rows"} checked={allShown}
              onChange={() => { setChecked(allShown ? new Set() : new Set(rows.map((r) => r.id))); setAskDelete(false); }} /></th><th>Ref</th><th>Description</th><th>Unit</th><th className="num">Qty</th><th className="num">Cost rate</th><th className="num">Rate</th><th className="num">Amount ({cur})</th><th></th></tr></thead>
            <tbody>
              {rows.map((r) => {
                if (r.kind === "heading") {
                  const s = c.sections[r.id];
                  const lv = headingLevel(r);
                  return (
                    <tr key={r.id} className={`headrow pick lv${lv}` + (sel === r.id ? " sel" : "")} onClick={(e) => pickRow(e, () => setSel(r.id))}>
                      <td className="sel-cell"><input type="checkbox" aria-label={`Select ${r.ref || r.desc} and its items`} checked={checked.has(r.id)} onMouseDown={(e) => (shiftDown.current = e.shiftKey)} onChange={() => { check(r.id, shiftDown.current); shiftDown.current = false; }} /></td>
                      <td><Cell label="Section ref" value={r.ref} onCommit={(v) => edit(r.id, "ref", v)} width={62} /></td>
                      <td colSpan={5} style={{ paddingLeft: 6 + indent[r.id] * 16 }}><Cell label="Section title" value={r.desc} onCommit={(v) => edit(r.id, "desc", v)} /></td>
                      <td className="num" title={lv > 1 ? "Rolled-up total of the items under this head" : "Section total"}>{fmt(s?.sell || 0, d)}</td>
                      <td>{lv > 1 && <span className="tag b">{lv === 2 ? "HEAD" : "SUB" + lv}</span>}</td>
                    </tr>
                  );
                }
                const x = c.items[r.id];
                return (
                  <tr key={r.id} className={"pick" + (sel === r.id ? " sel" : "")} onClick={(e) => pickRow(e, () => setSel(r.id))}>
                    <td className="sel-cell"><input type="checkbox" aria-label={`Select ${r.ref || r.desc}`} checked={checked.has(r.id)} onMouseDown={(e) => (shiftDown.current = e.shiftKey)} onChange={() => { check(r.id, shiftDown.current); shiftDown.current = false; }} /></td>
                    <td><Cell label="Item ref" value={r.ref} onCommit={(v) => edit(r.id, "ref", v)} width={62} /></td>
                    <td style={{ width: "100%", paddingLeft: 6 + Math.max(0, indent[r.id] - 1) * 16 }}><Cell label="Description" value={r.desc} onCommit={(v) => edit(r.id, "desc", v)} className="desc" /></td>
                    <td><Cell label="Unit" value={r.unit} onCommit={(v) => edit(r.id, "unit", v)} width={46} /></td>
                    <td style={{ width: 110 }}>
                      {r.flag === "pcsum" ? <div className="num muted">1</div>
                        : r.qtyMode === "dims" ? <div className="num" title="From dimension sheet">{fq(x.qty)}</div>
                        : <Cell num label="Quantity" value={r.qty} onCommit={(v) => edit(r.id, "qty", v)} width={86} />}
                    </td>
                    <td className="num muted">{r.flag === "pcsum" ? "" : fmt(x.costRate, d)}</td>
                    <td className="num">{x.manual && r.flag !== "pcsum" ? <span title="Manual rate" className="warn">✎ </span> : null}{fmt(x.sellRate, d)}</td>
                    <td className="num">{fmt(x.amount, d)}</td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      {r.flag !== "measured" && <span className="tag w">{r.flag === "pcsum" ? "PC" : r.flag === "provisional" ? "PROV" : "DW"}</span>}{" "}
                      {r.build.length > 0 && <span className="tag b" title="Resource build-up lines">B{r.build.length}</span>}{" "}
                      {r.qtyMode === "dims" && <span className="tag d" title="Dimension rows">D{r.dims.length}</span>}
                    </td>
                  </tr>
                );
              })}
              {p.markup.prelimSpread === "separate" && c.prelimSell > 0 && (
                <tr><td></td><td></td><td colSpan={5}>Preliminaries (see Preliminaries)</td><td className="num">{fmt(c.prelimSell, d)}</td><td></td></tr>
              )}
              <tr className="tot"><td></td><td></td><td colSpan={5}>Total carried to tender summary</td><td className="num">{fmt(c.sell, d)}</td><td></td></tr>
            </tbody>
          </table>
        </div>
        <aside className="side"><ItemPanel id={sel} onSelect={setSel} p={p} c={c} /></aside>
      </div>
    </>
  );
}

function pickRow(e: React.MouseEvent, fn: () => void) {
  if ((e.target as HTMLElement).closest("input,select,button,textarea")) return;
  fn();
}

function ItemPanel({ id, onSelect, p, c }: { id: string | null; onSelect: (id: string | null) => void; p: Project; c: Calc }) {
  const update = useUpdate();
  const notify = useNotify();
  const setLibrary = useStore((s) => s.setLibrary);
  const [tab, setTab] = useState<"build" | "dims" | "more">("build");
  const it = p.items.find((r) => r.id === id);
  if (!it) return <div className="panel"><h3>Item worksheet</h3><p className="muted">Select a BOQ row to build up its rate from resources, measure its quantity, and link it to the programme.</p></div>;
  const ix = p.items.indexOf(it);
  const mod = (fn: (i: any, x: Project) => void) => update((x) => { const r = x.items.find((q) => q.id === it.id); if (r) fn(r, x); });
  const move = (dir: -1 | 1) => update((x) => {
    const i = x.items.findIndex((q) => q.id === it.id), j = i + dir;
    if (j < 0 || j >= x.items.length) return;
    [x.items[i], x.items[j]] = [x.items[j], x.items[i]];
  });
  const tools = (
    <div className="row" style={{ marginTop: 14 }}>
      <button className="ghost" onClick={() => move(-1)} disabled={ix === 0}>↑ Up</button>
      <button className="ghost" onClick={() => move(1)} disabled={ix === p.items.length - 1}>↓ Down</button>
      {it.kind === "item" && <button className="ghost" onClick={() => {
        const copy = { ...structuredClone(it), id: uid(), ref: it.ref + "a" };
        copy.build.forEach((b) => (b.id = uid())); copy.dims.forEach((dd) => (dd.id = uid()));
        update((x) => { x.items.splice(ix + 1, 0, copy); }); onSelect(copy.id);
      }}>Duplicate</button>}
      <DeleteButton label="Delete" what={it.kind === "heading" ? "section" : "item"} onDelete={() => { update((x) => { x.items = x.items.filter((q) => q.id !== it.id); }); onSelect(null); }} />
    </div>
  );
  if (it.kind === "heading") {
    const lv = headingLevel(it);
    return (
      <div className="panel stack">
        <div className="eyebrow">{lv === 1 ? "Section" : "Head item"} {it.ref}</div>
        <h3>{it.desc}</h3>
        <Stats items={[["Rolled-up total", fmt(c.sections[it.id]?.sell || 0, p.settings.dec)], ["Cost", fmt(c.sections[it.id]?.cost || 0, p.settings.dec)]]} />
        <Field label="Level" hint="Totals roll up from items to head items to sections.">
          <Sel label="Heading level" value={String(lv)} options={LEVELS} onChange={(v) => mod((h) => (h.level = +v))} />
        </Field>
        <div className="row">
          <button onClick={() => update((x) => { const i = x.items.findIndex((q) => q.id === it.id); x.items[i] = newItem({ id: it.id, ref: it.ref, desc: it.desc, unit: "item", qty: 1 }); })}>Turn into a priced item</button>
        </div>
        {tools}
      </div>
    );
  }
  const x = c.items[it.id];
  const d = p.settings.dec;
  return (
    <div className="panel">
      <div className="eyebrow">Item {it.ref} · {it.unit} {it.code && `· ${it.code}`}</div>
      <Cell multiline label="Item description" value={it.desc} onCommit={(v) => mod((i) => (i.desc = v))} />
      <Stats items={[["Qty", fq(x.qty)], [`Cost / ${it.unit || "unit"}`, fmt(x.costRate, d)], [`Rate / ${it.unit || "unit"}`, fmt(x.sellRate, d)]]} />
      <div className="subtabs" role="tablist">
        {([["build", "Rate build-up"], ["dims", "Dimensions"], ["more", "Details"]] as const).map(([k, l]) =>
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {tab === "build" && <BuildUp it={it} p={p} c={c} mod={mod} />}
      {tab === "dims" && <Dims it={it} mod={mod} />}
      {tab === "more" && (
        <div className="stack">
          <div className="grid2">
            <Field label="Measurement code"><Cell label="Code" value={it.code} placeholder="e.g. E.4.2.4" onCommit={(v) => mod((i) => (i.code = v))} /></Field>
            <Field label="Item type"><Sel label="Item type" value={it.flag} options={FLAGS} onChange={(v) => mod((i) => (i.flag = v))} /></Field>
            <Field label={it.flag === "pcsum" ? "Sum" : "Manual rate (blank = calculated)"}><Cell num label="Manual rate" value={it.rateOverride} onCommit={(v) => mod((i) => (i.rateOverride = v))} /></Field>
            <Field label="Calculated rate"><input value={fmt(x.autoRate, d)} disabled aria-label="Calculated rate" className="num" /></Field>
            <Field label="Programme activity">
              <Sel label="Programme activity" value={it.activityId} onChange={(v) => mod((i) => (i.activityId = v))}
                options={[["", "— whole contract period —"], ...p.activities.map((a) => [a.id, `${a.code} ${a.name}`] as [string, string])]} />
            </Field>
          </div>
          <div className="note">Rate = (cost by type × type mark-up{p.markup.prelimSpread !== "separate" ? " + preliminaries share" : ""}) × {c.globalFactor.toFixed(4)} global factor. Prelims share: {fmt(x.prelimRate, d)}/{it.unit}.</div>
          <Field label="Notes"><Cell multiline label="Notes" value={it.notes || ""} onCommit={(v) => mod((i) => (i.notes = v))} /></Field>
          <CopyBuild it={it} p={p} mod={mod} />
          <div className="row">
            <button onClick={() => update((x) => {
              const i = x.items.findIndex((q) => q.id === it.id);
              let lv = 1;
              for (let k = i - 1; k >= 0; k--) { const r = x.items[k]; if (r.kind === "heading") { lv = Math.min(4, headingLevel(r) + 1); break; } }
              x.items[i] = newHeading({ id: it.id, ref: it.ref, desc: it.desc, level: lv });
            })} title="Make this row a heading that totals the items below it">Turn into head item</button>
            <button onClick={() => {
              setLibrary((l) => [...l, toLibrary(p, it, it.ref.split(".")[0] || "General")]);
              notify("Saved to the item library");
            }} disabled={!it.build.length}>Save to item library</button>
          </div>
        </div>
      )}
      {tools}
    </div>
  );
}

function CopyBuild({ it, p, mod }: { it: Item; p: Project; mod: (fn: (i: Item, x: Project) => void) => void }) {
  const others = p.items.filter((r): r is Item => r.kind === "item" && r.id !== it.id && r.build.length > 0);
  const [src, setSrc] = useState("");
  if (!others.length) return null;
  return (
    <div className="row">
      <select aria-label="Copy build-up from" value={src} onChange={(e) => setSrc(e.target.value)} style={{ flex: 1 }}>
        <option value="">Copy build-up from…</option>
        {others.map((o) => <option key={o.id} value={o.id}>{o.ref} {o.desc.slice(0, 50)}</option>)}
      </select>
      <button disabled={!src} onClick={() => mod((i, x) => {
        const s = x.items.find((q) => q.id === src) as Item;
        if (s) i.build = s.build.map((b) => ({ ...b, id: uid() }));
      })}>Copy</button>
    </div>
  );
}

function BuildUp({ it, p, c, mod }: { it: Item; p: Project; c: Calc; mod: (fn: (i: Item, x: Project) => void) => void }) {
  const d = p.settings.dec;
  if (it.flag === "pcsum") return <p className="muted">PC and provisional sums are carried at the sum entered under Details; they have no build-up.</p>;
  if (!p.resources.length) return <p className="muted">Add resources on the Resources page first, then price this item from them.</p>;
  const setLine = (lid: string, f: string, v: unknown) => mod((i) => { const b: any = i.build.find((q) => q.id === lid); if (b) b[f] = v; });
  const x = c.items[it.id];
  const groups = new Map<string, typeof p.resources>();
  [...p.resources].sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }))
    .forEach((r) => { const k = (r.section || "").trim() || "Unassigned"; groups.set(k, [...(groups.get(k) || []), r]); });
  const groupNames = [...groups.keys()].sort((a, b) => (a === "Unassigned" ? 1 : b === "Unassigned" ? -1 : a.localeCompare(b)));
  return (
    <>
      <div className="scroll">
        <table>
          <thead><tr><th>Resource</th><th className="num">Use/unit</th><th className="num">Out/hr</th><th className="num">Nr</th><th className="num">Wst%</th><th className="num">Cost</th><th></th></tr></thead>
          <tbody>
            {it.build.map((b) => {
              const r = c.res[b.resId];
              const u = lineUsage(b) * (1 + num(b.waste) / 100);
              return (
                <tr key={b.id}>
                  <td>
                    <select aria-label="Resource" value={b.resId} onChange={(e) => setLine(b.id, "resId", e.target.value)} style={{ width: 112 }}>
                      {groupNames.map((g) => <optgroup key={g} label={g}>{groups.get(g)!.map((o) => <option key={o.id} value={o.id}>{o.code} {o.desc}</option>)}</optgroup>)}
                    </select>
                  </td>
                  <td><Cell num label="Usage per unit" value={num(b.output) > 0 ? +lineUsage(b).toFixed(5) : b.usage} disabled={num(b.output) > 0} onCommit={(v) => setLine(b.id, "usage", v)} width={62} /></td>
                  <td><Cell num label="Output per hour" value={b.output} onCommit={(v) => setLine(b.id, "output", v)} width={48} /></td>
                  <td><Cell num label="Number working" value={b.count} onCommit={(v) => setLine(b.id, "count", v)} width={36} /></td>
                  <td><Cell num label="Waste percent" value={b.waste} onCommit={(v) => setLine(b.id, "waste", v)} width={38} /></td>
                  <td className="num">{fmt(r ? u * r.rate : 0, d)}</td>
                  <td><button className="ghost danger" aria-label="Remove line" onClick={() => mod((i) => { i.build = i.build.filter((q) => q.id !== b.id); })}>×</button></td>
                </tr>
              );
            })}
            {!it.build.length && <tr><td colSpan={7} className="muted">No build-up yet.</td></tr>}
            {RES_TYPES.filter((t) => x.costByType[t]).map((t) => (
              <tr key={t}><td colSpan={5} className="muted">{t}</td><td className="num muted">{fmt(x.costByType[t], d)}</td><td></td></tr>
            ))}
            <tr className="tot"><td colSpan={5}>Net cost rate</td><td className="num">{fmt(x.costRate, d)}</td><td></td></tr>
          </tbody>
        </table>
      </div>
      <div className="row" style={{ marginTop: 8 }}>
        <button onClick={() => mod((i, q) => { i.build.push(newLine(q.resources[0].id)); })}>+ Resource line</button>
      </div>
      <p className="note" style={{ marginTop: 8 }}>Enter usage per item unit (e.g. 0.6 hr/m³), or an output per hour with the number working; usage then becomes Nr ÷ output.</p>
    </>
  );
}

function Dims({ it, mod }: { it: Item; mod: (fn: (i: Item, x: Project) => void) => void }) {
  const setDim = (id: string, f: string, v: unknown) => mod((i) => { const r: any = i.dims.find((q) => q.id === id); if (r) r[f] = v; });
  return (
    <>
      <label className="row" style={{ marginBottom: 8 }}>
        <input type="checkbox" checked={it.qtyMode === "dims"} onChange={(e) => mod((i) => (i.qtyMode = e.target.checked ? "dims" : "manual"))} />
        Use dimension sheet as BOQ quantity
      </label>
      <div className="scroll">
        <table>
          <thead><tr><th>Location</th><th className="num">Times</th><th className="num">L</th><th className="num">W</th><th className="num">D/H</th><th>Ddt</th><th className="num">Qty</th><th></th></tr></thead>
          <tbody>
            {it.dims.map((dd) => (
              <tr key={dd.id} className={dd.ddt ? "ddt" : ""}>
                <td style={{ minWidth: 120 }}><Cell label="Location" value={dd.desc} onCommit={(v) => setDim(dd.id, "desc", v)} /></td>
                {(["times", "l", "w", "h"] as const).map((k) => <td key={k}><Cell num label={k} value={dd[k]} onCommit={(v) => setDim(dd.id, k, v)} width={62} /></td>)}
                <td style={{ textAlign: "center" }}><input type="checkbox" aria-label="Deduction" checked={dd.ddt} onChange={(e) => setDim(dd.id, "ddt", e.target.checked)} style={{ width: "auto" }} /></td>
                <td className="num">{fq(dimQty(dd))}</td>
                <td><button className="ghost danger" aria-label="Remove row" onClick={() => mod((i) => { i.dims = i.dims.filter((q) => q.id !== dd.id); })}>×</button></td>
              </tr>
            ))}
            {!it.dims.length && <tr><td colSpan={8} className="muted">No dimensions yet.</td></tr>}
            <tr className="tot"><td colSpan={6}>Net quantity ({it.unit})</td><td className="num">{fq(it.dims.reduce((a, q) => a + dimQty(q), 0))}</td><td></td></tr>
          </tbody>
        </table>
      </div>
      <div className="row" style={{ marginTop: 8 }}>
        <button onClick={() => mod((i) => { i.dims.push(newDim()); if (i.dims.length === 1) i.qtyMode = "dims"; })}>+ Dimension row</button>
        <a className="btn" href="#takeoff">Measure on a drawing</a>
      </div>
      <p className="note" style={{ marginTop: 8 }}>Blank columns count as 1. Tick Ddt to deduct openings or existing structures.</p>
    </>
  );
}
