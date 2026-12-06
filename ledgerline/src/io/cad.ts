import DxfParser from "dxf-parser";

/* DXF drawings (AutoCAD, BricsCAD, ZWCAD, progeCAD, DraftSight, LibreCAD … all save DXF).
   The drawing is flattened to polylines in drawing units, then rasterised once; measurements
   use real drawing units, so no calibration is needed. */

export type Pt = { x: number; y: number };
export interface CadPath { pts: Pt[]; closed: boolean; layer: string; color: string; snaps: Pt[] }
export interface CadText { x: number; y: number; h: number; rot: number; text: string; layer: string; color: string }
export interface CadLayer { name: string; color: string; count: number }
export interface CadModel {
  paths: CadPath[];
  texts: CadText[];
  layers: CadLayer[];
  ext: { minX: number; minY: number; maxX: number; maxY: number };
  insunits: number;
}

/** Metres per drawing unit for DXF $INSUNITS codes. */
export const UNITS: { code: number; label: string; m: number }[] = [
  { code: 4, label: "Millimetres", m: 0.001 }, { code: 5, label: "Centimetres", m: 0.01 }, { code: 6, label: "Metres", m: 1 },
  { code: 1, label: "Inches", m: 0.0254 }, { code: 2, label: "Feet", m: 0.3048 }, { code: 3, label: "Miles", m: 1609.344 },
  { code: 7, label: "Kilometres", m: 1000 }, { code: 14, label: "Decimetres", m: 0.1 }
];
export const unitM = (code: number) => UNITS.find((u) => u.code === code)?.m ?? 0.001;

type M = (p: Pt) => Pt; // transform from entity space to world
const ident: M = (p) => p;
const hex = (rgb: number | undefined) => (rgb == null ? "" : "#" + rgb.toString(16).padStart(6, "0"));

function bulgeArc(a: Pt, b: Pt, bulge: number): Pt[] {
  const dx = b.x - a.x, dy = b.y - a.y, c = Math.hypot(dx, dy);
  if (!bulge || c === 0) return [b];
  const th = 4 * Math.atan(bulge);
  const r = c / (2 * Math.sin(th / 2));
  const h = r * Math.cos(th / 2);
  const cx = (a.x + b.x) / 2 - (dy / c) * h, cy = (a.y + b.y) / 2 + (dx / c) * h;
  const a1 = Math.atan2(a.y - cy, a.x - cx), R = Math.abs(r);
  const n = Math.max(4, Math.ceil(Math.abs(th) / (Math.PI / 90)));
  const out: Pt[] = [];
  for (let i = 1; i <= n; i++) { const t = a1 + (th * i) / n; out.push({ x: cx + R * Math.cos(t), y: cy + R * Math.sin(t) }); }
  out[out.length - 1] = b;
  return out;
}
function arcPts(cx: number, cy: number, r: number, a0: number, a1: number): Pt[] {
  let sweep = a1 - a0;
  while (sweep <= 0) sweep += Math.PI * 2;
  const n = Math.max(8, Math.ceil(sweep / (Math.PI / 90)));
  const out: Pt[] = [];
  for (let i = 0; i <= n; i++) { const t = a0 + (sweep * i) / n; out.push({ x: cx + r * Math.cos(t), y: cy + r * Math.sin(t) }); }
  return out;
}
/** B-spline evaluation (de Boor) for SPLINE entities with knots; falls back to fit or control points. */
function splinePts(e: any): Pt[] {
  const cp: Pt[] = e.controlPoints || [], k: number[] = e.knotValues || [], p = e.degreeOfSplineCurve || 3;
  if (cp.length > p && k.length === cp.length + p + 1) {
    const out: Pt[] = [];
    const lo = k[p], hi = k[cp.length];
    const n = Math.min(400, cp.length * 12);
    for (let s = 0; s <= n; s++) {
      const t = lo + ((hi - lo) * s) / n;
      let span = p;
      while (span < cp.length - 1 && t >= k[span + 1]) span++;
      const d = cp.slice(span - p, span + 1).map((q) => ({ x: q.x, y: q.y }));
      for (let r = 1; r <= p; r++)
        for (let j = p; j >= r; j--) {
          const i = span - p + j;
          const den = k[i + p - r + 1] - k[i];
          const al = den ? (t - k[i]) / den : 0;
          d[j] = { x: (1 - al) * d[j - 1].x + al * d[j].x, y: (1 - al) * d[j - 1].y + al * d[j].y };
        }
      out.push(d[p]);
    }
    return out;
  }
  return (e.fitPoints?.length ? e.fitPoints : cp).map((q: Pt) => ({ x: q.x, y: q.y }));
}
const stripMtext = (s: string) =>
  String(s || "").replace(/\\P/g, " ").replace(/\\[A-Za-z][^;\\]*;/g, "").replace(/[{}]/g, "").replace(/\\~/g, " ").trim();

export function parseDxf(text: string): CadModel {
  const d: any = new DxfParser().parseSync(text);
  if (!d) throw new Error("not a DXF file");
  const layerColor: Record<string, string> = {};
  for (const l of Object.values<any>(d.tables?.layer?.layers || {})) layerColor[l.name] = hex(l.color);
  const paths: CadPath[] = [], texts: CadText[] = [];
  const counts: Record<string, number> = {};

  function walk(ents: any[], tf: M, parentLayer: string, depth: number) {
    for (const e of ents || []) {
      if (e.inPaperSpace || e.visible === false) continue;
      const layer = e.layer === "0" && parentLayer ? parentLayer : e.layer || "0";
      const color = e.color != null && e.colorIndex !== 256 ? hex(e.color) : layerColor[layer] || "";
      const add = (raw: Pt[], closed: boolean, snaps?: Pt[]) => {
        if (raw.length < 1) return;
        const pts = raw.map(tf);
        paths.push({ pts, closed, layer, color, snaps: (snaps || raw).map(tf) });
        counts[layer] = (counts[layer] || 0) + 1;
      };
      switch (e.type) {
        case "LINE": add(e.vertices, false); break;
        case "LWPOLYLINE":
        case "POLYLINE": {
          const v: any[] = (e.vertices || []).filter((q: any) => q && Number.isFinite(q.x));
          if (!v.length) break;
          const closed = !!e.shape;
          const out: Pt[] = [{ x: v[0].x, y: v[0].y }];
          const segs = closed ? v.length : v.length - 1;
          for (let i = 0; i < segs; i++) {
            const a = v[i], b = v[(i + 1) % v.length];
            out.push(...bulgeArc(a, b, a.bulge || 0));
          }
          if (closed) out.pop(); // last point repeats the first
          add(out, closed, v.map((q) => ({ x: q.x, y: q.y })));
          break;
        }
        case "CIRCLE": {
          const p = arcPts(e.center.x, e.center.y, e.radius, 0, Math.PI * 2); p.pop();
          add(p, true, [e.center, { x: e.center.x + e.radius, y: e.center.y }, { x: e.center.x - e.radius, y: e.center.y }, { x: e.center.x, y: e.center.y + e.radius }, { x: e.center.x, y: e.center.y - e.radius }]);
          break;
        }
        case "ARC": { const p = arcPts(e.center.x, e.center.y, e.radius, e.startAngle, e.endAngle); add(p, false, [p[0], p[p.length - 1], e.center]); break; }
        case "ELLIPSE": {
          const mx = e.majorAxisEndPoint.x, my = e.majorAxisEndPoint.y, r = e.axisRatio;
          let a0 = e.startAngle ?? 0, a1 = e.endAngle ?? Math.PI * 2;
          if (a1 <= a0) a1 += Math.PI * 2;
          const full = Math.abs(a1 - a0 - Math.PI * 2) < 1e-6;
          const n = 180, p: Pt[] = [];
          for (let i = 0; i <= n; i++) { const t = a0 + ((a1 - a0) * i) / n; p.push({ x: e.center.x + mx * Math.cos(t) - r * my * Math.sin(t), y: e.center.y + my * Math.cos(t) + r * mx * Math.sin(t) }); }
          if (full) p.pop();
          add(p, full, [e.center, p[0], p[p.length - 1]]);
          break;
        }
        case "SPLINE": { const p = splinePts(e); add(p, !!e.closed, [p[0], p[p.length - 1]]); break; }
        case "SOLID": case "3DFACE": case "TRACE": {
          const v = (e.points || e.vertices || []).filter(Boolean);
          if (e.type === "SOLID" && v.length === 4) [v[2], v[3]] = [v[3], v[2]]; // SOLID vertex order is 1-2-4-3
          add(v, true);
          break;
        }
        case "POINT": add([e.position], false); break;
        case "TEXT": case "MTEXT": case "ATTRIB": {
          const pos = e.startPoint || e.position;
          if (!pos) break;
          const p = tf(pos), p2 = tf({ x: pos.x + 1, y: pos.y });
          const scale = Math.hypot(p2.x - p.x, p2.y - p.y);
          texts.push({ x: p.x, y: p.y, h: (e.textHeight || e.height || 2.5) * scale, rot: ((e.rotation || 0) * Math.PI) / 180 + Math.atan2(p2.y - p.y, p2.x - p.x),
            text: e.type === "MTEXT" ? stripMtext(e.text) : String(e.text || ""), layer, color });
          break;
        }
        case "INSERT": case "DIMENSION": {
          const name = e.type === "INSERT" ? e.name : e.block;
          const blk = d.blocks?.[name];
          if (!blk || depth > 8) break;
          const base = blk.position || { x: 0, y: 0 };
          if (e.type === "DIMENSION") { walk(blk.entities, tf, layer, depth + 1); break; }
          const sx = e.xScale ?? 1, sy = e.yScale ?? 1, rot = ((e.rotation || 0) * Math.PI) / 180;
          const cos = Math.cos(rot), sin = Math.sin(rot);
          const cols = Math.max(1, e.columnCount || 1), rows = Math.max(1, e.rowCount || 1);
          for (let ci = 0; ci < cols; ci++)
            for (let ri = 0; ri < rows; ri++) {
              const ox = ci * (e.columnSpacing || 0), oy = ri * (e.rowSpacing || 0);
              const local: M = (q) => {
                const x = (q.x - base.x) * sx + ox, y = (q.y - base.y) * sy + oy;
                return tf({ x: e.position.x + x * cos - y * sin, y: e.position.y + x * sin + y * cos });
              };
              walk(blk.entities, local, layer, depth + 1);
            }
          break;
        }
      }
    }
  }
  walk(d.entities, ident, "", 0);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const grow = (p: Pt) => { if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return; minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); };
  paths.forEach((p) => p.pts.forEach(grow));
  texts.forEach((t) => grow(t));
  if (!Number.isFinite(minX)) throw new Error("the drawing has no model-space geometry");
  const layerNames = new Set([...Object.keys(counts), ...texts.map((t) => t.layer)]);
  texts.forEach((t) => (counts[t.layer] = (counts[t.layer] || 0) + 1));
  const layers = [...layerNames].sort().map((name) => ({ name, color: layerColor[name] || "", count: counts[name] || 0 }));
  return { paths, texts, layers, ext: { minX, minY, maxX, maxY }, insunits: Number(d.header?.$INSUNITS) || 0 };
}

export interface CadRender {
  canvas: HTMLCanvasElement;
  k: number; // pixels per drawing unit
  paths: { pts: Pt[]; closed: boolean; layer: string }[]; // in canvas pixels, visible layers only
  snaps: Pt[]; // canvas pixels
}

/** Rasterise the model; the pixel grid depends only on the full extents, so stored measures stay valid when layers are toggled. */
export function renderCad(m: CadModel, hidden: Set<string>, maxPx = 5000): CadRender {
  const w = m.ext.maxX - m.ext.minX || 1, h = m.ext.maxY - m.ext.minY || 1;
  const pad = 0.03 * Math.max(w, h);
  const k = maxPx / (Math.max(w, h) + 2 * pad);
  const W = Math.ceil((w + 2 * pad) * k), H = Math.ceil((h + 2 * pad) * k);
  const px = (p: Pt): Pt => ({ x: (p.x - m.ext.minX + pad) * k, y: (m.ext.maxY - p.y + pad) * k });
  const canvas = document.createElement("canvas");
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext("2d")!;
  g.fillStyle = "#ffffff"; g.fillRect(0, 0, W, H);
  g.lineWidth = Math.max(1.2, maxPx / 2500); g.lineJoin = "round"; g.lineCap = "round";
  const ink = (c: string) => (!c || /^#f[0-9a-f]f[0-9a-f]f[0-9a-f]$/i.test(c) || c.toLowerCase() === "#ffffff" ? "#1b252c" : c);
  const paths: CadRender["paths"] = [], snaps: Pt[] = [];
  for (const p of m.paths) {
    if (hidden.has(p.layer)) continue;
    const q = p.pts.map(px);
    g.strokeStyle = ink(p.color);
    g.beginPath();
    if (q.length === 1) { g.arc(q[0].x, q[0].y, g.lineWidth * 1.5, 0, 7); g.fillStyle = ink(p.color); g.fill(); }
    else { q.forEach((pt, i) => (i ? g.lineTo(pt.x, pt.y) : g.moveTo(pt.x, pt.y))); if (p.closed) g.closePath(); g.stroke(); }
    paths.push({ pts: q, closed: p.closed, layer: p.layer });
    p.snaps.forEach((s) => snaps.push(px(s)));
  }
  g.textBaseline = "alphabetic";
  for (const t of m.texts) {
    if (hidden.has(t.layer) || !t.text) continue;
    const p = px(t), size = t.h * k;
    if (size < 2) continue;
    g.save(); g.translate(p.x, p.y); g.rotate(-t.rot);
    g.fillStyle = ink(t.color); g.font = `${size}px sans-serif`; g.fillText(t.text, 0, 0);
    g.restore();
  }
  return { canvas, k, paths, snaps };
}

/** Distance from point to segment. */
export function segDist(p: Pt, a: Pt, b: Pt) {
  const dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

export function nearestPath(r: CadRender, p: Pt, tol: number, closedOnly = false) {
  let best: CadRender["paths"][number] | null = null, bd = tol;
  for (const path of r.paths) {
    if (closedOnly && !path.closed) continue;
    const q = path.pts;
    if (q.length === 1) { const dd = Math.hypot(p.x - q[0].x, p.y - q[0].y); if (dd < bd) { bd = dd; best = path; } continue; }
    const n = path.closed ? q.length : q.length - 1;
    for (let i = 0; i < n; i++) { const dd = segDist(p, q[i], q[(i + 1) % q.length]); if (dd < bd) { bd = dd; best = path; } }
  }
  return best;
}

export function nearestSnap(r: CadRender, p: Pt, tol: number): Pt | null {
  let best: Pt | null = null, bd = tol;
  for (const s of r.snaps) { const dd = Math.abs(s.x - p.x) + Math.abs(s.y - p.y); if (dd < bd) { bd = dd; best = s; } }
  return best;
}
