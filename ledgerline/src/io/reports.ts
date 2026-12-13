import { headingLevel, lineUsage, num, round, type Calc } from "../engine/calc";
import { control, ipcs, subcontractCalc, variationValue } from "../engine/commercial";
import { addDays, cashflow, type Timeline } from "../engine/schedule";
import { RES_TYPES, type Item, type Project } from "../engine/types";
import type { Sheet } from "./excel";
import { icv, ICV_LABEL } from "../engine/icv";

type Ctx = { p: Project; c: Calc; t: Timeline };
export interface ReportDef { key: string; name: string; group: string; build(x: Ctx): Sheet }

const r = (v: number, d: number) => round(v, d);
const N = (n: number) => Array(n).fill(true);

export const REPORTS: ReportDef[] = [
  {
    key: "priced", name: "Priced bill of quantities", group: "Tender",
    build: ({ p, c }) => {
      const d = p.settings.dec, rows: Sheet["rows"] = [], tot: number[] = [];
      let cur = 0;
      for (const row of p.items) {
        if (row.kind === "heading") {
          cur = headingLevel(row);
          if (cur === 1) tot.push(rows.length);
          rows.push([row.ref, "  ".repeat(cur - 1) + (cur === 1 ? row.desc.toUpperCase() : row.desc), "", null, null, null, r(c.sections[row.id].sell, d)]);
          continue;
        }
        const x = c.items[row.id];
        if (x.secondary) continue; // Level 2 items are internal: the client's bill shows the Level 1 item
        rows.push([row.ref, "  ".repeat(Math.max(0, cur - 1)) + row.desc, row.unit, r(x.qty, 3), r(x.sellRate, d), r(x.amount, d), null]);
      }
      if (p.markup.prelimSpread === "separate" && c.prelimSell) rows.push(["", "Preliminaries", "sum", 1, r(c.prelimSell, d), r(c.prelimSell, d), null]);
      tot.push(rows.length); rows.push(["", "TOTAL CARRIED TO TENDER SUMMARY", "", null, null, r(c.sell, d), null]);
      return { name: "Priced BOQ", title: `${p.settings.name} — Priced bill of quantities (${p.settings.currency})`, columns: ["Item", "Description", "Unit", "Qty", "Rate", "Amount", "Head / section total"], rows, numeric: [false, false, false, true, true, true, true], totalRows: tot };
    }
  },
  {
    key: "unpriced", name: "Unpriced BOQ (for enquiries)", group: "Tender",
    build: ({ p, c }) => ({
      name: "Unpriced BOQ", title: `${p.settings.name} — Bill of quantities`, columns: ["Item", "Code", "Description", "Unit", "Qty", "Rate", "Amount"],
      rows: p.items.filter((row) => row.kind === "heading" || !c.items[row.id].secondary).map((row) => row.kind === "heading" ? [row.ref, "", row.desc.toUpperCase(), "", null, null, null] : [row.ref, row.code, row.desc, row.unit, r(c.items[row.id].qty, 3), null, null]),
      numeric: [false, false, false, false, true, true, true]
    })
  },
  {
    key: "summary", name: "Tender summary", group: "Tender",
    build: ({ p, c }) => {
      const d = p.settings.dec;
      const rows: Sheet["rows"] = p.items.filter((x) => x.kind === "heading").map((h) => [h.ref, "  ".repeat(headingLevel(h) - 1) + h.desc, r(c.sections[h.id].cost, d), r(c.sections[h.id].sell, d)]);
      if (p.markup.prelimSpread === "separate") rows.push(["", "Preliminaries", r(c.prelimCost, d), r(c.prelimSell, d)]);
      rows.push(["", "TENDER SUM", r(c.cost, d), r(c.sell, d)]);
      rows.push([], ["", "Overheads %", null, num(p.markup.oh)], ["", "Risk %", null, num(p.markup.risk)], ["", "Profit %", null, num(p.markup.profit)]);
      return { name: "Tender summary", title: `${p.settings.name} — Tender summary (${p.settings.currency})`, columns: ["Section", "Description", "Cost", "Sell"], rows, numeric: [false, false, true, true], totalRows: [rows.length - 5] };
    }
  },
  {
    key: "analysis", name: "Rate analysis (build-ups)", group: "Tender",
    build: ({ p, c }) => {
      const d = p.settings.dec, rows: Sheet["rows"] = [], tot: number[] = [];
      const byId = Object.fromEntries(p.resources.map((x) => [x.id, x]));
      for (const row of p.items) {
        if (row.kind !== "item" || row.flag === "pcsum" || c.items[row.id].secondary) continue;
        const x = c.items[row.id];
        rows.push([row.ref, row.desc, row.unit, null, null, null, null]);
        // Level 2 (secondary) items that build up this Level 1 rate
        for (const kid of c.kids[row.id] || []) {
          const k = p.items.find((i) => i.id === kid) as Item, kx = c.items[kid];
          rows.push(["", `   L2 ${k.ref} ${k.desc}`, k.unit, r(kx.qty, 3), r(kx.costRate, d), r(x.qty ? kx.costAmt / x.qty : 0, d), "Level 2"]);
        }
        for (const b of row.build) {
          const res = byId[b.resId]; if (!res) continue;
          const u = lineUsage(b) * (1 + num(b.waste) / 100);
          rows.push(["", `   ${res.code} ${res.desc}`, res.unit, r(u, 5), r(c.res[b.resId].rate, d), r(u * c.res[b.resId].rate, d), res.type]);
        }
        tot.push(rows.length); rows.push(["", "   Net cost rate", "", null, null, r(x.costRate, d), ""]);
        tot.push(rows.length); rows.push(["", "   Rate in BOQ", "", null, null, r(x.sellRate, d), ""]);
      }
      return { name: "Rate analysis", title: `${p.settings.name} — Rate analysis`, columns: ["Item", "Description / resource", "Unit", "Usage", "Res. rate", "Cost / unit", "Type"], rows, numeric: [false, false, false, true, true, true, false], totalRows: tot };
    }
  },
  {
    key: "secondary", name: "Level 1 / Level 2 BOQ", group: "Tender",
    build: ({ p, c }) => {
      const d = p.settings.dec, rows: Sheet["rows"] = [], tot: number[] = [];
      for (const row of p.items) {
        if (row.kind !== "item" || !c.kids[row.id]) continue;
        const x = c.items[row.id];
        tot.push(rows.length);
        rows.push([row.ref, row.desc, "L1", row.unit, r(x.qty, 3), r(x.sellRate, d), r(x.amount, d)]);
        for (const kid of c.kids[row.id]) {
          const k = p.items.find((i) => i.id === kid) as Item, kx = c.items[kid];
          rows.push([k.ref, "   " + k.desc, "L2", k.unit, r(kx.qty, 3), r(kx.sellRate, d), r(kx.amount, d)]);
        }
        const own = x.qty * x.sellRate - x.subAmount;
        if (Math.abs(own) > 0.0005) rows.push(["", "   Own build-up / rounding / manual rate", "", "", null, null, r(own, d)]);
        rows.push([]);
      }
      return { name: "L1-L2 BOQ", title: `${p.settings.name} — Level 1 items and their Level 2 breakdown`, columns: ["Item", "Description", "Level", "Unit", "Qty", "Rate", "Amount"], rows, numeric: [false, false, false, false, true, true, true], totalRows: tot };
    }
  },
  {
    key: "resources", name: "Resource requirement (by section)", group: "Tender",
    build: ({ p, c }) => {
      const d = p.settings.dec, rows: Sheet["rows"] = [], tot: number[] = [];
      const used = p.resources.filter((x) => c.resourceUse[x.id]);
      const secs = [...new Set(used.map((x) => x.section || ""))].sort((a, b) => (a || "~").localeCompare(b || "~"));
      let grand = 0;
      for (const sec of secs) {
        const list = used.filter((x) => (x.section || "") === sec).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
        rows.push([sec || "Unassigned", "", "", "", null, null, null]);
        let sub = 0;
        for (const x of list) { const u = c.resourceUse[x.id]; sub += u.cost; rows.push(["", x.code, x.desc, x.type, r(u.qty, 2), r(c.res[x.id].rate, d), r(u.cost, d)]); }
        tot.push(rows.length); rows.push(["", "", `Total ${sec || "unassigned"}`, "", null, null, r(sub, d)]);
        grand += sub;
      }
      tot.push(rows.length); rows.push(["", "", "TOTAL RESOURCE COST", "", null, null, r(grand, d)]);
      return { name: "Resources", title: `${p.settings.name} — Resource requirement by section`, columns: ["Section", "Code", "Description", "Type", "Total qty", "Rate", "Total cost"], rows, numeric: [false, false, false, false, true, true, true], totalRows: tot };
    }
  },
  {
    key: "icv", name: "ICV summary (manpower, materials & services)", group: "Tender",
    build: ({ p, c }) => {
      const d = p.settings.dec, x = icv(p, c), rows: Sheet["rows"] = [], tot: number[] = [];
      const pc = (v: number, t: number) => (t ? r((v / t) * 100, 1) : null);
      rows.push(["MANPOWER", "", null, null, null]);
      for (const k of ["omani", "expat", ""] as const) rows.push(["", ICV_LABEL[k], r(x.manpower[k].cost, d), pc(x.manpower[k].cost, x.manpowerTotal), x.manpower[k].hours ? r(x.manpower[k].hours, 0) : null]);
      tot.push(rows.length); rows.push(["", "Total manpower", r(x.manpowerTotal, d), 100, null]);
      rows.push(["", "Omanisation % (cost)", null, r(x.omanisationCost, 1), null], ["", "Omanisation % (hours)", null, r(x.omanisationHours, 1), null], []);
      rows.push(["MATERIALS & SERVICES", "", null, null, null]);
      for (const k of ["sme_mio", "nonsme_mio", "nonsme_import", "foreign", ""] as const) rows.push(["", ICV_LABEL[k], r(x.supply[k].cost, d), pc(x.supply[k].cost, x.supplyTotal), null]);
      tot.push(rows.length); rows.push(["", "Total materials & services", r(x.supplyTotal, d), 100, null]);
      rows.push(["", "Local share: SME (MIO) + Non-SME (MIO & Local) %", null, r(x.localSupply, 1), null]);
      rows.push(["", "Not counted (finance / insurance / bonds)", r(x.excluded, d), null, null], []);
      rows.push(["BY RESOURCE", "", null, null, null]);
      for (const b of x.byResource) rows.push([b.res.code, `${b.res.desc} — ${ICV_LABEL[b.cat]}`, r(b.cost, d), null, b.res.type === "Labour" ? r(b.qty, 1) : null]);
      for (const b of x.prelims) rows.push(["Prelim", `${b.desc} — ${ICV_LABEL[b.cat]}`, r(b.cost, d), null, null]);
      return { name: "ICV", title: `${p.settings.name} — In-Country Value split`, columns: ["", "Category", `Cost (${p.settings.currency})`, "%", "Hours"], rows, numeric: [false, false, true, true, true], totalRows: tot };
    }
  },
  {
    key: "programme", name: "Programme schedule", group: "Plan",
    build: ({ p, t }) => ({
      name: "Programme", title: `${p.settings.name} — Programme`, columns: ["Code", "Activity", "Days", "Start", "Finish", "Total float", "Critical"],
      rows: t.cp.order.map((id) => { const a = p.activities.find((x) => x.id === id)!, x = t.cp.acts[id]; return [a.code, a.name, x.dur, addDays(p.settings.startDate, x.es), addDays(p.settings.startDate, Math.max(x.es, x.ef - 1)), x.tf, x.critical ? "Yes" : ""]; }),
      numeric: [false, false, true, false, false, true, false]
    })
  },
  {
    key: "cash", name: "Cash flow forecast", group: "Plan",
    build: ({ p, t }) => {
      const d = p.settings.dec;
      return { name: "Cash flow", title: `${p.settings.name} — Cash flow`, columns: ["Month", "Value", "Cost", "Cum. value", "Cum. cost"],
        rows: cashflow(t).map((x) => [x.month.label, r(x.sell, d), r(x.cost, d), r(x.cumSell, d), r(x.cumCost, d)]), numeric: [false, ...N(4)] };
    }
  },
  {
    key: "ipc", name: "Payment certificates", group: "Control",
    build: ({ p, c }) => {
      const d = p.settings.dec;
      const all = ipcs(p, c);
      return { name: "IPCs", title: `${p.settings.name} — Interim payment certificates`, columns: ["Certificate", "Date", "Work", "Variations", "MOS", "Price adj.", "Gross", "Retention", "Adv. recovery", "Net", "Previous", "Due", "VAT", "Payable"],
        rows: p.valuations.map((v, k) => { const x = all[k]; return [v.label, v.date, ...[x.work, x.variations, x.mos, x.escalation, x.gross, x.retention, x.advanceRecovery, x.net, x.previous, x.due, x.vat, x.payable].map((n) => r(n, d))]; }),
        numeric: [false, false, ...N(12)] };
    }
  },
  {
    key: "measure", name: "Valuation measurement (latest)", group: "Control",
    build: ({ p, c }) => {
      const d = p.settings.dec, v = p.valuations[p.valuations.length - 1];
      const rows: Sheet["rows"] = p.items.filter((row) => row.kind === "heading" || !c.items[row.id].secondary).map((row) => row.kind === "heading" ? [row.ref, row.desc.toUpperCase(), "", null, null, null, null] : (() => {
        const x = c.items[row.id], done = v ? num(v.done[row.id]) : 0;
        return [row.ref, row.desc, row.unit, r(x.qty, 3), r(x.sellRate, d), r(done, 3), r(done * x.sellRate, d)];
      })());
      return { name: "Measurement", title: `${p.settings.name} — ${v?.label || "Valuation"} measurement`, columns: ["Item", "Description", "Unit", "BOQ qty", "Rate", "Cum. qty", "Cum. value"], rows, numeric: [false, false, false, ...N(4)] };
    }
  },
  {
    key: "cost", name: "Cost report (earned value)", group: "Control",
    build: ({ p, t }) => {
      const d = p.settings.dec, k = control(p, t);
      const rows: Sheet["rows"] = p.items.filter((i): i is Item => i.kind === "item" && i.flag !== "pcsum").map((i) => {
        const x = k.items[i.id];
        return [i.ref, i.desc, r(x.budget, d), r(x.pct, 1), r(x.earned, d), r(x.actual, d), r(x.cpi, 2), r(x.etc, d), r(x.eac, d), r(x.vac, d)];
      });
      rows.push(["", "Preliminaries", r(k.prelimBudget, d), null, null, null, null, null, null, null]);
      rows.push(["", "General costs", null, null, null, r(k.general, d), null, null, null, null]);
      rows.push(["", "TOTAL", r(k.bac, d), null, r(k.ev, d), r(k.ac, d), r(k.cpi, 2), r(k.etc, d), r(k.eac, d), r(k.bac - k.eac, d)]);
      rows.push([], ["", "SPI", null, null, null, null, r(k.spi, 2)], ["", "Forecast revenue", r(k.revenue, d)], ["", "Forecast margin", r(k.forecastMargin, d)]);
      return { name: "Cost report", title: `${p.settings.name} — Cost report as at ${k.asAt}`, columns: ["Item", "Description", "Budget", "% done", "Earned", "Actual", "CPI", "To complete", "Final cost", "Variance"], rows, numeric: [false, false, ...N(8)], totalRows: [rows.length - 5] };
    }
  },
  {
    key: "costtype", name: "Cost by type", group: "Control",
    build: ({ p, t }) => {
      const d = p.settings.dec, k = control(p, t);
      return { name: "Cost by type", title: `${p.settings.name} — Cost by type`, columns: ["Type", "Budget", "Actual", "% spent"],
        rows: RES_TYPES.map((x) => [x, r(k.byType[x].budget, d), r(k.byType[x].actual, d), k.byType[x].budget ? r((k.byType[x].actual / k.byType[x].budget) * 100, 1) : null]), numeric: [false, true, true, true] };
    }
  },
  {
    key: "variations", name: "Variations register", group: "Control",
    build: ({ p }) => {
      const d = p.settings.dec;
      return { name: "Variations", title: `${p.settings.name} — Variations register`, columns: ["Ref", "Title", "Status", "Date", "Value", "Our cost", "EoT days", "Notes"],
        rows: p.variations.map((v) => [v.ref, v.title, v.status, v.date, r(variationValue(v), d), v.costEstimate === "" ? null : r(num(v.costEstimate), d), num(v.eotDays), v.notes]), numeric: [false, false, false, false, true, true, true, false] };
    }
  },
  {
    key: "subs", name: "Subcontract register", group: "Control",
    build: ({ p, c }) => {
      const d = p.settings.dec;
      return { name: "Subcontracts", title: `${p.settings.name} — Subcontracts`, columns: ["Ref", "Package", "Subcontractor", "Order value", "Main value", "Margin", "Certified net"],
        rows: p.subcontracts.map((s) => { const x = subcontractCalc(p, c, s); return [s.ref, s.name, s.party, r(x.order, d), r(x.mainValue, d), r(x.margin, d), r(x.vals[x.vals.length - 1]?.net || 0, d)]; }),
        numeric: [false, false, false, true, true, true, true] };
    }
  }
];
