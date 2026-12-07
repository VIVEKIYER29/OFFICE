import { del, get, set } from "idb-keyval";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { newDim, uid } from "../engine/factory";
import type { Drawing, Item, Measure } from "../engine/types";
import { nearestPath, nearestSnap, parseDxf, renderCad, unitM, UNITS, type CadModel, type CadRender } from "../io/cad";
import { kDrawing } from "../store";
import { Cell, DeleteButton, Field, fq, Head, Sel, useModel, useNotify, useUpdate } from "../ui/kit";

type Tool = "cal" | "len" | "area" | "count" | "pickLen" | "pickArea" | null;
type Pt = { x: number; y: number };
const PDF_SCALE = 2;
let workerUrl = "";
const cadCache = new Map<string, CadModel>();

const kindOf = (name: string, type: string): Drawing["kind"] | "dwg" | null =>
  /\.dxf$/i.test(name) ? "dxf" : /\.dwg$/i.test(name) ? "dwg" : type === "application/pdf" || /\.pdf$/i.test(name) ? "pdf"
    : type.startsWith("image/") || /\.(png|jpe?g|gif|bmp|webp)$/i.test(name) ? "image" : null;

async function renderPdfOrImage(blob: Blob, page: number): Promise<{ canvas: HTMLCanvasElement; pages: number }> {
  if (blob.type === "application/pdf") {
    const pdfjs = await import("pdfjs-dist");
    if (!workerUrl) {
      // worker code is bundled as text so the app also runs from a single offline HTML file
      const code = (await import("pdfjs-dist/build/pdf.worker.min.js?raw")).default;
      workerUrl = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
    }
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
    const doc = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false }).promise;
    const pg = await doc.getPage(Math.min(Math.max(1, page), doc.numPages));
    const vp = pg.getViewport({ scale: PDF_SCALE });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height);
    const g = canvas.getContext("2d")!;
    g.fillStyle = "#fff"; g.fillRect(0, 0, canvas.width, canvas.height);
    await pg.render({ canvasContext: g, viewport: vp }).promise;
    return { canvas, pages: doc.numPages };
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });
    const k = Math.min(1, 5000 / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.width * k); canvas.height = Math.round(img.height * k);
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return { canvas, pages: 1 };
  } finally { URL.revokeObjectURL(url); }
}

async function cadModel(id: string, blob: Blob): Promise<CadModel> {
  const hit = cadCache.get(id);
  if (hit) return hit;
  const m = parseDxf(await blob.text());
  cadCache.set(id, m);
  return m;
}

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const polyArea = (p: Pt[]) => Math.abs(p.reduce((a, q, i) => { const r = p[(i + 1) % p.length]; return a + q.x * r.y - r.x * q.y; }, 0)) / 2;
const pathLen = (p: Pt[]) => p.slice(1).reduce((a, q, i) => a + dist(p[i], q), 0);

export default function Takeoff() {
  const { p } = useModel();
  const update = useUpdate();
  const notify = useNotify();
  const [dwgId, setDwgId] = useState(p.drawings[0]?.id || "");
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(0.5);
  const [tool, setTool] = useState<Tool>(null);
  const [pts, setPts] = useState<Pt[]>([]);
  const [hover, setHover] = useState<Pt | null>(null);
  const [calPx, setCalPx] = useState<number | null>(null);
  const [calLen, setCalLen] = useState("");
  const [loading, setLoading] = useState(false);
  const [missing, setMissing] = useState(false);
  const [snapOn, setSnapOn] = useState(true);
  const items = p.items.filter((i): i is Item => i.kind === "item");
  const [target, setTarget] = useState(items[0]?.id || "");
  const src = useRef<HTMLCanvasElement | null>(null);
  const cad = useRef<CadRender | null>(null);
  const [model, setModel] = useState<CadModel | null>(null);
  const base = useRef<HTMLCanvasElement>(null);
  const ov = useRef<HTMLCanvasElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const dwg = p.drawings.find((x) => x.id === dwgId);
  const isCad = dwg?.kind === "dxf";
  const scale = isCad && cad.current ? unitM(dwg!.units ?? 4) / cad.current.k : dwg?.scales[page];
  const measures = p.measures.filter((m) => m.drawingId === dwgId && m.page === page);
  const hiddenKey = (dwg?.hidden || []).join("\u0001");
  const hidden = useMemo(() => new Set(dwg?.hidden || []), [hiddenKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const [, force] = useState(0);

  // load + render the drawing page (CAD layer changes re-render from the cached model)
  useEffect(() => {
    let alive = true;
    setMissing(false);
    if (!dwg) { src.current = null; cad.current = null; setModel(null); force((n) => n + 1); return; }
    setLoading(true);
    (async () => {
      try {
        const blob: Blob | undefined = await get(kDrawing(dwg.id));
        if (!blob) { if (alive) { src.current = null; setMissing(true); } return; }
        let canvas: HTMLCanvasElement;
        if (dwg.kind === "dxf") {
          const m = await cadModel(dwg.id, blob);
          const r = renderCad(m, new Set(dwg.hidden || []));
          if (!alive) return;
          cad.current = r; canvas = r.canvas; setModel(m);
        } else {
          canvas = (await renderPdfOrImage(blob, page)).canvas;
          if (!alive) return;
          cad.current = null; setModel(null);
        }
        const fresh = !src.current || src.current.width !== canvas.width || src.current.height !== canvas.height;
        src.current = canvas;
        if (fresh && sheet.current) setZoom(Math.min(1, (sheet.current.clientWidth - 8) / canvas.width));
        force((n) => n + 1);
      } catch (e) { notify(`That drawing couldn't be opened (${(e as Error).message || "unreadable"}).`); }
      finally { if (alive) setLoading(false); }
    })();
    return () => { alive = false; };
  }, [dwgId, page, hiddenKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const draw = useCallback(() => {
    const s = src.current, b = base.current, o = ov.current;
    if (!s || !b || !o) return;
    if (b.width !== s.width || b.height !== s.height) { b.width = o.width = s.width; b.height = o.height = s.height; }
    b.getContext("2d")!.drawImage(s, 0, 0);
    const g = o.getContext("2d")!;
    g.clearRect(0, 0, o.width, o.height);
    const cs = getComputedStyle(document.documentElement);
    const acc = cs.getPropertyValue("--accent").trim() || "#1e5a85", red = cs.getPropertyValue("--ddt").trim() || "#a8322a";
    const lw = Math.max(2, 2.5 / zoom), fs = Math.max(12, 13 / zoom);
    const path = (q: Pt[], col: string, closed: boolean, fill: boolean) => {
      if (!q.length) return;
      g.strokeStyle = col; g.lineWidth = lw; g.beginPath();
      q.forEach((pt, i) => (i ? g.lineTo(pt.x, pt.y) : g.moveTo(pt.x, pt.y)));
      if (closed) g.closePath();
      if (fill) { g.globalAlpha = 0.18; g.fillStyle = col; g.fill(); g.globalAlpha = 1; }
      g.stroke();
      if (q.length < 40) q.forEach((pt) => { g.fillStyle = col; g.beginPath(); g.arc(pt.x, pt.y, lw * 1.6, 0, 7); g.fill(); });
    };
    for (const m of measures) {
      if (m.type === "count") m.pts.forEach((pt) => { g.fillStyle = acc; g.beginPath(); g.arc(pt.x, pt.y, lw * 3.5, 0, 7); g.fill(); });
      else path(m.pts, acc, m.type === "area", m.type === "area");
      const pt = m.pts[0];
      g.font = `600 ${fs}px sans-serif`; g.fillStyle = acc;
      g.fillText(`${m.desc}: ${fq(m.value)} ${m.unit}`, pt.x + 8, pt.y - 8);
    }
    if (tool && !tool.startsWith("pick")) path(pts, red, tool === "area" && pts.length > 2, false);
    if (hover) {
      const s2 = 7 / zoom;
      g.strokeStyle = red; g.lineWidth = Math.max(1.5, 1.5 / zoom);
      if (tool?.startsWith("pick")) {
        const hp = cad.current && nearestPath(cad.current, hover, 12 / zoom, tool === "pickArea");
        if (hp) path(hp.pts, red, hp.closed, tool === "pickArea");
      } else g.strokeRect(hover.x - s2, hover.y - s2, s2 * 2, s2 * 2);
    }
  }, [measures, pts, tool, zoom, hover]);
  useEffect(draw);

  const toCanvas = (e: React.PointerEvent<HTMLCanvasElement>): Pt => {
    const o = e.currentTarget, r = o.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * o.width, y: ((e.clientY - r.top) / r.height) * o.height };
  };
  const snapped = (pt: Pt) => (snapOn && cad.current ? nearestSnap(cad.current, pt, 14 / zoom) : null);

  const live = () => {
    if (!tool) return "";
    if (tool === "pickLen") return "Click a line, polyline, arc or circle to take its length";
    if (tool === "pickArea") return "Click a closed outline (closed polyline, circle) to take its area";
    if (tool === "count") return `${pts.length} nr`;
    if (tool === "cal") return `${pts.length}/2 points`;
    if (!scale) return "Calibrate this sheet first";
    return tool === "len" ? `${fq(pathLen(pts) * scale)} m` : `${fq(polyArea(pts) * scale * scale)} m²`;
  };
  const addMeasure = (type: Measure["type"], q: Pt[], value: number, unit: string, label?: string) => {
    if (!dwg) return;
    const n = p.measures.length + 1;
    const m: Measure = { id: uid(), drawingId: dwg.id, page, type, pts: q, value, unit, desc: label ? `M${n} ${label}` : `M${n}` };
    update((x) => { x.measures.push(m); });
  };
  const finish = (q: Pt[] = pts) => {
    if (!tool || tool === "cal" || tool.startsWith("pick") || !dwg) return;
    if ((tool === "len" || tool === "area") && !scale) { notify("Calibrate first: pick two points a known distance apart."); return; }
    if (tool === "count") { if (!q.length) return; addMeasure("count", q, q.length, "nr"); }
    else if (tool === "len") { if (q.length < 2) return; addMeasure("len", q, pathLen(q) * scale!, "m"); }
    else { if (q.length < 3) return; addMeasure("area", q, polyArea(q) * scale! * scale!, "m²"); }
    setPts([]);
  };
  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!tool) return;
    const raw = toCanvas(e);
    if (tool === "pickLen" || tool === "pickArea") {
      const hp = cad.current && nearestPath(cad.current, raw, 12 / zoom, tool === "pickArea");
      if (!hp || !scale) { notify(tool === "pickArea" ? "No closed outline there. Zoom in, or trace it with the Area tool." : "No line there. Zoom in and click on the line."); return; }
      if (tool === "pickArea") addMeasure("area", hp.pts, polyArea(hp.pts) * scale * scale, "m²", hp.layer);
      else {
        const q = hp.closed ? [...hp.pts, hp.pts[0]] : hp.pts;
        addMeasure("len", q, pathLen(q) * scale, "m", hp.layer);
      }
      return;
    }
    const pt = snapped(raw) || raw;
    const next = [...pts, pt];
    setPts(next);
    if (tool === "cal" && next.length === 2) setCalPx(dist(next[0], next[1]));
  };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!tool || !cad.current) { if (hover) setHover(null); return; }
    const raw = toCanvas(e);
    const s = tool.startsWith("pick") ? raw : snapped(raw);
    if (s?.x !== hover?.x || s?.y !== hover?.y) setHover(s);
  };
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      if (e.key === "Enter") finish();
      if (e.key === "Escape") { setPts([]); setCalPx(null); }
      if (e.key === "Backspace") setPts((q) => q.slice(0, -1));
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });

  const upload = async (f: File) => {
    const kind = kindOf(f.name, f.type);
    if (kind === "dwg") {
      notify("DWG can't be read in the browser. In AutoCAD or your CAD program use Save As → DXF (or the DXFOUT command), then open the .dxf here.");
      return;
    }
    if (!kind) { notify("Open a DXF drawing, a PDF or an image."); return; }
    setLoading(true);
    try {
      const id = uid();
      let blob: Blob, pages = 1, units: number | undefined;
      if (kind === "dxf") {
        blob = new Blob([await f.arrayBuffer()], { type: "application/dxf" });
        const m = await cadModel(id, blob);
        units = m.insunits && UNITS.some((u) => u.code === m.insunits) ? m.insunits : 4;
        notify(`${m.paths.length.toLocaleString()} objects on ${m.layers.length} layers · units ${UNITS.find((u) => u.code === units)!.label.toLowerCase()}${m.insunits ? "" : " (assumed — check the units setting)"}`);
      } else {
        blob = kind === "pdf" ? new Blob([await f.arrayBuffer()], { type: "application/pdf" }) : f;
        pages = (await renderPdfOrImage(blob, 1)).pages;
      }
      await set(kDrawing(id), blob);
      src.current = null;
      update((x) => { x.drawings.push({ id, name: f.name, pages, scales: {}, kind, units, hidden: [] }); });
      setDwgId(id); setPage(1); setPts([]);
      setTool(kind === "dxf" ? "pickLen" : "cal");
    } catch (e) {
      notify(`That file couldn't be opened as a drawing (${(e as Error).message || "unreadable"}).`);
    } finally { setLoading(false); }
  };
  const send = (m: Measure) => {
    const it = items.find((i) => i.id === target);
    if (!it) return;
    update((x) => {
      const t = x.items.find((i) => i.id === it.id) as Item;
      const dd = newDim({ desc: `${m.desc} (${dwg?.name || "drawing"}${dwg && dwg.pages > 1 ? " p" + m.page : ""})`, measureId: m.id });
      if (m.type === "count") dd.times = m.value; else dd.l = +m.value.toFixed(3);
      t.dims.push(dd); t.qtyMode = "dims";
    });
  };
  const setDwg = (fn: (d: Drawing) => void) => update((x) => { const d = x.drawings.find((q) => q.id === dwgId); if (d) fn(d); });
  const ready = !!src.current;
  const W = src.current ? src.current.width * zoom : 0, H = src.current ? src.current.height * zoom : 0;
  const tools: [Exclude<Tool, null>, string, boolean][] = [
    ["pickLen", "Pick length", isCad], ["pickArea", "Pick area", isCad], ["cal", "Calibrate", !isCad],
    ["len", "Length", true], ["area", "Area", true], ["count", "Count", true]
  ];
  const targetItem = items.find((i) => i.id === target);
  return (
    <>
      <Head eyebrow="On-screen quantity take-off" title="Measure from drawings">
        {p.drawings.length > 0 && <Sel label="Drawing" value={dwgId} options={p.drawings.map((x) => [x.id, x.name] as [string, string])} onChange={(v) => { src.current = null; setDwgId(v); setPage(1); setPts([]); setCalPx(null); setTool(null); }} />}
        {dwg && dwg.pages > 1 && <>
          <button onClick={() => setPage(page - 1)} disabled={page <= 1} aria-label="Previous sheet">‹</button>
          <span className="muted">Sheet {page} / {dwg.pages}</span>
          <button onClick={() => setPage(page + 1)} disabled={page >= dwg.pages} aria-label="Next sheet">›</button>
        </>}
        <label className="btn" htmlFor="to-file">Open drawing (DXF / PDF / image)</label>
        <input id="to-file" type="file" accept=".dxf,.dwg,.pdf,image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); e.target.value = ""; }} />
      </Head>
      <div className="split">
        <div className="stack">
          <div className="row">
            {tools.filter((t) => t[2]).map(([k, l]) =>
              <button key={k} className="toolbtn" aria-pressed={tool === k} disabled={!ready} onClick={() => { setTool(k); setPts([]); setCalPx(null); setHover(null); }}>{l}</button>)}
            <button onClick={() => finish()} disabled={!ready || !tool || tool === "cal" || tool.startsWith("pick")}>Finish (Enter)</button>
            <button className="ghost" onClick={() => setPts((q) => q.slice(0, -1))} disabled={!pts.length}>Undo point</button>
            <button className="ghost" onClick={() => setZoom((z) => Math.max(0.03, z / 1.25))} disabled={!ready} aria-label="Zoom out">−</button>
            <span className="status">{Math.round(zoom * 100)}%</span>
            <button className="ghost" onClick={() => setZoom((z) => Math.min(6, z * 1.25))} disabled={!ready} aria-label="Zoom in">+</button>
            <button className="ghost" onClick={() => src.current && sheet.current && setZoom(Math.min(1, (sheet.current.clientWidth - 8) / src.current.width))} disabled={!ready}>Fit</button>
            {isCad && <label className="row muted"><input type="checkbox" checked={snapOn} onChange={(e) => setSnapOn(e.target.checked)} /> Snap to ends &amp; corners</label>}
          </div>
          {calPx && (
            <div className="panel row">
              <span>Real distance between the two points</span>
              <input aria-label="Calibration length in metres" className="num" placeholder="metres" value={calLen} onChange={(e) => setCalLen(e.target.value)} style={{ width: 110 }} autoFocus />
              <button className="pri" onClick={() => {
                const L = parseFloat(calLen);
                if (!(L > 0) || !dwg) { notify("Enter the real length in metres."); return; }
                setDwg((d) => { d.scales[page] = L / calPx; });
                setCalPx(null); setPts([]); setTool("len"); setCalLen("");
                notify("Scale set for this sheet");
              }}>Set scale</button>
              <button className="ghost" onClick={() => { setCalPx(null); setPts([]); }}>Cancel</button>
            </div>
          )}
          <div className="row">
            <span className={"status " + (scale ? "ok" : "")}>
              {dwg ? (isCad ? `CAD drawing · units: ${UNITS.find((u) => u.code === (dwg.units ?? 4))?.label.toLowerCase()} · no calibration needed`
                : scale ? `Scale set · 1 px = ${(scale * 1000).toFixed(2)} mm` : "Scale not set for this sheet") : ""}
            </span>
            <span className="status">{live()}</span>
          </div>
          <div className="sheet" ref={sheet}>
            {ready ? (
              <div className="layer" style={{ width: W, height: H }}>
                <canvas ref={base} style={{ width: W, height: H }} />
                <canvas ref={ov} className="ov" style={{ width: W, height: H }} onPointerDown={down} onPointerMove={move} onPointerLeave={() => setHover(null)} onDoubleClick={() => finish(pts.slice(0, -1))} />
              </div>
            ) : (
              <div className="msg"><div>
                <h3>{loading ? "Opening drawing…" : missing ? "Drawing file not in this browser" : "No drawing open"}</h3>
                <p>{missing ? "This estimate was restored from a backup or opened on another computer. Open the drawing file again; saved measurements stay." :
                  "Open a CAD drawing (DXF), a PDF sheet or an image. CAD drawings measure in real units: click an object to take its length or area, or trace with snapping to ends and corners. For PDFs and images, calibrate on a dimensioned line first."}</p>
              </div></div>
            )}
          </div>
          <p className="note">From AutoCAD or any other CAD program, save the drawing as DXF (Save As → DXF, or the DXFOUT command) and open the .dxf here; DWG files can't be read in a browser. Drawings stay in this browser; measurements are saved in the estimate and its backups.</p>
        </div>
        <aside className="side panel stack">
          {isCad && dwg && model && (
            <>
              <h3>CAD drawing</h3>
              <Field label="Drawing units" hint={model.insunits ? "Read from the drawing. Change it if measurements look wrong." : "Not stated in the file. Check a known dimension."}>
                <Sel label="Drawing units" value={String(dwg.units ?? 4)} options={UNITS.map((u) => [String(u.code), u.label] as [string, string])} onChange={(v) => setDwg((d) => { d.units = +v; })} />
              </Field>
              <div>
                <div className="row" style={{ justifyContent: "space-between", marginBottom: 4 }}>
                  <span className="eyebrow">Layers ({model.layers.length})</span>
                  <span className="row">
                    <button className="ghost" onClick={() => setDwg((d) => { d.hidden = []; })}>All on</button>
                    <button className="ghost" onClick={() => setDwg((d) => { d.hidden = model.layers.map((l) => l.name); })}>All off</button>
                  </span>
                </div>
                <div className="scroll" style={{ maxHeight: 220, overflowY: "auto" }}>
                  <table><tbody>
                    {model.layers.map((l) => (
                      <tr key={l.name}>
                        <td style={{ width: 28 }}><input type="checkbox" aria-label={`Show layer ${l.name}`} checked={!hidden.has(l.name)} style={{ width: "auto" }}
                          onChange={(e) => setDwg((d) => { const h = new Set(d.hidden || []); if (e.target.checked) h.delete(l.name); else h.add(l.name); d.hidden = [...h]; })} /></td>
                        <td><span style={{ display: "inline-block", width: 10, height: 10, borderRadius: 2, marginRight: 6, background: l.color && l.color !== "#ffffff" ? l.color : "var(--ink)" }} />{l.name}</td>
                        <td className="num muted">{l.count}</td>
                      </tr>
                    ))}
                  </tbody></table>
                </div>
                <p className="note" style={{ marginTop: 6 }}>Switch off hatch, text and dimension layers to make picking easier. Only visible layers can be picked or snapped to.</p>
              </div>
            </>
          )}
          <h3>Measurements on this {isCad ? "drawing" : "sheet"}</h3>
          <Field label="Send to BOQ item">
            <Sel label="Target BOQ item" value={target} onChange={setTarget} options={items.map((i) => [i.id, `${i.ref} ${i.desc.slice(0, 55)} (${i.unit})`] as [string, string])} />
          </Field>
          {measures.length ? (
            <div className="scroll">
              <table>
                <thead><tr><th>Name</th><th className="num">Value</th><th></th></tr></thead>
                <tbody>
                  {measures.map((m) => (
                    <tr key={m.id}>
                      <td><Cell label="Measure name" value={m.desc} onCommit={(v) => update((x) => { x.measures.find((q) => q.id === m.id)!.desc = v; })} /></td>
                      <td className="num" style={{ whiteSpace: "nowrap" }}>{fq(m.value)} {m.unit}</td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        <button onClick={() => { send(m); notify(`Added to ${targetItem?.ref} dimension sheet`); }} disabled={!target}>Send</button>
                        <DeleteButton onDelete={() => update((x) => { x.measures = x.measures.filter((q) => q.id !== m.id); })} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="muted">Finished measures appear here.</p>}
          {measures.length > 1 && (
            <button onClick={() => { measures.forEach(send); notify(`Added ${measures.length} measurements to ${targetItem?.ref}`); }} disabled={!target}>Send all {measures.length} to the item</button>
          )}
          <p className="note">Length goes in the L column and area in L (W and D blank); count goes in Times. Add a depth on the item's dimension sheet to turn an area into a volume.</p>
          {dwg && <DeleteButton label="Remove drawing" what={`${dwg.name} and its measurements`} onDelete={() => {
            del(kDrawing(dwg.id)).catch(() => {});
            cadCache.delete(dwg.id);
            src.current = null;
            update((x) => { x.drawings = x.drawings.filter((q) => q.id !== dwg.id); x.measures = x.measures.filter((q) => q.drawingId !== dwg.id); });
            setDwgId("");
          }} />}
        </aside>
      </div>
    </>
  );
}
