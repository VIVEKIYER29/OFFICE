# Ledgerline

Estimating, quantity take-off, planning and project control for civil, marine and EPC contractors. It runs in the browser, works offline once loaded, and keeps every estimate on your own computer.

It covers the whole job, from tender to final account:

| Stage | Module | What it does |
|---|---|---|
| Estimate | **BOQ & pricing** | Sections, head items and sub-heads (up to 4 levels) that carry the rolled-up total of their sub-items; measurement codes (CESMM4 etc.), measured / provisional / PC sum / daywork items, filter, renumber, duplicate, reorder; tick boxes with select-all and shift-click ranges to delete or re-level many rows at once. |
| | **Level 1 / Level 2 BOQ** | Turn a client (Level 1) item into the total of a secondary (Level 2) breakdown: tick the items and *Make Level 1 / Level 2*, link items to an existing Level 1 item, or add Level 2 items from the worksheet. Level 2 items have their own quantities, build-ups, dimensions and take-off; their total ÷ the Level 1 quantity (plus any own build-up) sets the Level 1 rate. Only Level 1 items appear in the tender sum, the priced BOQ and valuations; a Level 1 / Level 2 report shows the breakdown. |
| | **Item worksheet** | Rate build-up from resources: usage per unit *or* output per hour × gang size, waste %, cost split by type, manual rate override, copy build-up from another item. |
| | **Dimension sheets** | Times × L × W × D rows with deductions; can drive the BOQ quantity. |
| | **Take-off** | **CAD drawings (DXF)** from AutoCAD or any CAD program, measured in real drawing units with no calibration: pick a line or outline to take its length, perimeter or area, or trace with snapping to ends and corners; layer on/off; blocks, arcs, polyline bulges, circles, ellipses and splines. Also PDF sheets and images with per-sheet calibration. Length / area / count measures go to an item's dimension sheet. DWG files: save as DXF first (Save As → DXF, or DXFOUT). |
| | **Resources** | Labour, plant, material, subcontract, other; grouped into sections (Project management, Dredging, Breakwater … — your own names) with section subtotals, filter, rename and rate adjustment by section; foreign-currency rates; composite resources (gangs, crews, mixes) built from other resources; total quantity and cost per resource; bulk % rate adjustment; tick boxes (select all, shift-click ranges, whole sections) to delete, move to a section or change type in bulk — deleting resources in use can also remove them from build-ups; import and export to Excel / CSV (a *Gang components* sheet carries gang make-ups; matching codes are updated on import). |
| | **ICV** | Each resource (and preliminary) has an In-Country Value origin — manpower: Omani / Expat; materials & services: SME (MIO), Non-SME (MIO & Local), Non-SME Import, Foreign. Finance charges, insurance and bonds are never counted as services. The *ICV summary* tab on Resources gives Omanisation % (cost and hours), local share of materials & services, unclassified cost and a by-resource list (gangs split into their parts), with Excel export; ICV origin is in resource import / export and bulk-settable. |
| | **Quotations** | Enquiries with several suppliers, discounts, currencies, gaps plugged at the highest price, ranking, and accepted prices written to resources. |
| | **Preliminaries** | Fixed, time-related and value-related items, priced directly or from resources. |
| | **Adjudication** | Mark-ups by resource type plus overheads, risk and profit; preliminaries as a separate bill or spread into rates; rate rounding; solve profit for a target tender sum; items-by-value review with margin per item. |
| | **Revisions** | Save estimate revisions, compare item by item, restore. |
| Plan | **Programme** | Activities with FS / SS / FF / SF links and lags, critical path and float, Gantt bars, "not before" dates, BOQ items linked to activities, resource histograms. **Import schedules from Primavera P6 or Keystone Scheduler (XER), P6 XML or MS Project XML**: choose the project, replace or update the programme (matching activity codes keep their BOQ links), keep the schedule's dates, WBS grouping, LOE skipped. |
| | **Cash flow** | Monthly and cumulative value and cost (S-curve), payment delays, retention and advance recovery, funding requirement. |
| Control | **Valuations** | Cumulative quantities per IPC, approved variations by % complete, materials on site, price adjustment, retention with limit, advance recovery, VAT, amount due, SPI against the programme. |
| | **Variations** | Register with status, value, our cost, margin, EoT days; lines can use BOQ rates. |
| | **Subcontracts** | Packages of BOQ items at subcontract rates, margin against main-contract rates, subcontract valuations with retention. |
| | **Cost control** | Cost ledger, budget vs actual by item and type, earned value (EV, AC, PV, CPI, SPI), estimate to complete (calculated or manual), forecast final cost and margin. |
| | **Price adjustment** | Indexation formula Pn = a + Σ wᵢ·Iᵢ/I₀ᵢ, applied period by period to certificates. |
| Data | **Item library** | Priced items with their build-ups, shared across estimates. |
| | **Reports** | Priced and unpriced BOQ, tender summary, rate analysis, resource requirement by section, programme, cash flow, IPCs, measurement, cost report, cost by type, variation and subcontract registers — on screen, print, .xlsx or .csv. |
| | **Import / export** | Import client BOQs (with a preview to choose head items and their levels — suggested from blank quantities and item numbering such as 3 / 3.1 / 3.1.1), resource rate lists and actual costs (SAP / accounts exports) from Excel or CSV; export a full workbook; backup and restore estimates and the library. |

Undo / redo (Ctrl+Z / Ctrl+Y) covers every change. A sample marine estimate with **illustrative** rates loads on first run.

## Use it

**In the browser (GitHub Pages).** Once Pages is switched on for this repository (Settings → Pages → Source: *GitHub Actions*), every push to `main` that touches `ledgerline/` tests, builds and publishes the app at `https://<user>.github.io/<repo>/`.

**As one offline file.** `npm run build:single` makes `dist-single/Ledgerline.html` — a single file that opens by double-click in Chrome or Edge, with no installation or internet needed.

**On your computer (development).**

```bash
cd ledgerline
npm install
npm run dev        # http://localhost:5173
npm test           # calculation engine tests
npm run build      # static site in dist/ — open with any web server
```

## Where data lives

Estimates, drawings and the item library are stored in the browser's IndexedDB on the computer you use; nothing is sent to a server. Use **Import / export → Save estimate backup** to move an estimate to another computer, share it, or keep a copy. Clearing the browser's site data deletes stored estimates.

## How the numbers work

- **Item cost rate** = Σ (usage × (1 + waste %) × resource rate). With an output, usage = number working ÷ output per hour.
- **Composite resource rate** = Σ component qty × component rate (loops are flagged).
- **Sell rate** = (Σ cost by type × (1 + type mark-up) + preliminaries share) × (1 + overheads + risk + profit), rounded to the estimate's decimals. Spreading preliminaries does not change the tender sum.
- **Cash flow**: each item's value is spent evenly over its activity's early dates; time-related preliminaries over the contract period; fixed ones in month 1.
- **Certificates**: gross = work + approved variations × % + materials on site + price adjustment; retention (capped), advance recovery and VAT follow the project settings.
- **Earned value**: EV = cumulative quantity in the latest valuation × budget cost rate; preliminaries are earned with time. ETC defaults to remaining budget ÷ CPI.

## Project layout

```
src/engine/   data model and calculations (pricing, CPM, cash flow, certificates, EVM, quotes) + tests
src/io/       Excel / CSV import and export, report definitions
src/pages/    one file per module
src/ui/       shared inputs, tables and charts
src/store.ts  state, undo / redo and browser storage
```

Built with React, TypeScript and Vite; ExcelJS for spreadsheets, PDF.js for PDF drawings and dxf-parser for CAD drawings.
