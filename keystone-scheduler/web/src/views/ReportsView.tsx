import { Fragment, useEffect, useState } from 'react';
import type { Calendar, CheckResult, LogEntry, Project } from '@keystone/engine';
import { ClaimDigger, FloatPathsReport, PeriodPerformanceReport, WindowsAnalysisReport } from './analysisReports';
import { api } from '../api';
import type { Notify } from '../App';
import { fmtDate, round } from '../util';

type RTab = 'quality' | 'compare' | 'windows' | 'periods' | 'paths';
export function ReportsView(props: { projectId: string; calendars: Calendar[]; notify: Notify; request?: { t: string; n: number } | null }) {
  const [tab, setTab] = useState<RTab>((props.request?.t as RTab) || 'quality');
  useEffect(() => {
    if (props.request && ['quality', 'compare', 'windows', 'periods', 'paths', 'log'].includes(props.request.t)) setTab(props.request.t as RTab);
  }, [props.request?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  const [checks, setChecks] = useState<CheckResult[]>([]);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [p, setP] = useState<Project | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    api.dcma(props.projectId).then(setChecks).catch((e) => props.notify(e.message, true));
    api.log(props.projectId).then(setLog);
    api.project(props.projectId).then(setP);
  }, [props.projectId]); // eslint-disable-line react-hooks/exhaustive-deps
  const code = new Map((p?.activities || []).map((a) => [a.id, `${a.code} ${a.name}`]));
  const lp = (p?.activities || []).filter((a) => a.longestPath).sort((a, b) => (a.start || '').localeCompare(b.start || ''));

  return (
    <>
      <div className="toolbar">
        {([['quality', 'Schedule Quality'], ['compare', 'Claim Digger'], ['windows', 'Windows Analysis'], ['periods', 'Period Performance'], ['paths', 'Float Paths']] as [RTab, string][]).map(([k, l]) => (
          <button key={k} className={'btn' + (tab === k ? ' on' : '')} onClick={() => setTab(k)}>{l}</button>
        ))}
        <div className="grow" />
        <button className="btn" onClick={() => window.print()}>Print</button>
      </div>
      <div className="page">
        {p && tab === 'compare' && <ClaimDigger project={p} calendars={props.calendars} notify={props.notify} />}
        {p && tab === 'windows' && <WindowsAnalysisReport project={p} calendars={props.calendars} notify={props.notify} />}
        {p && tab === 'periods' && <PeriodPerformanceReport project={p} />}
        {p && tab === 'paths' && <FloatPathsReport project={p} />}
        {tab === 'quality' && <>
        <p className="muted" style={{ marginTop: 0 }}>Run Schedule (F9) first so the checks use current dates and float.</p>
        <div className="card" style={{ padding: 0 }}>
          <h3 style={{ padding: '12px 12px 0' }}>DCMA 14-Point Assessment</h3>
          <table className="dt">
            <thead>
              <tr><th>#</th><th>Check</th><th>Description</th><th className="num">Count</th><th className="num">Of</th><th className="num">Result</th><th>Threshold</th><th>Status</th></tr>
            </thead>
            <tbody>
              {checks.map((c) => (
                <Fragment key={c.id}>
                  <tr onClick={() => setOpen(open === c.id ? null : c.id)} style={{ cursor: c.activityIds.length ? 'pointer' : undefined }}>
                    <td>{c.id}</td>
                    <td><b>{c.name}</b></td>
                    <td>{c.description}</td>
                    <td className="num">{['13', '14'].includes(c.id) ? '' : c.count}</td>
                    <td className="num">{['13', '12'].includes(c.id) ? '' : c.total}</td>
                    <td className="num">{['12', '13', '14'].includes(c.id) ? round(c.value, 2) : round(c.value, 1) + '%'}</td>
                    <td>{c.threshold}</td>
                    <td><span className={'pill ' + (c.pass == null ? 'na' : c.pass ? 'pass' : 'fail')}>{c.pass == null ? 'N/A' : c.pass ? 'Pass' : 'Fail'}</span>{c.activityIds.length ? <span className="muted"> ▾</span> : null}</td>
                  </tr>
                  {open === c.id && (
                    <tr>
                      <td />
                      <td colSpan={7} className="muted" style={{ whiteSpace: 'normal' }}>{[...new Set(c.activityIds)].map((id) => code.get(id) || id).join(' · ')}</td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>

        <div className="card" style={{ padding: 0 }}>
          <h3 style={{ padding: '12px 12px 0' }}>Longest Path ({lp.length} activities)</h3>
          <table className="dt">
            <thead><tr><th>Activity ID</th><th>Activity Name</th><th>Start</th><th>Finish</th><th className="num">Total Float (h)</th></tr></thead>
            <tbody>
              {lp.map((a) => (
                <tr key={a.id}><td>{a.code}</td><td>{a.name}</td><td>{fmtDate(a.start)}{a.actualStart ? ' A' : ''}</td><td>{fmtDate(a.finish)}</td><td className="num">{a.totalFloat}</td></tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="card">
          <h3>Last Schedule Log</h3>
          <ul className="log">
            {log.map((l, i) => (
              <li key={i}>
                <span className={'lv ' + l.level}>{l.level}</span>
                <div>
                  <b>{l.category}:</b> {l.message}
                  {l.activityIds?.length ? <div className="muted">{l.activityIds.slice(0, 30).map((id) => code.get(id)?.split(' ')[0] || id).join(', ')}</div> : null}
                </div>
              </li>
            ))}
            {!log.length && <li className="muted">Not scheduled yet.</li>}
          </ul>
        </div>
        </>}
      </div>
    </>
  );
}
