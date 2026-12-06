import { del, get, set } from "idb-keyval";
import { useCallback, useEffect, useRef, useState } from "react";
import { newDim, uid } from "../engine/factory";
import type { Item, Measure } from "../engine/types";
import { kDrawing } from "../store";
import { Cell, DeleteButton, Field, fq, Head, Sel, useModel, useNotify, useUpdate } from "../ui/kit";

type Tool = "cal" | "len" | "area" | "count" | null;
type Pt = { x: number; y: number };
const PDF_SCALE = 2;
let workerUrl = "";

async function renderSource(blob: Blob, page: number): Promise<{ canvas: HTMLCanvasElement; pages: number }> {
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
  const [calPx, setCalPx] = useState<number | null>(null);
  const [calLen, setCalLen] = useState("");
  const [loading, setLoading] = useState(false);
  const [missing, setMissing] = useState(false);
  const items = p.items.filter((i): i is Item => i.kind === "item");
  const [target, setTarget] = useState(items[0]?.id || "");
  const src = useRef<HTMLCanvasElement | null>(null);
  const base = useRef<HTMLCanvasElement>(null);
  const ov = useRef<HTMLCanvasElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const dwg = p.drawings.find((x) => x.id === dwgId);
  const scale = dwg?.scales[page];
  const measures = p.measures.filter((m) => m.drawingId === dwgId && m.page === page);
  const [, force] = useState(0);

  // load + render drawing page
  useEffect(() => {
    let alive = true;
    src.current = null; setMissing(false); force((n) => n + 1);
    if (!dwg) return;
    setLoading(true);
    (async () => {
      try {
        const blob: Blob | undefined = await get(kDrawing(dwg.id));
        if (!blob) { if (alive) setMissing(true); return; }
        const r = await renderSource(blob, page);
        if (!alive) return;
        src.current = r.canvas;
        if (sheet.current) setZoom(Math.min(1, (sheet.current.clientWidth - 8) / r.canvas.width));
        force((n) => n + 1);
      } catch { notify("That drawing couldn't be opened."); }
      finally { if (alive) setLoading(false); }
    })();
    return () => { alive = false; };
  }, [dwgId, page]); // eslint-disable-line react-hooks/exhaustive-deps

  const draw = useCallback(() => {
    const s = src.current, b = base.current, o = ov.current;
    if (!s || !b || !o) return;
    if (b.width !== s.width || b.height !== s.height) { b.width = o.width = s.width; b.height = o.height = s.height; }
    b.getContext("2d")!.drawImage(s, 0, 0);
    const g = o.getContext("2d")!;
    g.clearRect(0, 0, o.width, o.height);
    const cs = getComputedStyle(document.documentElement);
    const acc = cs.getPropertyValue("--accent").trim() || "#1e5a85", red = cs.getPropertyValue("--ddt").trim() || "#a8322a";
    const lw = Math.max(2, 2 / zoom), fs = Math.max(12, 13 / zoom);
    const path = (q: Pt[], col: string, closed: boolean, fill: boolean) => {
      if (!q.length) return;
      g.strokeStyle = col; g.lineWidth = lw; g.beginPath();
      q.forEach((pt, i) => (i ? g.lineTo(pt.x, pt.y) : g.moveTo(pt.x, pt.y)));
      if (closed) g.closePath();
      if (fill) { g.globalAlpha = 0.18; g.fillStyle = col; g.fill(); g.globalAlpha = 1; }
      g.stroke();
      q.forEach((pt) => { g.fillStyle = col; g.beginPath(); g.arc(pt.x, pt.y, lw * 2, 0, 7); g.fill(); });
    };
    for (const m of measures) {
      if (m.type === "count") m.pts.forEach((pt) => { g.fillStyle = acc; g.beginPath(); g.arc(pt.x, pt.y, lw * 3.5, 0, 7); g.fill(); });
      else path(m.pts, acc, m.type === "area", m.type === "area");
      const pt = m.pts[0];
      g.font = `600 ${fs}px sans-serif`; g.fillStyle = acc;
      g.fillText(`${m.desc}: ${fq(m.value)} ${m.unit}`, pt.x + 8, pt.y - 8);
    }
    if (tool) path(pts, red, tool === "area" && pts.length > 2, false);
  }, [measures, pts, tool, zoom]);
  useEffect(draw);

  const live = () => {
    if (!tool) return "";
    if (tool === "count") return `${pts.length} nr`;
    if (tool === "cal") return `${pts.length}/2 points`;
    if (!scale) return "Calibrate this sheet first";
    return tool === "len" ? `${fq(pathLen(pts) * scale)} m` : `${fq(polyArea(pts) * scale * scale)} m²`;
  };
  const finish = (q: Pt[] = pts) => {
    const pts = q;
    if (!tool || tool === "cal" || !dwg) return;
    if ((tool === "len" || tool === "area") && !scale) { notify("Calibrate first: pick two points a known distance apart."); return; }
    let value = 0, unit = "nr";
    if (tool === "count") { if (!pts.length) return; value = pts.length; }
    else if (tool === "len") { if (pts.length < 2) return; value = pathLen(pts) * scale!; unit = "m"; }
    else { if (pts.length < 3) return; value = polyArea(pts) * scale! * scale!; unit = "m²"; }
    const m: Measure = { id: uid(), drawingId: dwg.id, page, type: tool, pts, value, unit, desc: `M${p.measures.length + 1}` };
    update((x) => { x.measures.push(m); });
    setPts([]);
  };
  const click = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!tool) return;
    const o = e.currentTarget, r = o.getBoundingClientRect();
    const pt = { x: ((e.clientX - r.left) / r.width) * o.width, y: ((e.clientY - r.top) / r.height) * o.height };
    const next = [...pts, pt];
    setPts(next);
    if (tool === "cal" && next.length === 2) setCalPx(dist(next[0], next[1]));
  };
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === "INPUT") return;
      if (e.key === "Enter") finish();
      if (e.key === "Escape") { setPts([]); setCalPx(null); }
      if (e.key === "Backspace") setPts((q) => q.slice(0, -1));
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });

  const upload = async (f: File) => {
    const isPdf = f.type === "application/pdf" || /\.pdf$/i.test(f.name);
    const blob = isPdf ? new Blob([await f.arrayBuffer()], { type: "application/pdf" }) : f;
    try {
      setLoading(true);
      const r = await renderSource(blob, 1);
      const id = uid();
      await set(kDrawing(id), blob);
      update((x) => { x.drawings.push({ id, name: f.name, pages: r.pages, scales: {} }); });
      setDwgId(id); setPage(1); setTool("cal"); setPts([]);
    } catch { notify("That file couldn't be opened as a drawing. Use a PDF or an image."); setLoading(false); }
  };
  const send = (m: Measure) => {
    const it = items.find((i) => i.id === target);
    if (!it) return;
    update((x) => {
      const t = x.items.find((i) => i.id === it.id) as Item;
      const dd = newDim({ desc: `${m.desc} (${dwg?.name || "drawing"} p${m.page})`, measureId: m.id });
      if (m.type === "count") dd.times = m.value; else dd.l = +m.value.toFixed(3);
      t.dims.push(dd); t.qtyMode = "dims";
    });
    notify(`Added to ${it.ref} dimension sheet`);
  };
  const ready = !!src.current;
  const W = src.current ? src.current.width * zoom : 0, H = src.current ? src.current.height * zoom : 0;
  return (
    <>
      <Head eyebrow="On-screen quantity take-off" title="Measure from drawings">
        {p.drawings.length > 0 && <Sel label="Drawing" value={dwgId} options={p.drawings.map((x) => [x.id, x.name] as [string, string])} onChange={(v) => { setDwgId(v); setPage(1); setPts([]); setCalPx(null); }} />}
        {dwg && dwg.pages > 1 && <>
          <button onClick={() => setPage(page - 1)} disabled={page <= 1} aria-label="Previous sheet">‹</button>
          <span className="muted">Sheet {page} / {dwg.pages}</span>
          <button onClick={() => setPage(page + 1)} disabled={page >= dwg.pages} aria-label="Next sheet">›</button>
        </>}
        <label className="btn" htmlFor="to-file">Open drawing (PDF / image)</label>
        <input id="to-file" type="file" accept=".pdf,image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); e.target.value = ""; }} />
      </Head>
      <div className="split">
        <div className="stack">
          <div className="row">
            {([["cal", "Calibrate"], ["len", "Length"], ["area", "Area"], ["count", "Count"]] as const).map(([k, l]) =>
              <button key={k} className="toolbtn" aria-pressed={tool === k} disabled={!ready} onClick={() => { setTool(k); setPts([]); setCalPx(null); }}>{l}</button>)}
            <button onClick={() => finish()} disabled={!ready || !tool || tool === "cal"}>Finish (Enter)</button>
            <button className="ghost" onClick={() => setPts((q) => q.slice(0, -1))} disabled={!pts.length}>Undo point</button>
            <button className="ghost" onClick={() => setZoom((z) => Math.max(0.05, z / 1.25))} disabled={!ready} aria-label="Zoom out">−</button>
            <span className="status">{Math.round(zoom * 100)}%</span>
            <button className="ghost" onClick={() => setZoom((z) => Math.min(4, z * 1.25))} disabled={!ready} aria-label="Zoom in">+</button>
          </div>
          {calPx && (
            <div className="panel row">
              <span>Real distance between the two points</span>
              <input aria-label="Calibration length in metres" className="num" placeholder="metres" value={calLen} onChange={(e) => setCalLen(e.target.value)} style={{ width: 110 }} autoFocus />
              <button className="pri" onClick={() => {
                const L = parseFloat(calLen);
                if (!(L > 0) || !dwg) { notify("Enter the real length in metres."); return; }
                update((x) => { x.drawings.find((q) => q.id === dwg.id)!.scales[page] = L / calPx; });
                setCalPx(null); setPts([]); setTool("len"); setCalLen("");
                notify("Scale set for this sheet");
              }}>Set scale</button>
              <button className="ghost" onClick={() => { setCalPx(null); setPts([]); }}>Cancel</button>
            </div>
          )}
          <div className="row">
            <span className={"status " + (scale ? "ok" : "")}>{dwg ? (scale ? `Scale set · 1 px = ${(scale * 1000).toFixed(2)} mm` : "Scale not set for this sheet") : ""}</span>
            <span className="status">{live()}</span>
          </div>
          <div className="sheet" ref={sheet}>
            {ready ? (
              <div className="layer" style={{ width: W, height: H }}>
                <canvas ref={base} style={{ width: W, height: H }} />
                <canvas ref={ov} className="ov" style={{ width: W, height: H }} onPointerDown={click} onDoubleClick={() => finish(pts.slice(0, -1))} />
              </div>
            ) : (
              <div className="msg"><div>
                <h3>{loading ? "Opening drawing…" : missing ? "Drawing file not in this browser" : "No drawing open"}</h3>
                <p>{missing ? "This estimate was restored from a backup or opened on another computer. Open the drawing file again; saved measurements stay." :
                  "Open a PDF sheet or a drawing image. Calibrate on a dimensioned line, then pick Length, Area or Count and click points. Press Enter or double-click to finish a measure, then send it to a BOQ item."}</p>
              </div></div>
            )}
          </div>
          <p className="note">Drawings are kept in this browser with the estimate. Measurements are saved in the estimate and exported with backups.</p>
        </div>
        <aside className="side panel stack">
          <h3>Measurements on this sheet</h3>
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
                        <button onClick={() => send(m)} disabled={!target}>Send</button>
                        <DeleteButton onDelete={() => update((x) => { x.measures = x.measures.filter((q) => q.id !== m.id); })} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="muted">Finished measures appear here.</p>}
          <p className="note">Length goes in the L column and area in L (W and D blank); count goes in Times. Add a depth on the item's dimension sheet to turn an area into a volume.</p>
          {dwg && <DeleteButton label="Remove drawing" what={`${dwg.name} and its measurements`} onDelete={() => {
            del(kDrawing(dwg.id)).catch(() => {});
            update((x) => { x.drawings = x.drawings.filter((q) => q.id !== dwg.id); x.measures = x.measures.filter((q) => q.drawingId !== dwg.id); });
            setDwgId("");
          }} />}
        </aside>
      </div>
    </>
  );
}
