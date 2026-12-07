import { useMemo, useState } from "react";
import { toCsv, workbook } from "../io/excel";
import { REPORTS } from "../io/reports";
import { downloadBlob, fmt, fq, Head, safeName, useModel, useNotify } from "../ui/kit";

export default function Reports() {
  const m = useModel();
  const notify = useNotify();
  const [key, setKey] = useState("priced");
  const def = REPORTS.find((r) => r.key === key)!;
  const sh = useMemo(() => def.build(m), [def, m]);
  const d = m.p.settings.dec;
  const base = safeName(m.p.settings.name);
  const groups = [...new Set(REPORTS.map((r) => r.group))];
  return (
    <>
      <Head eyebrow="Reports" title={def.name}>
        <select aria-label="Report" value={key} onChange={(e) => setKey(e.target.value)}>
          {groups.map((g) => <optgroup key={g} label={g}>{REPORTS.filter((r) => r.group === g).map((r) => <option key={r.key} value={r.key}>{r.name}</option>)}</optgroup>)}
        </select>
        <button className="pri" onClick={async () => downloadBlob(`${base}_${safeName(sh.name)}.xlsx`, await workbook([sh], d))}>Export .xlsx</button>
        <button onClick={() => downloadBlob(`${base}_${safeName(sh.name)}.csv`, toCsv(sh), "text/csv")}>Export .csv</button>
        <button onClick={() => window.print()}>Print</button>
        <button onClick={async () => { downloadBlob(`${base}_all_reports.xlsx`, await workbook(REPORTS.map((r) => r.build(m)), d)); notify("Workbook with every report exported"); }}>All reports in one workbook</button>
      </Head>
      <div className="report">
        <p className="muted" style={{ margin: "0 0 8px" }}>{sh.title}</p>
        <div className="scroll tall">
          <table>
            <thead><tr>{sh.columns.map((c, k) => <th key={k} className={sh.numeric?.[k] ? "num" : ""}>{c}</th>)}</tr></thead>
            <tbody>
              {sh.rows.map((row, i) => (
                <tr key={i} className={sh.totalRows?.includes(i) ? "tot" : ""}>
                  {sh.columns.map((_, k) => {
                    const v = row[k];
                    return <td key={k} className={sh.numeric?.[k] ? "num" : ""}>{typeof v === "number" ? (/qty|usage|days|float|%|cpi/i.test(sh.columns[k]) ? fq(v) : sh.numeric?.[k] ? fmt(v, d) : v) : v ?? ""}</td>;
                  })}
                </tr>
              ))}
              {!sh.rows.length && <tr><td colSpan={sh.columns.length} className="muted">Nothing to report yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
