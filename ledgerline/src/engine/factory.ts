import {
  RES_TYPES, type Activity, type BuildLine, type Dim, type Heading, type Item, type LibraryItem, type Project,
  type Resource, type ResType
} from "./types";

/** Suggested resource sections; any other name can be typed. */
export const DEFAULT_SECTIONS = [
  "Project management", "Site establishment", "Temporary works", "Dredging", "Reclamation", "Breakwater", "Revetment",
  "Quay wall", "Piling", "Marine works", "Concrete works", "Steel works", "Earthworks", "Roads & paving", "MEP", "Testing & commissioning"
];
export const sectionsOf = (resources: { section?: string }[]) =>
  [...new Set([...resources.map((r) => (r.section || "").trim()).filter(Boolean), ...DEFAULT_SECTIONS])];

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-3);

export const newItem = (o: Partial<Item> = {}): Item => ({
  id: uid(), kind: "item", ref: "", code: "", desc: "New item", unit: "m3", qty: 0, qtyMode: "manual",
  dims: [], build: [], rateOverride: "", flag: "measured", activityId: "", ...o
});
export const newHeading = (o: Partial<Heading> = {}): Heading => ({ id: uid(), kind: "heading", ref: "", desc: "New section", ...o });
export const newResource = (o: Partial<Resource> = {}): Resource => ({
  id: uid(), code: "", desc: "New resource", type: "Material", section: "", unit: "nr", rate: 0, currency: "", components: [], ...o
});
export const newLine = (resId: string, o: Partial<BuildLine> = {}): BuildLine => ({
  id: uid(), resId, usage: 1, output: "", count: "", waste: 0, ...o
});
export const newDim = (o: Partial<Dim> = {}): Dim => ({ id: uid(), desc: "", times: 1, l: "", w: "", h: "", ddt: false, ...o });

const zeroMarkups = () => Object.fromEntries(RES_TYPES.map((t) => [t, 0])) as Record<ResType, number>;

export function blankProject(name = "New estimate"): Project {
  const today = new Date().toISOString().slice(0, 10);
  return {
    id: uid(), schema: 1,
    settings: {
      name, client: "", contractRef: "", currency: "OMR", dec: 3, startDate: today,
      retention: 10, retentionLimit: 5, advance: 0, advanceRecovery: 0, vat: 5
    },
    resources: [], items: [newHeading({ ref: "A", desc: "Section A" })], prelims: [],
    markup: { oh: 8, risk: 3, profit: 7, byType: zeroMarkups(), prelimSpread: "separate", roundRates: true },
    currencies: [{ code: "USD", rate: 0.385 }, { code: "AED", rate: 0.1048 }, { code: "EUR", rate: 0.42 }],
    enquiries: [], activities: [], valuations: [], variations: [], subcontracts: [], costs: [], indices: [],
    drawings: [], measures: [], revisions: [], etc: {}, created: Date.now(), updated: Date.now()
  };
}

/** Fill in fields added in later versions so older saved projects keep working. */
export function normalize(p: any): Project {
  const b = blankProject();
  const out = { ...b, ...p, settings: { ...b.settings, ...(p.settings || {}) }, markup: { ...b.markup, ...(p.markup || {}) } };
  out.markup.byType = { ...zeroMarkups(), ...(out.markup.byType || {}) };
  for (const k of ["resources", "items", "prelims", "currencies", "enquiries", "activities", "valuations", "variations",
    "subcontracts", "costs", "indices", "drawings", "measures", "revisions"] as const) if (!Array.isArray(out[k])) (out as any)[k] = [];
  out.etc = out.etc || {};
  out.resources = out.resources.map((r: any) => ({ ...newResource(), ...r, components: r.components || [] }));
  out.items = out.items.map((r: any) => (r.kind === "heading" ? { ...newHeading(), ...r } : { ...newItem(), ...r, dims: r.dims || [], build: r.build || [] }));
  out.valuations = out.valuations.map((v: any) => ({ varPct: {}, indices: {}, mos: 0, done: {}, ...v }));
  return out as Project;
}

/** Example project used for first run and "New from sample". Rates are illustrative only. */
export function sampleProject(): Project {
  const p = blankProject("Sample — Berth 3 rehabilitation (example rates)");
  p.settings.client = "Example Port Authority";
  p.settings.contractRef = "EPA/MW/27-014";
  p.settings.startDate = "2027-01-03";
  p.settings.advance = 10;
  p.settings.advanceRecovery = 12;
  const R = (code: string, desc: string, type: ResType, unit: string, rate: number, currency = "") =>
    newResource({ code, desc, type, unit, rate, currency });
  const res = [
    R("L01", "Ganger / foreman", "Labour", "hr", 3.2), R("L02", "Skilled labour (carpenter / steel fixer)", "Labour", "hr", 2.1),
    R("L03", "General labour", "Labour", "hr", 1.35), R("L04", "Diver (commercial, inc. kit)", "Labour", "hr", 14),
    R("P01", "Excavator 30 t with operator", "Plant", "hr", 22), R("P02", "Dump truck 20 t with driver", "Plant", "hr", 12.5),
    R("P03", "Crawler crane 100 t with operator", "Plant", "hr", 65), R("P04", "Concrete pump with operator", "Plant", "hr", 28),
    R("P05", "Dive support boat", "Plant", "hr", 18),
    R("M01", "Ready-mix concrete C40 SRC", "Material", "m3", 34.5), R("M02", "Reinforcement B500B, cut & bent", "Material", "t", 690, "USD"),
    R("M03", "Formwork plywood + soldiers (per use)", "Material", "m2", 4.8), R("M04", "Rock armour 1–3 t, delivered", "Material", "t", 7.9),
    R("M05", "Geotextile 400 g/m²", "Material", "m2", 0.95), R("S01", "Survey & setting out", "Subcontract", "day", 120),
    R("O01", "Site office & welfare (monthly)", "Other", "month", 1850), R("O02", "Insurances (CAR)", "Other", "sum", 9500)
  ];
  const SEC: Record<string, string> = {
    S01: "Project management", O01: "Project management", O02: "Project management",
    L01: "Concrete works", L02: "Concrete works", L03: "Earthworks", P03: "Concrete works", P04: "Concrete works",
    M01: "Concrete works", M02: "Concrete works", M03: "Concrete works",
    P01: "Earthworks", P02: "Earthworks", M04: "Breakwater", M05: "Breakwater", L04: "Marine works", P05: "Marine works"
  };
  res.forEach((r) => (r.section = SEC[r.code] || ""));
  // example ICV origins
  const ICV: Record<string, string> = {
    L01: "omani", L02: "expat", L03: "expat", L04: "expat", P01: "nonsme_mio", P02: "sme_mio", P03: "nonsme_mio", P04: "sme_mio", P05: "sme_mio",
    M01: "nonsme_mio", M02: "nonsme_import", M03: "sme_mio", M04: "nonsme_mio", M05: "foreign", S01: "sme_mio", O01: "sme_mio", O02: "excluded"
  };
  res.forEach((r) => (r.icv = (ICV[r.code] || "") as any));
  const id = (c: string) => res.find((r) => r.code === c)!.id;
  const gang = newResource({ code: "G01", desc: "Dive team: 3 divers + boat", type: "Labour", section: "Marine works", unit: "hr",
    components: [{ resId: id("L04"), qty: 3 }, { resId: id("P05"), qty: 1 }] });
  res.push(gang);
  p.resources = res;
  const L = (code: string, o: Partial<BuildLine> = {}) => newLine(code === "G01" ? gang.id : id(code), o);
  const D = (desc: string, times: number, l: number | string, w: number | string, h: number | string, ddt = false) =>
    newDim({ desc, times, l, w, h, ddt });
  const A = (code: string, name: string, dur: number): Activity => ({ id: uid(), code, name, dur, preds: [] });
  const acts = [A("A100", "Mobilisation & survey", 21), A("A200", "Excavation & demolition", 45), A("A300", "Revetment works", 75),
    A("A400", "Deck concreting", 90), A("A500", "Underwater inspection & repair", 40), A("A900", "Testing & handover", 14)];
  const [mob, exc, rev, deck, dive, hand] = acts;
  exc.preds = [{ actId: mob.id, type: "FS", lag: 0 }];
  rev.preds = [{ actId: exc.id, type: "SS", lag: 20 }];
  deck.preds = [{ actId: exc.id, type: "FS", lag: 5 }];
  dive.preds = [{ actId: mob.id, type: "FS", lag: 10 }];
  hand.preds = [{ actId: deck.id, type: "FS", lag: 0 }, { actId: rev.id, type: "FS", lag: 0 }, { actId: dive.id, type: "FS", lag: 0 }];
  p.activities = acts;
  const I = (o: Partial<Item>) => newItem(o);
  const items = [
    newHeading({ ref: "A", desc: "General items (CESMM4 Class A)" }),
    I({ ref: "A.1", code: "A.2.3", desc: "Survey, setting out and as-built records", unit: "sum", qty: 1, build: [L("S01", { usage: 45 })], activityId: mob.id }),
    I({ ref: "A.2", code: "A.4.1", desc: "Provisional sum: specialist testing", unit: "sum", flag: "pcsum", rateOverride: 15000, activityId: hand.id }),
    newHeading({ ref: "B", desc: "Earthworks (CESMM4 Class E)" }),
    I({ ref: "B.1", code: "E.4.2.4", desc: "General excavation in material other than rock, max depth 2–5 m", unit: "m3", qtyMode: "dims",
      dims: [D("Quay apron, grid 1–6", 1, 62.5, 18, 2.4), D("Ddt existing pile caps", 14, 2.2, 2.2, 1.2, true)],
      build: [L("P01", { usage: "", output: 48, count: 1 }), L("P02", { usage: "", output: 48, count: 2 }), L("L03", { usage: "", output: 48, count: 1 })], activityId: exc.id }),
    I({ ref: "B.2", code: "E.6.1.3", desc: "Geotextile filter layer below armour", unit: "m2", qtyMode: "dims",
      dims: [D("Revetment slope", 1, 120, 9.5, "")], build: [L("M05", { usage: 1, waste: 12 }), L("L03", { usage: 0.04 })], activityId: rev.id }),
    I({ ref: "B.3", code: "E.7.4.5", desc: "Rock armour 1–3 t, placed to profile", unit: "t", qty: 4850,
      build: [L("M04", { usage: 1, waste: 5 }), L("P01", { usage: "", output: 35, count: 1 }), L("L01", { usage: "", output: 35, count: 0.5 }), L("L03", { usage: "", output: 35, count: 2 })], activityId: rev.id }),
    newHeading({ ref: "C", desc: "In-situ concrete (CESMM4 Classes F & G)" }),
    I({ ref: "C.1", code: "F.6.4.4", desc: "Concrete C40 SRC in deck slab, thickness exceeding 500 mm", unit: "m3", qtyMode: "dims",
      dims: [D("Deck bay 1–4", 4, 15.5, 18, 0.6), D("Ddt service trench", 1, 62, 0.8, 0.3, true)],
      build: [L("M01", { usage: 1, waste: 3 }), L("P04", { usage: "", output: 30, count: 1 }), L("L01", { usage: 0.05 }), L("L02", { usage: 0.25 }), L("L03", { usage: 0.6 })], activityId: deck.id }),
    I({ ref: "C.2", code: "G.1.4.5", desc: "Formwork, plane vertical, width exceeding 1.22 m", unit: "m2", qty: 640,
      build: [L("M03", { usage: 1, waste: 10 }), L("L02", { usage: 0.9 }), L("L03", { usage: 0.6 })], activityId: deck.id }),
    I({ ref: "C.3", code: "G.5.2.6", desc: "Reinforcement, deformed high-yield bars 16–25 mm", unit: "t", qty: 182,
      build: [L("M02", { usage: 1, waste: 4 }), L("L02", { usage: 22 }), L("L03", { usage: 14 }), L("P03", { usage: 1.2 })], activityId: deck.id }),
    newHeading({ ref: "D", desc: "Underwater works" }),
    I({ ref: "D.1", code: "", desc: "Underwater inspection and cleaning of existing piles", unit: "nr", qty: 56,
      build: [L("G01", { usage: 3.5 })], activityId: dive.id })
  ];
  p.items = items;
  p.prelims = [
    { id: uid(), desc: "Site office, welfare & stores", kind: "time", qty: 9, rate: "", resId: id("O01"), type: "Other" },
    { id: uid(), desc: "Site management team", kind: "time", qty: 9, rate: 6200, resId: "", type: "Labour", icv: "omani" },
    { id: uid(), desc: "Mobilisation & demobilisation of marine plant", kind: "fixed", qty: 1, rate: 14500, resId: "", type: "Plant", icv: "nonsme_mio" },
    { id: uid(), desc: "Contractor's All Risks insurance", kind: "fixed", qty: 1, rate: "", resId: id("O02"), type: "Other" },
    { id: uid(), desc: "Head-office technical support", kind: "value", qty: 1.5, rate: "", resId: "", type: "Other", icv: "nonsme_mio" },
    { id: uid(), desc: "Performance bond & advance payment guarantee charges", kind: "value", qty: 0.6, rate: "", resId: "", type: "Other", icv: "excluded" }
  ];
  // rock armour enquiry with three suppliers
  const lines = [
    { id: uid(), desc: "Rock armour 1–3 t, delivered to site", unit: "t", qty: 5100, resId: id("M04") },
    { id: uid(), desc: "Geotextile 400 g/m², delivered", unit: "m2", qty: 1280, resId: id("M05") }
  ];
  p.enquiries = [{
    id: uid(), title: "Rock armour & geotextile supply", trade: "Material", lines, selected: "",
    quotes: [
      { id: uid(), supplier: "Supplier A (local quarry)", currency: "", discount: 0, prices: { [lines[0].id]: 7.9, [lines[1].id]: 0.95 }, notes: "Ex-works + haulage incl." },
      { id: uid(), supplier: "Supplier B", currency: "", discount: 2.5, prices: { [lines[0].id]: 8.2 }, notes: "Geotextile not quoted" },
      { id: uid(), supplier: "Supplier C (UAE)", currency: "AED", discount: 0, prices: { [lines[0].id]: 72, [lines[1].id]: 8.5 }, notes: "Delivered Sohar" }
    ]
  }];
  p.enquiries[0].selected = p.enquiries[0].quotes[0].id;
  const it = (ref: string) => (items.find((x) => x.ref === ref) as Item).id;
  p.valuations = [
    { id: uid(), no: 1, label: "IPC 01", date: "2027-01-31", done: { [it("A.1")]: 0.3 }, varPct: {}, mos: 4200, indices: {} },
    { id: uid(), no: 2, label: "IPC 02", date: "2027-02-28", done: { [it("A.1")]: 0.8, [it("B.1")]: 2100, [it("B.3")]: 700, [it("D.1")]: 30 }, varPct: {}, mos: 9800, indices: {} }
  ];
  const vo = {
    id: uid(), ref: "VO-001", title: "Additional fender panel removal", status: "approved" as const, date: "2027-02-10", eotDays: 7,
    lines: [{ id: uid(), desc: "Remove and dispose existing fender panels", unit: "nr", qty: 12, rate: 380 }], costEstimate: 3100, notes: ""
  };
  p.variations = [vo, {
    id: uid(), ref: "VO-002", title: "Extra scour protection at berth head", status: "submitted", date: "2027-02-22", eotDays: 12,
    lines: [{ id: uid(), desc: "Rock armour 1–3 t, placed", unit: "t", qty: 650, rate: 16.5 }], costEstimate: 7900, notes: "Awaiting Engineer's instruction"
  }];
  p.valuations[1].varPct[vo.id] = 50;
  p.indices = [
    { id: uid(), name: "Labour index", weight: 0.25, base: 100 },
    { id: uid(), name: "Steel reinforcement", weight: 0.15, base: 100 },
    { id: uid(), name: "Fuel (diesel)", weight: 0.1, base: 100 }
  ];
  p.valuations[1].indices = { [p.indices[0].id]: 101.5, [p.indices[1].id]: 104, [p.indices[2].id]: 98 };
  const sl = { id: uid(), itemId: it("D.1"), qty: "", rate: 195 };
  p.subcontracts = [{ id: uid(), ref: "SC-01", name: "Underwater inspection", party: "Example Diving Services LLC", retention: 5, lines: [sl],
    valuations: [{ id: uid(), no: 1, date: "2027-02-28", done: { [sl.id]: 30 } }] }];
  const C = (date: string, ref: string, desc: string, itemId: string, type: ResType, amount: number) => ({ id: uid(), date, ref, desc, itemId, type, amount });
  p.costs = [
    C("2027-01-20", "INV-2231", "Survey subcontractor — part", it("A.1"), "Subcontract", 1900),
    C("2027-01-31", "PAY-01", "Site staff January", "", "Labour", 6400),
    C("2027-01-31", "RENT-01", "Site office rental", "", "Other", 1850),
    C("2027-01-15", "MOB-01", "Marine plant mobilisation", "", "Plant", 14500),
    C("2027-01-10", "INS-01", "CAR insurance premium", "", "Other", 9500),
    C("2027-02-15", "PH-0207", "Excavator & trucks hire", it("B.1"), "Plant", 2050),
    C("2027-02-28", "TS-02", "Excavation labour timesheets", it("B.1"), "Labour", 230),
    C("2027-02-20", "GRN-118", "Rock armour deliveries", it("B.3"), "Material", 5900),
    C("2027-02-28", "PH-0211", "Excavator on revetment", it("B.3"), "Plant", 560),
    C("2027-02-28", "INV-311", "Dive team — 30 piles", it("D.1"), "Subcontract", 5850),
    C("2027-02-28", "PAY-02", "Site staff February", "", "Labour", 6250)
  ];
  return p;
}

/** Copy an item and the resources it uses into a library entry. */
export function toLibrary(p: Project, it: Item, category: string): LibraryItem {
  const byId: Record<string, Resource> = {};
  p.resources.forEach((r) => (byId[r.id] = r));
  return {
    id: uid(), code: it.code, desc: it.desc, unit: it.unit, category, saved: Date.now(),
    build: it.build.filter((b) => byId[b.resId]).map(({ id, resId, ...rest }) => {
      const { id: _i, components: _c, ...res } = byId[resId];
      return { ...rest, id: uid(), res };
    })
  };
}

/** Insert a library entry as a new item; resources are matched by code or added. Mutates p. */
export function fromLibrary(p: Project, li: LibraryItem): Item {
  const build: BuildLine[] = li.build.map((b) => {
    let r = p.resources.find((x) => x.code && x.code === b.res.code);
    if (!r) { r = newResource({ ...b.res }); p.resources.push(r); }
    return { id: uid(), resId: r.id, usage: b.usage, output: b.output, count: b.count, waste: b.waste };
  });
  return newItem({ code: li.code, desc: li.desc, unit: li.unit, build });
}
