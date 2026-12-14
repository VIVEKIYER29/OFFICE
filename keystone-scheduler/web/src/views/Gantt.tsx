import { memo, useEffect, useRef, useState } from 'react';
import { fromMin, intervalsFor, percentComplete, toMin, type Activity, type BaselineActivity, type Calendar, type Layout, type Project, type RelType } from '@keystone/engine';
import type { Row } from './ActivitiesView';

/** row height in px (Table Font and Row); bars are drawn for 24px rows and centred in taller ones */
export let ROW = 24;
let OFF = 0;
export function setRowHeight(h: number) {
  ROW = Math.max(20, Math.min(48, Math.round(h)));
  OFF = Math.round((ROW - 24) / 2);
}
export const HDR = 54;
const DAY = 1440;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WD = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
export const MIN_PPD = 0.06;
export const MAX_PPD = 80;

export interface GanttProps {
  rows: Row[];
  project: Project;
  baseline: Map<string, BaselineActivity> | null;
  baseline2: Map<string, BaselineActivity> | null;
  from: number;
  to: number;
  ppd: number; // pixels per day
  bars: Layout['bars'];
  spotlightUntil: string | null;
  selectedId: string | null;
  onSelect: (r: Row) => void;
  calendar?: Calendar;
  /** zoom by dragging the timescale: anchorTime stays under the pointer at clientX */
  onZoom: (ppd: number, anchorTime: number, clientX: number, done: boolean) => void;
  /** bar dragging: key 'start' (move) or 'finish' (stretch), value YYYY-MM-DD */
  onBarEdit: (activityId: string, key: 'start' | 'finish', date: string) => void;
  onLink: (predId: string, succId: string, type: RelType) => void;
  /** visible width of the Gantt pane: the timescale always fills it, so it can be dragged at any zoom */
  minWidth?: number;
  /** row height (forces a redraw when Table Font and Row changes) */
  rowHeight?: number;
  /** the scrolling pane, so the timescale keeps year / month labels in view */
  pane?: React.RefObject<HTMLDivElement>;
  /** View → Progress Line */
  progressLine?: boolean;
  /** View → Attachments → Curtain: shaded date ranges */
  curtains?: { id: string; from: string; to: string; color?: string; label?: string }[];
  /** View → Hint Help: detailed tooltip on bars */
  hint?: boolean;
  /** formats a date for tooltips (User Preferences) */
  fmt?: (iso: string | null | undefined) => string;
}

// ---------------------------------------------------------------- timescale
type Unit = 'day' | 'week' | 'month' | 'quarter' | 'year';
/**
 * Three-line timescale (P6 "Three Lines"): Year / Month / Day at day zoom. When squeezed, the lower
 * lines switch to coarser units so labels stay readable.
 */
export function scaleFor(ppd: number): { tiers: Unit[]; name: string } {
  if (ppd >= 16) return { tiers: ['year', 'month', 'day'], name: 'Days' };
  if (ppd >= 4.5) return { tiers: ['year', 'month', 'week'], name: 'Weeks' };
  if (ppd >= 1.4) return { tiers: ['year', 'quarter', 'month'], name: 'Months' };
  if (ppd >= 0.4) return { tiers: ['year', 'quarter', 'month'], name: 'Quarters' };
  return { tiers: ['year', 'quarter'], name: 'Years' };
}
function unitStart(t: number, u: Unit): number {
  const d = new Date(t * 60000);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  switch (u) {
    case 'day':
      return Math.floor(t / DAY) * DAY;
    case 'week': {
      const day = Math.floor(t / DAY) * DAY;
      return day - ((new Date(day * 60000).getUTCDay() + 6) % 7) * DAY; // Monday
    }
    case 'month':
      return Date.UTC(y, m, 1) / 60000;
    case 'quarter':
      return Date.UTC(y, m - (m % 3), 1) / 60000;
    case 'year':
      return Date.UTC(y, 0, 1) / 60000;
  }
}
function unitNext(t: number, u: Unit): number {
  const d = new Date(t * 60000);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  switch (u) {
    case 'day':
      return t + DAY;
    case 'week':
      return t + 7 * DAY;
    case 'month':
      return Date.UTC(y, m + 1, 1) / 60000;
    case 'quarter':
      return Date.UTC(y, m + 3, 1) / 60000;
    case 'year':
      return Date.UTC(y + 1, 0, 1) / 60000;
  }
}
function unitLabel(t: number, u: Unit, w: number, major: boolean): string {
  if (u === 'month' && !major) {
    const m = new Date(t * 60000).getUTCMonth();
    return w >= 26 ? MON[m] : w >= 9 ? MON[m].slice(0, 1) : '';
  }
  const d = new Date(t * 60000);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  switch (u) {
    case 'day':
      return w >= 26 ? `${WD[d.getUTCDay()]} ${d.getUTCDate()}` : String(d.getUTCDate());
    case 'week':
      return String(d.getUTCDate());
    case 'month':
      if (major) return w >= 70 ? `${MON[m]} ${y}` : `${MON[m]} ${String(y).slice(2)}`;
      return w >= 26 ? MON[m] : MON[m].slice(0, 1);
    case 'quarter':
      return major ? `Q${Math.floor(m / 3) + 1} ${y}` : w >= 16 ? `Q${Math.floor(m / 3) + 1}` : '';
    case 'year':
      return w >= 34 ? String(y) : w >= 16 ? `'${String(y).slice(2)}` : '';
  }
}
function ticks(from: number, to: number, u: Unit) {
  const out: { t: number; e: number }[] = [];
  let g = 0;
  for (let t = unitStart(from, u); t < to && g++ < 20000; ) {
    const e = unitNext(t, u);
    out.push({ t, e });
    t = e;
  }
  return out;
}

const dayStr = (t: number) => fromMin(t).slice(0, 10);

export const Gantt = memo(function Gantt(p: GanttProps) {
  const { rows, from, ppd, bars } = p;
  const x = (s: string | null | undefined) => (s ? ((toMin(s) - from) / DAY) * ppd : 0);
  const tAt = (px: number) => from + (px / ppd) * DAY;
  const width = Math.max(200, ((p.to - from) / DAY) * ppd, p.minWidth || 0);
  const to = from + (width / ppd) * DAY;
  const height = rows.length * ROW;
  const dd = x(p.project.dataDate);
  const svgRef = useRef<SVGSVGElement>(null);
  const hdrRef = useRef<SVGSVGElement>(null);

  // ---- timescale ----
  const sc = scaleFor(ppd);
  const px = (t: number) => ((t - from) / DAY) * ppd;
  const lowest = sc.tiers[sc.tiers.length - 1];
  const gridTicks = ticks(from, to, lowest).map((k) => ({ x: px(k.t), w: px(k.e) - px(k.t), t: k.t }));
  const shade: number[] = [];
  if (p.calendar && ppd >= 3) for (let t = Math.floor(from / DAY) * DAY; t < to; t += DAY) if (intervalsFor(p.calendar, t).length === 0) shade.push(px(t));

  // ---- zoom by dragging the timescale header (P6) ----
  const startZoom = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const r = hdrRef.current!.getBoundingClientRect();
    const anchor = tAt(e.clientX - r.left);
    const x0 = e.clientX;
    const p0 = ppd;
    let last = p0;
    document.body.classList.add('zooming');
    const move = (ev: MouseEvent) => {
      last = Math.max(MIN_PPD, Math.min(MAX_PPD, p0 * Math.exp((ev.clientX - x0) / 160)));
      p.onZoom(last, anchor, ev.clientX, false);
    };
    const up = (ev: MouseEvent) => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      document.body.classList.remove('zooming');
      p.onZoom(last, anchor, ev.clientX, true);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  // ---- bar dragging: move / stretch / link ----
  type Drag = { mode: 'move' | 'resize' | 'link'; a: Activity; row: number; x0: number; x: number; y: number; side: 'start' | 'finish'; bx: number; bw: number };
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  dragRef.current = drag;
  const rowIndex = new Map<string, number>();
  rows.forEach((r, i) => r.kind === 'act' && rowIndex.set(r.act.id, i));
  const span = (a: Activity) => {
    const s = a.type === 'FinishMilestone' ? a.finish : a.status === 'InProgress' ? a.actualStart : a.start;
    const f = a.type === 'StartMilestone' ? a.start : a.finish;
    return { s: x(s), f: x(f) };
  };
  useEffect(() => {
    if (!drag) return;
    const pos = (ev: MouseEvent) => {
      const r = svgRef.current!.getBoundingClientRect();
      return { x: ev.clientX - r.left, y: ev.clientY - r.top };
    };
    const move = (ev: MouseEvent) => {
      const d = dragRef.current;
      if (d) setDrag({ ...d, ...pos(ev) });
    };
    const up = (ev: MouseEvent) => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      const d = dragRef.current;
      setDrag(null);
      if (!d) return;
      const { x: mx, y: my } = pos(ev);
      const dx = mx - d.x0;
      if (d.mode !== 'link' && Math.abs(dx) < 3) return; // just a click
      if (d.mode === 'move') {
        const t = tAt(d.bx + dx);
        p.onBarEdit(d.a.id, 'start', dayStr(Math.round(t / DAY) * DAY));
      } else if (d.mode === 'resize') {
        const end = tAt(d.bx + d.bw + dx);
        const lastDay = Math.max(Math.round(end / DAY) * DAY - DAY, Math.floor(tAt(d.bx) / DAY) * DAY);
        p.onBarEdit(d.a.id, 'finish', dayStr(lastDay));
      } else {
        const ri = Math.floor(my / ROW);
        const r = rows[ri];
        if (!r || r.kind !== 'act' || r.act.id === d.a.id || r.act.type === 'WBSSummary') return;
        const sp = span(r.act);
        const tSide = mx < (sp.s + sp.f) / 2 ? 'start' : 'finish';
        const type = `${d.side === 'finish' ? 'F' : 'S'}${tSide === 'start' ? 'S' : 'F'}` as RelType;
        p.onLink(d.a.id, r.act.id, type);
      }
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    return () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
  }, [drag !== null]); // eslint-disable-line react-hooks/exhaustive-deps

  const beginDrag = (e: React.MouseEvent, mode: Drag['mode'], a: Activity, row: number, side: Drag['side'] = 'finish') => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    p.onSelect(rows[row]);
    const r = svgRef.current!.getBoundingClientRect();
    const sp = span(a);
    const mx = e.clientX - r.left;
    setDrag({ mode, a, row, x0: mx, x: mx, y: e.clientY - r.top, side, bx: sp.s, bw: sp.f - sp.s });
  };

  // ---- bars ----
  const blBar = (key: string, b: BaselineActivity | undefined, a: Activity, y: number, color: string, dy: number) => {
    if (!b?.start || !b.finish) return null;
    if (a.type === 'StartMilestone' || a.type === 'FinishMilestone')
      return <path key={key} d={`M${x(a.type === 'StartMilestone' ? b.start : b.finish)},${y + dy - 2} l4,4 l-4,4 l-4,-4z`} fill={color} />;
    const bx = x(b.start);
    return <rect key={key} x={bx} y={y + dy} width={Math.max(2, x(b.finish) - bx)} height={3} fill={color} />;
  };
  const bar = (a: Activity, i: number) => {
    const y = i * ROW + OFF;
    const out: (JSX.Element | null)[] = [];
    const crit = a.critical;
    if (bars.baseline) out.push(blBar('bl', p.baseline?.get(a.id), a, y, 'var(--baseline)', 16));
    if (bars.baseline && p.baseline2) out.push(blBar('bl2', p.baseline2.get(a.id), a, y, '#8f7bd6', 20));
    const color = crit ? 'var(--crit)' : 'var(--noncrit)';
    const label = (lx: number) => (bars.labels ? <text key="t" x={lx} y={y + 14}>{a.name}</text> : null);
    if (a.type === 'StartMilestone' || a.type === 'FinishMilestone') {
      const t = a.type === 'StartMilestone' ? a.start : a.finish;
      const done = a.status === 'Completed';
      const mx = x(t);
      out.push(<path key="ms" d={`M${mx},${y + 4} l6,6 l-6,6 l-6,-6z`} fill={done ? 'var(--actual)' : crit ? 'var(--crit)' : '#2a2f3a'} />);
      out.push(label(mx + 9));
      return out;
    }
    if (a.type === 'WBSSummary') {
      const sx = x(a.start);
      out.push(<rect key="s" x={sx} y={y + 7} width={Math.max(2, x(a.finish) - sx)} height={6} fill="var(--summary)" />);
      return out;
    }
    if (a.type === 'LevelOfEffort') {
      const sx = x(a.start);
      out.push(<rect key="l" x={sx} y={y + 8} width={Math.max(2, x(a.finish) - sx)} height={6} fill="#9aa3b5" rx={1} />);
      if (bars.labels) out.push(<text key="t" x={x(a.finish) + 4} y={y + 15} fill="#6b7486">{a.name}</text>);
      return out;
    }
    if (a.unleveledStart && a.unleveledFinish && a.levelStart) {
      const ux = x(a.unleveledStart);
      out.push(<rect key="ul" x={ux} y={y + 5} width={Math.max(2, x(a.unleveledFinish) - ux)} height={10} fill="none" stroke="#9aa3b5" strokeDasharray="2 2" rx={1} />);
    }
    if (a.status === 'Completed') {
      const sx = x(a.actualStart);
      out.push(<rect key="a" x={sx} y={y + 5} width={Math.max(2, x(a.actualFinish) - sx)} height={10} fill="var(--actual)" rx={1} />);
    } else if (a.status === 'InProgress') {
      const sx = x(a.actualStart);
      out.push(<rect key="a" x={sx} y={y + 5} width={Math.max(1, dd - sx)} height={10} fill="var(--actual)" rx={1} />);
      const rx = x(a.remainingEarlyStart);
      out.push(<rect key="r" x={rx} y={y + 5} width={Math.max(2, x(a.earlyFinish) - rx)} height={10} fill={color} rx={1} />);
    } else if (a.earlyStart && a.earlyFinish) {
      const sx = x(a.earlyStart);
      out.push(<rect key="r" x={sx} y={y + 5} width={Math.max(2, x(a.earlyFinish) - sx)} height={10} fill={color} rx={1} />);
    }
    if (bars.progress && a.status !== 'NotStarted' && a.start && a.finish) {
      const sx = x(a.start);
      const w = (x(a.finish) - sx) * (percentComplete(a, p.project) / 100);
      out.push(<rect key="pg" x={sx} y={y + 9} width={Math.max(0, w)} height={2} fill="#111" />);
    }
    if (bars.float && a.status !== 'Completed' && a.earlyFinish && a.lateFinish && (a.totalFloat ?? 0) > 0) {
      const fx = x(a.earlyFinish);
      out.push(<line key="f" x1={fx} x2={x(a.lateFinish)} y1={y + 10} y2={y + 10} stroke="#7d8799" strokeDasharray="2 2" />);
      out.push(<line key="f2" x1={x(a.lateFinish)} x2={x(a.lateFinish)} y1={y + 7} y2={y + 13} stroke="#7d8799" />);
    }
    out.push(label(x(a.finish) + 5));
    return out;
  };

  // ---- interaction layer (hit areas on bars) ----
  const hits: JSX.Element[] = [];
  rows.forEach((r, i) => {
    if (r.kind !== 'act') return;
    const a = r.act;
    if (a.type === 'WBSSummary' || !a.start || !a.finish) return;
    const y = i * ROW + OFF;
    const sp = span(a);
    const isMs = a.type === 'StartMilestone' || a.type === 'FinishMilestone';
    const movable = a.status === 'NotStarted' && a.type !== 'LevelOfEffort';
    const stretch = a.status !== 'Completed' && !isMs && a.type !== 'LevelOfEffort';
    const bx = isMs ? sp.f - 6 : sp.s;
    const bw = isMs ? 12 : Math.max(4, sp.f - sp.s);
    hits.push(
      <rect
        key={'m' + a.id}
        x={bx}
        y={y + 3}
        width={bw}
        height={14}
        fill="transparent"
        style={{ cursor: movable ? 'move' : 'pointer' }}
        onMouseDown={(e) => (movable ? beginDrag(e, 'move', a, i) : (e.stopPropagation(), p.onSelect(r)))}
      >
        <title>{`${a.code} ${a.name}${p.hint ? hintText(a, p) : ''}\n${movable ? 'Drag to move (sets Start On or After)' : ''}${stretch ? '\nDrag the right end to change duration' : ''}`}</title>
      </rect>,
    );
    if (stretch) hits.push(<rect key={'s' + a.id} x={sp.f - 4} y={y + 3} width={8} height={14} fill="transparent" style={{ cursor: 'ew-resize' }} onMouseDown={(e) => beginDrag(e, 'resize', a, i)} />);
    if (a.id === p.selectedId && !drag) {
      for (const side of ['start', 'finish'] as const) {
        const hx = side === 'start' ? sp.s - 7 : sp.f + 7;
        hits.push(
          <circle key={side + a.id} cx={hx} cy={y + 10} r={4.5} className="link-handle" onMouseDown={(e) => beginDrag(e, 'link', a, i, side)}>
            <title>{`Drag to another bar to link from the ${side} (drop near the target's start or finish)`}</title>
          </circle>,
        );
      }
    }
  });

  // ---- drag preview ----
  let preview: JSX.Element | null = null;
  if (drag) {
    const dx = drag.x - drag.x0;
    const y = drag.row * ROW + OFF;
    if (drag.mode === 'move' || drag.mode === 'resize') {
      const gx = drag.mode === 'move' ? drag.bx + dx : drag.bx;
      const gw = drag.mode === 'move' ? drag.bw : Math.max(2, drag.bw + dx);
      const t = drag.mode === 'move' ? Math.round(tAt(gx) / DAY) * DAY : Math.round(tAt(gx + gw) / DAY) * DAY - DAY;
      preview = (
        <g pointerEvents="none">
          <rect x={gx} y={y + 3} width={gw} height={14} fill="rgba(47,111,177,.18)" stroke="var(--accent)" strokeDasharray="3 2" rx={2} />
          <rect x={(drag.mode === 'move' ? gx : gx + gw) + 4} y={y - 16} width={78} height={16} rx={3} fill="#1d2433" />
          <text x={(drag.mode === 'move' ? gx : gx + gw) + 9} y={y - 4} fill="#fff" style={{ fontSize: 10 }}>{(drag.mode === 'move' ? 'Start ' : 'Finish ') + dayStr(t).slice(5).split('-').reverse().join('/')}</text>
        </g>
      );
    } else {
      const sp = span(drag.a);
      const sx = drag.side === 'start' ? sp.s - 7 : sp.f + 7;
      preview = <line x1={sx} y1={y + 10} x2={drag.x} y2={drag.y} stroke="var(--accent)" strokeWidth={1.5} strokeDasharray="4 3" markerEnd="url(#arrd)" pointerEvents="none" />;
    }
  }

  const rels: JSX.Element[] = [];
  if (bars.relationships)
    for (const r of p.project.relationships) {
      const pi = rowIndex.get(r.predId);
      const si = rowIndex.get(r.succId);
      if (pi == null || si == null) continue;
      const pa = (rows[pi] as Extract<Row, { kind: 'act' }>).act;
      const sa = (rows[si] as Extract<Row, { kind: 'act' }>).act;
      const fromFinish = r.type === 'FS' || r.type === 'FF';
      const toStart = r.type === 'FS' || r.type === 'SS';
      const x1 = fromFinish ? x(pa.finish) : x(pa.start);
      const x2 = toStart ? x(sa.status === 'InProgress' ? sa.remainingEarlyStart : sa.start) : x(sa.finish);
      const y1 = pi * ROW + OFF + 10;
      const y2 = si * ROW + OFF + 10;
      const out = fromFinish ? x1 + 5 : x1 - 5;
      const into = toStart ? x2 - 5 : x2 + 5;
      const d = `M${x1},${y1} H${out} V${(y1 + y2) / 2} H${into} V${y2} H${x2}`;
      const stroke = r.driving ? (pa.critical && sa.critical ? 'var(--crit)' : '#2a2f3a') : '#8b93a3';
      rels.push(<path key={r.id} d={d} fill="none" stroke={stroke} strokeWidth={r.driving ? 1.1 : 0.9} strokeDasharray={r.driving ? undefined : '3 2'} markerEnd={`url(#arr${r.driving ? (pa.critical && sa.critical ? 'c' : 'd') : 'n'})`} />);
    }

  const spotX = bars.spotlight && p.spotlightUntil ? x(p.spotlightUntil) : null;
  /** P6 progress line: through the data date, bending to where each in-progress activity's progress has reached */
  const progressPath = () => {
    const pts: string[] = [];
    rows.forEach((r, i) => {
      const yc = i * ROW + ROW / 2;
      let px2 = dd;
      if (r.kind === 'act' && r.act.status === 'InProgress' && r.act.actualStart && r.act.finish) {
        const s = x(r.act.actualStart);
        const f = x(r.act.finish);
        px2 = s + (percentComplete(r.act, p.project) / 100) * (f - s);
      }
      pts.push(`${pts.length ? 'L' : 'M'}${px2},${yc}`);
    });
    return pts.join(' ');
  };
  const gridLines = gridTicks.length && gridTicks[0].w >= 6 ? gridTicks : ticks(from, to, sc.tiers[Math.max(0, sc.tiers.length - 2)]).map((k) => ({ x: px(k.t), w: 0, t: k.t }));

  return (
    <div className="gantt" style={{ width }}>
      <div className="hdr" title="Drag left or right to zoom the timescale (Ctrl + mouse wheel also zooms)">
        <TimeHeader svgRef={hdrRef} from={from} to={to} ppd={ppd} width={width} dd={dd} tiers={sc.tiers} onMouseDown={startZoom} pane={p.pane} />
      </div>
      <svg ref={svgRef} width={width} height={height} style={{ display: 'block' }} className={drag ? 'dragging' : undefined}>
        <defs>
          {[['c', 'var(--crit)'], ['d', '#2a2f3a'], ['n', '#8b93a3']].map(([k, c]) => (
            <marker key={k} id={`arr${k}`} markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
              <path d="M0,0 L6,3 L0,6z" fill={c} />
            </marker>
          ))}
        </defs>
        {shade.map((sx, i) => <rect key={i} x={sx} y={0} width={ppd} height={height} fill="#f3f4f7" />)}
        {spotX != null && spotX > dd && <rect x={dd} y={0} width={spotX - dd} height={height} fill="#fff3c4" opacity={0.7} />}
        {(p.curtains || []).filter((c) => c.from && c.to && c.to > c.from).map((c) => (
          <g key={'cu' + c.id} pointerEvents="none">
            <rect x={x(c.from)} y={0} width={Math.max(1, x(c.to) - x(c.from))} height={height} fill={c.color || '#c9b8e8'} opacity={0.35} />
            {c.label && <text x={x(c.from) + 4} y={12} fontSize={10} fill="#5a4a7a">{c.label}</text>}
          </g>
        ))}
        {rows.map((r, i) =>
          r.kind === 'group' ? (
            <rect key={'b' + i} x={0} y={i * ROW} width={width} height={ROW} fill={r.depth === 0 ? 'var(--wbs1)' : r.depth === 1 ? 'var(--wbs2)' : 'var(--wbs3)'} opacity={0.55} />
          ) : r.act.id === p.selectedId ? (
            <rect key={'b' + i} x={0} y={i * ROW} width={width} height={ROW} fill="var(--sel)" />
          ) : null,
        )}
        {gridLines.map((m, i) => <line key={'g' + i} x1={m.x} x2={m.x} y1={0} y2={height} stroke="#e8ebf0" />)}
        {rows.map((r, i) => (
          <rect key={'h' + i} x={0} y={i * ROW} width={width} height={ROW} fill="transparent" onClick={() => p.onSelect(r)} />
        ))}
        {rels}
        {rows.map((r, i) => {
          if (r.kind === 'act') return <g key={i} pointerEvents="none">{bar(r.act, i)}</g>;
          if (!r.start || !r.finish) return null;
          const sx = x(r.start);
          const w = Math.max(2, x(r.finish) - sx);
          const y = i * ROW + OFF;
          return (
            <g key={i} pointerEvents="none">
              <rect x={sx} y={y + 8} width={w} height={5} fill={r.color || 'var(--summary)'} />
              <path d={`M${sx},${y + 8} v9 l5,-4z M${sx + w},${y + 8} v9 l-5,-4z`} fill={r.color || 'var(--summary)'} />
            </g>
          );
        })}
        <line x1={dd} x2={dd} y1={0} y2={height} stroke="#2f6fb1" strokeWidth={1.5} strokeDasharray="6 3" pointerEvents="none" />
        {p.progressLine && <path d={progressPath()} fill="none" stroke="#d2483c" strokeWidth={1.6} pointerEvents="none" />}
        {hits}
        {preview}
      </svg>
    </div>
  );
});

/** Three-line timescale header. Re-renders on horizontal scroll only (not the whole chart) so the
 * labels of long units (a year at day zoom is ~9000px wide) stay visible at the left edge. */
function TimeHeader(p: { svgRef: React.RefObject<SVGSVGElement>; from: number; to: number; ppd: number; width: number; dd: number; tiers: Unit[]; onMouseDown: (e: React.MouseEvent) => void; pane?: React.RefObject<HTMLDivElement> }) {
  const [view, setView] = useState({ left: 0, w: 4000 });
  useEffect(() => {
    const el = p.pane?.current;
    if (!el) return;
    let raf = 0;
    const on = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => setView({ left: el.scrollLeft, w: el.clientWidth }));
    };
    on();
    el.addEventListener('scroll', on, { passive: true });
    window.addEventListener('resize', on);
    return () => {
      el.removeEventListener('scroll', on);
      window.removeEventListener('resize', on);
      cancelAnimationFrame(raf);
    };
  }, [p.pane]);
  const px = (t: number) => ((t - p.from) / DAY) * p.ppd;
  // only draw what is on screen (+ a margin): keeps day-level scales fast on long timelines
  const vFrom = p.from + ((view.left - 400) / p.ppd) * DAY;
  const vTo = p.from + ((view.left + view.w + 400) / p.ppd) * DAY;
  const n = p.tiers.length;
  const rowH = HDR / n;
  return (
    <svg ref={p.svgRef} width={p.width} height={HDR} onMouseDown={p.onMouseDown} style={{ cursor: 'ew-resize', display: 'block' }}>
      {p.tiers.map((u, row) => {
        const y0 = row * rowH;
        const isLow = row === n - 1;
        return (
          <g key={row}>
            {row > 0 && <line x1={0} x2={p.width} y1={y0} y2={y0} stroke="#c8ced8" />}
            {ticks(Math.max(p.from, vFrom), Math.min(p.to, vTo), u).map((k, i) => {
              const x = px(k.t);
              const w = px(k.e) - x;
              const lx = row < n - 1 ? Math.max(x, view.left) : x; // sticky labels for year / month
              const label = unitLabel(k.t, u, row < n - 1 ? Math.min(w, x + w - lx) : w, false);
              return (
                <g key={i}>
                  <line x1={x} x2={x} y1={y0} y2={y0 + rowH} stroke={isLow ? '#dde1e8' : '#c8ced8'} />
                  {label && w >= 9 && (
                    <text
                      x={u === 'day' ? x + w / 2 : lx + 3}
                      y={y0 + rowH - 5}
                      textAnchor={u === 'day' ? 'middle' : 'start'}
                      fill={isLow ? '#6b7486' : '#1d2433'}
                      style={{ fontWeight: row === 0 ? 700 : row < n - 1 ? 600 : 400 }}
                    >
                      {label}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        );
      })}
      <line x1={p.dd} x2={p.dd} y1={0} y2={HDR} stroke="#2f6fb1" strokeWidth={1.5} strokeDasharray="6 3" />
    </svg>
  );
}

/** View → Hint Help: extra lines on the bar tooltip */
function hintText(a: Activity, p: GanttProps): string {
  const f = p.fmt || ((d?: string | null) => (d ? d.replace('T', ' ') : ''));
  const hpd = p.calendar?.hoursPerDay || 8;
  const d = (h?: number | null) => (h == null ? '' : `${Math.round((h / hpd) * 10) / 10}d`);
  return [
    '',
    `Start ${f(a.start)}${a.actualStart ? ' A' : ''}   Finish ${f(a.finish)}${a.actualFinish ? ' A' : ''}`,
    `Orig. Dur ${d(a.originalDuration)}   Rem. Dur ${d(a.remainingDuration)}   % ${Math.round(percentComplete(a, p.project))}`,
    `Total Float ${d(a.totalFloat)}   Free Float ${d(a.freeFloat)}${a.critical ? '   CRITICAL' : ''}`,
  ].join('\n');
}
