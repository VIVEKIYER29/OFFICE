import { useState } from 'react';
import { percentComplete, type Activity, type Assignment, type Calendar, type Project, type RelType, type Resource } from '@keystone/engine';
import { CONSTRAINTS, TYPES, dateOnly, fmtDate, joinDT, money, round, timeOnly, toDays, uid } from '../util';

type Tab = 'general' | 'status' | 'relationships' | 'resources' | 'notes';

export function Details(props: {
  act: Activity;
  project: Project;
  calendars: Calendar[];
  resources: Resource[];
  updateAct: (patch: Partial<Activity>) => void;
  setProject: (fn: (p: Project) => Project) => void;
  onSelect: (id: string) => void;
}) {
  const { act: a, project: p, calendars, updateAct, setProject } = props;
  const [tab, setTab] = useState<Tab>('general');
  const hpd = calendars.find((c) => c.id === a.calendarId)?.hoursPerDay || 8;
  const isMs = a.type === 'StartMilestone' || a.type === 'FinishMilestone';
  const derived = a.type === 'LevelOfEffort' || a.type === 'WBSSummary';

  return (
    <div className="details">
      <div className="tabs">
        {(['general', 'status', 'relationships', 'resources', 'notes'] as Tab[]).map((t) => (
          <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
            {t === 'relationships' ? 'Relationships' : t[0].toUpperCase() + t.slice(1)}
          </button>
        ))}
        <div className="title">
          {a.code} — {a.name}
        </div>
      </div>
      <div className="body">
        {tab === 'general' && (
          <div className="form">
            <label><span>Activity ID</span><input className="in" value={a.code} onChange={(e) => updateAct({ code: e.target.value })} /></label>
            <label style={{ gridColumn: 'span 2' }}><span>Activity Name</span><input className="in" value={a.name} onChange={(e) => updateAct({ name: e.target.value })} /></label>
            <label>
              <span>WBS</span>
              <select className="in" value={a.wbsId || ''} onChange={(e) => updateAct({ wbsId: e.target.value || null })}>
                <option value="">{p.code} (project root)</option>
                {p.wbs.map((w) => <option key={w.id} value={w.id}>{w.code} {w.name}</option>)}
              </select>
            </label>
            <label>
              <span>Activity Type</span>
              <select className="in" value={a.type} onChange={(e) => {
                const t = e.target.value as Activity['type'];
                updateAct(t === 'StartMilestone' || t === 'FinishMilestone' ? { type: t, originalDuration: 0, remainingDuration: 0 } : { type: t });
              }}>
                {TYPES.map((t) => <option key={t.v} value={t.v}>{t.l}</option>)}
              </select>
            </label>
            <label>
              <span>Calendar</span>
              <select className="in" value={a.calendarId} onChange={(e) => updateAct({ calendarId: e.target.value })}>
                {calendars.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            <label>
              <span>% Complete Type</span>
              <select className="in" value={a.percentCompleteType} onChange={(e) => updateAct({ percentCompleteType: e.target.value as Activity['percentCompleteType'] })}>
                <option value="Duration">Duration</option>
                <option value="Physical">Physical</option>
                <option value="Units">Units</option>
              </select>
            </label>
            <label>
              <span>Primary Constraint</span>
              <select className="in" value={a.constraint} onChange={(e) => updateAct({ constraint: e.target.value as Activity['constraint'] })}>
                {CONSTRAINTS.map((c) => <option key={c.v} value={c.v}>{c.l}</option>)}
              </select>
            </label>
            <DateTime label="Primary Constraint Date" value={a.constraintDate} disabled={a.constraint === 'None' || a.constraint === 'AsLateAsPossible'} onChange={(v) => updateAct({ constraintDate: v })} defTime={a.constraint.startsWith('Finish') || a.constraint === 'MandatoryFinish' ? '17:00' : '08:00'} />
            <label>
              <span>Secondary Constraint</span>
              <select className="in" value={a.secondaryConstraint || 'None'} onChange={(e) => updateAct({ secondaryConstraint: e.target.value as Activity['constraint'] })}>
                {CONSTRAINTS.filter((c) => !['MandatoryStart', 'MandatoryFinish', 'AsLateAsPossible'].includes(c.v)).map((c) => <option key={c.v} value={c.v}>{c.l}</option>)}
              </select>
            </label>
            <DateTime label="Secondary Constraint Date" value={a.secondaryConstraintDate} disabled={!a.secondaryConstraint || a.secondaryConstraint === 'None'} onChange={(v) => updateAct({ secondaryConstraintDate: v })} defTime="17:00" />
          </div>
        )}

        {tab === 'status' && (
          <div className="cols2">
            <div className="form" style={{ gridTemplateColumns: '1fr 1fr' }}>
              <label className="chk">
                <input type="checkbox" checked={!!a.actualStart} disabled={derived} onChange={(e) => updateAct(e.target.checked ? { actualStart: a.start || p.dataDate } : { actualStart: null, actualFinish: null, remainingDuration: a.originalDuration })} />
                <span>Started</span>
              </label>
              <label className="chk">
                <input type="checkbox" checked={!!a.actualFinish} disabled={derived || !a.actualStart} onChange={(e) => updateAct(e.target.checked ? { actualFinish: a.finish && a.finish <= p.dataDate ? a.finish : p.dataDate, remainingDuration: 0 } : { actualFinish: null, remainingDuration: a.originalDuration })} />
                <span>Finished</span>
              </label>
              <DateTime label="Actual Start" value={a.actualStart} disabled={!a.actualStart || derived} onChange={(v) => updateAct({ actualStart: v })} defTime="08:00" />
              <DateTime label="Actual Finish" value={a.actualFinish} disabled={!a.actualFinish || derived} onChange={(v) => updateAct({ actualFinish: v })} defTime="17:00" />
              <label>
                <span>Original Duration (d)</span>
                <input className="in" type="number" step="0.5" disabled={isMs || derived} value={toDays(a.originalDuration, hpd)} onChange={(e) => {
                  const h = Number(e.target.value) * hpd;
                  updateAct(a.status === 'NotStarted' ? { originalDuration: h, remainingDuration: h } : { originalDuration: h });
                }} />
              </label>
              <label>
                <span>Remaining Duration (d)</span>
                <input className="in" type="number" step="0.5" disabled={isMs || derived || a.status === 'Completed'} value={toDays(a.remainingDuration, hpd)} onChange={(e) => updateAct({ remainingDuration: Number(e.target.value) * hpd })} />
              </label>
              <label>
                <span>Physical % Complete</span>
                <input className="in" type="number" min={0} max={100} disabled={a.percentCompleteType !== 'Physical'} value={a.physicalPercent} onChange={(e) => updateAct({ physicalPercent: Number(e.target.value) })} />
              </label>
              <label><span>Activity % Complete</span><div className="ro">{round(percentComplete(a, p), 1)}%</div></label>
            </div>
            <div className="form" style={{ gridTemplateColumns: '1fr 1fr' }}>
              <label><span>Early Start</span><div className="ro">{fmtDate(a.earlyStart, true)}</div></label>
              <label><span>Early Finish</span><div className="ro">{fmtDate(a.earlyFinish, true)}</div></label>
              <label><span>Late Start</span><div className="ro">{fmtDate(a.lateStart, true)}</div></label>
              <label><span>Late Finish</span><div className="ro">{fmtDate(a.lateFinish, true)}</div></label>
              <label><span>Total Float (d)</span><div className={'ro' + ((a.totalFloat ?? 0) < 0 ? ' neg' : '')}>{toDays(a.totalFloat, hpd)}</div></label>
              <label><span>Free Float (d)</span><div className="ro">{toDays(a.freeFloat, hpd)}</div></label>
              <label><span>Critical / Longest Path</span><div className="ro">{a.critical ? 'Critical' : 'Not critical'}{a.longestPath ? ' · on longest path' : ''}</div></label>
              <label><span>Status</span><div className="ro">{a.status === 'InProgress' ? 'In Progress' : a.status === 'NotStarted' ? 'Not Started' : 'Completed'}</div></label>
            </div>
          </div>
        )}

        {tab === 'relationships' && <RelationshipsPanel a={a} p={p} setProject={setProject} hpd={hpd} onSelect={props.onSelect} resources={props.resources} />}
        {tab === 'resources' && <ResourcesPanel a={a} p={p} setProject={setProject} hpd={hpd} onSelect={props.onSelect} resources={props.resources} />}
        {tab === 'notes' && <textarea className="in" style={{ width: '100%', height: '100%' }} value={a.notes || ''} onChange={(e) => updateAct({ notes: e.target.value })} placeholder="Notebook / notes for this activity" />}
      </div>
    </div>
  );
}

function DateTime(props: { label: string; value?: string | null; disabled?: boolean; onChange: (v: string | null) => void; defTime: string }) {
  return (
    <label>
      <span>{props.label}</span>
      <div className="inline">
        <input className="in" type="date" disabled={props.disabled} value={dateOnly(props.value)} onChange={(e) => props.onChange(joinDT(e.target.value, timeOnly(props.value) || props.defTime))} style={{ flex: 1 }} />
        <input className="in" type="time" disabled={props.disabled || !props.value} value={timeOnly(props.value)} onChange={(e) => props.onChange(joinDT(dateOnly(props.value), e.target.value))} style={{ width: 90 }} />
      </div>
    </label>
  );
}

interface PanelProps { a: Activity; p: Project; setProject: (fn: (p: Project) => Project) => void; hpd: number; onSelect: (id: string) => void; resources: Resource[] }

function RelationshipsPanel({ a, p, setProject, hpd, onSelect }: PanelProps) {
    const q = { hpd };
    const props = { onSelect };
    const [add, setAdd] = useState<{ side: 'pred' | 'succ'; other: string; type: RelType; lag: string } | null>(null);
    const byId = new Map(p.activities.map((x) => [x.id, x]));
    const preds = p.relationships.filter((r) => r.succId === a.id);
    const succs = p.relationships.filter((r) => r.predId === a.id);
    const remove = (id: string) => setProject((pp) => ({ ...pp, relationships: pp.relationships.filter((r) => r.id !== id) }));
    const edit = (id: string, patch: Partial<{ type: RelType; lag: number }>) =>
      setProject((pp) => ({ ...pp, relationships: pp.relationships.map((r) => (r.id === id ? { ...r, ...patch } : r)) }));
    const commit = () => {
      if (!add || !add.other) return;
      const predId = add.side === 'pred' ? add.other : a.id;
      const succId = add.side === 'pred' ? a.id : add.other;
      if (p.relationships.some((r) => r.predId === predId && r.succId === succId && r.type === add.type)) return setAdd(null);
      setProject((pp) => ({ ...pp, relationships: [...pp.relationships, { id: uid(), predId, succId, type: add.type, lag: Number(add.lag || 0) * q.hpd }] }));
      setAdd(null);
    };
    const table = (list: typeof preds, side: 'pred' | 'succ') => (
      <div>
        <div className="inline" style={{ justifyContent: 'space-between', marginBottom: 4 }}>
          <b>{side === 'pred' ? 'Predecessors' : 'Successors'}</b>
          <button className="btn" onClick={() => setAdd({ side, other: '', type: 'FS', lag: '0' })}>+ Assign</button>
        </div>
        <table className="dt">
          <thead>
            <tr><th>Activity ID</th><th>Activity Name</th><th>Type</th><th className="num">Lag (d)</th><th>Driving</th><th className="num">Rel. FF (d)</th><th /></tr>
          </thead>
          <tbody>
            {list.map((r) => {
              const o = byId.get(side === 'pred' ? r.predId : r.succId);
              return (
                <tr key={r.id}>
                  <td><a href="#" onClick={(e) => (e.preventDefault(), o && props.onSelect(o.id))}>{o?.code}</a></td>
                  <td>{o?.name}</td>
                  <td>
                    <select className="in" value={r.type} onChange={(e) => edit(r.id, { type: e.target.value as RelType })}>
                      {['FS', 'SS', 'FF', 'SF'].map((t) => <option key={t}>{t}</option>)}
                    </select>
                  </td>
                  <td className="num" style={{ width: 80 }}><input className="in" type="number" step="0.5" defaultValue={round(r.lag / q.hpd)} onBlur={(e) => edit(r.id, { lag: Number(e.target.value) * q.hpd })} /></td>
                  <td>{r.driving ? '✔' : ''}</td>
                  <td className="num">{r.relFreeFloat == null ? '' : toDays(r.relFreeFloat, q.hpd)}</td>
                  <td><button className="btn danger" onClick={() => remove(r.id)}>✕</button></td>
                </tr>
              );
            })}
            {add?.side === side && (
              <tr>
                <td colSpan={2}>
                  <select className="in" autoFocus value={add.other} onChange={(e) => setAdd({ ...add, other: e.target.value })}>
                    <option value="">Select activity…</option>
                    {p.activities.filter((x) => x.id !== a.id).map((x) => <option key={x.id} value={x.id}>{x.code} — {x.name}</option>)}
                  </select>
                </td>
                <td>
                  <select className="in" value={add.type} onChange={(e) => setAdd({ ...add, type: e.target.value as RelType })}>
                    {['FS', 'SS', 'FF', 'SF'].map((t) => <option key={t}>{t}</option>)}
                  </select>
                </td>
                <td><input className="in" type="number" step="0.5" value={add.lag} onChange={(e) => setAdd({ ...add, lag: e.target.value })} /></td>
                <td colSpan={3}>
                  <button className="btn primary" onClick={commit}>Add</button> <button className="btn" onClick={() => setAdd(null)}>Cancel</button>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    );
    return <div className="cols2">{table(preds, 'pred')}{table(succs, 'succ')}</div>;
  }

function ResourcesPanel({ a, p, setProject, resources }: PanelProps) {
    const props = { resources };
    const list = p.assignments.filter((x) => x.activityId === a.id);
    const resMap = new Map(props.resources.map((r) => [r.id, r]));
    const edit = (id: string, patch: Partial<Assignment>) =>
      setProject((pp) => ({ ...pp, assignments: pp.assignments.map((x) => (x.id === id ? { ...x, ...patch } : x)) }));
    const add = (rid: string) => {
      const r = resMap.get(rid);
      if (!r) return;
      const units = r.type === 'Material' ? 0 : a.originalDuration * (r.maxUnitsPerHour > 0 ? 1 : 0);
      setProject((pp) => ({
        ...pp,
        assignments: [...pp.assignments, { id: uid(), activityId: a.id, resourceId: rid, budgetedUnits: units, actualUnits: 0, remainingUnits: units, pricePerUnit: r.pricePerUnit }],
      }));
    };
    const cur = p.currency || '';
    return (
      <>
        <div className="inline" style={{ marginBottom: 6 }}>
          <select className="in" value="" onChange={(e) => add(e.target.value)}>
            <option value="">+ Assign resource…</option>
            {props.resources.map((r) => <option key={r.id} value={r.id}>{r.code} — {r.name}</option>)}
          </select>
          <span className="muted">Units in resource unit of measure; costs = units × price/unit.</span>
        </div>
        <table className="dt">
          <thead>
            <tr><th>Resource</th><th>Type</th><th className="num">Budgeted Units</th><th className="num">Actual Units</th><th className="num">Remaining Units</th><th className="num">Price / Unit</th><th className="num">Budgeted Cost</th><th className="num">Actual Cost</th><th className="num">At Completion</th><th /></tr>
          </thead>
          <tbody>
            {list.map((x) => {
              const r = resMap.get(x.resourceId);
              return (
                <tr key={x.id}>
                  <td>{r ? `${r.code} — ${r.name}` : x.resourceId}</td>
                  <td>{r?.type}</td>
                  {(['budgetedUnits', 'actualUnits', 'remainingUnits', 'pricePerUnit'] as const).map((k) => (
                    <td key={k} className="num" style={{ width: 100 }}>
                      <input className="in" type="number" value={x[k]} onChange={(e) => {
                        const v = Number(e.target.value);
                        const patch: Partial<Assignment> = { [k]: v };
                        if (k === 'budgetedUnits' && a.status === 'NotStarted') patch.remainingUnits = v;
                        edit(x.id, patch);
                      }} />
                    </td>
                  ))}
                  <td className="num">{money(x.budgetedUnits * x.pricePerUnit, cur)}</td>
                  <td className="num">{money(x.actualUnits * x.pricePerUnit, cur)}</td>
                  <td className="num">{money((x.actualUnits + x.remainingUnits) * x.pricePerUnit, cur)}</td>
                  <td><button className="btn danger" onClick={() => setProject((pp) => ({ ...pp, assignments: pp.assignments.filter((y) => y.id !== x.id) }))}>✕</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </>
    );
  }

