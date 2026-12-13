// Ledgerline data model. One Project holds everything for one tender / contract.

/** In-Country Value (ICV) origin. Manpower: Omani / Expat. Materials & services: SME (MIO), Non-SME (MIO & Local),
    Non-SME Import, Foreign. Finance charges, insurance and bonds are not counted as services. */
export type IcvCat = "" | "omani" | "expat" | "sme_mio" | "nonsme_mio" | "nonsme_import" | "foreign" | "excluded";

export const RES_TYPES = ["Labour", "Plant", "Material", "Subcontract", "Other"] as const;
export type ResType = (typeof RES_TYPES)[number];

/** Numbers typed by the user are kept as entered (string or number); blank means "not set". */
export type NumLike = number | string;

export interface Component {
  resId: string;
  qty: NumLike; // quantity of the component per one unit of the composite resource
}

export interface Resource {
  id: string;
  code: string;
  desc: string;
  type: ResType;
  section: string; // work section / cost centre, e.g. "Dredging", "Breakwater" ("" = unassigned)
  unit: string;
  rate: NumLike; // in `currency`
  currency: string; // "" = base currency
  components: Component[]; // non-empty = composite resource (gang / crew / mix); rate is derived
  icv?: IcvCat; // ICV origin (gangs take theirs from their components)
  notes?: string;
}

export interface BuildLine {
  id: string;
  resId: string;
  usage: NumLike; // resource units per item unit
  output: NumLike; // item units per resource hour (alternative to usage)
  count: NumLike; // number of resources working at that output
  waste: NumLike; // %
}

export interface Dim {
  id: string;
  desc: string;
  times: NumLike;
  l: NumLike;
  w: NumLike;
  h: NumLike;
  ddt: boolean;
  measureId?: string; // set when it came from an on-screen take-off measure
}

export type ItemFlag = "measured" | "provisional" | "pcsum" | "daywork";

export interface Heading {
  id: string;
  kind: "heading";
  ref: string;
  desc: string;
  level?: number; // 1 = bill / section, 2 = head item, 3+ = sub-head; totals roll up through the levels
}

export interface Item {
  id: string;
  kind: "item";
  ref: string;
  code: string; // measurement code, e.g. CESMM4 "E.4.2.4"
  desc: string;
  unit: string;
  qty: NumLike;
  qtyMode: "manual" | "dims";
  dims: Dim[];
  build: BuildLine[];
  rateOverride: NumLike; // manual sell rate; for a PC / provisional sum this is the sum itself
  flag: ItemFlag;
  activityId: string; // programme activity the item is carried out in ("" = spread over the job)
  parentId?: string; // set on a Level 2 (secondary) item: the Level 1 (primary) item whose rate it builds up
  level?: number; // outline level from the client's numbering: closes heads at this level or deeper (3.2 after head 3.1)
  notes?: string;
}

export type BoqRow = Heading | Item;

export interface Prelim {
  id: string;
  desc: string;
  kind: "fixed" | "time" | "value";
  qty: NumLike; // fixed: quantity; time: number of months; value: % of measured direct cost
  rate: NumLike; // fixed: rate; time: rate per month; value: unused
  resId: string; // optional: take the rate from a resource instead
  type: ResType; // cost type for analysis
  icv?: IcvCat; // ICV origin when not priced from a resource
}

export interface Markup {
  oh: NumLike;
  risk: NumLike;
  profit: NumLike;
  byType: Record<ResType, NumLike>;
  prelimSpread: "separate" | "proportional" | "labourPlant";
  roundRates: boolean;
}

export interface Currency {
  code: string;
  rate: NumLike; // base currency per one unit of this currency
}

export interface EnquiryLine {
  id: string;
  desc: string;
  unit: string;
  qty: NumLike;
  resId: string; // resource the accepted price is written to
}
export interface Quote {
  id: string;
  supplier: string;
  currency: string;
  discount: NumLike; // %
  prices: Record<string, NumLike>; // lineId -> unit price
  notes: string;
}
export interface Enquiry {
  id: string;
  title: string;
  trade: ResType;
  lines: EnquiryLine[];
  quotes: Quote[];
  selected: string; // quote id
}

export interface Pred {
  actId: string;
  type: "FS" | "SS" | "FF" | "SF";
  lag: NumLike;
}
export interface Activity {
  id: string;
  code: string;
  name: string;
  dur: NumLike; // calendar days
  preds: Pred[];
  wbs?: string; // WBS path, e.g. from a P6 import
  notBefore?: string; // YYYY-MM-DD: start no earlier than (keeps imported P6 dates)
}

export interface Valuation {
  id: string;
  no: number;
  label: string;
  date: string; // YYYY-MM-DD, end of the valuation period
  done: Record<string, NumLike>; // itemId -> cumulative quantity
  varPct: Record<string, NumLike>; // variationId -> cumulative % complete
  mos: NumLike; // materials on site
  indices: Record<string, NumLike>; // escalation index id -> current value
}

export interface VariationLine {
  id: string;
  desc: string;
  unit: string;
  qty: NumLike;
  rate: NumLike;
}
export interface Variation {
  id: string;
  ref: string;
  title: string;
  status: "pending" | "submitted" | "approved" | "rejected";
  date: string;
  eotDays: NumLike;
  lines: VariationLine[];
  costEstimate: NumLike; // contractor's own cost to carry it out
  notes: string;
}

export interface SubLine {
  id: string;
  itemId: string;
  qty: NumLike; // blank = the BOQ quantity
  rate: NumLike;
}
export interface SubValuation {
  id: string;
  no: number;
  date: string;
  done: Record<string, NumLike>; // subLineId -> cumulative qty
}
export interface Subcontract {
  id: string;
  ref: string;
  name: string;
  party: string;
  retention: NumLike;
  lines: SubLine[];
  valuations: SubValuation[];
}

export interface CostEntry {
  id: string;
  date: string; // YYYY-MM-DD
  ref: string; // invoice / timesheet / PO
  desc: string;
  itemId: string; // "" = general / unallocated
  type: ResType;
  amount: NumLike;
}

export interface Index {
  id: string;
  name: string;
  weight: NumLike; // coefficient in the price-adjustment formula
  base: NumLike; // base-date index value
}

export interface Measure {
  id: string;
  drawingId: string;
  page: number;
  type: "len" | "area" | "count";
  pts: { x: number; y: number }[];
  value: number;
  unit: string;
  desc: string;
}
export interface Drawing {
  id: string;
  name: string;
  pages: number;
  scales: Record<number, number>; // page -> metres per pixel
  kind?: "pdf" | "image" | "dxf";
  units?: number; // DXF $INSUNITS code used for measuring (4 = mm, 6 = m …)
  hidden?: string[]; // DXF layers switched off
}

export interface Revision {
  id: string;
  label: string;
  date: string;
  sell: number;
  cost: number;
  snapshot: string; // JSON of {items,resources,markup,prelims,currencies}
}

export interface Settings {
  name: string;
  client: string;
  contractRef: string;
  currency: string;
  dec: number;
  startDate: string; // YYYY-MM-DD
  retention: NumLike; // %
  retentionLimit: NumLike; // % of contract sum, 0 = no cap
  advance: NumLike; // % of contract sum paid in advance
  advanceRecovery: NumLike; // % deducted from each gross valuation until recovered
  vat: NumLike; // %
}

export interface Project {
  id: string;
  schema: 1;
  settings: Settings;
  resources: Resource[];
  items: BoqRow[];
  prelims: Prelim[];
  markup: Markup;
  currencies: Currency[];
  enquiries: Enquiry[];
  activities: Activity[];
  valuations: Valuation[];
  variations: Variation[];
  subcontracts: Subcontract[];
  costs: CostEntry[];
  indices: Index[];
  drawings: Drawing[];
  measures: Measure[];
  revisions: Revision[];
  etc: Record<string, NumLike>; // itemId -> manual estimate to complete (cost)
  created: number;
  updated: number;
}

export interface ProjectMeta {
  id: string;
  name: string;
  client: string;
  updated: number;
}

/** A priced item kept in the cross-project library, with copies of the resources it uses. */
export interface LibraryItem {
  id: string;
  code: string;
  desc: string;
  unit: string;
  category: string;
  build: (Omit<BuildLine, "resId"> & { res: Omit<Resource, "id" | "components"> })[];
  saved: number;
}
