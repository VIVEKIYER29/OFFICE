import { memo } from 'react';
import { intervalsFor, percentComplete, toMin, type Activity, type BaselineActivity, type Calendar, type Layout, type Project } from '@keystone/engine';
import type { Row } from './ActivitiesView';

export const ROW = 24;
const DAY = 1440;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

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
}

export const Gantt = memo(function Gantt(p: GanttProps) {
  const { rows, from, to, ppd, bars } = p;
  const x = (s: string | null | undefined) => (s ? ((toMin(s) - from) / DAY) * ppd : 0);
  const width = Math.max(200, ((to - from) / DAY) * ppd);
  const height = rows.length * ROW;
  const dd = x(p.project.dataDate);

  // ---- timescale ----
  const months: { x: number; w: number; label: string }[] = [];
  const minor: { x: number; label: string }[] = [];
  const shade: number[] = [];
  for (let t = Math.floor(from / DAY) * DAY; t < to; t += DAY) {
    const d = new Date(t * 60000);
    const px = ((t - from) / DAY) * ppd;
    if (d.getUTCDate() === 1 || t === Math.floor(from / DAY) * DAY) {
      if (months.length) months[months.length - 1].w = px - months[months.length - 1].x;
      months.push({ x: px, w: 0, label: ppd < 1.2 ? `${MON[d.getUTCMonth()].slice(0, 1)}${d.getUTCMonth() === 0 ? String(d.getUTCFullYear()).slice(2) : ''}` : `${MON[d.getUTCMonth()]} ${d.getUTCFullYear()}` });
    }
    if (ppd >= 14) minor.push({ x: px, label: String(d.getUTCDate()) });
    else if (ppd >= 3 && d.getUTCDay() === 1) minor.push({ x: px, label: String(d.getUTCDate()) });
    if (p.calendar && ppd >= 3 && intervalsFor(p.calendar, t).length === 0) shade.push(px);
  }
  if (months.length) months[months.length - 1].w = width - months[months.length - 1].x;

  const rowIndex = new Map<string, number>();
  rows.forEach((r, i) => r.kind === 'act' && rowIndex.set(r.act.id, i));

  const blBar = (key: string, b: BaselineActivity | undefined, a: Activity, y: number, color: string, dy: number) => {
    if (!b?.start || !b.finish) return null;
    if (a.type === 'StartMilestone' || a.type === 'FinishMilestone')
      return <path key={key} d={`M${x(a.type === 'StartMilestone' ? b.start : b.finish)},${y + dy - 2} l4,4 l-4,4 l-4,-4z`} fill={color} />;
    const bx = x(b.start);
    return <rect key={key} x={bx} y={y + dy} width={Math.max(2, x(b.finish) - bx)} height={3} fill={color} />;
  };

  const bar = (a: Activity, i: number) => {
    const y = i * ROW;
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
      // ghost of the unlevelled position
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
      const y1 = pi * ROW + 10;
      const y2 = si * ROW + 10;
      const out = fromFinish ? x1 + 5 : x1 - 5;
      const into = toStart ? x2 - 5 : x2 + 5;
      const d = `M${x1},${y1} H${out} V${(y1 + y2) / 2} H${into} V${y2} H${x2}`;
      const stroke = r.driving ? (pa.critical && sa.critical ? 'var(--crit)' : '#2a2f3a') : '#8b93a3';
      rels.push(<path key={r.id} d={d} fill="none" stroke={stroke} strokeWidth={r.driving ? 1.1 : 0.9} strokeDasharray={r.driving ? undefined : '3 2'} markerEnd={`url(#arr${r.driving ? (pa.critical && sa.critical ? 'c' : 'd') : 'n'})`} />);
    }

  const spotX = bars.spotlight && p.spotlightUntil ? x(p.spotlightUntil) : null;

  return (
    <div className="gantt" style={{ width }}>
      <div className="hdr">
        <svg width={width} height={48}>
          {months.map((m, i) => (
            <g key={i}>
              <line x1={m.x} x2={m.x} y1={0} y2={48} stroke="#c8ced8" />
              <text x={m.x + 4} y={17} style={{ fontWeight: 600 }}>{m.w > 24 ? m.label : ''}</text>
            </g>
          ))}
          <line x1={0} x2={width} y1={24} y2={24} stroke="#c8ced8" />
          {minor.map((m, i) => (
            <g key={i}>
              <line x1={m.x} x2={m.x} y1={24} y2={48} stroke="#dde1e8" />
              <text x={m.x + 2} y={40} fill="#6b7486">{m.label}</text>
            </g>
          ))}
        </svg>
      </div>
      <svg width={width} height={height} style={{ display: 'block' }}>
        <defs>
          {[['c', 'var(--crit)'], ['d', '#2a2f3a'], ['n', '#8b93a3']].map(([k, c]) => (
            <marker key={k} id={`arr${k}`} markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
              <path d="M0,0 L6,3 L0,6z" fill={c} />
            </marker>
          ))}
        </defs>
        {shade.map((sx, i) => <rect key={i} x={sx} y={0} width={ppd} height={height} fill="#f3f4f7" />)}
        {spotX != null && spotX > dd && <rect x={dd} y={0} width={spotX - dd} height={height} fill="#fff3c4" opacity={0.7} />}
        {rows.map((r, i) =>
          r.kind === 'group' ? (
            <rect key={'b' + i} x={0} y={i * ROW} width={width} height={ROW} fill={r.depth === 0 ? 'var(--wbs1)' : r.depth === 1 ? 'var(--wbs2)' : 'var(--wbs3)'} opacity={0.55} />
          ) : r.act.id === p.selectedId ? (
            <rect key={'b' + i} x={0} y={i * ROW} width={width} height={ROW} fill="var(--sel)" />
          ) : null,
        )}
        {months.map((m, i) => <line key={'g' + i} x1={m.x} x2={m.x} y1={0} y2={height} stroke="#e4e7ec" />)}
        {rows.map((r, i) => (
          <rect key={'h' + i} x={0} y={i * ROW} width={width} height={ROW} fill="transparent" onClick={() => p.onSelect(r)} />
        ))}
        {rels}
        {rows.map((r, i) => {
          if (r.kind === 'act') return <g key={i} pointerEvents="none">{bar(r.act, i)}</g>;
          if (!r.start || !r.finish) return null;
          const sx = x(r.start);
          const w = Math.max(2, x(r.finish) - sx);
          const y = i * ROW;
          return (
            <g key={i} pointerEvents="none">
              <rect x={sx} y={y + 8} width={w} height={5} fill={r.color || 'var(--summary)'} />
              <path d={`M${sx},${y + 8} v9 l5,-4z M${sx + w},${y + 8} v9 l-5,-4z`} fill={r.color || 'var(--summary)'} />
            </g>
          );
        })}
        <line x1={dd} x2={dd} y1={0} y2={height} stroke="#2f6fb1" strokeWidth={1.5} strokeDasharray="6 3" />
      </svg>
    </div>
  );
});
