import { useEffect, useMemo, useState } from 'react';
import { compareSchedules, periodSummary, windowsAnalysis, type Baseline, type Calendar, type CompareResult, type Project } from '@keystone/engine';
import { api, type BaselineSummary } from '../api';
import type { Notify } from '../App';
import { fmtDate, money, round } from '../util';
import { buildXlsx, downloadBytes } from '../xlsx';

const fmtVal = (v: string | number | null) => (v == null ? '—' : typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v) ? fmtDate(v, true) : String(v));

/** Claim Digger: compare the current schedule with a baseline (or another project) */
export function ClaimDigger(props: { project: Project; calendars: Calendar[]; notify: Notify }) {
  const [bls, setBls] = useState<BaselineSummary[]>([]);
  const [projects, setProjects] = useState<{ id: string; code: string; name: string }[]>([]);
  const [src, setSrc] = useState('');
  const [res, setRes] = useState<CompareResult | null>(null);
  const [label, setLabel] = useState('');
  useEffect(() => {
    api.baselines(props.project.id).then(setBls);
    api.projects().then((ps) => setProjects(ps.filter((x) => x.id !== props.project.id)));
  }, [props.project.id]);
  const run = async () => {
    try {
      let before: Project | null = null;
      if (src.startsWith('bl:')) {
        const b = await api.baseline(src.slice(3));
        if (!b.snapshot) return props.notify('This baseline was saved before full snapshots were kept. Save a new baseline to compare.', true);
        before = b.snapshot;
        setLabel(`baseline “${b.name}”`);
      } else if (src.startsWith('pr:')) {
        before = await api.project(src.slice(3));
        setLabel(`project ${before.code}`);
      }
      if (before) setRes(compareSchedules(props.project, before, props.calendars));
    } catch (e) {
      props.notify((e as Error).message, true);
    }
  };
  const exportX = () => {
    if (!res) return;
    const rows: (string | number | null)[][] = [];
    res.project.forEach((c) => rows.push(['Project', '', c.field, fmtVal(c.before), fmtVal(c.after)]));
    res.added.forEach((a) => rows.push(['Added activity', a.code, a.name, '', '']));
    res.deleted.forEach((a) => rows.push(['Deleted activity', a.code, a.name, '', '']));
    res.changed.forEach((a) => a.changes.forEach((c) => rows.push(['Changed activity', a.code, c.field, fmtVal(c.before), fmtVal(c.after)])));
    res.relAdded.forEach((r) => rows.push(['Added relationship', '', r, '', '']));
    res.relDeleted.forEach((r) => rows.push(['Deleted relationship', '', r, '', '']));
    res.relChanged.forEach((r) => rows.push(['Changed relationship', '', r.rel, r.before, r.after]));
    downloadBytes(`${props.project.code}-schedule-comparison.xlsx`, buildXlsx('Comparison', ['Change', 'Activity ID', 'Field / Item', 'Before', 'After'], rows, [140, 90, 260, 160, 160]));
  };
  return (
    <div>
      <div className="card">
        <h3>Schedule Comparison (Claim Digger)</h3>
        <p className="muted" style={{ marginTop: 0 }}>Lists every activity and logic change between the current schedule and an earlier version: added and deleted activities, changed durations, dates, constraints and calendars, and added, deleted or changed relationships. Activities are matched by Activity ID.</p>
        <div className="inline">
          Compare current schedule with
          <select className="in" value={src} onChange={(e) => setSrc(e.target.value)} style={{ minWidth: 280 }}>
            <option value="">Select…</option>
            <optgroup label="Baselines of this project">
              {bls.map((b) => <option key={b.id} value={`bl:${b.id}`} disabled={!(b as BaselineSummary & { hasSnapshot?: boolean }).hasSnapshot}>{b.name} (DD {fmtDate(b.dataDate)})</option>)}
            </optgroup>
            <optgroup label="Other projects">
              {projects.map((x) => <option key={x.id} value={`pr:${x.id}`}>{x.code} – {x.name}</option>)}
            </optgroup>
          </select>
          <button className="btn primary" disabled={!src} onClick={run}>Compare</button>
          {res && <button className="btn" onClick={exportX}>Export to Excel</button>}
        </div>
      </div>
      {res && (
        <>
          <div className="kpis">
            {[
              ['Added activities', res.added.length],
              ['Deleted activities', res.deleted.length],
              ['Changed activities', res.changed.length],
              ['Added relationships', res.relAdded.length],
              ['Deleted relationships', res.relDeleted.length],
              ['Changed relationships', res.relChanged.length],
            ].map(([k, v]) => (
              <div className="kpi" key={k}><div className="k">{k}</div><div className="v">{v}</div></div>
            ))}
          </div>
          <div className="card" style={{ padding: 0 }}>
            <h3 style={{ padding: '12px 12px 0' }}>Changes compared with {label}</h3>
            <table className="dt">
              <thead><tr><th>Change</th><th>Activity ID</th><th>Field / Item</th><th>Before</th><th>After</th></tr></thead>
              <tbody>
                {res.project.map((c, i) => <tr key={'p' + i}><td>Project</td><td /><td>{c.field}</td><td>{fmtVal(c.before)}</td><td>{fmtVal(c.after)}</td></tr>)}
                {res.added.map((a) => <tr key={'a' + a.code}><td className="pos">Added activity</td><td>{a.code}</td><td>{a.name}</td><td /><td /></tr>)}
                {res.deleted.map((a) => <tr key={'d' + a.code}><td className="neg">Deleted activity</td><td>{a.code}</td><td>{a.name}</td><td /><td /></tr>)}
                {res.changed.flatMap((a) => a.changes.map((c, i) => <tr key={a.code + i}><td>Changed</td><td>{i === 0 ? a.code : ''}</td><td>{c.field}</td><td>{fmtVal(c.before)}</td><td>{fmtVal(c.after)}</td></tr>))}
                {res.relAdded.map((r) => <tr key={'ra' + r}><td className="pos">Added relationship</td><td /><td>{r}</td><td /><td /></tr>)}
                {res.relDeleted.map((r) => <tr key={'rd' + r}><td className="neg">Deleted relationship</td><td /><td>{r}</td><td /><td /></tr>)}
                {res.relChanged.map((r) => <tr key={'rc' + r.rel}><td>Changed relationship</td><td /><td>{r.rel}</td><td>{r.before}</td><td>{r.after}</td></tr>)}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

/** Windows delay analysis across saved updates (baselines with snapshots) */
export function WindowsAnalysisReport(props: { project: Project; calendars: Calendar[]; notify: Notify }) {
  const [bls, setBls] = useState<BaselineSummary[]>([]);
  const [pick, setPick] = useState<Set<string>>(new Set());
  const [rows, setRows] = useState<ReturnType<typeof windowsAnalysis> | null>(null);
  useEffect(() => {
    api.baselines(props.project.id).then((x) => {
      const ok = x.filter((b) => (b as BaselineSummary & { hasSnapshot?: boolean }).hasSnapshot);
      setBls(ok);
      setPick(new Set(ok.map((b) => b.id)));
    });
  }, [props.project.id]);
  const run = async () => {
    try {
      const full: Baseline[] = await Promise.all([...pick].map((id) => api.baseline(id)));
      const updates = [...full.filter((b) => b.snapshot).map((b) => ({ name: b.name, project: b.snapshot! })), { name: 'Current schedule', project: props.project }];
      setRows(windowsAnalysis(updates, props.calendars));
    } catch (e) {
      props.notify((e as Error).message, true);
    }
  };
  return (
    <div>
      <div className="card">
        <h3>Windows Analysis</h3>
        <p className="muted" style={{ marginTop: 0 }}>
          Measures how the forecast completion moved between successive schedule updates (one window per update), with the longest path at each update and the critical activities that slipped most. Save a baseline of every monthly update (Baselines… → Save current schedule as baseline) to build the windows. Delay is in working days on the project default calendar.
        </p>
        <div className="inline" style={{ flexWrap: 'wrap' }}>
          {bls.map((b) => (
            <label key={b.id} className="chk" style={{ marginRight: 12 }}>
              <input type="checkbox" checked={pick.has(b.id)} onChange={() => { const n = new Set(pick); n.has(b.id) ? n.delete(b.id) : n.add(b.id); setPick(n); }} /> {b.name} <span className="muted">({fmtDate(b.dataDate)})</span>
            </label>
          ))}
          {!bls.length && <span className="muted">No baselines with snapshots yet.</span>}
          <button className="btn primary" disabled={!pick.size} onClick={run}>Analyse</button>
        </div>
      </div>
      {rows && (
        <div className="card" style={{ padding: 0 }}>
          <table className="dt">
            <thead><tr><th>Window</th><th>From DD</th><th>To DD</th><th>Finish at start</th><th>Finish at end</th><th className="num">Window delay (d)</th><th className="num">Cumulative (d)</th><th>Main slipping critical activities</th></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} style={{ verticalAlign: 'top' }}>
                  <td><b>{r.name}</b></td>
                  <td>{fmtDate(r.from)}</td>
                  <td>{fmtDate(r.to)}</td>
                  <td>{fmtDate(r.finishBefore)}</td>
                  <td>{fmtDate(r.finishAfter)}</td>
                  <td className={'num ' + ((r.delayDays ?? 0) > 0 ? 'neg' : 'pos')}>{r.delayDays ?? '—'}</td>
                  <td className={'num ' + ((r.cumulativeDelayDays ?? 0) > 0 ? 'neg' : '')}>{r.cumulativeDelayDays ?? '—'}</td>
                  <td style={{ whiteSpace: 'normal', maxWidth: 380 }}>
                    {r.biggestSlips.map((s) => `${s.code} ${s.name} (+${s.days}d)`).join('; ') || <span className="muted">none</span>}
                    <div className="muted" style={{ fontSize: 11 }}>Longest path: {r.criticalPath.join(' → ') || '—'}</div>
                  </td>
                </tr>
              ))}
              {!rows.length && <tr><td colSpan={8} className="muted">Need at least one saved update plus the current schedule.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function PeriodPerformanceReport(props: { project: Project }) {
  const rows = useMemo(() => periodSummary(props.project), [props.project]);
  const cur = props.project.currency || '';
  return (
    <div className="card" style={{ padding: 0 }}>
      <h3 style={{ padding: '12px 12px 0' }}>Period Performance</h3>
      <p className="muted" style={{ padding: '0 12px' }}>Each row is one stored period (Tools ▾ → Store Period Performance). Period values are the change since the previous stored period.</p>
      <table className="dt">
        <thead><tr><th>Period</th><th>Period end</th><th className="num">Actual cost (period)</th><th className="num">Actual units (period)</th><th className="num">Earned value (period)</th><th className="num">Actual cost (cumulative)</th><th className="num">Earned value (cumulative)</th><th className="num">Period CPI</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td>{r.name}</td>
              <td>{fmtDate(r.periodEnd)}</td>
              <td className="num">{money(r.periodActualCost, cur)}</td>
              <td className="num">{round(r.periodActualUnits, 1).toLocaleString()}</td>
              <td className="num">{money(r.periodEarnedValue, cur)}</td>
              <td className="num">{money(r.cumActualCost, cur)}</td>
              <td className="num">{money(r.cumEarnedValue, cur)}</td>
              <td className="num">{r.periodActualCost ? (r.periodEarnedValue / r.periodActualCost).toFixed(2) : '—'}</td>
            </tr>
          ))}
          {!rows.length && <tr><td colSpan={8} className="muted">No periods stored yet.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

export function FloatPathsReport(props: { project: Project }) {
  const acts = props.project.activities.filter((a) => a.floatPath != null).sort((a, b) => a.floatPath! - b.floatPath! || a.floatPathOrder! - b.floatPathOrder!);
  const paths = [...new Set(acts.map((a) => a.floatPath!))];
  if (!props.project.scheduleOptions.calcMultipleFloatPaths)
    return <div className="card muted">Turn on “Calculate multiple float paths” in the Schedule dialog (F9) and reschedule to see float paths here. You can also add the Float Path column and group by it in the Activities view.</div>;
  return (
    <div>
      {paths.map((n) => (
        <div className="card" style={{ padding: 0 }} key={n}>
          <h3 style={{ padding: '12px 12px 0' }}>Float Path {n}{n === 1 ? ' — driving path' : ''}</h3>
          <table className="dt">
            <thead><tr><th>#</th><th>Activity ID</th><th>Activity Name</th><th>Start</th><th>Finish</th><th className="num">Total Float (h)</th></tr></thead>
            <tbody>
              {acts.filter((a) => a.floatPath === n).map((a) => (
                <tr key={a.id}><td>{a.floatPathOrder}</td><td>{a.code}</td><td>{a.name}</td><td>{fmtDate(a.start)}{a.actualStart ? ' A' : ''}</td><td>{fmtDate(a.finish)}</td><td className="num">{a.totalFloat}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}
