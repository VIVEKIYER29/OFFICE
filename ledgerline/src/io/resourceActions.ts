import { calc } from "../engine/calc";
import type { Project } from "../engine/types";
import { downloadBlob, safeName } from "../ui/kit";
import { mergeResources, readSheets, resourceSheets, toCsv, workbook } from "./excel";

type Update = (fn: (p: Project) => void) => void;

/** Import a resource rate list (.xlsx with optional "Gang components" sheet, or .csv) into the open estimate. */
export async function importResources(file: File, p: Project, update: Update, notify: (m: string) => void) {
  let sheets;
  try { sheets = await readSheets(file); } catch (e) { notify(`That file couldn't be read (${(e as Error).message || "unknown error"}).`); return; }
  // dry run first so errors are reported without touching the estimate
  const trial = mergeResources(structuredClone(p), sheets);
  if ("error" in trial && trial.error) { notify(trial.error); return; }
  let res: ReturnType<typeof mergeResources> = {} as any;
  update((x) => { res = mergeResources(x, sheets); });
  const r = res as { added: number; updated: number; comps: number; missing: string[] };
  notify(`Resources: ${r.added} added, ${r.updated} updated by code` + (r.comps ? `, ${r.comps} gang components` : "") +
    (r.missing.length ? `. Not found: ${r.missing.slice(0, 5).join(", ")}${r.missing.length > 5 ? "…" : ""}` : ""));
}

export async function exportResources(p: Project, kind: "xlsx" | "csv") {
  const sheets = resourceSheets(p, calc(p).res);
  const base = `${safeName(p.settings.name)}_resources`;
  if (kind === "csv") downloadBlob(`${base}.csv`, toCsv(sheets[0]), "text/csv");
  else downloadBlob(`${base}.xlsx`, await workbook(sheets[1].rows.length ? sheets : [sheets[0]], p.settings.dec));
}
