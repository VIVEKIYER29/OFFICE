import { useEffect, useState } from 'react';
import type { Calendar, HistogramResult, Resource, ResourceType } from '@keystone/engine';
import { api } from '../api';
import type { Notify } from '../App';
import { fmtDate, round, uid } from '../util';

export function ResourcesView(props: { resources: Resource[]; calendars: Calendar[]; projectId: string | null; reload: () => void; notify: Notify }) {
  const [rows, setRows] = useState<Resource[]>(props.resources);
  const [sel, setSel] = useState<string | null>(props.resources[0]?.id ?? null);
  const [interval, setInterval] = useState('Week');
  const [hist, setHist] = useState<HistogramResult | null>(null);
  useEffect(() => setRows(props.resources), [props.resources]);
  useEffect(() => {
    if (!props.projectId || !sel) return setHist(null);
    api.histogram(props.projectId, sel, interval).then(setHist).catch(() => setHist(null));
  }, [props.projectId, sel, interval, props.resources]);

  const edit = (id: string, patch: Partial<Resource>) => setRows(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const save = async (r: Resource) => {
    try {
      await api.saveResource(r);
      props.reload();
    } catch (e) {
      props.notify((e as Error).message, true);
    }
  };

  return (
    <>
      <div className="toolbar">
        <button className="btn primary" onClick={async () => {
          const r: Resource = { id: uid(), code: 'RES-' + (rows.length + 1), name: 'New Resource', type: 'Labor', unitOfMeasure: 'h', pricePerUnit: 0, maxUnitsPerHour: 1, calendarId: null };
          await api.saveResource(r);
          props.reload();
          setSel(r.id);
        }}>+ Resource</button>
        <button className="btn danger" disabled={!sel} onClick={async () => {
          if (!sel || !confirm('Delete this resource?')) return;
          try {
            await api.deleteResource(sel);
            setSel(null);
            props.reload();
          } catch (e) {
            props.notify((e as Error).message, true);
          }
        }}>Delete</button>
        <span className="muted">Enterprise resource dictionary. Edits save when a field loses focus.</span>
      </div>
      <div className="page">
        <div className="card" style={{ padding: 0 }}>
          <table className="dt">
            <thead>
              <tr><th>Resource ID</th><th>Resource Name</th><th>Type</th><th>Unit of Measure</th><th className="num">Price / Unit</th><th className="num">Max Units / Time (per hour)</th><th>Calendar</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className={sel === r.id ? 'sel' : ''} onClick={() => setSel(r.id)}>
                  <td><input className="in" value={r.code} onChange={(e) => edit(r.id, { code: e.target.value })} onBlur={() => save(r)} /></td>
                  <td><input className="in" value={r.name} onChange={(e) => edit(r.id, { name: e.target.value })} onBlur={() => save(r)} /></td>
                  <td>
                    <select className="in" value={r.type} onChange={(e) => { const n = { ...r, type: e.target.value as ResourceType }; edit(r.id, n); save(n); }}>
                      <option>Labor</option><option>Nonlabor</option><option>Material</option>
                    </select>
                  </td>
                  <td><input className="in" value={r.unitOfMeasure} onChange={(e) => edit(r.id, { unitOfMeasure: e.target.value })} onBlur={() => save(r)} /></td>
                  <td className="num"><input className="in" type="number" value={r.pricePerUnit} onChange={(e) => edit(r.id, { pricePerUnit: Number(e.target.value) })} onBlur={() => save(r)} /></td>
                  <td className="num"><input className="in" type="number" step="0.1" value={r.maxUnitsPerHour} onChange={(e) => edit(r.id, { maxUnitsPerHour: Number(e.target.value) })} onBlur={() => save(r)} /></td>
                  <td>
                    <select className="in" value={r.calendarId || ''} onChange={(e) => { const n = { ...r, calendarId: e.target.value || null }; edit(r.id, n); save(n); }}>
                      <option value="">Project default</option>
                      {props.calendars.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="card">
          <div className="inline" style={{ justifyContent: 'space-between' }}>
            <h3 style={{ margin: 0 }}>Resource Usage Profile {hist ? `— ${hist.resource.code}` : ''} <span className="muted" style={{ fontWeight: 400 }}>(open project)</span></h3>
            <div className="inline">
              <div className="legend">
                <span><i style={{ background: 'var(--actual)' }} />Actual</span>
                <span><i style={{ background: 'var(--noncrit)' }} />Remaining (early)</span>
                <span><i style={{ background: 'var(--crit)', height: 2 }} />Limit</span>
              </div>
              <select className="in" value={interval} onChange={(e) => setInterval(e.target.value)}>
                <option>Day</option><option>Week</option><option>Month</option>
              </select>
            </div>
          </div>
          {!props.projectId ? <p className="muted">Open a project to see resource usage.</p> : hist ? <Histogram h={hist} /> : <p className="muted">Select a resource.</p>}
        </div>
      </div>
    </>
  );
}

function Histogram({ h }: { h: HistogramResult }) {
  const W = Math.max(1100, h.buckets.length * 26);
  const H = 240;
  const pad = { l: 56, b: 34, t: 10, r: 10 };
  const max = Math.max(1, ...h.buckets.map((b) => Math.max(b.actual + b.remaining, b.limit)));
  const bw = (W - pad.l - pad.r) / Math.max(1, h.buckets.length);
  const y = (v: number) => H - pad.b - (v / max) * (H - pad.b - pad.t);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);
  const step = Math.ceil(h.buckets.length / 16);
  return (
    <div style={{ overflowX: 'auto' }}>
      <svg width="100%" viewBox={`0 0 ${W} ${H}`} style={{ minWidth: Math.min(W, 1100) }}>
        {ticks.map((t, i) => (
          <g key={i}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke="#eceff3" />
            <text x={pad.l - 6} y={y(t) + 4} textAnchor="end" fontSize={10} fill="#6b7486">{round(t, 0).toLocaleString()}</text>
          </g>
        ))}
        {h.buckets.map((b, i) => {
          const x = pad.l + i * bw + 2;
          const w = Math.max(1, bw - 4);
          return (
            <g key={i}>
              <rect x={x} y={y(b.actual)} width={w} height={H - pad.b - y(b.actual)} fill="var(--actual)">
                <title>{`${fmtDate(b.start)}: actual ${round(b.actual)}, remaining ${round(b.remaining)}, limit ${round(b.limit)} ${h.resource.unitOfMeasure}`}</title>
              </rect>
              <rect x={x} y={y(b.actual + b.remaining)} width={w} height={y(b.actual) - y(b.actual + b.remaining)} fill="var(--noncrit)">
                <title>{`${fmtDate(b.start)}: remaining ${round(b.remaining)}`}</title>
              </rect>
              {b.limit > 0 && <line x1={x - 2} x2={x + w + 2} y1={y(b.limit)} y2={y(b.limit)} stroke="var(--crit)" strokeWidth={2} />}
              {i % step === 0 && <text x={x} y={H - pad.b + 14} fontSize={10} fill="#6b7486">{fmtDate(b.start)}</text>}
            </g>
          );
        })}
        <text x={8} y={pad.t + 8} fontSize={10} fill="#6b7486">{h.resource.unitOfMeasure}</text>
      </svg>
    </div>
  );
}
