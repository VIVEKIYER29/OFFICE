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
  // display order: Level 2 items sit directly under their Level 1 item, wherever they are stored
  const rows = useMemo(() => {
    const kidsOf = c.kids, parentOf = c.parentOf;
    const byId = new Map(p.items.map((r) => [r.id, r]));
    const ordered: typeof p.items = [];
    for (const r of p.items) {
      if (parentOf[r.id]) continue;
      ordered.push(r);
      for (const k of kidsOf[r.id] || []) ordered.push(byId.get(k)!);
    }
    const hit = (r: (typeof p.items)[number]) => r.kind === "heading" || `${r.ref} ${r.desc} ${r.code}`.toLowerCase().includes(filter);
    return ordered.filter((r) => !filter || hit(r) || (parentOf[r.id] && hit(byId.get(parentOf[r.id])!)));
  }, [p.items, filter, c.kids, c.parentOf]);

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
    if (!h || h.kind !== "heading") return [id, ...(c.kids[id] || [])];
    const lv = headingLevel(h), out = [id];
    for (let k = i + 1; k < p.items.length; k++) { const r = p.items[k]; if (r.kind === "heading" ? headingLevel(r) <= lv : (r.level || 99) <= lv) break; out.push(r.id, ...(c.kids[r.id] || [])); }
    return [...new Set(out)];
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
  const selAmount = p.items.reduce((a, r) => a + (checked.has(r.id) && r.kind === "item" && !c.items[r.id].secondary ? c.items[r.id].amount : 0), 0);
  const checkedItems = p.items.filter((r): r is Item => r.kind === "item" && checked.has(r.id));
  const nL2 = checkedItems.filter((r) => c.parentOf[r.id]).length;
  const linkTargets = p.items.filter((r): r is Item => r.kind === "item" && !c.parentOf[r.id] && r.flag !== "pcsum" && !checked.has(r.id));
  /** Link items to a Level 1 item; they move directly under it. Their own Level 2 items come along (one level only). */
  const linkTo = (primaryId: string, ids: string[]) => {
    update((x) => {
      const prim = x.items.find((r) => r.id === primaryId) as Item;
      if (!prim) return;
      delete prim.parentId;
      const move = new Set(ids.filter((k) => k !== primaryId));
      x.items.forEach((r) => { if (r.kind === "item" && r.parentId && move.has(r.parentId)) move.add(r.id); }); // flatten
      const moving = x.items.filter((r): r is Item => r.kind === "item" && move.has(r.id) && r.flag !== "pcsum");
      moving.forEach((r) => (r.parentId = primaryId));
      const rest = x.items.filter((r) => !moving.includes(r as Item));
      // insert after the Level 1 item and any Level 2 items it already has
      let at = rest.findIndex((r) => r.id === primaryId) + 1;
      while (at < rest.length && rest[at].kind === "item" && (rest[at] as Item).parentId === primaryId) at++;
      rest.splice(at, 0, ...moving);
      x.items = rest;
    });
    setChecked(new Set());
  };
  const makeL1 = () => {
    // the first item ticked becomes Level 1 (a Set keeps the order rows were ticked in)
    const byId = new Map(checkedItems.map((r) => [r.id, r]));
    const prim = [...checked].map((k) => byId.get(k)).find((r): r is Item => !!r && r.flag !== "pcsum");
    if (!prim) return;
    linkTo(prim.id, checkedItems.map((r) => r.id));
    setSel(prim.id);
  };
  const unlinkChecked = () => { update((x) => x.items.forEach((r) => { if (r.kind === "item" && checked.has(r.id)) delete r.parentId; })); setChecked(new Set()); };
  const deleteChecked = () => {
    update((x) => {
      x.items = x.items.filter((r) => !checked.has(r.id));
      const live = new Set(x.items.map((r) => r.id));
      x.items.forEach((r) => { if (r.kind === "item" && r.parentId && !live.has(r.parentId)) delete r.parentId; }); // orphans become ordinary items
    });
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
          {checkedItems.length >= 2 && (
            <button onClick={makeL1} title="The first item you ticked becomes Level 1; the other ticked items become its Level 2 breakdown">
              Make Level 1 / Level 2
            </button>
          )}
          {checkedItems.length > 0 && linkTargets.length > 0 && (
            <select aria-label="Link selected items to a Level 1 item" value="" onChange={(e) => e.target.value && linkTo(e.target.value, checkedItems.map((r) => r.id))} style={{ width: "auto", maxWidth: 260 }}>
              <option value="">Link as Level 2 of…</option>
              {linkTargets.map((r) => <option key={r.id} value={r.id}>{c.kids[r.id] ? "L1 · " : ""}{r.ref} {r.desc.slice(0, 50)}</option>)}
            </select>
          )}
          {nL2 > 0 && <button onClick={unlinkChecked}>Unlink Level 2 ({nL2})</button>}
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
                const l2 = x.secondary, l1 = !!c.kids[r.id];
                return (
                  <tr key={r.id} className={"pick" + (sel === r.id ? " sel" : "") + (l2 ? " l2" : "")} onClick={(e) => pickRow(e, () => setSel(r.id))}>
                    <td className="sel-cell"><input type="checkbox" aria-label={`Select ${r.ref || r.desc}`} checked={checked.has(r.id)} onMouseDown={(e) => (shiftDown.current = e.shiftKey)} onChange={() => { check(r.id, shiftDown.current); shiftDown.current = false; }} /></td>
                    <td><Cell label="Item ref" value={r.ref} onCommit={(v) => edit(r.id, "ref", v)} width={62} /></td>
                    <td style={{ width: "100%", paddingLeft: 6 + Math.max(0, indent[r.id] - 1) * 16 + (l2 ? 26 : 0) }}><Cell label="Description" value={r.desc} onCommit={(v) => edit(r.id, "desc", v)} className="desc" /></td>
                    <td><Cell label="Unit" value={r.unit} onCommit={(v) => edit(r.id, "unit", v)} width={46} /></td>
                    <td style={{ width: 110 }}>
                      {r.flag === "pcsum" ? <div className="num muted">1</div>
                        : r.qtyMode === "dims" ? <div className="num" title="From dimension sheet">{fq(x.qty)}</div>
                        : <Cell num label="Quantity" value={r.qty} onCommit={(v) => edit(r.id, "qty", v)} width={86} />}
                    </td>
                    <td className="num muted">{r.flag === "pcsum" ? "" : fmt(x.costRate, d)}</td>
                    <td className="num">{x.manual && r.flag !== "pcsum" ? <span title="Manual rate" className="warn">✎ </span> : null}{fmt(x.sellRate, d)}</td>
                    <td className={"num" + (l2 ? " muted" : "")} title={l2 ? "Carried in its Level 1 item, not added to the tender sum" : l1 ? "Built up from its Level 2 items" : undefined}>{l2 ? `(${fmt(x.amount, d)})` : fmt(x.amount, d)}</td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      {l1 && <span className="tag d" title="Level 1 item priced from Level 2 items">L1·{c.kids[r.id].length}</span>}{" "}
                      {l2 && <span className="tag" title="Level 2 item">L2</span>}{" "}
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
        <aside className="side"><ItemPanel id={sel} onSelect={setSel} p={p} c={c} linkTo={linkTo} /></aside>
      </div>
    </>
  );
}

function pickRow(e: React.MouseEvent, fn: () => void) {
  if ((e.target as HTMLElement).closest("input,select,button,textarea")) return;
  fn();
}

function ItemPanel({ id, onSelect, p, c, linkTo }: { id: string | null; onSelect: (id: string | null) => void; p: Project; c: Calc; linkTo: (primaryId: string, ids: string[]) => void }) {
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
      <DeleteButton label="Delete" what={it.kind === "heading" ? "section" : c.kids[it.id] ? `item and its ${c.kids[it.id].length} Level 2 items` : "item"}
        onDelete={() => { const gone = new Set([it.id, ...(c.kids[it.id] || [])]); update((x) => { x.items = x.items.filter((q) => !gone.has(q.id)); }); onSelect(null); }} />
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
      {c.parentOf[it.id] && (() => {
        const par = p.items.find((q) => q.id === c.parentOf[it.id]) as Item;
        return (
          <div className="note" style={{ margin: "8px 0", borderLeftColor: "var(--accent)" }}>
            Level 2 of <button className="ghost" style={{ padding: "0 2px", textDecoration: "underline" }} onClick={() => onSelect(par.id)}>{par.ref} {par.desc.slice(0, 50)}</button>.
            Its amount ({fmt(x.amount, d)}) builds up the Level 1 rate and is not added to the tender sum on its own.{" "}
            <button className="ghost" onClick={() => mod((i) => { delete i.parentId; })}>Unlink</button>
          </div>
        );
      })()}
      {tab === "build" && <BuildUp it={it} p={p} c={c} mod={mod} />}
      {tab === "build" && !c.parentOf[it.id] && it.flag !== "pcsum" && <SecondaryPanel it={it} p={p} c={c} onSelect={onSelect} linkTo={linkTo} />}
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
            {!c.kids[it.id] && !c.parentOf[it.id] && <button onClick={() => update((x) => {
              const i = x.items.findIndex((q) => q.id === it.id);
              let lv = 1;
              for (let k = i - 1; k >= 0; k--) { const r = x.items[k]; if (r.kind === "heading") { lv = Math.min(4, headingLevel(r) + 1); break; } }
              x.items[i] = newHeading({ id: it.id, ref: it.ref, desc: it.desc, level: lv });
            })} title="Make this row a heading that totals the items below it">Turn into head item</button>}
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
            {c.kids[it.id] ? (() => {
              const ownRate = it.build.reduce((acc, b) => acc + (c.res[b.resId] ? lineUsage(b) * (1 + num(b.waste) / 100) * c.res[b.resId].rate : 0), 0);
              return <>
                <tr><td colSpan={5} className="muted">Own build-up</td><td className="num muted">{fmt(ownRate, d)}</td><td></td></tr>
                <tr><td colSpan={5} className="muted">Level 2 items (see breakdown below)</td><td className="num muted">{fmt(x.costRate - ownRate, d)}</td><td></td></tr>
              </>;
            })() : RES_TYPES.filter((t) => x.costByType[t]).map((t) => (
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

/** Level 2 (secondary) breakdown of a Level 1 item: its rate = (own build-up + Level 2 total) ÷ its quantity. */
function SecondaryPanel({ it, p, c, onSelect, linkTo }: { it: Item; p: Project; c: Calc; onSelect: (id: string | null) => void; linkTo: (primaryId: string, ids: string[]) => void }) {
  const update = useUpdate();
  const d = p.settings.dec;
  const kids = (c.kids[it.id] || []).map((k) => p.items.find((q) => q.id === k) as Item);
  const x = c.items[it.id];
  const candidates = p.items.filter((r): r is Item => r.kind === "item" && r.id !== it.id && !c.kids[r.id] && c.parentOf[r.id] !== it.id && r.flag !== "pcsum");
  const addNew = () => {
    const n = newItem({ ref: `${it.ref}-${String.fromCharCode(97 + kids.length)}`, desc: "New Level 2 item", unit: it.unit, qty: +x.qty.toFixed(3), parentId: it.id, activityId: "" });
    update((q) => {
      let at = q.items.findIndex((r) => r.id === it.id) + 1;
      while (at < q.items.length && q.items[at].kind === "item" && (q.items[at] as Item).parentId === it.id) at++;
      q.items.splice(at, 0, n);
    });
    onSelect(n.id);
  };
  return (
    <div style={{ marginTop: 16 }}>
      <div className="row" style={{ justifyContent: "space-between", marginBottom: 6 }}>
        <h3>Level 2 breakdown</h3>
        {kids.length > 0 && <span className="tag d">Level 1 item</span>}
      </div>
      {kids.length ? (
        <div className="scroll">
          <table>
            <thead><tr><th>Ref</th><th>Level 2 item</th><th className="num">Qty</th><th className="num">Amount</th><th className="num">Per {it.unit || "unit"}</th><th></th></tr></thead>
            <tbody>
              {kids.map((k) => {
                const kx = c.items[k.id];
                return (
                  <tr key={k.id} className="pick" onClick={(e) => { if (!(e.target as HTMLElement).closest("button")) onSelect(k.id); }}>
                    <td>{k.ref}</td><td>{k.desc}</td><td className="num">{fq(kx.qty)} {k.unit}</td>
                    <td className="num">{fmt(kx.amount, d)}</td><td className="num">{fmt(x.qty ? kx.amount / x.qty : 0, d)}</td>
                    <td><button className="ghost" title="Unlink: make it an ordinary BOQ item" onClick={() => update((q) => { const r = q.items.find((z) => z.id === k.id) as Item; delete r.parentId; })}>Unlink</button></td>
                  </tr>
                );
              })}
              <tr className="tot"><td colSpan={3}>Level 2 total</td><td className="num">{fmt(x.subAmount, d)}</td><td className="num">{fmt(x.qty ? x.subAmount / x.qty : 0, d)}</td><td></td></tr>
              {x.qty * x.autoRate - x.subAmount > 0.0005 && <tr><td colSpan={3} className="muted">Own build-up (above)</td><td className="num muted">{fmt(x.qty * x.autoRate - x.subAmount, d)}</td><td className="num muted">{fmt(x.autoRate - (x.qty ? x.subAmount / x.qty : 0), d)}</td><td></td></tr>}
              <tr className="tot"><td colSpan={3}>Level 1 rate {x.manual ? "(manual)" : ""}</td><td className="num">{fmt(x.amount, d)}</td><td className="num">{fmt(x.sellRate, d)}</td><td></td></tr>
            </tbody>
          </table>
        </div>
      ) : <p className="muted" style={{ margin: "0 0 6px" }}>Break this item down into Level 2 items, each with its own quantity and build-up. Their total becomes this item's rate (total ÷ {fq(x.qty)} {it.unit}), and only this item counts in the tender.</p>}
      {x.qty === 0 && kids.length > 0 && <p className="note ddt">This item's quantity is 0, so its rate can't be worked out from the Level 2 total.</p>}
      <div className="row" style={{ marginTop: 8 }}>
        <button onClick={addNew}>+ Level 2 item</button>
        {candidates.length > 0 && (
          <select aria-label="Link an existing BOQ item as Level 2" value="" onChange={(e) => e.target.value && linkTo(it.id, [e.target.value])} style={{ width: "auto", maxWidth: 230 }}>
            <option value="">Link existing item…</option>
            {candidates.map((r) => <option key={r.id} value={r.id}>{r.ref} {r.desc.slice(0, 45)}</option>)}
          </select>
        )}
        {kids.length > 0 && <button className="ghost" onClick={() => update((q) => q.items.forEach((r) => { if (r.kind === "item" && r.parentId === it.id) delete r.parentId; }))}>Unlink all</button>}
      </div>
    </div>
  );
}
