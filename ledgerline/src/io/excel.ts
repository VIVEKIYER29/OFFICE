import { ICV_LABEL } from "../engine/icv";
import type { IcvCat } from "../engine/types";
import type ExcelJS from "exceljs";
/** Read an ICV origin from text such as "Omani", "SME (MIO)", "Non-SME Import", "foreign". */
export function icvFromText(t: string): IcvCat {
  const v = t.toLowerCase().replace(/[^a-z]/g, "");
  if (!v) return "";
  if (v.startsWith("omani")) return "omani";
  if (v.startsWith("expat") || v === "foreign national") return "expat";
  if (v.includes("notcounted") || v.includes("excluded") || v.includes("insurance") || v.includes("bond") || v.includes("finance")) return "excluded";
  if (v.startsWith("nonsme") && v.includes("import")) return "nonsme_import";
  if (v.startsWith("nonsme")) return "nonsme_mio";
  if (v.startsWith("sme")) return "sme_mio";
  if (v.startsWith("foreign") || v.startsWith("import")) return "foreign";
  const hit = Object.entries(ICV_LABEL).find(([, l]) => l.toLowerCase().replace(/[^a-z]/g, "") === v);
  return (hit?.[0] as IcvCat) || "";
}
const loadExcel = async () => (await import("exceljs")).default;
import { num } from "../engine/calc";
import { newHeading, newItem, newResource, uid } from "../engine/factory";
import { RES_TYPES, type BoqRow, type CostEntry, type Item, type Project, type Resource, type ResType } from "../engine/types";

export type Grid = (string | number)[][];

function parseCsv(text: string): Grid {
  const rows: Grid = [];
  let row: (string | number)[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') q = false;
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === "," || ch === "\t" || ch === ";") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

function cellValue(v: ExcelJS.CellValue): string | number {
  if (v == null) return "";
  if (typeof v === "number" || typeof v === "string") return v;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  const o = v as any;
  if ("result" in o) return cellValue(o.result);
  if ("richText" in o) return o.richText.map((r: any) => r.text).join("");
  if ("text" in o) return String(o.text);
  return "";
}

/** Read the first worksheet of an .xlsx, or a .csv / .txt file, as a grid. */
/** Read every worksheet of an .xlsx (or a single .csv / .txt) as grids. */
export async function readSheets(file: File): Promise<{ name: string; grid: Grid }[]> {
  if (/\.(csv|txt|tsv)$/i.test(file.name)) return [{ name: file.name, grid: parseCsv(await file.text()) }];
  const X = await loadExcel();
  const wb = new X.Workbook();
  await wb.xlsx.load(await file.arrayBuffer());
  return wb.worksheets.filter((ws) => ws.actualRowCount > 0).map((ws) => {
    const out: Grid = [];
    ws.eachRow({ includeEmpty: true }, (r, n) => {
      const vals: (string | number)[] = [];
      for (let c = 1; c <= ws.columnCount; c++) vals.push(cellValue(r.getCell(c).value));
      out[n - 1] = vals;
    });
    for (let i = 0; i < out.length; i++) if (!out[i]) out[i] = [];
    return { name: ws.name, grid: out };
  });
}

/** Read the first worksheet with data. */
export async function readGrid(file: File): Promise<Grid> {
  return (await readSheets(file))[0]?.grid || [];
}

const s = (v: unknown) => String(v ?? "").trim();
function findHeader(g: Grid, must: RegExp) {
  for (let i = 0; i < Math.min(g.length, 40); i++) if ((g[i] || []).some((v) => must.test(s(v)))) return i;
  return -1;
}
function col(h: string[], ...res: RegExp[]) {
  for (const re of res) { const i = h.findIndex((v) => re.test(v)); if (i >= 0) return i; }
  return -1;
}

/** BOQ rows from a client bill: needs a Description column; Item/Ref, Unit, Qty, Rate optional. Rows with no unit and no qty become section headings. */
export function boqFromGrid(g: Grid): { rows: BoqRow[]; error?: string } {
  const hi = findHeader(g, /desc/i);
  if (hi < 0) return { rows: [], error: "No header row with a Description column was found in the first 40 rows." };
  const h = g[hi].map((v) => s(v).toLowerCase());
  const ci = col(h, /^(item|ref|no\.?|s\.?\s?no|bill|code)/), cd = col(h, /desc/), cu = col(h, /^(unit|uom)/), cq = col(h, /qty|quant/), cr = col(h, /rate/), cc = col(h, /cesmm|class|measurement code/);
  const rows: BoqRow[] = [];
  for (const r of g.slice(hi + 1)) {
    const desc = s(r[cd]), ref = ci >= 0 ? s(r[ci]) : "";
    if (!desc && !ref) continue;
    if (/^(total|sub-?total|carried (forward|to)|brought forward)/i.test(desc)) continue;
    const unit = cu >= 0 ? s(r[cu]) : "", q = cq >= 0 ? s(r[cq]) : "";
    if (!unit && !q) { rows.push(newHeading({ ref, desc: desc || ref })); continue; }
    rows.push(newItem({ ref, desc, unit, qty: num(q), code: cc >= 0 ? s(r[cc]) : "", rateOverride: cr >= 0 && s(r[cr]) !== "" ? num(r[cr] as any) : "" }));
  }
  return { rows };
}

const typeOf = (v: string): ResType => (RES_TYPES.find((t) => t.toLowerCase().startsWith(v.toLowerCase().slice(0, 3))) || "Material") as ResType;

export function resourcesFromGrid(g: Grid): { rows: (Resource & { gang?: boolean; hasSection?: boolean })[]; error?: string } {
  const hi = findHeader(g, /desc/i);
  if (hi < 0) return { rows: [], error: "No header row with a Description column was found." };
  const h = g[hi].map((v) => s(v).toLowerCase());
  const cc = col(h, /^code$/, /code/), cd = col(h, /desc/), ct = col(h, /^type$/, /type|categ/), cu = col(h, /^unit$/, /unit|uom/),
    cr = col(h, /^rate$/, /^(unit )?(rate|price|cost)/, /rate|price|cost/), cy = col(h, /curr/), cn = col(h, /note|remark|source/),
    cs = col(h, /^section$/, /section|work ?package|discipline|cost ?cent|group/), ci = col(h, /^icv/, /origin|nationality|icv/);
  const rows = g.slice(hi + 1).filter((r) => s(r[cd])).map((r) => {
    const rate = cr >= 0 ? s(r[cr]) : "";
    return Object.assign(newResource({
      code: cc >= 0 ? s(r[cc]) : "", desc: s(r[cd]), type: ct >= 0 && s(r[ct]) ? typeOf(s(r[ct])) : "Material",
      unit: cu >= 0 ? s(r[cu]) || "nr" : "nr", rate: num(rate), currency: cy >= 0 ? s(r[cy]).toUpperCase() : "",
      notes: cn >= 0 ? s(r[cn]) : undefined, section: cs >= 0 ? s(r[cs]) : "", icv: ci >= 0 ? icvFromText(s(r[ci])) : undefined
    }), { gang: /gang|composite/i.test(rate), hasSection: cs >= 0 });
  });
  return { rows };
}

/** Gang / composite components: Gang code, Component code, Qty. */
export function componentsFromGrid(g: Grid): { gang: string; comp: string; qty: number }[] {
  const hi = findHeader(g, /component/i);
  if (hi < 0) return [];
  const h = g[hi].map((v) => s(v).toLowerCase());
  const cg = col(h, /gang|composite|parent/), cc = col(h, /component/), cq = col(h, /qty|quant/);
  if (cg < 0 || cc < 0) return [];
  return g.slice(hi + 1).filter((r) => s(r[cg]) && s(r[cc])).map((r) => ({ gang: s(r[cg]), comp: s(r[cc]), qty: cq >= 0 ? num(r[cq] as any) : 1 }));
}

/** Merge an imported resource list into a project by code: existing codes are updated, new ones added. Mutates p. */
export function mergeResources(p: Project, sheets: { name: string; grid: Grid }[]) {
  const main = sheets.find((x) => !/component/i.test(x.name) && findHeader(x.grid, /desc/i) >= 0);
  if (!main) return { error: "No sheet with a Description column was found." };
  const r = resourcesFromGrid(main.grid);
  if (r.error) return { error: r.error };
  let added = 0, updated = 0, comps = 0;
  const missing = new Set<string>();
  for (const n of r.rows) {
    const { gang, hasSection, ...res } = n;
    const ex = res.code ? p.resources.find((q) => q.code.toLowerCase() === res.code.toLowerCase()) : undefined;
    if (ex) {
      ex.desc = res.desc; ex.unit = res.unit; ex.type = res.type;
      if (!gang && !ex.components.length) { ex.rate = res.rate; ex.currency = res.currency; }
      if (res.notes) ex.notes = res.notes;
      if (hasSection && res.section) ex.section = res.section;
      if (res.icv !== undefined && res.icv !== "") ex.icv = res.icv;
      updated++;
    } else { p.resources.push(res); added++; }
  }
  const compSheet = sheets.find((x) => /component|gang/i.test(x.name));
  if (compSheet) {
    const byCode = (c: string) => p.resources.find((q) => q.code.toLowerCase() === c.toLowerCase());
    const grouped: Record<string, { comp: string; qty: number }[]> = {};
    for (const c of componentsFromGrid(compSheet.grid)) (grouped[c.gang] ||= []).push(c);
    for (const [g, list] of Object.entries(grouped)) {
      const gang = byCode(g);
      if (!gang) { missing.add(g); continue; }
      const next = list.map((c) => ({ comp: byCode(c.comp), qty: c.qty })).filter((c) => c.comp && c.comp.id !== gang.id);
      list.forEach((c) => { if (!byCode(c.comp)) missing.add(c.comp); });
      gang.components = next.map((c) => ({ resId: c.comp!.id, qty: c.qty }));
      comps += next.length;
    }
  }
  return { added, updated, comps, missing: [...missing] };
}

/** Resource list (and gang components) as sheets for export. */
export function resourceSheets(p: Project, base: Record<string, { rate: number }>): Sheet[] {
  const byId = Object.fromEntries(p.resources.map((r) => [r.id, r]));
  const sorted = [...p.resources].sort((a, b) => (a.section || "~").localeCompare(b.section || "~") || a.code.localeCompare(b.code, undefined, { numeric: true }));
  return [
    {
      name: "Resources",
      columns: ["Section", "Code", "Description", "Type", "ICV origin", "Unit", "Rate", "Currency", `Rate (${p.settings.currency})`, "Notes"],
      rows: sorted.map((r) => [r.section || "", r.code, r.desc, r.type, r.components.length ? "from components" : ICV_LABEL[r.icv || ""], r.unit, r.components.length ? "gang" : num(r.rate), r.components.length ? "" : r.currency || p.settings.currency, base[r.id]?.rate ?? 0, r.notes || ""]),
      numeric: [false, false, false, false, false, false, true, false, true, false]
    },
    {
      name: "Gang components",
      columns: ["Gang code", "Gang description", "Component code", "Component description", "Qty"],
      rows: sorted.flatMap((r) => r.components.map((c) => [r.code, r.desc, byId[c.resId]?.code || "", byId[c.resId]?.desc || "", num(c.qty)])),
      numeric: [false, false, false, false, true]
    }
  ];
}

export function costsFromGrid(g: Grid, p: Project): { rows: CostEntry[]; error?: string } {
  const hi = findHeader(g, /amount|value|cost/i);
  if (hi < 0) return { rows: [], error: "No header row with an Amount column was found." };
  const h = g[hi].map((v) => s(v).toLowerCase());
  const cdate = col(h, /date/), cref = col(h, /^(ref|invoice|doc|voucher)/), cdesc = col(h, /desc|narr/), citem = col(h, /item|boq/), ctype = col(h, /type|categ|element/), camt = col(h, /amount|value|cost/);
  const byRef: Record<string, string> = {};
  p.items.forEach((i) => { if (i.kind === "item" && i.ref) byRef[i.ref.toLowerCase()] = i.id; });
  const rows = g.slice(hi + 1).filter((r) => s(r[camt]) !== "").map((r) => ({
    id: uid(), date: cdate >= 0 ? s(r[cdate]).slice(0, 10) : new Date().toISOString().slice(0, 10), ref: cref >= 0 ? s(r[cref]) : "",
    desc: cdesc >= 0 ? s(r[cdesc]) : "", itemId: citem >= 0 ? byRef[s(r[citem]).toLowerCase()] || "" : "",
    type: ctype >= 0 && s(r[ctype]) ? typeOf(s(r[ctype])) : ("Other" as ResType), amount: num(r[camt] as any)
  }));
  return { rows };
}

export interface Sheet { name: string; title?: string; columns: string[]; rows: (string | number | null)[][]; numeric?: boolean[]; totalRows?: number[] }

/** Build a formatted .xlsx workbook. */
export async function workbook(sheets: Sheet[], dec: number): Promise<Blob> {
  const X = await loadExcel();
  const wb = new X.Workbook();
  wb.creator = "Ledgerline";
  const fmtNum = dec === 0 ? "#,##0" : "#,##0." + "0".repeat(dec);
  for (const sh of sheets) {
    const ws = wb.addWorksheet(sh.name.slice(0, 31).replace(/[\\/?*[\]:]/g, " "));
    let r = 1;
    if (sh.title) { ws.getCell(r, 1).value = sh.title; ws.getCell(r, 1).font = { bold: true, size: 13 }; r += 2; }
    const hr = ws.getRow(r);
    sh.columns.forEach((cname, k) => {
      const cell = hr.getCell(k + 1);
      cell.value = cname; cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E5A85" } };
    });
    ws.views = [{ state: "frozen", ySplit: r }];
    sh.rows.forEach((row, i) => {
      const rr = ws.getRow(r + 1 + i);
      row.forEach((v, k) => {
        const cell = rr.getCell(k + 1);
        cell.value = v as any;
        if (typeof v === "number" && sh.numeric?.[k]) cell.numFmt = fmtNum;
      });
      if (sh.totalRows?.includes(i)) rr.font = { bold: true };
    });
    sh.columns.forEach((cname, k) => {
      const w = Math.max(cname.length, ...sh.rows.slice(0, 300).map((x) => String(x[k] ?? "").length));
      ws.getColumn(k + 1).width = Math.min(60, Math.max(8, w + 2));
    });
  }
  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

export const toCsv = (sh: Sheet) =>
  [sh.columns, ...sh.rows].map((r) => r.map((v) => { const t = String(v ?? ""); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; }).join(",")).join("\n");

export type { Item };
