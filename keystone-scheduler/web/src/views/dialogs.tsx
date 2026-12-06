import { useEffect, useState } from 'react';
import type { Calendar, LogEntry, Project, ScheduleOptions } from '@keystone/engine';
import { api, type BaselineSummary } from '../api';
import { Modal, type Notify } from '../App';
import { dateOnly, fmtDate } from '../util';

export function CellInput(props: { init: string; onDone: (v: string) => void; onCancel: () => void }) {
  const [v, setV] = useState(props.init);
  return (
    <input
      className="cell"
      autoFocus
      value={v}
      onChange={(e) => setV(e.target.value)}
      onFocus={(e) => e.target.select()}
      onBlur={() => props.onDone(v)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') props.onDone(v);
        if (e.key === 'Escape') props.onCancel();
      }}
      onClick={(e) => e.stopPropagation()}
    />
  );
}

export function LogList({ log, project }: { log: LogEntry[]; project: Project }) {
  const byId = new Map(project.activities.map((a) => [a.id, a.code]));
  if (!log.length) return <p className="muted">The project has not been scheduled yet. Press F9.</p>;
  return (
    <ul className="log">
      {log.map((l, i) => (
        <li key={i}>
          <span className={'lv ' + l.level}>{l.level}</span>
          <div>
            <b>{l.category}:</b> {l.message}
            {l.activityIds && l.activityIds.length > 0 && (
              <div className="muted" style={{ marginTop: 2 }}>
                {l.activityIds.slice(0, 40).map((id) => byId.get(id) || id).join(', ')}
                {l.activityIds.length > 40 ? ' …' : ''}
              </div>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

export function ScheduleDialog(props: { project: Project; onClose: () => void; onRun: (dd: string, o: ScheduleOptions) => void }) {
  const [dd, setDd] = useState(dateOnly(props.project.dataDate));
  const [ddTime, setDdTime] = useState(props.project.dataDate.slice(11, 16) || '08:00');
  const [o, setO] = useState<ScheduleOptions>({ ...props.project.scheduleOptions });
  const radio = <K extends keyof ScheduleOptions>(k: K, opts: [ScheduleOptions[K], string][]) => (
    <div className="radio">
      {opts.map(([v, l]) => (
        <label key={String(v)}>
          <input type="radio" checked={o[k] === v} onChange={() => setO({ ...o, [k]: v })} /> {l}
        </label>
      ))}
    </div>
  );
  return (
    <Modal
      title="Schedule"
      width={620}
      onClose={props.onClose}
      footer={
        <>
          <button className="btn" onClick={props.onClose}>Close</button>
          <button className="btn primary" onClick={() => props.onRun(`${dd}T${ddTime}`, o)}>Schedule</button>
        </>
      }
    >
      <fieldset>
        <legend>Current Data Date</legend>
        <div className="inline">
          <input className="in" type="date" value={dd} onChange={(e) => setDd(e.target.value)} />
          <input className="in" type="time" value={ddTime} onChange={(e) => setDdTime(e.target.value)} />
        </div>
      </fieldset>
      <div className="cols2">
        <div>
          <fieldset>
            <legend>When scheduling progressed activities use</legend>
            {radio('outOfSequence', [
              ['RetainedLogic', 'Retained Logic'],
              ['ProgressOverride', 'Progress Override'],
              ['ActualDates', 'Actual Dates'],
            ])}
          </fieldset>
          <fieldset>
            <legend>Define critical activities as</legend>
            {radio('criticalDefinition', [
              ['TotalFloat', 'Total Float less than or equal to'],
              ['LongestPath', 'Longest Path'],
            ])}
            <div className="inline">
              <input className="in" type="number" step="0.5" style={{ width: 80 }} disabled={o.criticalDefinition !== 'TotalFloat'} value={o.criticalFloatThreshold / 8} onChange={(e) => setO({ ...o, criticalFloatThreshold: Number(e.target.value) * 8 })} /> days (8 h/d)
            </div>
          </fieldset>
        </div>
        <div>
          <fieldset>
            <legend>Compute Total Float as</legend>
            {radio('totalFloatMode', [
              ['Start', 'Start Float = Late Start − Early Start'],
              ['Finish', 'Finish Float = Late Finish − Early Finish'],
              ['Smallest', 'Smallest of Start Float and Finish Float'],
            ])}
          </fieldset>
          <fieldset>
            <legend>Calendar for scheduling Relationship Lag</legend>
            <select className="in" value={o.lagCalendar} onChange={(e) => setO({ ...o, lagCalendar: e.target.value as ScheduleOptions['lagCalendar'] })}>
              <option value="Predecessor">Predecessor Activity Calendar</option>
              <option value="Successor">Successor Activity Calendar</option>
              <option value="24Hour">24 Hour Calendar</option>
              <option value="ProjectDefault">Project Default Calendar</option>
            </select>
          </fieldset>
          <label className="chk" style={{ display: 'flex', gap: 6 }}>
            <input type="checkbox" checked={o.makeOpenEndedCritical} onChange={(e) => setO({ ...o, makeOpenEndedCritical: e.target.checked })} /> Make open-ended activities critical
          </label>
          <label className="chk" style={{ display: 'flex', gap: 6, marginTop: 6 }}>
            <input type="checkbox" checked={o.percentFromSteps !== false} onChange={(e) => setO({ ...o, percentFromSteps: e.target.checked })} /> Physical % complete based on activity steps
          </label>
          <label className="chk" style={{ display: 'flex', gap: 6, marginTop: 6 }}>
            <input type="checkbox" checked={o.autoSchedule !== false} onChange={(e) => setO({ ...o, autoSchedule: e.target.checked })} /> Schedule automatically when a change affects dates
          </label>
        </div>
      </div>
      <div className="cols2">
        <fieldset>
          <legend>
            <label className="chk" style={{ display: 'inline-flex', gap: 6 }}>
              <input type="checkbox" checked={!!o.calcMultipleFloatPaths} onChange={(e) => setO({ ...o, calcMultipleFloatPaths: e.target.checked })} /> Calculate multiple float paths
            </label>
          </legend>
          <div className="radio">
            {(['FreeFloat', 'TotalFloat'] as const).map((m) => (
              <label key={m}>
                <input type="radio" disabled={!o.calcMultipleFloatPaths} checked={(o.floatPathMode || 'FreeFloat') === m} onChange={() => setO({ ...o, floatPathMode: m })} />
                {m === 'FreeFloat' ? 'Free Float (most critical = driving path)' : 'Total Float'}
              </label>
            ))}
          </div>
          <div className="form" style={{ gridTemplateColumns: '1fr 90px' }}>
            <label>
              <span>Ending activity</span>
              <select className="in" disabled={!o.calcMultipleFloatPaths} value={o.floatPathEndActivityId || ''} onChange={(e) => setO({ ...o, floatPathEndActivityId: e.target.value || null })}>
                <option value="">(latest finishing activity)</option>
                {props.project.activities.filter((a) => a.status !== 'Completed').map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name}</option>)}
              </select>
            </label>
            <label>
              <span>Paths</span>
              <input className="in" type="number" min={1} max={99} disabled={!o.calcMultipleFloatPaths} value={o.floatPathCount ?? 10} onChange={(e) => setO({ ...o, floatPathCount: Number(e.target.value) || 10 })} />
            </label>
          </div>
        </fieldset>
        <fieldset>
          <legend>Resource levelling</legend>
          <label className="chk" style={{ display: 'flex', gap: 6 }}>
            <input type="checkbox" checked={!!o.levelResources} onChange={(e) => setO({ ...o, levelResources: e.target.checked })} /> Level resources during scheduling
          </label>
          <label className="chk" style={{ display: 'flex', gap: 6, marginTop: 6 }}>
            <input type="checkbox" disabled={!o.levelResources} checked={!!o.levelWithinFloat} onChange={(e) => setO({ ...o, levelWithinFloat: e.target.checked })} /> Level only within total float
          </label>
          <p className="muted" style={{ margin: '8px 0 0' }}>Unticked, F9 removes any levelling delays (as in P6).</p>
        </fieldset>
      </div>
    </Modal>
  );
}

export function ProjectDialog(props: { project: Project; calendars: Calendar[]; onClose: () => void; onSave: (patch: Partial<Project>) => void }) {
  const p = props.project;
  const [f, setF] = useState({ code: p.code, name: p.name, plannedStart: dateOnly(p.plannedStart), mustFinishBy: dateOnly(p.mustFinishBy), defaultCalendarId: p.defaultCalendarId, currency: p.currency || '' });
  return (
    <Modal
      title="Project Details"
      onClose={props.onClose}
      footer={
        <>
          <button className="btn" onClick={props.onClose}>Cancel</button>
          <button className="btn primary" onClick={() => props.onSave({ ...f, plannedStart: f.plannedStart + 'T08:00', mustFinishBy: f.mustFinishBy ? f.mustFinishBy + 'T17:00' : null })}>Save</button>
        </>
      }
    >
      <div className="form">
        <label><span>Project ID</span><input className="in" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></label>
        <label><span>Project Name</span><input className="in" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label><span>Planned Start</span><input className="in" type="date" value={f.plannedStart} onChange={(e) => setF({ ...f, plannedStart: e.target.value })} /></label>
        <label><span>Must Finish By</span><input className="in" type="date" value={f.mustFinishBy} onChange={(e) => setF({ ...f, mustFinishBy: e.target.value })} /></label>
        <label>
          <span>Default Calendar</span>
          <select className="in" value={f.defaultCalendarId} onChange={(e) => setF({ ...f, defaultCalendarId: e.target.value })}>
            {props.calendars.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label><span>Currency</span><input className="in" value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value })} /></label>
      </div>
      <p className="muted">Must Finish By sets the late finish of activities without successors (P6 behaviour). Leave blank to use the project’s early finish.</p>
    </Modal>
  );
}

export function BaselineDialog(props: { project: Project; onClose: () => void; before: () => Promise<void>; onAssigned: () => void; notify: Notify }) {
  const [list, setList] = useState<BaselineSummary[]>([]);
  const [name, setName] = useState(`${props.project.code} BL ${new Date().toISOString().slice(0, 10)}`);
  const reload = () => api.baselines(props.project.id).then(setList);
  useEffect(() => void reload(), []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Modal title="Baselines" width={700} onClose={props.onClose}>
      <div className="inline" style={{ marginBottom: 10 }}>
        <input className="in" style={{ flex: 1 }} value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn primary" onClick={async () => { await props.before(); await api.createBaseline(props.project.id, name); reload(); props.notify('Baseline saved from current schedule'); }}>
          Save current schedule as baseline
        </button>
      </div>
      <table className="dt">
        <thead>
          <tr><th>Baseline</th><th>Data Date</th><th>Created</th><th className="num">Activities</th><th>Finish</th><th>Assigned as</th><th /></tr>
        </thead>
        <tbody>
          {list.map((b) => (
            <tr key={b.id}>
              <td>{b.name}</td>
              <td>{fmtDate(b.dataDate)}</td>
              <td>{new Date(b.createdAt).toLocaleString()}</td>
              <td className="num">{b.activityCount}</td>
              <td>{fmtDate(b.scheduledFinish)}</td>
              <td className="inline">
                {([1, 2, 3] as const).map((slot) => {
                  const cur = slot === 1 ? props.project.baselineId : slot === 2 ? props.project.baselineId2 : props.project.baselineId3;
                  const on = cur === b.id;
                  return (
                    <button
                      key={slot}
                      className={'btn' + (on ? ' on' : '')}
                      title={slot === 1 ? 'Project (primary) baseline: BL Project columns, EVM' : `Baseline ${slot}: BL${slot} columns${slot === 2 ? ' and second baseline bar' : ''}`}
                      onClick={async () => { await props.before(); await api.assignBaseline(props.project.id, on ? null : b.id, slot); props.onAssigned(); }}
                    >
                      {on ? '✔ ' : ''}{slot === 1 ? 'Primary' : slot === 2 ? '2nd' : '3rd'}
                    </button>
                  );
                })}
              </td>
              <td>
                <button className="btn danger" onClick={async () => {
                  if (!confirm(`Delete baseline ${b.name}?`)) return;
                  await props.before();
                  if (props.project.baselineId === b.id) await api.assignBaseline(props.project.id, null, 1);
                  if (props.project.baselineId2 === b.id) await api.assignBaseline(props.project.id, null, 2);
                  if (props.project.baselineId3 === b.id) await api.assignBaseline(props.project.id, null, 3);
                  await api.deleteBaseline(b.id);
                  reload();
                  props.onAssigned();
                }}>Delete</button>
              </td>
            </tr>
          ))}
          {!list.length && <tr><td colSpan={7} className="muted">No baselines. Without an assigned baseline, the current project acts as its own baseline (as in P6).</td></tr>}
        </tbody>
      </table>
    </Modal>
  );
}
