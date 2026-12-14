import { useEffect, useState } from 'react';
import { BUILTIN_CURVES, onDurationChanged, onUnitsChanged, percentComplete, stepsPercent, whyItSitsHere, type Activity, type AdminCategories, type Assignment, type Calendar, type Project, type RelType, type Resource, type ResourceCurve, type Role, type StepTemplate } from '@keystone/engine';
import { useDict } from './p6common';
import { CONSTRAINTS, TYPES, dateOnly, fmtDate, joinDT, money, round, timeOnly, toDays, uid } from '../util';

const ALL_TABS = ['general', 'status', 'relationships', 'resources', 'expenses', 'steps', 'codes', 'udfs', 'notes'];
export const DETAIL_TABS = ALL_TABS;
type Tab = 'general' | 'status' | 'relationships' | 'resources' | 'expenses' | 'steps' | 'codes' | 'udfs' | 'notes';

export function Details(props: {
  act: Activity;
  project: Project;
  calendars: Calendar[];
  resources: Resource[];
  updateAct: (patch: Partial<Activity>) => void;
  setProject: (fn: (p: Project) => Project) => void;
  onSelect: (id: string) => void;
  /** open a tab from outside (right-click → Assign) */
  requestTab?: { tab: string; n: number } | null;
  /** apply a field edit through the engine rules (same as editing in the table; reschedules, undoable) */
  applyField?: (key: string, value: string) => boolean;
  /** View → Bottom Layout Options: tabs to show, in order */
  tabs?: string[];
}) {
  const { act: a, project: p, calendars, updateAct, setProject } = props;
  const [tab, setTab] = useState<Tab>((props.requestTab?.tab as Tab) || 'general');
  useEffect(() => {
    if (props.requestTab) setTab(props.requestTab.tab as Tab);
  }, [props.requestTab?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  const hpd = calendars.find((c) => c.id === a.calendarId)?.hoursPerDay || 8;
  const isMs = a.type === 'StartMilestone' || a.type === 'FinishMilestone';
  const stepsDrive = !!a.steps?.length && p.scheduleOptions.percentFromSteps !== false;
  /** edits go through the engine rules (reschedule + undo) when available */
  const apply = (key: string, value: string) => {
    if (props.applyField) return props.applyField(key, value);
    return false;
  };
  const derived = a.type === 'LevelOfEffort' || a.type === 'WBSSummary';
  useEffect(() => {
    if (props.tabs?.length && !props.tabs.includes(tab)) setTab(props.tabs[0] as Tab);
  }, [props.tabs?.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const topics = useDict<AdminCategories>('adminCategories').notebookTopics;

  return (
    <div className="details">
      <div className="tabs">
        {((props.tabs?.length ? props.tabs : ALL_TABS) as Tab[]).map((t) => (
          <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
            {t === 'udfs' ? 'UDFs' : t[0].toUpperCase() + t.slice(1)}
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
              <span>Duration Type</span>
              <select className="in" value={a.durationType || 'FixedDurationUnits'} onChange={(e) => updateAct({ durationType: e.target.value as Activity['durationType'] })}>
                <option value="FixedDurationUnits">Fixed Duration and Units</option>
                <option value="FixedDurationUnitsTime">Fixed Duration and Units/Time</option>
                <option value="FixedUnits">Fixed Units</option>
                <option value="FixedUnitsTime">Fixed Units/Time</option>
              </select>
            </label>
            <label>
              <span>Leveling Priority</span>
              <select className="in" value={a.levelingPriority ?? 3} onChange={(e) => updateAct({ levelingPriority: Number(e.target.value) })}>
                <option value={1}>1 – Top</option>
                <option value={2}>2 – High</option>
                <option value={3}>3 – Normal</option>
                <option value={4}>4 – Low</option>
                <option value={5}>5 – Lowest</option>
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
                <input type="checkbox" checked={!!a.actualStart} disabled={derived} onChange={(e) => apply('status', e.target.checked ? 'In Progress' : 'Not Started')} />
                <span>Started</span>
              </label>
              <label className="chk">
                <input type="checkbox" checked={!!a.actualFinish} disabled={derived || !a.actualStart} onChange={(e) => apply('status', e.target.checked ? 'Completed' : 'In Progress')} />
                <span>Finished</span>
              </label>
              <DateTime label="Actual Start" value={a.actualStart} disabled={!a.actualStart || derived} onChange={(v) => updateAct({ actualStart: v })} defTime="08:00" />
              <DateTime label="Actual Finish" value={a.actualFinish} disabled={!a.actualFinish || derived} onChange={(v) => updateAct({ actualFinish: v })} defTime="17:00" />
              <label>
                <span>Original Duration (d)</span>
                <NumField disabled={isMs || derived} value={toDays(a.originalDuration, hpd)} step={0.5} onCommit={(v) => apply('od', v)} />
              </label>
              <label>
                <span>Remaining Duration (d)</span>
                <NumField disabled={isMs || derived || a.status === 'Completed'} value={toDays(a.remainingDuration, hpd)} step={0.5} onCommit={(v) => apply('rd', v)} />
              </label>
              <label>
                <span>Physical % Complete</span>
                <NumField
                  disabled={derived || a.status === 'NotStarted' || stepsDrive}
                  value={String(round(a.status === 'Completed' ? 100 : a.physicalPercent || 0, 1))}
                  min={0}
                  max={100}
                  title={a.status === 'NotStarted' ? 'Tick Started first' : stepsDrive ? 'Comes from the Steps tab' : 'Type a % and press Enter: remaining duration updates'}
                  onCommit={(v) => apply('physPct', v)}
                />
              </label>
              <label>
                <span>Activity % Complete</span>
                <NumField
                  disabled={derived || a.status === 'NotStarted' || (a.percentCompleteType === 'Physical' && stepsDrive)}
                  value={String(round(percentComplete(a, p), 1))}
                  min={0}
                  max={100}
                  title={a.status === 'NotStarted' ? 'Tick Started first' : 'Type a % and press Enter: remaining duration updates; 100 % marks the activity finished'}
                  onCommit={(v) => apply('pct', v)}
                />
              </label>
              <p className="muted" style={{ gridColumn: '1 / -1', margin: 0 }}>
                {a.status === 'NotStarted'
                  ? 'Tick Started to enter progress.'
                  : stepsDrive
                    ? 'This activity has steps: % complete comes from the Steps tab.'
                    : `Remaining Duration = Original Duration × (100 − % complete). Finished sets 100 %.`}
              </p>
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
        {tab === 'expenses' && <ExpensesPanel a={a} p={p} setProject={setProject} />}
        {tab === 'steps' && <StepsPanel a={a} p={p} updateAct={updateAct} />}
        {tab === 'codes' && <CodesPanel a={a} p={p} updateAct={updateAct} />}
        {tab === 'udfs' && <UdfPanel a={a} p={p} updateAct={updateAct} />}
        {tab === 'notes' && (
          <div style={{ display: 'flex', flexDirection: 'column', height: '100%', gap: 4 }}>
            <div className="inline">
              <select className="in" value="" onChange={(e) => e.target.value && updateAct({ notes: `${a.notes ? a.notes.replace(/\s*$/, '') + '\n\n' : ''}${e.target.value.toUpperCase()}\n` })}>
                <option value="">+ Add notebook topic…</option>
                {topics.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
              <span className="muted">Topics come from Admin → Admin Categories.</span>
            </div>
            <textarea className="in" style={{ width: '100%', flex: 1 }} value={a.notes || ''} onChange={(e) => updateAct({ notes: e.target.value })} placeholder="Notebook / notes for this activity" />
          </div>
        )}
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
    const status = (x?: Activity) => (!x ? '' : x.status === 'NotStarted' ? 'Not Started' : x.status === 'InProgress' ? 'In Progress' : 'Completed');
    const copyList = (list: typeof preds, side: 'pred' | 'succ') => {
      const rows = list.map((r) => {
        const o = byId.get(side === 'pred' ? r.predId : r.succId);
        return [o?.code, o?.name, r.type, round(r.lag / q.hpd), r.driving ? 'Driving' : '', r.relFreeFloat == null ? '' : toDays(r.relFreeFloat, q.hpd), fmtDate(o?.start), fmtDate(o?.finish), toDays(o?.totalFloat, q.hpd), status(o)].join('\t');
      });
      const text = ['Activity ID\tActivity Name\tType\tLag\tDriving\tRel. float\tStart\tFinish\tTotal Float\tStatus', ...rows].join('\n');
      navigator.clipboard?.writeText(text).catch(() => undefined);
    };
    const table = (list: typeof preds, side: 'pred' | 'succ') => (
      <div>
        <div className="inline" style={{ justifyContent: 'space-between', marginBottom: 4 }}>
          <b>
            {side === 'pred' ? 'Predecessors' : 'Successors'}{' '}
            <span className="muted" style={{ fontWeight: 400 }}>
              {list.length} ({list.filter((r) => r.driving).length} {side === 'pred' ? 'driving' : 'driven by this activity'})
            </span>
          </b>
          <span className="inline">
            <button className="btn" disabled={!list.length} onClick={() => copyList(list, side)} title="Copy this list (paste into Excel)">Copy list</button>
            <button className="btn" onClick={() => setAdd({ side, other: '', type: 'FS', lag: '0' })}>+ Assign</button>
          </span>
        </div>
        <table className="dt">
          <thead>
            <tr><th /><th>Activity ID</th><th>Activity Name</th><th>Type</th><th className="num">Lag (d)</th><th>Driving</th><th className="num">Rel. float (d)</th><th>Start</th><th>Finish</th><th className="num">Total Float</th><th>Status</th><th /></tr>
          </thead>
          <tbody>
            {list.map((r) => {
              const o = byId.get(side === 'pred' ? r.predId : r.succId);
              return (
                <tr key={r.id} className={r.driving ? 'driving-row' : undefined}>
                  <td style={{ width: 52 }}><button className="btn goto" onClick={() => o && props.onSelect(o.id)} title={`Go to ${o?.code}`}>Go To</button></td>
                  <td><a href="#" onClick={(e) => (e.preventDefault(), o && props.onSelect(o.id))}>{o?.code}</a></td>
                  <td>{o?.name}</td>
                  <td style={{ width: 62 }}>
                    <select className="in" style={{ minWidth: 56 }} value={r.type} onChange={(e) => edit(r.id, { type: e.target.value as RelType })}>
                      {['FS', 'SS', 'FF', 'SF'].map((t) => <option key={t}>{t}</option>)}
                    </select>
                  </td>
                  <td className="num" style={{ width: 80 }}><input className="in" type="number" step="0.5" defaultValue={round(r.lag / q.hpd)} onBlur={(e) => edit(r.id, { lag: Number(e.target.value) * q.hpd })} /></td>
                  <td>{r.driving ? <span className="drv">Driving</span> : ''}</td>
                  <td className="num">{r.relFreeFloat == null ? '' : toDays(r.relFreeFloat, q.hpd)}</td>
                  <td>{fmtDate(o?.start)}{o?.actualStart ? ' A' : ''}</td>
                  <td>{fmtDate(o?.finish)}{o?.actualFinish ? ' A' : ''}</td>
                  <td className={'num' + ((o?.totalFloat ?? 0) < 0 ? ' neg' : '')}>{toDays(o?.totalFloat, q.hpd)}</td>
                  <td>{status(o)}</td>
                  <td><button className="btn danger" onClick={() => remove(r.id)}>✕</button></td>
                </tr>
              );
            })}
            {add?.side === side && (
              <tr>
                <td />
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
                <td colSpan={7}>
                  <button className="btn primary" onClick={commit}>Add</button> <button className="btn" onClick={() => setAdd(null)}>Cancel</button>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    );
    return (
      <>
        <div className="why"><b>Why it sits here:</b> {whyItSitsHere(p, a.id, q.hpd)}</div>
        <div className="cols2 logic">{table(preds, 'pred')}{table(succs, 'succ')}</div>
      </>
    );
  }

function ResourcesPanel({ a, p, setProject, resources }: PanelProps) {
    const props = { resources };
    const list = p.assignments.filter((x) => x.activityId === a.id);
    const roles = useDict<Role[]>('roles');
    const curves = useDict<ResourceCurve[]>('resourceCurves');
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
            <tr><th>Resource</th><th>Type</th><th>Role</th><th>Curve</th><th className="num">Budgeted Units</th><th className="num">Actual Units</th><th className="num">Remaining Units</th><th className="num">Price / Unit</th><th className="num">Budgeted Cost</th><th className="num">Actual Cost</th><th className="num">At Completion</th><th /></tr>
          </thead>
          <tbody>
            {list.map((x) => {
              const r = resMap.get(x.resourceId);
              return (
                <tr key={x.id}>
                  <td>{r ? `${r.code} — ${r.name}` : x.resourceId}</td>
                  <td>{r?.type}</td>
                  <td>
                    <select className="in" value={x.roleId || ''} onChange={(e) => edit(x.id, { roleId: e.target.value || null })}>
                      <option value="">—</option>
                      {roles.map((ro) => <option key={ro.id} value={ro.id}>{ro.name}</option>)}
                    </select>
                  </td>
                  <td>
                    <select className="in" value={x.curveId || ''} title="Resource curve: how the units spread over the activity (resource histogram)" onChange={(e) => edit(x.id, { curveId: e.target.value || null })}>
                      <option value="">Linear</option>
                      {[...BUILTIN_CURVES.slice(1), ...curves].map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  </td>
                  {(['budgetedUnits', 'actualUnits', 'remainingUnits', 'pricePerUnit'] as const).map((k) => (
                    <td key={k} className="num" style={{ width: 100 }}>
                      <input className="in" type="number" value={x[k]} onChange={(e) => {
                        const v = Number(e.target.value);
                        const patch: Partial<Assignment> = { [k]: v };
                        if (k === 'budgetedUnits' && a.status === 'NotStarted') patch.remainingUnits = v;
                        const newRem = patch.remainingUnits ?? (k === 'remainingUnits' ? v : null);
                        const rd = newRem != null ? onUnitsChanged(p, a.id, x.remainingUnits, newRem) : null;
                        if (rd != null) setProject((pp) => ({ ...pp, activities: pp.activities.map((y) => (y.id === a.id ? { ...y, remainingDuration: rd, originalDuration: y.status === 'NotStarted' ? rd : y.originalDuration } : y)) }));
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


function ExpensesPanel({ a, p, setProject }: { a: Activity; p: Project; setProject: (fn: (p: Project) => Project) => void }) {
  const list = (p.expenses || []).filter((x) => x.activityId === a.id);
  const edit = (id: string, patch: Record<string, unknown>) => setProject((pp) => ({ ...pp, expenses: (pp.expenses || []).map((x) => (x.id === id ? { ...x, ...patch } : x)) }));
  const cur = p.currency || '';
  return (
    <>
      <button className="btn" style={{ marginBottom: 6 }} onClick={() => setProject((pp) => ({ ...pp, expenses: [...(pp.expenses || []), { id: uid(), activityId: a.id, name: 'New expense', costAccountId: null, budgetCost: 0, actualCost: 0, remainingCost: 0 }] }))}>+ Add expense</button>
      <table className="dt">
        <thead><tr><th>Expense Item</th><th>Cost Account</th><th className="num">Budgeted Cost</th><th className="num">Actual Cost</th><th className="num">Remaining Cost</th><th className="num">At Completion</th><th /></tr></thead>
        <tbody>
          {list.map((x) => (
            <tr key={x.id}>
              <td><input className="in" value={x.name} onChange={(e) => edit(x.id, { name: e.target.value })} /></td>
              <td style={{ width: 170 }}>
                <select className="in" value={x.costAccountId || ''} onChange={(e) => edit(x.id, { costAccountId: e.target.value || null })}>
                  <option value="">—</option>
                  {(p.costAccounts || []).map((c) => <option key={c.id} value={c.id}>{c.code} {c.name}</option>)}
                </select>
              </td>
              {(['budgetCost', 'actualCost', 'remainingCost'] as const).map((k) => (
                <td key={k} className="num" style={{ width: 110 }}>
                  <input className="in" type="number" value={x[k]} onChange={(e) => {
                    const v = Number(e.target.value);
                    edit(x.id, k === 'budgetCost' && a.status === 'NotStarted' ? { budgetCost: v, remainingCost: v } : { [k]: v });
                  }} />
                </td>
              ))}
              <td className="num">{money(x.actualCost + x.remainingCost, cur)}</td>
              <td><button className="btn danger" onClick={() => setProject((pp) => ({ ...pp, expenses: (pp.expenses || []).filter((y) => y.id !== x.id) }))}>✕</button></td>
            </tr>
          ))}
          {!list.length && <tr><td colSpan={7} className="muted">No expenses. Expenses are non-resource costs (subcontracts, transport, hire, fees) and add to the activity's total cost and earned value.</td></tr>}
        </tbody>
      </table>
    </>
  );
}

function StepsPanel({ a, p, updateAct }: { a: Activity; p: Project; updateAct: (patch: Partial<Activity>) => void }) {
  const steps = a.steps || [];
  const templates = useDict<StepTemplate[]>('stepTemplates');
  const set = (n: typeof steps) => {
    const pct = stepsPercent({ ...a, steps: n });
    updateAct({ steps: n, ...(pct != null && p.scheduleOptions.percentFromSteps !== false ? { physicalPercent: Math.round(pct * 10) / 10 } : {}) });
  };
  const pct = stepsPercent(a);
  return (
    <>
      <div className="inline" style={{ marginBottom: 6 }}>
        <button className="btn" onClick={() => set([...steps, { id: uid(), name: `Step ${steps.length + 1}`, weight: 1, percentComplete: 0 }])}>+ Add step</button>
        <select className="in" value="" title="Enterprise → Activity Step Templates" onChange={(e) => {
          const t = templates.find((x) => x.id === e.target.value);
          if (t) set([...steps, ...t.steps.map((x) => ({ id: uid(), name: x.name, weight: x.weight, percentComplete: 0 }))]);
        }}>
          <option value="">+ Add from template…</option>
          {templates.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.steps.length} steps)</option>)}
        </select>
        <span className="muted">
          Weighted step progress: <b>{pct == null ? '—' : `${round(pct, 1)}%`}</b>
          {a.percentCompleteType !== 'Physical' ? ' · set % Complete Type to Physical for steps to drive activity % complete' : p.scheduleOptions.percentFromSteps === false ? ' · “% complete based on steps” is off in Schedule options' : ' · drives Physical % complete'}
        </span>
      </div>
      <table className="dt">
        <thead><tr><th>#</th><th>Step Name</th><th className="num">Weight</th><th className="num">Weight %</th><th className="num">% Complete</th><th>Completed</th><th /></tr></thead>
        <tbody>
          {steps.map((s, i) => {
            const tot = steps.reduce((t, x) => t + (x.weight || 0), 0);
            const upd = (patch: Partial<typeof s>) => set(steps.map((x, j) => (j === i ? { ...x, ...patch } : x)));
            return (
              <tr key={s.id}>
                <td>{i + 1}</td>
                <td><input className="in" value={s.name} onChange={(e) => upd({ name: e.target.value })} /></td>
                <td className="num" style={{ width: 80 }}><input className="in" type="number" min={0} value={s.weight} onChange={(e) => upd({ weight: Number(e.target.value) })} /></td>
                <td className="num">{tot ? round((s.weight / tot) * 100, 1) : 0}%</td>
                <td className="num" style={{ width: 90 }}><input className="in" type="number" min={0} max={100} value={s.percentComplete} onChange={(e) => upd({ percentComplete: Math.max(0, Math.min(100, Number(e.target.value))) })} /></td>
                <td><input type="checkbox" checked={s.percentComplete >= 100} onChange={(e) => upd({ percentComplete: e.target.checked ? 100 : 0 })} /></td>
                <td className="inline">
                  <button className="btn" disabled={i === 0} onClick={() => { const n = [...steps]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; set(n); }}>▲</button>
                  <button className="btn danger" onClick={() => set(steps.filter((x) => x.id !== s.id))}>✕</button>
                </td>
              </tr>
            );
          })}
          {!steps.length && <tr><td colSpan={7} className="muted">No steps. Steps break an activity into weighted parts (e.g. excavate 30, blind 10, rebar 30, pour 30) and calculate its physical % complete.</td></tr>}
        </tbody>
      </table>
    </>
  );
}

function CodesPanel({ a, p, updateAct }: { a: Activity; p: Project; updateAct: (patch: Partial<Activity>) => void }) {
  const types = p.codeTypes || [];
  if (!types.length) return <p className="muted">No activity codes defined. Create them under Project ▾ → Activity Codes…</p>;
  return (
    <table className="dt" style={{ maxWidth: 700 }}>
      <thead><tr><th>Activity Code</th><th>Code Value</th><th>Description</th></tr></thead>
      <tbody>
        {types.map((t) => {
          const v = t.values.find((x) => x.id === a.codes?.[t.id]);
          return (
            <tr key={t.id}>
              <td>{t.name}</td>
              <td style={{ width: 220 }}>
                <select className="in" value={a.codes?.[t.id] || ''} onChange={(e) => {
                  const c = { ...(a.codes || {}) };
                  if (e.target.value) c[t.id] = e.target.value;
                  else delete c[t.id];
                  updateAct({ codes: c });
                }}>
                  <option value="">—</option>
                  {t.values.map((x) => <option key={x.id} value={x.id}>{x.code} – {x.description}</option>)}
                </select>
              </td>
              <td>{v?.description}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function UdfPanel({ a, p, updateAct }: { a: Activity; p: Project; updateAct: (patch: Partial<Activity>) => void }) {
  const udfs = (p.udfs || []).filter((u) => u.dataType !== 'Formula');
  if (!udfs.length) return <p className="muted">No user defined fields. Create them under Project ▾ → User Defined Fields… (formula fields are shown as columns).</p>;
  const set = (id: string, v: string | number | null) => updateAct({ udf: { ...(a.udf || {}), [id]: v } });
  return (
    <div className="form">
      {udfs.map((u) => {
        const v = a.udf?.[u.id];
        return (
          <label key={u.id}>
            <span>{u.name} <span className="muted">({u.dataType})</span></span>
            {u.dataType === 'Number' || u.dataType === 'Cost' ? (
              <input className="in" type="number" value={v == null ? '' : String(v)} onChange={(e) => set(u.id, e.target.value === '' ? null : Number(e.target.value))} />
            ) : u.dataType === 'Date' ? (
              <input className="in" type="date" value={v ? String(v).slice(0, 10) : ''} onChange={(e) => set(u.id, e.target.value ? `${e.target.value}T08:00` : null)} />
            ) : u.dataType === 'Indicator' ? (
              <select className="in" value={v == null ? '' : String(v)} onChange={(e) => set(u.id, e.target.value || null)}>
                <option value="">—</option>
                {['Red', 'Yellow', 'Green', 'Blue'].map((c) => <option key={c}>{c}</option>)}
              </select>
            ) : (
              <input className="in" value={v == null ? '' : String(v)} onChange={(e) => set(u.id, e.target.value)} />
            )}
          </label>
        );
      })}
    </div>
  );
}

/** number box that commits on Enter / leaving the field (so each change is one undo step and one reschedule) */
function NumField(props: { value: string; onCommit: (v: string) => void; disabled?: boolean; step?: number; min?: number; max?: number; title?: string }) {
  const [v, setV] = useState(props.value);
  const [focus, setFocus] = useState(false);
  useEffect(() => {
    if (!focus) setV(props.value);
  }, [props.value, focus]);
  const commit = () => {
    if (v.trim() !== '' && v !== props.value) props.onCommit(v);
  };
  return (
    <input
      className="in"
      type="number"
      step={props.step ?? 1}
      min={props.min}
      max={props.max}
      disabled={props.disabled}
      title={props.title}
      value={v}
      onFocus={() => setFocus(true)}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => (setFocus(false), commit())}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') (setV(props.value), (e.target as HTMLInputElement).blur());
      }}
    />
  );
}
