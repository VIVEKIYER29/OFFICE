import { useEffect, useState } from 'react';
import type { EvmResult } from '@keystone/engine';
import { api } from '../api';
import type { Notify } from '../App';
import { fmtDate, money, ratio, round } from '../util';

export function EvmView(props: { projectId: string; notify: Notify }) {
  const [ev, setEv] = useState<EvmResult | null>(null);
  const [interval, setIntervalV] = useState('Month');
  const [cur, setCur] = useState('');
  useEffect(() => {
    api.evm(props.projectId, interval).then(setEv).catch((e) => props.notify(e.message, true));
    api.project(props.projectId).then((p) => setCur(p.currency || ''));
  }, [props.projectId, interval]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!ev) return <div className="page muted">Loading…</div>;
  const t = ev.totals;
  const k = (label: string, v: string, cls = '') => (
    <div className="kpi">
      <div className="k">{label}</div>
      <div className={'v ' + cls}>{v}</div>
    </div>
  );
  const idx = (x: number | null) => (x == null ? '' : x >= 1 ? 'pos' : x >= 0.9 ? '' : 'neg');
  return (
    <>
      <div className="toolbar">
        <b>Earned Value</b>
        <span className="muted">Data date {fmtDate(ev.dataDate)} · Baseline: {ev.baselineName}{cur ? ` · Currency: ${cur}` : ''}</span>
        <div className="grow" />
        <select className="in" value={interval} onChange={(e) => setIntervalV(e.target.value)}>
          <option>Week</option>
          <option>Month</option>
        </select>
      </div>
      <div className="page">
        <div className="kpis">
          {k('Budget at Completion (BAC)', money(t.bac))}
          {k('Planned Value (PV)', money(t.pv))}
          {k('Earned Value (EV)', money(t.ev))}
          {k('Actual Cost (AC)', money(t.ac))}
          {k('SPI = EV / PV', ratio(t.spi), idx(t.spi))}
          {k('CPI = EV / AC', ratio(t.cpi), idx(t.cpi))}
          {k('Schedule Variance (SV)', money(t.sv), t.sv < 0 ? 'neg' : 'pos')}
          {k('Cost Variance (CV)', money(t.cv), t.cv < 0 ? 'neg' : 'pos')}
          {k('EAC = AC + ETC', money(t.eac))}
          {k('EAC = BAC / CPI', money(t.eacCpi))}
          {k('VAC = BAC − EAC', money(t.vac), t.vac < 0 ? 'neg' : 'pos')}
          {k('TCPI', ratio(t.tcpi), t.tcpi && t.tcpi > 1.1 ? 'neg' : '')}
          {k('Planned % / Earned %', `${round(t.plannedComplete, 1)}% / ${round(t.actualComplete, 1)}%`)}
          {k('BEI', ratio(t.bei), idx(t.bei))}
        </div>
        <div className="card">
          <div className="inline" style={{ justifyContent: 'space-between' }}>
            <h3 style={{ margin: 0 }}>Cost S-Curve</h3>
            <div className="legend">
              <span><i style={{ background: 'var(--baseline)' }} />Baseline PV (cumulative)</span>
              <span><i style={{ background: 'var(--accent)' }} />Actual + remaining forecast</span>
              <span><i style={{ background: 'var(--noncrit)', borderRadius: 7 }} />EV at data date</span>
              <span><i style={{ background: 'var(--crit)', borderRadius: 7 }} />AC at data date</span>
            </div>
          </div>
          <SCurve ev={ev} cur={cur} />
        </div>
        <div className="card" style={{ padding: 0 }}>
          <table className="dt">
            <thead>
              <tr>
                <th>Activity ID</th><th>Activity Name</th><th className="num">% Comp</th><th className="num">BAC</th><th className="num">PV</th><th className="num">EV</th><th className="num">AC</th>
                <th className="num">SV</th><th className="num">CV</th><th className="num">SPI</th><th className="num">CPI</th><th className="num">EAC</th><th>BL Finish</th><th className="num">Var BL Fin (d)</th>
              </tr>
            </thead>
            <tbody>
              {ev.rows.map((r) => (
                <tr key={r.id}>
                  <td>{r.code}</td>
                  <td>{r.name}</td>
                  <td className="num">{round(r.pct, 1)}%</td>
                  <td className="num">{money(r.bac)}</td>
                  <td className="num">{money(r.pv)}</td>
                  <td className="num">{money(r.ev)}</td>
                  <td className="num">{money(r.ac)}</td>
                  <td className={'num ' + (r.sv < -0.5 ? 'neg' : '')}>{money(r.sv)}</td>
                  <td className={'num ' + (r.cv < -0.5 ? 'neg' : '')}>{money(r.cv)}</td>
                  <td className="num">{ratio(r.spi)}</td>
                  <td className="num">{ratio(r.cpi)}</td>
                  <td className="num">{money(r.eac)}</td>
                  <td>{fmtDate(r.blFinish)}</td>
                  <td className={'num ' + ((r.varFinishDays ?? 0) < 0 ? 'neg' : '')}>{r.varFinishDays == null ? '' : round(r.varFinishDays, 1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted">
          EV = BAC × activity % complete (per its % complete type). PV is the baseline budget spread linearly over working time between baseline start and finish. When no baseline is assigned, the current project is used as its own baseline.
        </p>
      </div>
    </>
  );
}

function SCurve({ ev, cur }: { ev: EvmResult; cur: string }) {
  const c = ev.curve;
  const W = Math.max(1100, c.length * 40);
  const H = 300;
  const pad = { l: 80, r: 16, t: 12, b: 36 };
  const max = Math.max(1, ...c.map((x) => Math.max(x.pvCum, x.forecastCum)), ev.totals.ac, ev.totals.eac);
  const X = (i: number) => pad.l + ((i + 1) / c.length) * (W - pad.l - pad.r);
  const Y = (v: number) => H - pad.b - (v / max) * (H - pad.t - pad.b);
  const line = (k: 'pvCum' | 'forecastCum') => `M${pad.l},${Y(0)} ` + c.map((x, i) => `L${X(i)},${Y(x[k])}`).join(' ');
  const di = c.findIndex((x) => x.evCum != null);
  const step = Math.ceil(c.length / 14);
  return (
    <div style={{ overflowX: 'auto' }}>
      <svg width="100%" viewBox={`0 0 ${W} ${H}`} style={{ minWidth: 700 }}>
        {[0, 0.25, 0.5, 0.75, 1].map((f, i) => (
          <g key={i}>
            <line x1={pad.l} x2={W - pad.r} y1={Y(f * max)} y2={Y(f * max)} stroke="#eceff3" />
            <text x={pad.l - 6} y={Y(f * max) + 4} textAnchor="end" fontSize={10} fill="#6b7486">{money(f * max)}</text>
          </g>
        ))}
        {c.map((x, i) => i % step === 0 && <text key={i} x={X(i) - 20} y={H - pad.b + 16} fontSize={10} fill="#6b7486">{fmtDate(x.start).slice(3)}</text>)}
        <path d={line('pvCum')} fill="none" stroke="var(--baseline)" strokeWidth={2.5} />
        <path d={line('forecastCum')} fill="none" stroke="var(--accent)" strokeWidth={2} strokeDasharray="5 3" />
        {di >= 0 && (
          <>
            <line x1={X(di)} x2={X(di)} y1={pad.t} y2={H - pad.b} stroke="#2f6fb1" strokeDasharray="4 3" />
            <circle cx={X(di)} cy={Y(ev.totals.ev)} r={5} fill="var(--noncrit)"><title>{`EV ${money(ev.totals.ev, cur)}`}</title></circle>
            <circle cx={X(di)} cy={Y(ev.totals.ac)} r={5} fill="var(--crit)"><title>{`AC ${money(ev.totals.ac, cur)}`}</title></circle>
            <text x={X(di) + 6} y={pad.t + 10} fontSize={10} fill="#2f6fb1">Data date</text>
          </>
        )}
      </svg>
    </div>
  );
}
