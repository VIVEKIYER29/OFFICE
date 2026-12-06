import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BUILTIN_FILTERS,
  applyFilters,
  fieldValue,
  fromMin,
  makeFieldCtx,
  onDurationChanged,
  percentComplete,
  sortActivities,
  spotlightIds,
  toMin,
  workBetween,
  type Activity,
  type Baseline,
  type Calendar,
  type FieldDef,
  type Layout,
  type LogEntry,
  type Project,
  type Resource,
  type ScheduleOptions,
  type WBSNode,
} from '@keystone/engine';
import { api, api2 } from '../api';
import { Modal, type Notify } from '../App';
import { Gantt, ROW } from './Gantt';
import { Details } from './Details';
import { BaselineDialog, CellInput, LogList, ProjectDialog, ScheduleDialog } from './dialogs';
import { ColumnsDialog, DEFAULT_LAYOUT, FiltersDialog, GroupSortDialog, LayoutsDialog } from './layoutDialogs';
import { CodesDialog, CostAccountsDialog, UdfDialog } from './dictionaries';
import { excelValue, fmtDate, fmtField, money, newActivity, round, uid } from '../util';
import { buildXlsx, downloadBytes, type Cell } from '../xlsx';

export type Row =
  | { kind: 'group'; id: string; label: string; depth: number; start: string | null; finish: string | null; acts: Activity[]; color?: string; node?: WBSNode }
  | { kind: 'act'; act: Activity; depth: number };

type DialogKind =
  | null
  | 'schedule'
  | 'log'
  | 'baselines'
  | 'project'
  | 'columns'
  | 'filters'
  | 'groupsort'
  | 'layouts'
  | 'codes'
  | 'udfs'
  | 'newFormula'
  | 'accounts'
  | 'progress'
  | 'period'
  | 'level';

const START_KEYS = new Set(['start', 'es', 'ls', 'as', 'res', 'bl1s', 'bl2s', 'bl3s', 'uls']);
const FINISH_KEYS = new Set(['finish', 'ef', 'lf', 'af', 'ref', 'bl1f', 'bl2f', 'bl3f', 'ulf']);

export function ActivitiesView(props: { projectId: string; calendars: Calendar[]; resources: Resource[]; notify: Notify; onChanged: () => void }) {
  const { calendars, notify } = props;
  const [project, setProjectState] = useState<Project | null>(null);
  const [baselines, setBaselines] = useState<[Baseline | null, Baseline | null, Baseline | null]>([null, null, null]);
  const [sel, setSel] = useState<{ kind: 'group' | 'act'; id: string } | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<{ id: string; k: string } | null>(null);
  const [search, setSearch] = useState('');
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [log, setLog] = useState<LogEntry[]>([]);
  const [saving, setSaving] = useState(false);
  const [levelResult, setLevelResult] = useState<null | { delayed: { id: string; code: string; days: number }[]; overAllocated: { resource: string; day: string; demand: number; limit: number }[] }>(null);
  const dirty = useRef(false);
  const saveTimer = useRef<number>();
  const latest = useRef<Project | null>(null);

  // ---------- load / save ----------
  const loadBaselines = useCallback(async (p: Project) => {
    const get = (id?: string | null) => (id ? api.baseline(id).catch(() => null) : Promise.resolve(null));
    setBaselines(await Promise.all([get(p.baselineId), get(p.baselineId2), get(p.baselineId3)]));
  }, []);
  const load = useCallback(async () => {
    const p = await api.project(props.projectId);
    latest.current = p;
    setProjectState(p);
    await loadBaselines(p);
  }, [props.projectId, loadBaselines]);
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
  const replaceProject = (p: Project) => {
    latest.current = p;
    setProjectState(p);
    props.onChanged();
  };

  // ---------- layout ----------
  const layout: Layout = useMemo(() => {
    const l = project?.workingLayout;
    return l ? { ...DEFAULT_LAYOUT, ...l, bars: { ...DEFAULT_LAYOUT.bars, ...l.bars } } : DEFAULT_LAYOUT;
  }, [project?.workingLayout]);
  const setLayout = (patch: Partial<Layout>) => setProject((p) => ({ ...p, workingLayout: { ...layout, ...patch } }));

  // ---------- field context ----------
  const ctx = useMemo(() => (project ? makeFieldCtx({ project, calendars, baselines, resources: props.resources }) : null), [project, calendars, baselines, props.resources]);
  const cols = useMemo(() => (ctx ? layout.columns.filter((c) => ctx.fields.has(c.key)).map((c) => ({ ...c, f: ctx.fields.get(c.key)! })) : []), [ctx, layout.columns]);
  const spotUntil = useMemo(() => (project ? fromMin(toMin(project.dataDate) + (layout.pixelsPerDay <= 2 ? 30 : 7) * 1440) : null), [project, layout.pixelsPerDay]);
  const spot = useMemo(() => (project && layout.bars.spotlight && spotUntil ? spotlightIds(project, spotUntil) : null), [project, layout.bars.spotlight, spotUntil]);

  // ---------- rows: filter → sort → group ----------
  const rows: Row[] = useMemo(() => {
    if (!project || !ctx) return [];
    const allFilters = [...BUILTIN_FILTERS, ...(project.filters || [])];
    const active = layout.filterIds.map((id) => allFilters.find((f) => f.id === id)).filter((f): f is NonNullable<typeof f> => !!f);
    let acts = applyFilters(project.activities, active, layout.filterMatch, ctx);
    const q = search.trim().toLowerCase();
    if (q) acts = acts.filter((a) => a.code.toLowerCase().includes(q) || a.name.toLowerCase().includes(q));
    acts = layout.sort.length
      ? sortActivities(acts, layout.sort, ctx)
      : [...acts].sort((a, b) => (a.start && b.start ? toMin(a.start) - toMin(b.start) : 0) || a.code.localeCompare(b.code, undefined, { numeric: true }));
    const filtering = active.length > 0 || !!q;
    const span = (xs: Activity[]) => {
      let s: string | null = null;
      let f: string | null = null;
      for (const a of xs) {
        if (a.start && (!s || a.start < s)) s = a.start;
        if (a.finish && (!f || a.finish > f)) f = a.finish;
      }
      return { start: s, finish: f };
    };
    const out: Row[] = [];
    if (layout.groupBy === 'none') {
      acts.forEach((a) => out.push({ kind: 'act', act: a, depth: 0 }));
      return out;
    }
    if (layout.groupBy === 'wbs') {
      const byWbs = new Map<string | null, Activity[]>();
      const wbsIds = new Set(project.wbs.map((w) => w.id));
      for (const a of acts) {
        const k = a.wbsId && wbsIds.has(a.wbsId) ? a.wbsId : null;
        if (!byWbs.has(k)) byWbs.set(k, []);
        byWbs.get(k)!.push(a);
      }
      const kids = (pid: string | null) => project.wbs.filter((w) => w.parentId === pid).sort((a, b) => a.seq - b.seq || a.code.localeCompare(b.code, undefined, { numeric: true }));
      const walk = (node: WBSNode, depth: number): Activity[] => {
        const idx = out.length;
        out.push({ kind: 'group', id: node.id, label: `${node.code}  ${node.name}`, depth, start: null, finish: null, acts: [], node });
        const own = byWbs.get(node.id) || [];
        const all = [...own];
        const open = !collapsed.has(node.id);
        if (open) own.forEach((a) => out.push({ kind: 'act', act: a, depth: depth + 1 }));
        const childStart = out.length;
        for (const c of kids(node.id)) all.push(...walk(c, depth + 1));
        if (!open) out.length = childStart;
        Object.assign(out[idx], span(all), { acts: all });
        if (!all.length && filtering) out.length = idx;
        return all;
      };
      (byWbs.get(null) || []).forEach((a) => out.push({ kind: 'act', act: a, depth: 0 }));
      for (const w of kids(null)) walk(w, 0);
      return out;
    }
    // group by code or field
    const groups = new Map<string, { label: string; color?: string; order: number; acts: Activity[] }>();
    if (layout.groupBy.startsWith('code:')) {
      const t = (project.codeTypes || []).find((x) => `code:${x.id}` === layout.groupBy);
      const vals = new Map((t?.values || []).map((v, i) => [v.id, { v, i }]));
      for (const a of acts) {
        const vid = t ? a.codes?.[t.id] : undefined;
        const hit = vid ? vals.get(vid) : undefined;
        const key = hit ? hit.v.id : '__none';
        if (!groups.has(key)) groups.set(key, { label: hit ? `${hit.v.code}  ${hit.v.description}` : `No ${t?.name ?? 'code'}`, color: hit?.v.color, order: hit ? hit.i : 1e9, acts: [] });
        groups.get(key)!.acts.push(a);
      }
    } else {
      const f = ctx.fields.get(layout.groupBy);
      for (const a of acts) {
        const v = f ? fieldValue(f, a, ctx) : null;
        const label = f ? fmtField(f, v, ctx.hpd(a)) || `No ${f.label}` : '?';
        const key = String(v ?? '__none');
        if (!groups.has(key)) groups.set(key, { label: `${f?.label}: ${label}`, order: typeof v === 'number' ? v : 0, acts: [] });
        groups.get(key)!.acts.push(a);
      }
    }
    const sorted = [...groups.entries()].sort((a, b) => a[1].order - b[1].order || a[1].label.localeCompare(b[1].label, undefined, { numeric: true }));
    for (const [key, g] of sorted) {
      const id = `${layout.groupBy}|${key}`;
      out.push({ kind: 'group', id, label: `${g.label}  (${g.acts.length})`, depth: 0, ...span(g.acts), acts: g.acts, color: g.color });
      if (!collapsed.has(id)) g.acts.forEach((a) => out.push({ kind: 'act', act: a, depth: 1 }));
    }
    return out;
  }, [project, ctx, layout, collapsed, search]);

  // ---------- timescale range ----------
  const range = useMemo(() => {
    if (!project) return { from: 0, to: 0 };
    const ts: number[] = [toMin(project.dataDate), toMin(project.plannedStart)];
    for (const a of project.activities) {
      if (a.start) ts.push(toMin(a.start));
      if (a.finish) ts.push(toMin(a.finish));
      if (a.lateFinish) ts.push(toMin(a.lateFinish));
    }
    for (const b of baselines)
      if (b)
        for (const x of b.activities) {
          if (x.start) ts.push(toMin(x.start));
          if (x.finish) ts.push(toMin(x.finish));
        }
    return { from: Math.min(...ts) - 7 * 1440, to: Math.max(...ts) + 30 * 1440 };
  }, [project, baselines]);

  // ---------- actions ----------
  const selectedAct = project && sel?.kind === 'act' ? project.activities.find((a) => a.id === sel.id) || null : null;
  const addActivity = () => {
    if (!project) return;
    const wbsId = sel?.kind === 'group' && project.wbs.some((w) => w.id === sel.id) ? sel.id : selectedAct?.wbsId ?? null;
    const a = newActivity(project, wbsId);
    setProject((p) => ({ ...p, activities: [...p.activities, a] }));
    setSel({ kind: 'act', id: a.id });
  };
  const addWbs = () => {
    if (!project) return;
    const parentId = sel?.kind === 'group' && project.wbs.some((w) => w.id === sel.id) ? sel.id : null;
    const siblings = project.wbs.filter((w) => w.parentId === parentId);
    const parent = project.wbs.find((w) => w.id === parentId);
    const w: WBSNode = { id: uid(), parentId, code: (parent ? parent.code + '.' : '') + (siblings.length + 1), name: 'New WBS', seq: siblings.length + 1 };
    setProject((p) => ({ ...p, wbs: [...p.wbs, w], workingLayout: { ...layout, groupBy: 'wbs' } }));
    setSel({ kind: 'group', id: w.id });
  };
  const del = () => {
    if (!project || !sel) return;
    if (sel.kind === 'act') {
      const a = project.activities.find((x) => x.id === sel.id);
      if (!a || !confirm(`Delete activity ${a.code}? Its relationships, assignments and expenses are removed too.`)) return;
      setProject((p) => ({
        ...p,
        activities: p.activities.filter((x) => x.id !== a.id),
        relationships: p.relationships.filter((r) => r.predId !== a.id && r.succId !== a.id),
        assignments: p.assignments.filter((x) => x.activityId !== a.id),
        expenses: (p.expenses || []).filter((x) => x.activityId !== a.id),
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
  const runSchedule = async (dataDate: string, options: ScheduleOptions) => {
    await flush();
    try {
      const r = await api.schedule(props.projectId, dataDate, options);
      setLog(r.log);
      if (r.ok) {
        replaceProject(r.project);
        notify(`Scheduled. Finish ${fmtDate(r.project.scheduledFinish)}${options.levelResources ? ' (levelled)' : ''}`);
        setDialog(null);
      } else {
        setDialog('log');
        notify('Scheduling failed – see schedule log', true);
      }
    } catch (e) {
      notify((e as Error).message, true);
    }
  };
  const exportExcel = () => {
    if (!project || !ctx) return;
    const header = cols.map((c) => c.f.label);
    const data: Cell[][] = [];
    const bold = new Set<number>();
    for (const r of rows) {
      if (r.kind === 'group') {
        bold.add(data.length);
        data.push(cols.map((c, i) => (i === 0 ? `${'  '.repeat(r.depth)}${r.label}` : groupCell(c.f, r, true) as Cell)));
      } else {
        const a = r.act;
        data.push(cols.map((c) => excelValue(c.f, fieldValue(c.f, a, ctx), ctx.hpd(a))));
      }
    }
    downloadBytes(`${project.code.replace(/[^\w.-]/g, '_')}-activities.xlsx`, buildXlsx(project.code, header, data, cols.map((c) => c.width), bold));
  };
  const groupCell = (f: FieldDef, r: Extract<Row, { kind: 'group' }>, raw = false): string | number | Date | null => {
    if (!ctx) return null;
    if (START_KEYS.has(f.key) || FINISH_KEYS.has(f.key)) {
      let best: string | null = null;
      for (const a of r.acts) {
        const v = fieldValue(f, a, ctx) as string | null;
        if (v && (!best || (START_KEYS.has(f.key) ? v < best : v > best))) best = v;
      }
      return raw ? (best ? new Date(toMin(best) * 60000) : null) : fmtDate(best);
    }
    if (f.key === 'tf') {
      const v = r.acts.map((a) => a.totalFloat).filter((x): x is number => x != null);
      if (!v.length) return null;
      const d = round(Math.min(...v) / (ctx.defCal?.hoursPerDay || 8), 2);
      return raw ? d : String(d);
    }
    if (f.key === 'od' && r.start && r.finish) {
      const d = round(workBetween(ctx.defCal, toMin(r.start), toMin(r.finish)) / 60 / (ctx.defCal?.hoursPerDay || 8), 1);
      return raw ? d : String(d);
    }
    if (f.type === 'cost' || f.type === 'units') {
      const s = r.acts.reduce((t, a) => t + ((fieldValue(f, a, ctx) as number) || 0), 0);
      return raw ? s : fmtField(f, s, 8, project?.currency || '');
    }
    if (f.key === 'pct' || f.key === 'perfPct') {
      // budget-weighted (cost) or duration-weighted activity % complete
      let w = 0;
      let s = 0;
      for (const a of r.acts) {
        const wt = ctx.costs(a.id).budget || a.originalDuration || 0;
        w += wt;
        s += wt * percentComplete(a, project!);
      }
      const v = w ? s / w : null;
      return raw ? v : v == null ? '' : `${round(v, 1)}%`;
    }
    return null;
  };

  // ---------- keyboard ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      if (e.key === 'F9') {
        e.preventDefault();
        setDialog('schedule');
      } else if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || dialog) return;
      else if (e.key === 'Insert') addActivity();
      else if (e.key === 'Delete') del();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [menu]);

  // ---------- column resize / move / sort ----------
  const resizing = useRef<{ key: string; x: number; w: number } | null>(null);
  const [liveWidths, setLiveWidths] = useState<Record<string, number>>({});
  const startResize = (e: React.MouseEvent, key: string, w: number) => {
    e.preventDefault();
    e.stopPropagation();
    resizing.current = { key, x: e.clientX, w };
    const move = (ev: MouseEvent) => {
      const r = resizing.current;
      if (!r) return;
      setLiveWidths({ [r.key]: Math.max(30, Math.round(r.w + ev.clientX - r.x)) });
    };
    const up = (ev: MouseEvent) => {
      const r = resizing.current;
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      resizing.current = null;
      if (!r) return;
      const nw = Math.max(30, Math.round(r.w + ev.clientX - r.x));
      setLiveWidths({});
      setLayout({ columns: layout.columns.map((c) => (c.key === r.key ? { ...c, width: nw } : c)) });
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };
  const autoFit = (key: string) => {
    if (!ctx) return;
    const f = ctx.fields.get(key);
    if (!f) return;
    const canvas = document.createElement('canvas').getContext('2d')!;
    canvas.font = '12px Segoe UI, system-ui, Arial';
    let w = canvas.measureText(f.label).width / 1.6 + 18;
    for (const r of rows.slice(0, 400)) {
      const nameShown = layout.columns[1]?.key === 'name';
      const text =
        r.kind === 'act'
          ? fmtField(f, fieldValue(f, r.act, ctx), ctx.hpd(r.act), project?.currency || '')
          : key === layout.columns[0]?.key
            ? r.node && nameShown ? r.node.code : r.label
            : key === 'name' && r.node ? `${r.node.name}  (${r.acts.length})` : '';
      w = Math.max(w, canvas.measureText(text).width + (key === 'code' ? 18 + r.depth * 12 : 16));
    }
    setLayout({ columns: layout.columns.map((c) => (c.key === key ? { ...c, width: Math.min(600, Math.ceil(w)) } : c)) });
  };
  const dragCol = useRef<string | null>(null);
  const onDrop = (target: string) => {
    const src = dragCol.current;
    dragCol.current = null;
    if (!src || src === target) return;
    const c = [...layout.columns];
    const from = c.findIndex((x) => x.key === src);
    const [moved] = c.splice(from, 1);
    c.splice(c.findIndex((x) => x.key === target), 0, moved);
    setLayout({ columns: c });
  };
  const headerClick = (e: React.MouseEvent, key: string) => {
    const cur = layout.sort.find((s) => s.key === key);
    if (e.shiftKey) {
      setLayout({ sort: cur ? layout.sort.map((s) => (s.key === key ? { ...s, dir: s.dir === 'asc' ? 'desc' : 'asc' } : s)) : [...layout.sort, { key, dir: 'asc' }] });
    } else {
      setLayout({ sort: !cur ? [{ key, dir: 'asc' }] : cur.dir === 'asc' ? [{ key, dir: 'desc' }] : [] });
    }
  };

  if (!project || !ctx) return <div className="page muted">Loading project…</div>;
  const widthOf = (c: { key: string; width: number }) => liveWidths[c.key] ?? c.width;
  const gridW = cols.reduce((s, c) => s + widthOf(c), 0);
  const cur = project.currency || '';
  const activeFilters = layout.filterIds.length;
  const editable = (f: FieldDef) => f.editable || (f.key.startsWith('udf:') && f.editable !== false);

  const cellText = (a: Activity, f: FieldDef): React.ReactNode => {
    const v = fieldValue(f, a, ctx);
    if (f.key === 'code')
      return (
        <>
          <span className={'ico ' + (a.type.includes('Milestone') ? 'ms' : a.type === 'LevelOfEffort' ? 'loe' : a.type === 'WBSSummary' ? 'wbs' : 'task' + (a.status === 'Completed' ? ' done' : a.critical ? ' crit' : ''))} />
          <span className="code">{a.code}</span>
        </>
      );
    let t = fmtField(f, v, ctx.hpd(a), cur);
    if (f.key === 'start' && v) t += a.actualStart ? ' A' : ['StartOnOrAfter', 'StartOnOrBefore', 'StartOn', 'MandatoryStart'].includes(a.constraint) ? '*' : '';
    if (f.key === 'finish' && v) t += a.actualFinish ? ' A' : ['FinishOnOrAfter', 'FinishOnOrBefore', 'FinishOn', 'MandatoryFinish'].includes(a.constraint) ? '*' : '';
    const neg = typeof v === 'number' && v < 0 && (f.type === 'float' || f.type === 'duration' || f.type === 'cost' || f.key.startsWith('udf:'));
    return neg ? <span className="neg">{t}</span> : t === '#ERR' ? <span className="neg" title={f.description}>#ERR</span> : t;
  };
  const editInit = (a: Activity, f: FieldDef) => {
    const v = fieldValue(f, a, ctx);
    if (f.type === 'duration') return String(round((v as number) / ctx.hpd(a), 2));
    if (f.type === 'pct') return String(round(v as number, 1));
    if (f.type === 'date') return v ? String(v).slice(0, 10) : '';
    return v == null ? '' : String(v);
  };
  const commitEdit = (a: Activity, f: FieldDef, raw: string) => {
    setEditing(null);
    const hpd = ctx.hpd(a);
    const v = raw.trim();
    if (f.key === 'code') return v && updateAct(a.id, { code: v });
    if (f.key === 'name') return updateAct(a.id, { name: raw });
    if (f.key === 'od') {
      const h = Number(v) * hpd;
      if (isNaN(h) || h < 0) return;
      if (a.status === 'NotStarted')
        setProject((p) => ({ ...p, activities: p.activities.map((x) => (x.id === a.id ? { ...x, originalDuration: h, remainingDuration: h } : x)), assignments: onDurationChanged(p, a.id, a.remainingDuration, h) }));
      else updateAct(a.id, { originalDuration: h });
      return;
    }
    if (f.key === 'rd') {
      const h = Number(v) * hpd;
      if (isNaN(h) || h < 0 || a.status === 'Completed') return;
      setProject((p) => ({ ...p, activities: p.activities.map((x) => (x.id === a.id ? { ...x, remainingDuration: h } : x)), assignments: onDurationChanged(p, a.id, a.remainingDuration, h) }));
      return;
    }
    if (f.key === 'pct') {
      const n = Math.max(0, Math.min(100, Number(v.replace('%', ''))));
      if (isNaN(n)) return;
      if (a.percentCompleteType === 'Physical') {
        if (a.steps?.length && project.scheduleOptions.percentFromSteps !== false) return notify('This activity has steps: % complete comes from the Steps tab.', true);
        updateAct(a.id, { physicalPercent: n });
      } else if (a.percentCompleteType === 'Duration') {
        if (a.status === 'NotStarted' && n > 0) return notify('Mark the activity as Started (Status tab) before entering progress.', true);
        updateAct(a.id, { remainingDuration: (a.originalDuration * (100 - n)) / 100 });
      } else notify('Units % complete is driven by actual/remaining units on the Resources tab.', true);
      return;
    }
    if (f.key.startsWith('udf:')) {
      const id = f.key.slice(4);
      const def = (project.udfs || []).find((u) => u.id === id);
      if (!def || def.dataType === 'Formula') return;
      let val: string | number | null = v;
      if (def.dataType === 'Number' || def.dataType === 'Cost') val = v === '' ? null : Number(v);
      if (def.dataType === 'Date') val = v ? `${v.slice(0, 10)}T08:00` : null;
      if (typeof val === 'number' && isNaN(val)) return notify('Enter a number', true);
      updateAct(a.id, { udf: { ...(a.udf || {}), [id]: val } });
    }
  };

  const MenuBtn = (p2: { id: string; label: string; items: ([string, () => void, boolean?] | '-')[] }) => (
    <div className="menu" onClick={(e) => e.stopPropagation()}>
      <button className={'btn' + (menu === p2.id ? ' on' : '')} onClick={() => setMenu(menu === p2.id ? null : p2.id)}>{p2.label} ▾</button>
      {menu === p2.id && (
        <div className="dropdown">
          {p2.items.map((it, i) =>
            it === '-' ? (
              <div key={i} className="sep" />
            ) : (
              <button key={i} onClick={() => (setMenu(null), it[1]())}>
                {it[2] !== undefined ? <span className="tick">{it[2] ? '✔' : ''}</span> : null}
                {it[0]}
              </button>
            ),
          )}
        </div>
      )}
    </div>
  );
  const bars = layout.bars;
  const setBar = (k: keyof Layout['bars']) => setLayout({ bars: { ...bars, [k]: !bars[k] } });

  return (
    <div className="workspace">
      <div className="toolbar">
        <button className="btn primary" onClick={() => setDialog('schedule')}>Schedule<span className="kbd" style={{ color: '#dbe7f5', borderColor: '#7aa6d6' }}>F9</span></button>
        <MenuBtn
          id="tools"
          label="Tools"
          items={[
            ['Schedule… (F9)', () => setDialog('schedule')],
            ['Level Resources…', () => setDialog('level')],
            ['Update Progress…', () => setDialog('progress')],
            ['Store Period Performance…', () => setDialog('period')],
            '-',
            ['Schedule Log', () => setDialog('log')],
          ]}
        />
        <div className="sep" />
        <button className="btn" onClick={addActivity}>+ Activity<span className="kbd">Ins</span></button>
        <button className="btn" onClick={addWbs}>+ WBS</button>
        <button className="btn danger" disabled={!sel} onClick={del}>Delete</button>
        <div className="sep" />
        <MenuBtn
          id="layout"
          label="Layout"
          items={[
            ['Open / Save Layouts…', () => setDialog('layouts')],
            ['Columns…', () => setDialog('columns')],
            ['New formula column…', () => setDialog('newFormula')],
            ['Group and Sort…', () => setDialog('groupsort')],
            ['Filters…', () => setDialog('filters')],
            '-',
            ['Relationship lines', () => setBar('relationships'), bars.relationships],
            ['Baseline bars', () => setBar('baseline'), bars.baseline],
            ['Float bars', () => setBar('float'), bars.float],
            ['% complete bars', () => setBar('progress'), bars.progress],
            ['Bar labels', () => setBar('labels'), bars.labels],
            ['Progress spotlight', () => setBar('spotlight'), bars.spotlight],
            '-',
            ['Expand all', () => setCollapsed(new Set())],
            ['Collapse all', () => setCollapsed(new Set(rows.filter((r) => r.kind === 'group').map((r) => (r as Extract<Row, { kind: 'group' }>).id)))],
          ]}
        />
        <button className={'btn' + (activeFilters ? ' on' : '')} onClick={() => setDialog('filters')}>Filters{activeFilters ? ` (${activeFilters})` : ''}</button>
        <MenuBtn
          id="project"
          label="Project"
          items={[
            ['Project Details…', () => setDialog('project')],
            ['Baselines…', () => setDialog('baselines')],
            ['Activity Codes…', () => setDialog('codes')],
            ['User Defined Fields…', () => setDialog('udfs')],
            ['Cost Accounts…', () => setDialog('accounts')],
            '-',
            ['Export to Excel (current layout)', exportExcel],
            ['Print…', () => window.print()],
          ]}
        />
        <div className="sep" />
        <input className="in" placeholder="Find activity…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ width: 140 }} />
        <select className="in" value={layout.pixelsPerDay} onChange={(e) => setLayout({ pixelsPerDay: Number(e.target.value) })} title="Timescale">
          <option value={24}>Days</option>
          <option value={6}>Weeks</option>
          <option value={2}>Months</option>
          <option value={0.7}>Quarters</option>
          <option value={0.25}>Years</option>
        </select>
        <button className={'btn' + (bars.spotlight ? ' on' : '')} onClick={() => setBar('spotlight')} title="Highlight work due before the next period">Spotlight</button>
        <button className="btn" onClick={exportExcel} title="Export the activity table to Excel">Excel</button>
        <div className="grow" />
        <span className="muted">
          DD {fmtDate(project.dataDate)} · Finish {fmtDate(project.scheduledFinish)}{project.leveled ? ' · levelled' : ''} · {rows.filter((r) => r.kind === 'act').length}/{project.activities.length} shown {saving ? '· saving…' : ''}
        </span>
      </div>
      <div className="sheet">
        <div className="sheet-inner">
          <div className="grid" style={{ width: gridW }}>
            <div className="hdr">
              {cols.map((c) => {
                const s = layout.sort.findIndex((x) => x.key === c.key);
                return (
                  <div
                    key={c.key}
                    className="hc"
                    style={{ width: widthOf(c), justifyContent: c.f.type !== 'text' && c.f.type !== 'date' && c.f.type !== 'bool' ? 'flex-end' : undefined }}
                    title={`${c.f.label}${c.f.description ? '\n' + c.f.description : ''}\nClick to sort, drag to move, drag edge to resize, double-click edge to fit`}
                    draggable
                    onDragStart={(e) => {
                      if (resizing.current) return e.preventDefault();
                      dragCol.current = c.key;
                    }}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={() => onDrop(c.key)}
                    onClick={(e) => headerClick(e, c.key)}
                  >
                    <span className="hl">{c.f.label}</span>
                    {s >= 0 && <span className="sortmark">{layout.sort[s].dir === 'asc' ? '▲' : '▼'}{layout.sort.length > 1 ? s + 1 : ''}</span>}
                    <span className="rz" draggable={false} onDragStart={(e) => (e.preventDefault(), e.stopPropagation())} onMouseDown={(e) => startResize(e, c.key, widthOf(c))} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => (e.stopPropagation(), autoFit(c.key))} />
                  </div>
                );
              })}
            </div>
            {rows.map((r) => {
              if (r.kind === 'group') {
                const isSel = sel?.kind === 'group' && sel.id === r.id;
                const isWbs = !!r.node;
                return (
                  <div key={'g' + r.id} className={`r wbs d${r.depth}${isSel ? ' sel' : ''}`} onClick={() => setSel({ kind: 'group', id: r.id })}>
                    {cols.map((c, i) => {
                      let v: React.ReactNode = '';
                      if (i === 0)
                        v = (
                          <span style={{ paddingLeft: r.depth * 12, display: 'flex', alignItems: 'center', minWidth: 0, gap: 2 }}>
                            <span className="tw" onClick={(e) => { e.stopPropagation(); const n = new Set(collapsed); n.has(r.id) ? n.delete(r.id) : n.add(r.id); setCollapsed(n); }}>
                              {collapsed.has(r.id) ? '▸' : '▾'}
                            </span>
                            {r.color && <span className="ico" style={{ background: r.color, borderRadius: 2 }} />}
                            {isWbs && editing?.id === r.id && editing.k === 'code' ? (
                              <CellInput init={r.node!.code} onDone={(v2) => (setEditing(null), setProject((p) => ({ ...p, wbs: p.wbs.map((w) => (w.id === r.id ? { ...w, code: v2 } : w)) })))} onCancel={() => setEditing(null)} />
                            ) : isWbs && cols[1]?.key === 'name' ? (
                              r.node!.code
                            ) : (
                              r.label
                            )}
                          </span>
                        );
                      else if (c.key === 'name' && isWbs)
                        v = editing?.id === r.id && editing.k === 'name' ? (
                          <CellInput init={r.node!.name} onDone={(v2) => (setEditing(null), setProject((p) => ({ ...p, wbs: p.wbs.map((w) => (w.id === r.id ? { ...w, name: v2 } : w)) })))} onCancel={() => setEditing(null)} />
                        ) : (
                          `${r.node!.name}  (${r.acts.length})`
                        );
                      else v = groupCell(c.f, r) as React.ReactNode;
                      return (
                        <div key={c.key} className={c.f.type !== 'text' && c.f.type !== 'date' ? 'num' : ''} style={{ width: widthOf(c) }} onDoubleClick={() => isWbs && (c.key === 'code' || c.key === 'name') && setEditing({ id: r.id, k: c.key })}>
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
                <div key={a.id} className={'r' + (isSel ? ' sel' : '') + (a.critical ? ' crit' : '') + (spot?.has(a.id) ? ' spot' : '')} onClick={() => setSel({ kind: 'act', id: a.id })}>
                  {cols.map((c) => (
                    <div
                      key={c.key}
                      className={c.f.type !== 'text' && c.f.type !== 'date' && c.f.type !== 'bool' ? 'num' : ''}
                      style={{ width: widthOf(c), paddingLeft: c.key === 'code' ? 6 + r.depth * 12 : undefined }}
                      title={c.key === 'name' ? a.name : undefined}
                      onDoubleClick={() => editable(c.f) && setEditing({ id: a.id, k: c.key })}
                    >
                      {editing?.id === a.id && editing.k === c.key ? (
                        <CellInput init={editInit(a, c.f)} onDone={(v) => commitEdit(a, c.f, v)} onCancel={() => setEditing(null)} />
                      ) : (
                        cellText(a, c.f)
                      )}
                    </div>
                  ))}
                </div>
              );
            })}
            {!rows.length && <div className="muted" style={{ padding: 16 }}>{project.activities.length ? 'No activities match the current filters.' : 'No activities. Use “+ WBS” and “+ Activity” (Insert key) to build the schedule.'}</div>}
          </div>
          <Gantt
            rows={rows}
            project={project}
            baseline={ctx.bl1}
            baseline2={ctx.bl2}
            from={range.from}
            to={range.to}
            ppd={layout.pixelsPerDay}
            bars={bars}
            spotlightUntil={spotUntil}
            selectedId={sel?.kind === 'act' ? sel.id : null}
            onSelect={(r) => setSel(r.kind === 'act' ? { kind: 'act', id: r.act.id } : { kind: 'group', id: r.id })}
            calendar={ctx.defCal}
          />
        </div>
        <div style={{ height: ROW }} />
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
      {dialog === 'columns' && <ColumnsDialog layout={layout} ctx={ctx} onClose={() => setDialog(null)} onNewFormula={() => setDialog('newFormula')} onApply={(c) => (setLayout({ columns: c }), setDialog(null))} />}
      {dialog === 'filters' && (
        <FiltersDialog
          project={project}
          layout={layout}
          ctx={ctx}
          onClose={() => setDialog(null)}
          onApply={(ids, match, userFilters) => {
            setProject((p) => ({ ...p, filters: userFilters, workingLayout: { ...layout, filterIds: ids, filterMatch: match } }));
            setDialog(null);
          }}
        />
      )}
      {dialog === 'groupsort' && <GroupSortDialog layout={layout} ctx={ctx} project={project} onClose={() => setDialog(null)} onApply={(g, s) => (setLayout({ groupBy: g, sort: s }), setCollapsed(new Set()), setDialog(null))} />}
      {dialog === 'layouts' && (
        <LayoutsDialog
          project={project}
          current={layout}
          onClose={() => setDialog(null)}
          onOpen={(l) => setLayout(l)}
          onSave={(layouts, activeId) => setProject((p) => ({ ...p, layouts, activeLayoutId: activeId }))}
        />
      )}
      {dialog === 'codes' && <CodesDialog project={project} onClose={() => setDialog(null)} onSave={(t) => (setProject((p) => ({ ...p, codeTypes: t })), setDialog(null))} />}
      {(dialog === 'udfs' || dialog === 'newFormula') && (
        <UdfDialog
          project={project}
          calendars={calendars}
          ctx={ctx}
          startNewFormula={dialog === 'newFormula'}
          onClose={() => setDialog(null)}
          onSave={(udfs, addKey) => {
            setProject((p) => {
              const l = p.workingLayout ? { ...DEFAULT_LAYOUT, ...p.workingLayout } : DEFAULT_LAYOUT;
              const columns = addKey && !l.columns.some((c) => c.key === addKey) ? [...l.columns, { key: addKey, width: 90 }] : l.columns;
              return { ...p, udfs, workingLayout: { ...l, columns } };
            });
            setDialog(null);
          }}
        />
      )}
      {dialog === 'accounts' && <CostAccountsDialog project={project} onClose={() => setDialog(null)} onSave={(c) => (setProject((p) => ({ ...p, costAccounts: c })), setDialog(null))} />}
      {dialog === 'progress' && (
        <UpdateProgressDialog
          project={project}
          onClose={() => setDialog(null)}
          onRun={async (dd) => {
            await flush();
            try {
              const r = await api2.updateProgress(project.id, dd);
              setLog(r.log);
              replaceProject(r.project);
              notify(`Progress updated on ${r.updated} activities and rescheduled. New data date ${fmtDate(dd)}.`);
              setDialog(null);
            } catch (e) {
              notify((e as Error).message, true);
            }
          }}
        />
      )}
      {dialog === 'period' && (
        <PeriodDialog
          project={project}
          onClose={() => setDialog(null)}
          onRun={async (name) => {
            await flush();
            try {
              replaceProject(await api2.storePeriod(project.id, name));
              notify(`Period performance stored for data date ${fmtDate(project.dataDate)}. See Reports → Period Performance.`);
              setDialog(null);
            } catch (e) {
              notify((e as Error).message, true);
            }
          }}
        />
      )}
      {dialog === 'level' && (
        <LevelDialog
          result={levelResult}
          onClose={() => (setDialog(null), setLevelResult(null))}
          onRun={async (withinFloat) => {
            await flush();
            try {
              const r = await api2.level(project.id, withinFloat);
              setLog(r.log);
              if (r.ok) replaceProject(r.project);
              setLevelResult({ delayed: r.delayed, overAllocated: r.overAllocated });
            } catch (e) {
              notify((e as Error).message, true);
            }
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- progress dialogs
function UpdateProgressDialog(props: { project: Project; onClose: () => void; onRun: (dd: string) => void }) {
  const next = fromMin(toMin(props.project.dataDate) + 7 * 1440);
  const [d, setD] = useState(next.slice(0, 10));
  const [t, setT] = useState(props.project.dataDate.slice(11, 16) || '08:00');
  return (
    <Modal
      title="Update Progress"
      width={520}
      onClose={props.onClose}
      footer={
        <>
          <button className="btn" onClick={props.onClose}>Cancel</button>
          <button className="btn primary" disabled={!d || `${d}T${t}` <= props.project.dataDate} onClick={() => props.onRun(`${d}T${t}`)}>Apply</button>
        </>
      }
    >
      <p>Statuses every activity planned to happen before the new data date <b>exactly as currently scheduled</b>: actual starts, actual finishes, remaining durations and resource actual units, then reschedules. Use it for a quick update, then correct activities that did not go to plan.</p>
      <div className="form" style={{ gridTemplateColumns: '1fr 1fr' }}>
        <label><span>Current data date</span><div className="ro">{fmtDate(props.project.dataDate, true)}</div></label>
        <label>
          <span>New data date</span>
          <div className="inline">
            <input className="in" type="date" value={d} onChange={(e) => setD(e.target.value)} />
            <input className="in" type="time" value={t} onChange={(e) => setT(e.target.value)} style={{ width: 90 }} />
          </div>
        </label>
      </div>
      <p className="muted">Tip: Store Period Performance before updating, so this period's actuals can be reported separately.</p>
    </Modal>
  );
}

function PeriodDialog(props: { project: Project; onClose: () => void; onRun: (name: string) => void }) {
  const [name, setName] = useState(`Period to ${fmtDate(props.project.dataDate)}`);
  const n = (props.project.periods || []).length;
  return (
    <Modal
      title="Store Period Performance"
      width={480}
      onClose={props.onClose}
      footer={
        <>
          <button className="btn" onClick={props.onClose}>Cancel</button>
          <button className="btn primary" onClick={() => props.onRun(name)}>Store</button>
        </>
      }
    >
      <p>Saves the cumulative actual cost, actual units and earned value of every activity at the current data date ({fmtDate(props.project.dataDate)}). Reports → Period Performance shows the values for each period.</p>
      <label className="form" style={{ gridTemplateColumns: '1fr' }}>
        <span className="muted">Period name</span>
        <input className="in" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <p className="muted">{n} period{n === 1 ? '' : 's'} stored so far. Storing again at the same data date replaces that period.</p>
    </Modal>
  );
}

function LevelDialog(props: {
  result: null | { delayed: { id: string; code: string; days: number }[]; overAllocated: { resource: string; day: string; demand: number; limit: number }[] };
  onClose: () => void;
  onRun: (withinFloat: boolean) => void;
}) {
  const [withinFloat, setWithinFloat] = useState(false);
  const [busy, setBusy] = useState(false);
  const r = props.result;
  return (
    <Modal
      title="Level Resources"
      width={640}
      onClose={props.onClose}
      footer={
        <>
          <button className="btn" onClick={props.onClose}>Close</button>
          <button className="btn primary" disabled={busy} onClick={async () => (setBusy(true), await props.onRun(withinFloat), setBusy(false))}>{busy ? 'Levelling…' : 'Level'}</button>
        </>
      }
    >
      <p>Delays not-started activities so no resource exceeds its <b>Max Units/Time</b> (Resources page). Priority: Leveling Priority (activity Status tab), then earlier start, then less float. Logic, lags and constraints are always respected. A normal F9 schedule removes the levelling unless “Level resources during scheduling” is ticked.</p>
      <label className="chk"><input type="checkbox" checked={withinFloat} onChange={(e) => setWithinFloat(e.target.checked)} /> Level only within total float (never delay the project)</label>
      {r && (
        <div className="cols2" style={{ marginTop: 12 }}>
          <div>
            <b>Delayed activities ({r.delayed.length})</b>
            <table className="dt"><thead><tr><th>Activity</th><th className="num">Delay (d)</th></tr></thead>
              <tbody>{r.delayed.map((d) => <tr key={d.id}><td>{d.code}</td><td className="num">{d.days}</td></tr>)}</tbody>
            </table>
          </div>
          <div>
            <b>Still over-allocated ({r.overAllocated.length})</b>
            <table className="dt"><thead><tr><th>Resource</th><th>Day</th><th className="num">Demand</th><th className="num">Limit</th></tr></thead>
              <tbody>{r.overAllocated.slice(0, 60).map((o, i) => <tr key={i}><td>{o.resource}</td><td>{fmtDate(o.day)}</td><td className="num">{o.demand}</td><td className="num">{o.limit}</td></tr>)}</tbody>
            </table>
          </div>
        </div>
      )}
    </Modal>
  );
}

export { money };
