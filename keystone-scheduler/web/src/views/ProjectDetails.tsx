import { useState } from 'react';
import { activityCosts, DEFAULT_PROJECT_DEFAULTS, nextActivityId, type ActivityCodeType, type Calendar, type Currency, type FundingAssignment, type Project, type ProjectDefaults, type TreeItem } from '@keystone/engine';
import { dateOnly, fmtDate, money, round, uid } from '../util';
import { useDict } from './p6common';

type Tab = 'general' | 'dates' | 'notebook' | 'defaults' | 'settings' | 'codes' | 'funding';

/**
 * P6-style project details (Projects window bottom panel): General, Dates, Notebook, Defaults, Settings.
 * Controlled: edits go to onChange as a patch of the project.
 */
export function ProjectDetails(props: { project: Project; calendars: Calendar[]; onChange: (patch: Partial<Project>) => void; compact?: boolean }) {
  const { project: p, calendars, onChange } = props;
  const [tab, setTab] = useState<Tab>('general');
  const d: ProjectDefaults = { ...DEFAULT_PROJECT_DEFAULTS, ...(p.defaults || {}) };
  const setD = (patch: Partial<ProjectDefaults>) => onChange({ defaults: { ...d, ...patch } });
  const so = p.scheduleOptions;
  const eps = useDict<TreeItem[]>('eps');
  const obs = useDict<TreeItem[]>('obs');
  const currencies = useDict<Currency[]>('currencies');
  const pcodes = useDict<ActivityCodeType[]>('projectCodes');
  const sources = useDict<TreeItem[]>('fundingSources');
  const indent = (items: TreeItem[]) => {
    const out: { it: TreeItem; d: number }[] = [];
    const walk = (pid: string | null, d: number) => items.filter((x) => (x.parentId ?? null) === pid).forEach((it) => (out.push({ it, d }), walk(it.id, d + 1)));
    walk(null, 0);
    return out;
  };
  const budget = p.activities.reduce((t, a) => t + activityCosts(p, a.id).budget, 0);
  const funding = p.funding || [];
  const setF = (f: FundingAssignment[]) => onChange({ funding: f });
  const actualStart = p.activities.map((a) => a.actualStart).filter(Boolean).sort()[0] ?? null;
  const allDone = p.activities.length > 0 && p.activities.every((a) => a.status === 'Completed');
  const actualFinish = allDone ? p.activities.map((a) => a.actualFinish).filter(Boolean).sort().slice(-1)[0] ?? null : null;
  const dateIn = (v: string | null | undefined, set: (x: string | null) => void, time: string) => (
    <input className="in" type="date" value={dateOnly(v)} onChange={(e) => set(e.target.value ? `${e.target.value}T${time}` : null)} />
  );
  const tabs: [Tab, string][] = [
    ['general', 'General'],
    ['dates', 'Dates'],
    ['notebook', 'Notebook'],
    ['defaults', 'Defaults'],
    ['settings', 'Settings'],
    ['codes', 'Codes'],
    ['funding', 'Funding'],
  ];
  return (
    <div className="pdetails">
      <div className="ptabs">
        {tabs.map(([k, l]) => (
          <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>
      <div className="pbody">
        {tab === 'general' && (
          <div className="form">
            <label><span>Project ID</span><input className="in" value={p.code} onChange={(e) => onChange({ code: e.target.value })} /></label>
            <label style={{ gridColumn: 'span 2' }}><span>Project Name</span><input className="in" value={p.name} onChange={(e) => onChange({ name: e.target.value })} /></label>
            <label>
              <span>Status</span>
              <select className="in" value={p.status || 'Active'} onChange={(e) => onChange({ status: e.target.value as Project['status'] })}>
                {['Planned', 'Active', 'Inactive', 'What-If'].map((x) => <option key={x}>{x}</option>)}
              </select>
            </label>
            <label>
              <span>EPS</span>
              <select className="in" value={p.epsId || ''} onChange={(e) => onChange({ epsId: e.target.value || null })}>
                <option value="">— (not in an EPS node)</option>
                {indent(eps).map(({ it, d }) => <option key={it.id} value={it.id}>{'\u00a0\u00a0'.repeat(d)}{it.code ? `${it.code} ` : ''}{it.name}</option>)}
              </select>
            </label>
            <label>
              <span>Responsible Manager (OBS)</span>
              {obs.length ? (
                <select className="in" value={p.obsId || ''} onChange={(e) => onChange({ obsId: e.target.value || null, responsibleManager: obs.find((o) => o.id === e.target.value)?.name ?? p.responsibleManager })}>
                  <option value="">{p.responsibleManager || '—'}</option>
                  {indent(obs).map(({ it, d }) => <option key={it.id} value={it.id}>{'\u00a0\u00a0'.repeat(d)}{it.name}</option>)}
                </select>
              ) : (
                <input className="in" value={p.responsibleManager || ''} onChange={(e) => onChange({ responsibleManager: e.target.value })} placeholder="define the OBS in Enterprise → OBS" />
              )}
            </label>
            <label><span>Client</span><input className="in" value={p.client || ''} onChange={(e) => onChange({ client: e.target.value })} /></label>
            <label><span>Location</span><input className="in" value={p.location || ''} onChange={(e) => onChange({ location: e.target.value })} /></label>
            <label>
              <span>Currency</span>
              <input className="in" list="cur-list" value={p.currency || ''} onChange={(e) => onChange({ currency: e.target.value })} />
              <datalist id="cur-list">{currencies.map((c) => <option key={c.id} value={c.symbol}>{c.code} – {c.name}</option>)}</datalist>
            </label>
            <label style={{ gridColumn: '1 / -1' }}>
              <span>Description</span>
              <textarea className="in" rows={props.compact ? 2 : 3} value={p.description || ''} onChange={(e) => onChange({ description: e.target.value })} />
            </label>
          </div>
        )}
        {tab === 'codes' && (
          <div className="form">
            {pcodes.map((t) => (
              <label key={t.id}>
                <span>{t.name}</span>
                <select className="in" value={p.projectCodes?.[t.id] || ''} onChange={(e) => {
                  const c = { ...(p.projectCodes || {}) };
                  if (e.target.value) c[t.id] = e.target.value;
                  else delete c[t.id];
                  onChange({ projectCodes: c });
                }}>
                  <option value="">—</option>
                  {t.values.map((v) => <option key={v.id} value={v.id}>{v.code} – {v.description}</option>)}
                </select>
              </label>
            ))}
            {!pcodes.length && <p className="muted">No project codes yet – define them in Enterprise → Project Codes (e.g. Region, Client type, Contract form).</p>}
          </div>
        )}
        {tab === 'funding' && (
          <div>
            <table className="dt le">
              <thead><tr><th>Funding Source</th><th className="num">Amount</th><th className="num">Fund Share %</th><th /></tr></thead>
              <tbody>
                {funding.map((f, i) => (
                  <tr key={f.id}>
                    <td>
                      <select className="in" value={f.sourceId} onChange={(e) => setF(funding.map((x, j) => (j === i ? { ...x, sourceId: e.target.value } : x)))}>
                        {indent(sources).map(({ it, d }) => <option key={it.id} value={it.id}>{'\u00a0\u00a0'.repeat(d)}{it.name}</option>)}
                      </select>
                    </td>
                    <td className="num"><input className="in" type="number" value={f.amount} onChange={(e) => setF(funding.map((x, j) => (j === i ? { ...x, amount: Number(e.target.value) } : x)))} /></td>
                    <td className="num">{budget > 0 ? round((f.amount / budget) * 100, 1) : '—'}</td>
                    <td><button className="btn danger" onClick={() => setF(funding.filter((_, j) => j !== i))}>✕</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="inline" style={{ marginTop: 6 }}>
              <button className="btn" disabled={!sources.length} onClick={() => setF([...funding, { id: uid(), sourceId: sources[0].id, amount: 0 }])}>+ Add funding</button>
              <span className="muted">
                {sources.length ? <>Total funded {money(funding.reduce((t, f) => t + f.amount, 0), p.currency)} of budget {money(budget, p.currency)}</> : 'Define funding sources in Enterprise → Funding Sources.'}
              </span>
            </div>
          </div>
        )}
        {tab === 'dates' && (
          <div className="form">
            <label><span>Planned Start</span>{dateIn(p.plannedStart, (v) => v && onChange({ plannedStart: v }), '08:00')}</label>
            <label><span>Must Finish By</span>{dateIn(p.mustFinishBy, (v) => onChange({ mustFinishBy: v }), '17:00')}</label>
            <label><span>Data Date</span><div className="ro" title="Change the data date when you schedule (F9) or with Update Progress">{fmtDate(p.dataDate, true)}</div></label>
            <label><span>Anticipated Start</span>{dateIn(p.anticipatedStart, (v) => onChange({ anticipatedStart: v }), '08:00')}</label>
            <label><span>Anticipated Finish</span>{dateIn(p.anticipatedFinish, (v) => onChange({ anticipatedFinish: v }), '17:00')}</label>
            <label><span>Scheduled Finish</span><div className="ro">{fmtDate(p.scheduledFinish, true)}</div></label>
            <label><span>Actual Start</span><div className="ro">{fmtDate(actualStart)}</div></label>
            <label><span>Actual Finish</span><div className="ro">{fmtDate(actualFinish)}</div></label>
            <label><span>Last Scheduled</span><div className="ro">{p.lastScheduled ? new Date(p.lastScheduled).toLocaleString() : '—'}</div></label>
          </div>
        )}
        {tab === 'notebook' && (
          <textarea className="in" style={{ width: '100%', height: props.compact ? 140 : 220 }} value={p.notebook || ''} placeholder="Project notes: scope, assumptions, exclusions, key dates, contract references…" onChange={(e) => onChange({ notebook: e.target.value })} />
        )}
        {tab === 'defaults' && (
          <>
            <div className="sect">Defaults for New Activities</div>
            <div className="form cols-defaults">
              <label>
                <span>Duration Type</span>
                <select className="in" value={d.durationType} onChange={(e) => setD({ durationType: e.target.value as ProjectDefaults['durationType'] })}>
                  <option value="FixedDurationUnits">Fixed Duration &amp; Units</option>
                  <option value="FixedDurationUnitsTime">Fixed Duration &amp; Units/Time</option>
                  <option value="FixedUnits">Fixed Units</option>
                  <option value="FixedUnitsTime">Fixed Units/Time</option>
                </select>
              </label>
              <label>
                <span>Cost Account</span>
                <select className="in" value={d.costAccountId || ''} onChange={(e) => setD({ costAccountId: e.target.value || null })}>
                  <option value="">—</option>
                  {(p.costAccounts || []).map((c) => <option key={c.id} value={c.id}>{c.code} {c.name}</option>)}
                </select>
              </label>
              <label>
                <span>Percent Complete Type</span>
                <select className="in" value={d.percentCompleteType} onChange={(e) => setD({ percentCompleteType: e.target.value as ProjectDefaults['percentCompleteType'] })}>
                  <option>Duration</option>
                  <option>Physical</option>
                  <option>Units</option>
                </select>
              </label>
              <label>
                <span>Calendar</span>
                <select className="in" value={p.defaultCalendarId} onChange={(e) => onChange({ defaultCalendarId: e.target.value })}>
                  {calendars.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
              <label>
                <span>Activity Type</span>
                <select className="in" value={d.activityType} onChange={(e) => setD({ activityType: e.target.value as ProjectDefaults['activityType'] })}>
                  <option value="TaskDependent">Task Dependent</option>
                  <option value="ResourceDependent">Resource Dependent</option>
                  <option value="StartMilestone">Start Milestone</option>
                  <option value="FinishMilestone">Finish Milestone</option>
                  <option value="LevelOfEffort">Level of Effort</option>
                  <option value="WBSSummary">WBS Summary</option>
                </select>
              </label>
              <label>
                <span>Original Duration (days)</span>
                <input className="in" type="number" min={0} step={0.5} value={d.durationDays} onChange={(e) => setD({ durationDays: Math.max(0, Number(e.target.value) || 0) })} />
              </label>
            </div>
            <div className="sect">Auto-numbering Defaults</div>
            <div className="form" style={{ gridTemplateColumns: 'repeat(3, minmax(160px, 220px))' }}>
              <label><span>Activity ID Prefix</span><input className="in" value={d.idPrefix} onChange={(e) => setD({ idPrefix: e.target.value })} /></label>
              <label><span>Activity ID Suffix</span><input className="in num" type="number" min={0} value={d.idSuffix} onChange={(e) => setD({ idSuffix: Math.max(0, Math.round(Number(e.target.value) || 0)) })} /></label>
              <label><span>Increment</span><input className="in num" type="number" min={1} value={d.idIncrement} onChange={(e) => setD({ idIncrement: Math.max(1, Math.round(Number(e.target.value) || 1)) })} /></label>
            </div>
            <label className="chk" style={{ marginTop: 8 }}>
              <input type="checkbox" checked={d.incrementFromSelected} onChange={(e) => setD({ incrementFromSelected: e.target.checked })} /> Increment Activity ID based on selected activity
            </label>
            <p className="muted" style={{ margin: '6px 0 0' }}>Next new Activity ID (nothing selected): <b>{nextActivityId(p)}</b></p>
          </>
        )}
        {tab === 'settings' && (
          <div className="form">
            <label className="chk"><input type="checkbox" checked={so.autoSchedule !== false} onChange={(e) => onChange({ scheduleOptions: { ...so, autoSchedule: e.target.checked } })} /> Schedule automatically when a change affects dates</label>
            <label className="chk"><input type="checkbox" checked={so.percentFromSteps !== false} onChange={(e) => onChange({ scheduleOptions: { ...so, percentFromSteps: e.target.checked } })} /> Physical % complete based on activity steps</label>
            <label>
              <span>Critical activities: Total Float ≤ (days)</span>
              <input className="in" type="number" step={0.5} value={so.criticalFloatThreshold / 8} onChange={(e) => onChange({ scheduleOptions: { ...so, criticalFloatThreshold: (Number(e.target.value) || 0) * 8 } })} />
            </label>
            <label>
              <span>Compute Total Float as</span>
              <select className="in" value={so.totalFloatMode} onChange={(e) => onChange({ scheduleOptions: { ...so, totalFloatMode: e.target.value as typeof so.totalFloatMode } })}>
                <option value="Finish">Finish Float</option>
                <option value="Start">Start Float</option>
                <option value="Smallest">Smallest of Start and Finish Float</option>
              </select>
            </label>
            <label>
              <span>Progressed activities</span>
              <select className="in" value={so.outOfSequence} onChange={(e) => onChange({ scheduleOptions: { ...so, outOfSequence: e.target.value as typeof so.outOfSequence } })}>
                <option value="RetainedLogic">Retained Logic</option>
                <option value="ProgressOverride">Progress Override</option>
                <option value="ActualDates">Actual Dates</option>
              </select>
            </label>
          </div>
        )}
      </div>
    </div>
  );
}
