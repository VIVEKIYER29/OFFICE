import { useState } from "react";
import { normalize, uid } from "../engine/factory";
import { boqFromGrid, costsFromGrid, readGrid, resourcesFromGrid, workbook } from "../io/excel";
import { REPORTS } from "../io/reports";
import { useStore } from "../store";
import { downloadBlob, Head, safeName, useModel, useNotify, useUpdate } from "../ui/kit";

export default function ImportExport() {
  const m = useModel();
  const { p } = m;
  const update = useUpdate();
  const notify = useNotify();
  const create = useStore((s) => s.create);
  const library = useStore((s) => s.library);
  const setLibrary = useStore((s) => s.setLibrary);
  const [replace, setReplace] = useState(false);
  const [busy, setBusy] = useState("");

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    try { await fn(); } catch (e) { notify(`That file couldn't be read (${(e as Error).message || "unknown error"}).`); }
    setBusy("");
  };
  const onBoq = (f: File) => run("boq", async () => {
    const r = boqFromGrid(await readGrid(f));
    if (r.error) return notify(r.error);
    if (!r.rows.length) return notify("No BOQ rows were found under the header.");
    update((x) => { x.items = replace ? r.rows : [...x.items, ...r.rows]; });
    notify(`Imported ${r.rows.filter((i) => i.kind === "item").length} items and ${r.rows.filter((i) => i.kind === "heading").length} sections`);
    location.hash = "boq";
  });
  const onRes = (f: File) => run("res", async () => {
    const r = resourcesFromGrid(await readGrid(f));
    if (r.error) return notify(r.error);
    let added = 0, updated = 0;
    update((x) => {
      for (const n of r.rows) {
        const ex = n.code ? x.resources.find((q) => q.code === n.code) : undefined;
        if (ex) { ex.rate = n.rate; ex.desc = n.desc; ex.unit = n.unit; ex.type = n.type; if (n.currency) ex.currency = n.currency; updated++; }
        else { x.resources.push(n); added++; }
      }
    });
    notify(`Resources: ${added} added, ${updated} updated by code`);
  });
  const onCosts = (f: File) => run("cost", async () => {
    const r = costsFromGrid(await readGrid(f), p);
    if (r.error) return notify(r.error);
    update((x) => { x.costs.push(...r.rows); });
    notify(`Imported ${r.rows.length} cost entries (${r.rows.filter((c) => c.itemId).length} matched to BOQ items)`);
  });
  const onBackup = (f: File) => run("json", async () => {
    const data = JSON.parse(await f.text());
    if (data.library && Array.isArray(data.library)) {
      setLibrary((l) => [...l, ...data.library]);
      if (!data.project) return notify(`Added ${data.library.length} items to the library`);
    }
    const proj = data.project || data;
    if (!proj.items || !proj.resources) return notify("That file isn't a Ledgerline backup.");
    const q = normalize(proj);
    q.id = uid(); q.updated = Date.now();
    await create(q);
    notify("Backup restored as a new estimate");
  });
  const file = (id: string, accept: string, on: (f: File) => void) => (
    <input id={id} type="file" accept={accept} disabled={!!busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) on(f); e.target.value = ""; }} />
  );
  return (
    <>
      <Head eyebrow="Data exchange" title="Import & export" />
      <div className="cards">
        <div className="card">
          <h3>Import a client BOQ</h3>
          <p className="muted">Excel (.xlsx) or CSV. Ledgerline finds the header row and reads Item, Description, Unit and Qty, plus Rate and a CESMM / code column if present. Rows without a unit or quantity become section headings.</p>
          {file("imp-boq", ".xlsx,.csv,.txt", onBoq)}
          <label className="row"><input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} /> Replace the current BOQ instead of adding to it</label>
        </div>
        <div className="card">
          <h3>Import a resource rate list</h3>
          <p className="muted">Columns: Code, Description, Type (Labour / Plant / Material / Subcontract / Other), Unit, Rate, Currency. Matching codes update the existing rate.</p>
          {file("imp-res", ".xlsx,.csv,.txt", onRes)}
        </div>
        <div className="card">
          <h3>Import actual costs</h3>
          <p className="muted">From your accounts or SAP export. Columns: Date, Ref, Description, Item (BOQ ref), Type, Amount. Item refs are matched to BOQ items; others go to general costs.</p>
          {file("imp-cost", ".xlsx,.csv,.txt", onCosts)}
        </div>
        <div className="card">
          <h3>Excel workbook</h3>
          <p className="muted">Every report — priced BOQ, rate analysis, resources, programme, cash flow, certificates, cost report, registers — as sheets in one file.</p>
          <div><button className="pri" onClick={async () => downloadBlob(`${safeName(p.settings.name)}_workbook.xlsx`, await workbook(REPORTS.map((r) => r.build(m)), p.settings.dec))}>Export workbook</button></div>
        </div>
        <div className="card">
          <h3>Backup & restore</h3>
          <p className="muted">The whole estimate (and optionally your item library) in one file. Use it to move work between computers or share an estimate with a colleague.</p>
          <div className="row">
            <button onClick={() => downloadBlob(`${safeName(p.settings.name)}.ledgerline.json`, JSON.stringify({ app: "ledgerline", version: 1, project: p }, null, 1), "application/json")}>Save estimate backup</button>
            <button onClick={() => downloadBlob(`ledgerline_library.json`, JSON.stringify({ app: "ledgerline", version: 1, library }, null, 1), "application/json")} disabled={!library.length}>Save library</button>
          </div>
          <label className="f">Restore an estimate or library{file("imp-json", ".json", onBackup)}</label>
        </div>
      </div>
      {busy && <p className="muted" style={{ marginTop: 12 }}>Reading file…</p>}
    </>
  );
}
