import { strToU8, zipSync } from 'fflate';

/**
 * Minimal .xlsx writer (one sheet, typed cells, bold header, frozen header row, column widths,
 * date cells formatted dd-mmm-yy). No external services; runs in the browser.
 */
export type Cell = string | number | Date | null | undefined;

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
const colName = (i: number) => {
  let s = '';
  for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
  return s;
};
const excelSerial = (d: Date) => d.getTime() / 86400000 + 25569; // dates are naive UTC wall-clock

export function buildXlsx(sheetName: string, header: string[], rows: Cell[][], widths: number[], boldRows: Set<number> = new Set()): Uint8Array {
  const strings: string[] = [];
  const sIdx = new Map<string, number>();
  const si = (s: string) => {
    let k = sIdx.get(s);
    if (k === undefined) {
      k = strings.length;
      strings.push(s);
      sIdx.set(s, k);
    }
    return k;
  };
  // styles: 0 normal, 1 bold header, 2 date, 3 number 0.00, 4 bold text (group rows), 5 bold date, 6 bold number
  const cell = (v: Cell, r: number, c: number, bold: boolean) => {
    const ref = `${colName(c)}${r + 1}`;
    if (v === null || v === undefined || v === '') return bold ? `<c r="${ref}" s="4"/>` : '';
    if (v instanceof Date) return `<c r="${ref}" s="${bold ? 5 : 2}"><v>${excelSerial(v)}</v></c>`;
    if (typeof v === 'number') return isFinite(v) ? `<c r="${ref}" s="${bold ? 6 : 3}"><v>${v}</v></c>` : '';
    return `<c r="${ref}" t="s" s="${bold ? 4 : 0}"><v>${si(String(v))}</v></c>`;
  };
  const sheetRows: string[] = [];
  sheetRows.push(`<row r="1">${header.map((h, c) => `<c r="${colName(c)}1" t="s" s="1"><v>${si(h)}</v></c>`).join('')}</row>`);
  rows.forEach((row, i) => {
    const r = i + 1;
    sheetRows.push(`<row r="${r + 1}">${row.map((v, c) => cell(v, r, c, boldRows.has(i))).join('')}</row>`);
  });
  const cols = widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.max(6, Math.min(80, w / 7))}" customWidth="1"/>`).join('');
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<cols>${cols}</cols><sheetData>${sheetRows.join('')}</sheetData>
<autoFilter ref="A1:${colName(Math.max(0, header.length - 1))}${rows.length + 1}"/></worksheet>`;
  const sst = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${strings.length}" uniqueCount="${strings.length}">${strings.map((s) => `<si><t xml:space="preserve">${esc(s)}</t></si>`).join('')}</sst>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="dd\\-mmm\\-yy"/></numFmts>
<fonts count="2"><font><sz val="10"/><name val="Arial"/></font><font><b/><sz val="10"/><name val="Arial"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE9E4D2"/></patternFill></fill></fills>
<borders count="1"><border/></borders>
<cellStyleXfs count="1"><xf/></cellStyleXfs>
<cellXfs count="7">
<xf fontId="0"/>
<xf fontId="1" fillId="2" applyFont="1" applyFill="1"/>
<xf fontId="0" numFmtId="164" applyNumberFormat="1"/>
<xf fontId="0" numFmtId="4" applyNumberFormat="1"/>
<xf fontId="1" fillId="2" applyFont="1" applyFill="1"/>
<xf fontId="1" fillId="2" numFmtId="164" applyFont="1" applyFill="1" applyNumberFormat="1"/>
<xf fontId="1" fillId="2" numFmtId="4" applyFont="1" applyFill="1" applyNumberFormat="1"/>
</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  const name = esc(sheetName.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Sheet1');
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`),
    '_rels/.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    'xl/workbook.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'${name}'!$A$1:$${colName(Math.max(0, header.length - 1))}$${rows.length + 1}</definedName></definedNames></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    'xl/worksheets/sheet1.xml': strToU8(sheet),
    'xl/sharedStrings.xml': strToU8(sst),
    'xl/styles.xml': strToU8(styles),
  };
  return zipSync(files, { level: 6 });
}

export function downloadBytes(name: string, bytes: Uint8Array, type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes as unknown as BlobPart], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
