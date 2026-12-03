import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  activityCosts,
  percentComplete,
  toMin,
  workBetween,
  type Activity,
  type BaselineActivity,
  type Calendar,
  type LogEntry,
  type Project,
  type Resource,
  type ScheduleOptions,
  type WBSNode,
} from '@keystone/engine';
import { api, type BaselineSummary } from '../api';
import { Modal, type Notify } from '../App';
import { Gantt } from './Gantt';
import { Details } from './Details';
import { dateOnly, fmtDate, hpdOf, money, newActivity, round, toDays, uid } from '../util';

export type Row =
  | { kind: 'wbs'; node: WBSNode; depth: number; start: string | null; finish: string | null; tf: number | null; budget: number; count: number }
  | { kind: 'act'; act: Activity; depth: number };

interface Col {
  k: string;
  l: string;
  w: number;
  num?: boolean;
  edit?: 'text' | 'days' | 'pct';
}
const ALL_COLS: Col[] = [
  { k: 'code', l: 'Activity ID', w: 96, edit: 'text' },
  { k: 'name', l: 'Activity Name', w: 250, edit: 'text' },
  { k: 'od', l: 'Original Duration', w: 62, num: true, edit: 'days' },
  { k: 'rd', l: 'Remaining Duration', w: 66, num: true, edit: 'days' },
  { k: 'pct', l: 'Activity % Complete', w: 62, num: true, edit: 'pct' },
  { k: 'start', l: 'Start', w: 92 },
  { k: 'finish', l: 'Finish', w: 92 },
  { k: 'tf', l: 'Total Float', w: 52, num: true },
  { k: 'ff', l: 'Free Float', w: 52, num: true },
  { k: 'ls', l: 'Late Start', w: 88 },
  { k: 'lf', l: 'Late Finish', w: 88 },
  { k: 'bls', l: 'BL Project Start', w: 88 },
  { k: 'blf', l: 'BL Project Finish', w: 88 },
  { k: 'vf', l: 'Variance - BL Finish', w: 64, num: true },
  { k: 'cstr', l: 'Primary Constraint', w: 120 },
  { k: 'cal', l: 'Calendar', w: 150 },
  { k: 'budget', l: 'Budgeted Total Cost', w: 100, num: true },
  { k: 'eac', l: 'At Completion Total Cost', w: 100, num: true },
];
const DEFAULT_COLS = ['code', 'name', 'od', 'rd', 'pct', 'start', 'finish', 'tf', 'ff', 'blf', 'vf'];

export function ActivitiesView(props: { projectId: string; calendars: Calendar[]; resources: Resource[]; notify: Notify; onChanged: () => void }) {
  const { calendars, notify } = props;
  const [project, setProjectState] = useState<Project | null>(null);
  const [baseline, setBaseline] = useState<Map<string, BaselineActivity> | null>(null);
  const [sel, setSel] = useState<{ kind: 'wbs' | 'act'; id: string } | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<{ id: string; k: string } | null>(null);
  const [cols, setCols] = useState<string[]>(DEFAULT_COLS);
  const [ppd, setPpd] = useState(6);
  const [showRels, setShowRels] = useState(true);
  const [showFloat, setShowFloat] = useState(false);
  const [critOnly, setCritOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [dialog, setDialog] = useState<null | 'schedule' | 'log' | 'baselines' | 'project' | 'columns'>(null);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [saving, setSaving] = useState(false);
  const dirty = useRef(false);
  const saveTimer = useRef<number>();
  const latest = useRef<Project | null>(null);

  const load = useCallback(async () => {
    const p = await api.project(props.projectId);
    latest.current = p;
    setProjectState(p);
    if (p.baselineId) {
      const b = await api.baseline(p.baselineId).catch(() => null);
      setBaseline(b ? new Map(b.activities.map((x) => [x.id, x])) : null);
    } else setBaseline(null);
  }, [props.projectId]);
  useEffect(() => {
    load().catch((e) => notify(e.message, true));
    api.log(props.projectId).then(setLog);
  }, [load, notify, props.projectId]);

  const flush = useCallback(async () => {
    window.clearTimeout(saveTimer.current);
    if (!dirty.current || !latest.current) return;
    dirty.current = false;
    setSaving(true);
    try {
      await api.saveProject(latest.current);
    } catch (e) {
      notify('Save failed: ' + (e as Error).message, true);
    } finally {
      setSaving(false);
    }
  }, [notify]);

  const setProject = useCallback(
    (fn: (p: Project) => Project) => {
      setProjectState((cur) => {
        if (!cur) return cur;
        const next = fn(cur);
        latest.current = next;
        dirty.current = true;
        window.clearTimeout(saveTimer.current);
        saveTimer.current = window.setTimeout(flush, 600);
        return next;
      });
    },
    [flush],
  );
  useEffect(() => () => void flush(), [flush]);

  const updateAct = useCallback(
    (id: string, patch: Partial<Activity>) => setProject((p) => ({ ...p, activities: p.activities.map((a) => (a.id === id ? { ...a, ...patch } : a)) })),
    [setProject],
  );

  const runSchedule = async (dataDate: string, options: ScheduleOptions) => {
    await flush();
    try {
      const r = await api.schedule(props.projectId, dataDate, options);
      setLog(r.log);
      if (r.ok) {
        latest.current = r.project;
        setProjectState(r.project);
        notify(`Scheduled. Finish ${fmtDate(r.project.scheduledFinish)}`);
        props.onChanged();
      } else {
        setDialog('log');
        notify('Scheduling failed – see schedule log', true);
      }
      if (r.ok) setDialog(null);
    } catch (e) {
      notify((e as Error).message, true);
    }
  };

  // ---------- rows ----------
  const rows: Row[] = useMemo(() => {
    if (!project) return [];
    const q = search.trim().toLowerCase();
    const visible = (a: Activity) =>
      (!critOnly || a.critical) && (!q || a.code.toLowerCase().includes(q) || a.name.toLowerCase().includes(q));
    const byWbs = new Map<string | null, Activity[]>();
    for (const a of project.activities) {
      const k = a.wbsId && project.wbs.some((w) => w.id === a.wbsId) ? a.wbsId : null;
      if (!byWbs.has(k)) byWbs.set(k, []);
      byWbs.get(k)!.push(a);
    }
    const sortActs = (xs: Activity[]) =>
      [...xs].sort((a, b) => (a.start && b.start ? toMin(a.start) - toMin(b.start) : 0) || a.code.localeCompare(b.code, undefined, { numeric: true }));
    const kids = (pid: string | null) => project.wbs.filter((w) => w.parentId === pid).sort((a, b) => a.seq - b.seq || a.code.localeCompare(b.code, undefined, { numeric: true }));
    const out: Row[] = [];
    const walk = (node: WBSNode, depth: number): Activity[] => {
      const idx = out.length;
      out.push({ kind: 'wbs', node, depth, start: null, finish: null, tf: null, budget: 0, count: 0 });
      const acts = sortActs(byWbs.get(node.id) || []).filter(visible);
      const all: Activity[] = [...acts];
      const open = !collapsed.has(node.id);
      if (open) acts.forEach((a) => out.push({ kind: 'act', act: a, depth: depth + 1 }));
      const childRowsStart = out.length;
      for (const c of kids(node.id)) all.push(...walk(c, depth + 1));
      if (!open) out.length = childRowsStart; // hide descendants
      const r = out[idx] as Extract<Row, { kind: 'wbs' }>;
      const st = all.map((a) => a.start).filter(Boolean) as string[];
      const fi = all.map((a) => a.finish).filter(Boolean) as string[];
      r.start = st.length ? st.reduce((m, x) => (x < m ? x : m)) : null;
      r.finish = fi.length ? fi.reduce((m, x) => (x > m ? x : m)) : null;
      const tfs = all.map((a) => a.totalFloat).filter((x): x is number => x != null);
      r.tf = tfs.length ? Math.min(...tfs) : null;
      r.budget = all.reduce((s, a) => s + activityCosts(project, a.id).budget, 0);
      r.count = all.length;
      if (!all.length && (critOnly || q)) out.length = idx; // hide empty bands while filtering
      return all;
    };
    sortActs(byWbs.get(null) || []).filter(visible).forEach((a) => out.push({ kind: 'act', act: a, depth: 0 }));
    for (const w of kids(null)) walk(w, 0);
    return out;
  }, [project, collapsed, critOnly, search]);

  // ---------- timescale range ----------
  const range = useMemo(() => {
    if (!project) return { from: 0, to: 0 };
    const ts: number[] = [toMin(project.dataDate), toMin(project.plannedStart)];
    for (const a of project.activities) {
      if (a.start) ts.push(toMin(a.start));
      if (a.finish) ts.push(toMin(a.finish));
      if (a.lateFinish) ts.push(toMin(a.lateFinish));
    }
    if (baseline) for (const b of baseline.values()) {
      if (b.start) ts.push(toMin(b.start));
      if (b.finish) ts.push(toMin(b.finish));
    }
    return { from: Math.min(...ts) - 7 * 1440, to: Math.max(...ts) + 30 * 1440 };
  }, [project, baseline]);

  // ---------- keyboard ----------
  const selectedAct = project && sel?.kind === 'act' ? project.activities.find((a) => a.id === sel.id) || null : null;
  const addActivity = () => {
    if (!project) return;
    const wbsId = sel?.kind === 'wbs' ? sel.id : selectedAct?.wbsId ?? null;
    const a = newActivity(project, wbsId);
    setProject((p) => ({ ...p, activities: [...p.activities, a] }));
    setSel({ kind: 'act', id: a.id });
  };
  const addWbs = () => {
    if (!project) return;
    const parentId = sel?.kind === 'wbs' ? sel.id : null;
    const siblings = project.wbs.filter((w) => w.parentId === parentId);
    const parent = project.wbs.find((w) => w.id === parentId);
    const code = (parent ? parent.code + '.' : '') + (siblings.length + 1);
    const w: WBSNode = { id: uid(), parentId, code, name: 'New WBS', seq: siblings.length + 1 };
    setProject((p) => ({ ...p, wbs: [...p.wbs, w] }));
    setSel({ kind: 'wbs', id: w.id });
  };
  const del = () => {
    if (!project || !sel) return;
    if (sel.kind === 'act') {
      const a = project.activities.find((x) => x.id === sel.id);
      if (!a || !confirm(`Delete activity ${a.code}? Its relationships and assignments are removed too.`)) return;
      setProject((p) => ({
        ...p,
        activities: p.activities.filter((x) => x.id !== a.id),
        relationships: p.relationships.filter((r) => r.predId !== a.id && r.succId !== a.id),
        assignments: p.assignments.filter((x) => x.activityId !== a.id),
      }));
    } else {
      const w = project.wbs.find((x) => x.id === sel.id);
      if (!w || !confirm(`Delete WBS ${w.code} ${w.name}? Its activities and child WBS move to the parent.`)) return;
      setProject((p) => ({
        ...p,
        wbs: p.wbs.filter((x) => x.id !== w.id).map((x) => (x.parentId === w.id ? { ...x, parentId: w.parentId } : x)),
        activities: p.activities.map((a) => (a.wbsId === w.id ? { ...a, wbsId: w.parentId } : a)),
      }));
    }
    setSel(null);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      if (e.key === 'F9') {
        e.preventDefault();
        setDialog('schedule');
      } else if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      else if (e.key === 'Insert') addActivity();
      else if (e.key === 'Delete') del();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!project) return <div className="page muted">Loading project…</div>;
  const visCols = ALL_COLS.filter((c) => cols.includes(c.k));
  const gridW = visCols.reduce((s, c) => s + c.w, 0);
  const cur = project.currency || '';
  const defCal = calendars.find((c) => c.id === project.defaultCalendarId);

  const cellValue = (a: Activity, k: string): React.ReactNode => {
    const hpd = hpdOf(calendars, a.calendarId);
    const bl = baseline?.get(a.id);
    switch (k) {
      case 'code':
        return (
          <>
            <span className={'ico ' + (a.type.includes('Milestone') ? 'ms' : a.type === 'LevelOfEffort' ? 'loe' : a.type === 'WBSSummary' ? 'wbs' : 'task' + (a.status === 'Completed' ? ' done' : a.critical ? ' crit' : ''))} />
            <span className="code">{a.code}</span>
          </>
        );
      case 'name':
        return a.name;
      case 'od':
        return toDays(a.originalDuration, hpd);
      case 'rd':
        return toDays(a.remainingDuration, hpd);
      case 'pct':
        return round(percentComplete(a, project), 1) + '%';
      case 'start': {
        const cs = ['StartOnOrAfter', 'StartOnOrBefore', 'StartOn', 'MandatoryStart'].includes(a.constraint) ? '*' : '';
        return a.start ? fmtDate(a.start) + (a.actualStart ? ' A' : cs) : '';
      }
      case 'finish': {
        const cs = ['FinishOnOrAfter', 'FinishOnOrBefore', 'FinishOn', 'MandatoryFinish'].includes(a.constraint) ? '*' : '';
        return a.finish ? fmtDate(a.finish) + (a.actualFinish ? ' A' : cs) : '';
      }
      case 'tf':
        return <span className={(a.totalFloat ?? 0) < 0 ? 'neg' : ''}>{toDays(a.totalFloat, hpd)}</span>;
      case 'ff':
        return toDays(a.freeFloat, hpd);
      case 'ls':
        return fmtDate(a.lateStart);
      case 'lf':
        return fmtDate(a.lateFinish);
      case 'bls':
        return fmtDate(bl?.start);
      case 'blf':
        return fmtDate(bl?.finish);
      case 'vf': {
        if (!bl?.finish || !a.finish) return '';
        const c = calendars.find((x) => x.id === a.calendarId);
        if (!c) return '';
        // P6: Variance - BL Finish = BL finish - current finish (negative = late)
        const v = round((workBetweenSafe(c, a.finish, bl.finish) / 60) / hpd, 1);
        return <span className={v < 0 ? 'neg' : ''}>{v}</span>;
      }
      case 'cstr':
        return a.constraint === 'None' ? '' : `${a.constraint.replace(/([A-Z])/g, ' $1').trim()}${a.constraintDate ? ' ' + fmtDate(a.constraintDate) : ''}`;
      case 'cal':
        return calendars.find((c) => c.id === a.calendarId)?.name ?? '?';
      case 'budget':
        return money(activityCosts(project, a.id).budget, cur);
      case 'eac':
        return money(activityCosts(project, a.id).atCompletion, cur);
    }
    return '';
  };

  const commitEdit = (a: Activity, k: string, v: string) => {
    setEditing(null);
    const hpd = hpdOf(calendars, a.calendarId);
    if (k === 'code') updateAct(a.id, { code: v });
    else if (k === 'name') updateAct(a.id, { name: v });
    else if (k === 'od') {
      const h = Number(v) * hpd;
      if (isNaN(h) || h < 0) return;
      updateAct(a.id, a.status === 'NotStarted' ? { originalDuration: h, remainingDuration: h } : { originalDuration: h });
    } else if (k === 'rd') {
      const h = Number(v) * hpd;
      if (!isNaN(h) && h >= 0 && a.status !== 'Completed') updateAct(a.id, { remainingDuration: h });
    } else if (k === 'pct') {
      const n = Math.max(0, Math.min(100, Number(v.replace('%', ''))));
      if (isNaN(n)) return;
      if (a.percentCompleteType === 'Physical') updateAct(a.id, { physicalPercent: n });
      else if (a.percentCompleteType === 'Duration') {
        if (a.status === 'NotStarted' && n > 0) return notify('Mark the activity as Started (Status tab) before entering progress.', true);
        updateAct(a.id, { remainingDuration: (a.originalDuration * (100 - n)) / 100 });
      } else notify('Units % complete is driven by actual/remaining units on the Resources tab.', true);
    }
  };
  const wbsEdit = (w: WBSNode, k: string, v: string) => {
    setEditing(null);
    setProject((p) => ({ ...p, wbs: p.wbs.map((x) => (x.id === w.id ? { ...x, [k === 'code' ? 'code' : 'name']: v } : x)) }));
  };

  return (
    <div className="workspace">
      <div className="toolbar">
        <button className="btn primary" onClick={() => setDialog('schedule')}>Schedule<span className="kbd" style={{ color: '#dbe7f5', borderColor: '#7aa6d6' }}>F9</span></button>
        <div className="sep" />
        <button className="btn" onClick={addActivity}>+ Activity<span className="kbd">Ins</span></button>
        <button className="btn" onClick={addWbs}>+ WBS</button>
        <button className="btn danger" disabled={!sel} onClick={del}>Delete<span className="kbd">Del</span></button>
        <div className="sep" />
        <button className="btn" onClick={() => setDialog('project')}>Project…</button>
        <button className="btn" onClick={() => setDialog('baselines')}>Baselines…</button>
        <button className="btn" onClick={() => setDialog('log')}>Schedule Log</button>
        <button className="btn" onClick={() => setDialog('columns')}>Columns…</button>
        <div className="sep" />
        <input className="in" placeholder="Find activity…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ width: 150 }} />
        <button className={'btn' + (critOnly ? ' on' : '')} onClick={() => setCritOnly(!critOnly)}>Critical only</button>
        <button className={'btn' + (showRels ? ' on' : '')} onClick={() => setShowRels(!showRels)}>Relationships</button>
        <button className={'btn' + (showFloat ? ' on' : '')} onClick={() => setShowFloat(!showFloat)}>Float bars</button>
        <select className="in" value={ppd} onChange={(e) => setPpd(Number(e.target.value))}>
          <option value={24}>Days</option>
          <option value={6}>Weeks</option>
          <option value={2}>Months</option>
          <option value={0.7}>Quarters</option>
        </select>
        <div className="grow" />
        <span className="muted">
          DD {fmtDate(project.dataDate)} · Finish {fmtDate(project.scheduledFinish)} {saving ? '· saving…' : dirty.current ? '· unsaved' : ''}
        </span>
      </div>
      <div className="sheet">
        <div className="sheet-inner">
          <div className="grid" style={{ width: gridW }}>
            <div className="hdr">
              {visCols.map((c) => (
                <div key={c.k} style={{ width: c.w, justifyContent: c.num ? 'flex-end' : undefined, textAlign: c.num ? 'right' : undefined }}>{c.l}</div>
              ))}
            </div>
            {rows.map((r) => {
              if (r.kind === 'wbs') {
                const isSel = sel?.kind === 'wbs' && sel.id === r.node.id;
                return (
                  <div key={'w' + r.node.id} className={`r wbs d${r.depth}${isSel ? ' sel' : ''}`} onClick={() => setSel({ kind: 'wbs', id: r.node.id })}>
                    {visCols.map((c) => {
                      let v: React.ReactNode = '';
                      if (c.k === 'code')
                        v = (
                          <span style={{ paddingLeft: r.depth * 12, display: 'flex', alignItems: 'center', minWidth: 0 }}>
                            <span className="tw" onClick={(e) => { e.stopPropagation(); const n = new Set(collapsed); n.has(r.node.id) ? n.delete(r.node.id) : n.add(r.node.id); setCollapsed(n); }}>
                              {collapsed.has(r.node.id) ? '▸' : '▾'}
                            </span>
                            {editing?.id === r.node.id && editing.k === 'code' ? <CellInput init={r.node.code} onDone={(v2) => wbsEdit(r.node, 'code', v2)} onCancel={() => setEditing(null)} /> : r.node.code}
                          </span>
                        );
                      else if (c.k === 'name')
                        v = editing?.id === r.node.id && editing.k === 'name' ? <CellInput init={r.node.name} onDone={(v2) => wbsEdit(r.node, 'name', v2)} onCancel={() => setEditing(null)} /> : `${r.node.name}  (${r.count})`;
                      else if (c.k === 'start') v = fmtDate(r.start);
                      else if (c.k === 'finish') v = fmtDate(r.finish);
                      else if (c.k === 'tf') v = <span className={(r.tf ?? 0) < 0 ? 'neg' : ''}>{toDays(r.tf, defCal?.hoursPerDay || 8)}</span>;
                      else if (c.k === 'budget') v = money(r.budget, cur);
                      return (
                        <div key={c.k} className={c.num ? 'num' : ''} style={{ width: c.w }} onDoubleClick={() => (c.k === 'code' || c.k === 'name') && setEditing({ id: r.node.id, k: c.k })}>
                          {v}
                        </div>
                      );
                    })}
                  </div>
                );
              }
              const a = r.act;
              const isSel = sel?.kind === 'act' && sel.id === a.id;
              return (
                <div key={a.id} className={'r' + (isSel ? ' sel' : '') + (a.critical ? ' crit' : '')} onClick={() => setSel({ kind: 'act', id: a.id })}>
                  {visCols.map((c) => (
                    <div
                      key={c.k}
                      className={c.num ? 'num' : ''}
                      style={{ width: c.w, paddingLeft: c.k === 'code' ? 6 + r.depth * 12 : undefined }}
                      title={c.k === 'name' ? a.name : undefined}
                      onDoubleClick={() => c.edit && setEditing({ id: a.id, k: c.k })}
                    >
                      {editing?.id === a.id && editing.k === c.k ? (
                        <CellInput
                          init={c.k === 'code' ? a.code : c.k === 'name' ? a.name : c.k === 'pct' ? String(round(percentComplete(a, project), 1)) : String(cellValue(a, c.k))}
                          onDone={(v) => commitEdit(a, c.k, v)}
                          onCancel={() => setEditing(null)}
                        />
                      ) : (
                        cellValue(a, c.k)
                      )}
                    </div>
                  ))}
                </div>
              );
            })}
            {!rows.length && <div className="muted" style={{ padding: 16 }}>No activities. Use “+ WBS” and “+ Activity” (Insert key) to build the schedule.</div>}
          </div>
          <Gantt
            rows={rows}
            project={project}
            baseline={baseline}
            from={range.from}
            to={range.to}
            ppd={ppd}
            showRels={showRels}
            showFloat={showFloat}
            selectedId={sel?.kind === 'act' ? sel.id : null}
            onSelect={(r) => setSel(r.kind === 'act' ? { kind: 'act', id: r.act.id } : { kind: 'wbs', id: r.node.id })}
            calendar={defCal}
          />
        </div>
      </div>
      {selectedAct && (
        <Details
          key={selectedAct.id}
          act={selectedAct}
          project={project}
          calendars={calendars}
          resources={props.resources}
          updateAct={(patch) => updateAct(selectedAct.id, patch)}
          setProject={setProject}
          onSelect={(id) => setSel({ kind: 'act', id })}
        />
      )}

      {dialog === 'schedule' && <ScheduleDialog project={project} onClose={() => setDialog(null)} onRun={runSchedule} />}
      {dialog === 'log' && (
        <Modal title="Schedule Log" width={760} onClose={() => setDialog(null)}>
          <LogList log={log} project={project} />
        </Modal>
      )}
      {dialog === 'project' && <ProjectDialog project={project} calendars={calendars} onClose={() => setDialog(null)} onSave={(patch) => { setProject((p) => ({ ...p, ...patch })); setDialog(null); props.onChanged(); }} />}
      {dialog === 'baselines' && (
        <BaselineDialog
          project={project}
          onClose={() => setDialog(null)}
          before={flush}
          onAssigned={async () => {
            await load();
            props.onChanged();
          }}
          notify={notify}
        />
      )}
      {dialog === 'columns' && (
        <Modal title="Columns" onClose={() => setDialog(null)} footer={<button className="btn" onClick={() => setCols(DEFAULT_COLS)}>Default</button>}>
          <div className="form">
            {ALL_COLS.map((c) => (
              <label key={c.k} className="chk">
                <input type="checkbox" checked={cols.includes(c.k)} disabled={c.k === 'code'} onChange={(e) => setCols(e.target.checked ? ALL_COLS.map((x) => x.k).filter((k) => k === c.k || cols.includes(k)) : cols.filter((k) => k !== c.k))} />
                <span>{c.l}</span>
              </label>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}

function workBetweenSafe(c: Calendar, a: string, b: string) {
  try {
    return workBetween(c, toMin(a), toMin(b));
  } catch {
    return 0;
  }
}

function CellInput(props: { init: string; onDone: (v: string) => void; onCancel: () => void }) {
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

function LogList({ log, project }: { log: LogEntry[]; project: Project }) {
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

function ScheduleDialog(props: { project: Project; onClose: () => void; onRun: (dd: string, o: ScheduleOptions) => void }) {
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
        </div>
      </div>
    </Modal>
  );
}

function ProjectDialog(props: { project: Project; calendars: Calendar[]; onClose: () => void; onSave: (patch: Partial<Project>) => void }) {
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

function BaselineDialog(props: { project: Project; onClose: () => void; before: () => Promise<void>; onAssigned: () => void; notify: Notify }) {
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
          <tr><th>Baseline</th><th>Data Date</th><th>Created</th><th className="num">Activities</th><th>Project Baseline</th><th /></tr>
        </thead>
        <tbody>
          {list.map((b) => (
            <tr key={b.id}>
              <td>{b.name}</td>
              <td>{fmtDate(b.dataDate)}</td>
              <td>{new Date(b.createdAt).toLocaleString()}</td>
              <td className="num">{b.activityCount}</td>
              <td>
                {props.project.baselineId === b.id ? (
                  <b>✔ Assigned</b>
                ) : (
                  <button className="btn" onClick={async () => { await props.before(); await api.assignBaseline(props.project.id, b.id); props.onAssigned(); props.onClose(); }}>Assign</button>
                )}
              </td>
              <td>
                <button className="btn danger" onClick={async () => {
                  if (!confirm(`Delete baseline ${b.name}?`)) return;
                  await props.before();
                  if (props.project.baselineId === b.id) await api.assignBaseline(props.project.id, null);
                  await api.deleteBaseline(b.id);
                  reload();
                  props.onAssigned();
                }}>Delete</button>
              </td>
            </tr>
          ))}
          {!list.length && <tr><td colSpan={6} className="muted">No baselines. Without an assigned baseline, the current project acts as its own baseline (as in P6).</td></tr>}
        </tbody>
      </table>
    </Modal>
  );
}
