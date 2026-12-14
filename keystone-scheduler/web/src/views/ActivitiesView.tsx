import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  BUILTIN_FILTERS,
  EditError,
  applyEdit,
  applyFilters,
  editAffectsDates,
  editorInitial,
  getEditor,
  schedule,
  summarizeField,
  drivingPredecessors,
  drivingSuccessors,
  traceDriving,
  demoteActivity,
  copyActivities,
  deleteActivities,
  dissolveActivities,
  linkActivities,
  moveActivities,
  pasteActivities,
  renumberActivityIds,
  unlinkActivities,
  wbsLevel,
  type ActivityClip,
  demoteWbs,
  moveWbs,
  promoteActivity,
  promoteWbs,
  type Editor,
  type RelType,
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
import { Gantt, HDR, MAX_PPD, MIN_PPD, ROW, scaleFor, setRowHeight } from './Gantt';
import { Details } from './Details';
import { BaselineDialog, CellInput, LogList, ProjectDialog, ScheduleDialog } from './dialogs';
import { ColumnsDialog, DEFAULT_LAYOUT, FiltersDialog, GroupSortDialog, LayoutsDialog } from './layoutDialogs';
import { CodesDialog, CostAccountsDialog, UdfDialog } from './dictionaries';
import { excelValue, fmtDate, fmtField, money, newActivity, round, uid } from '../util';
import { buildXlsx, downloadBytes, type Cell } from '../xlsx';
import { Icon } from '../icons';

export type Row =
  | { kind: 'group'; id: string; label: string; depth: number; start: string | null; finish: string | null; acts: Activity[]; color?: string; node?: WBSNode }
  | { kind: 'act'; act: Activity; depth: number };

type DialogKind =
  | null
  | 'shortcuts'
  | 'about'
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
  | 'level'
  | 'renumber'
  | 'font';

const START_KEYS = new Set(['start', 'es', 'ls', 'as', 'res', 'bl1s', 'bl2s', 'bl3s', 'uls']);
const FINISH_KEYS = new Set(['finish', 'ef', 'lf', 'af', 'ref', 'bl1f', 'bl2f', 'bl3f', 'ulf']);

export function ActivitiesView(props: { projectId: string; calendars: Calendar[]; resources: Resource[]; notify: Notify; onChanged: () => void; navigate?: (tab: string) => void }) {
  const { calendars, notify } = props;
  const [project, setProjectState] = useState<Project | null>(null);
  const [baselines, setBaselines] = useState<[Baseline | null, Baseline | null, Baseline | null]>([null, null, null]);
  const [sel, setSel] = useState<{ kind: 'group' | 'act'; id: string } | null>(null);
  /** multi-selection of activities (Ctrl+click / Shift+click), in click order */
  const [multi, setMulti] = useState<string[]>([]);
  const anchorId = useRef<string | null>(null);
  const clip = useRef<{ kind: 'copy' | 'cut'; data: ActivityClip; ids: string[] } | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number } | null>(null);
  const [detailTab, setDetailTab] = useState<{ tab: string; n: number } | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<{ id: string; k: string; init?: string } | null>(null);
  /** cell cursor (P6 / spreadsheet style) */
  const [cell, setCell] = useState<{ id: string; k: string } | null>(null);
  const [liveTableW, setLiveTableW] = useState<number | null>(null);
  const [ppdLive, setPpdLive] = useState<number | null>(null);
  const leftRef = useRef<HTMLDivElement>(null);
  const rightRef = useRef<HTMLDivElement>(null);
  const zoomAnchor = useRef<{ time: number; clientX: number } | null>(null);
  const wheelTimer = useRef<number>();
  const [paneW, setPaneW] = useState(0);
  const [search, setSearch] = useState('');
  /** driving-path trace: only these activities are shown while it is on */
  const [trace, setTrace] = useState<{ ids: Set<string>; label: string } | null>(null);
  const navBack = useRef<string[]>([]);
  const navFwd = useRef<string[]>([]);
  const pendingReveal = useRef<string | null>(null);
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [menu, setMenu] = useState<string | null>(null);
  /** P6 menu bar / toolbar drop-down that is open, with its screen position */
  const [topMenu, setTopMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const fitScrollTo = useRef<string | null>(null);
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
  // ---------- undo / redo (Ctrl+Z / Ctrl+Y) ----------
  const undoStack = useRef<{ p: Project; tag?: string; t: number }[]>([]);
  const redoStack = useRef<Project[]>([]);
  const pushHistory = (prev: Project, tag?: string) => {
    const top = undoStack.current[undoStack.current.length - 1];
    const now = Date.now();
    // typing into the same field of the same activity is one undo step
    if (tag && top && top.tag === tag && now - top.t < 2000) top.t = now;
    else {
      undoStack.current.push({ p: prev, tag, t: now });
      if (undoStack.current.length > 200) undoStack.current.shift();
    }
    redoStack.current = [];
  };
  const setProject = useCallback(
    (fn: (p: Project) => Project, opts: { history?: boolean; tag?: string } = {}) => {
      setProjectState((cur) => {
        if (!cur) return cur;
        const next = fn(cur);
        if (next !== cur && opts.history !== false) pushHistory(cur, opts.tag);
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
    (id: string, patch: Partial<Activity>) =>
      setProject((p) => ({ ...p, activities: p.activities.map((a) => (a.id === id ? { ...a, ...patch } : a)) }), { tag: `${id}:${Object.keys(patch).sort().join(',')}` }),
    [setProject],
  );
  const replaceProject = (p: Project) => {
    if (latest.current) pushHistory(latest.current);
    latest.current = p;
    setProjectState(p);
    props.onChanged();
  };

  // ---------- layout ----------
  const layout: Layout = useMemo(() => {
    const l = project?.workingLayout;
    return l ? { ...DEFAULT_LAYOUT, ...l, bars: { ...DEFAULT_LAYOUT.bars, ...l.bars } } : DEFAULT_LAYOUT;
  }, [project?.workingLayout]);
  const setLayout = (patch: Partial<Layout>) => setProject((p) => ({ ...p, workingLayout: { ...layout, ...patch } }), { history: false });
  /** restore a history snapshot but keep the current view (layout, filters) – P6 does not undo view changes */
  const applyHistory = (snap: Project, cur: Project) =>
    setProject(() => ({ ...snap, workingLayout: cur.workingLayout, layouts: cur.layouts, activeLayoutId: cur.activeLayoutId, filters: cur.filters }), { history: false });
  const undo = () => {
    const cur = latest.current;
    const e = undoStack.current.pop();
    if (!cur || !e) return notify('Nothing to undo');
    redoStack.current.push(cur);
    applyHistory(e.p, cur);
    setEditing(null);
  };
  const redo = () => {
    const cur = latest.current;
    const n = redoStack.current.pop();
    if (!cur || !n) return notify('Nothing to redo');
    undoStack.current.push({ p: cur, t: 0 });
    applyHistory(n, cur);
    setEditing(null);
  };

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
    if (trace) acts = project.activities.filter((a) => trace.ids.has(a.id));
    const q = search.trim().toLowerCase();
    if (q) acts = acts.filter((a) => a.code.toLowerCase().includes(q) || a.name.toLowerCase().includes(q));
    acts = layout.sort.length
      ? sortActivities(acts, layout.sort, ctx)
      : [...acts].sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true, sensitivity: 'base' }));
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
  }, [project, ctx, layout, collapsed, search, trace]);

  // ---------- timescale range: project dates + padding, extended without limit as you scroll ----------
  const [extend, setExtend] = useState({ left: 0, right: 0 }); // extra days added at each end
  const pendingShift = useRef(0);
  const baseRange = useMemo(() => {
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
    return { from: Math.min(...ts) - 60 * 1440, to: Math.max(...ts) + 120 * 1440 };
  }, [project, baselines]);
  const range = useMemo(
    () => ({ from: Math.floor((baseRange.from - extend.left * 1440) / 1440) * 1440, to: baseRange.to + extend.right * 1440 }),
    [baseRange, extend],
  );

  // ---------- actions ----------
  const selectedAct = project && sel?.kind === 'act' ? project.activities.find((a) => a.id === sel.id) || null : null;
  const addActivity = () => {
    if (!project) return;
    const wbsId = sel?.kind === 'group' && project.wbs.some((w) => w.id === sel.id) ? sel.id : selectedAct?.wbsId ?? null;
    const a = newActivity(project, wbsId, selectedAct);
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
      const ids = selIds.length ? selIds : [sel.id];
      const a = project.activities.find((x) => x.id === sel.id);
      const what = ids.length > 1 ? `${ids.length} activities` : `activity ${a?.code}`;
      if (!a || !confirm(`Delete ${what}? Relationships, assignments and expenses are removed too.`)) return;
      setProject((p) => deleteActivities(p, ids));
      setMulti([]);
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
  /** WBS / group band value: roll-up of every activity below it (engine summarizeField) */
  const groupCell = (f: FieldDef, r: Extract<Row, { kind: 'group' }>, raw = false): string | number | Date | null => {
    if (!ctx) return null;
    if (f.key === 'wbsCode' && r.node) return r.node.code;
    if (f.key === 'wbsName' && r.node) return r.node.name;
    const v = summarizeField(f, r.acts, ctx);
    const hpd = ctx.defCal?.hoursPerDay || 8;
    if (raw) return excelValue(f, v, hpd);
    return fmtField(f, v, hpd, project?.currency || '');
  };
  // ---------- keyboard: F9, Insert/Delete, cell cursor, F2 / typing to edit ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName;
      if (e.key === 'F9') {
        e.preventDefault();
        setDialog('schedule');
        return;
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === 'f' || e.key === 'F') && !dialog) {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
        return;
      }
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || dialog || editing) return;
      if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) {
        e.preventDefault();
        return e.shiftKey ? redo() : undo();
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || e.key === 'Y')) {
        e.preventDefault();
        return redo();
      }
      if (e.altKey && e.shiftKey && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
        e.preventDefault();
        return levelMove(({ ArrowLeft: 'promote', ArrowRight: 'demote', ArrowUp: 'up', ArrowDown: 'down' } as const)[e.key as 'ArrowLeft']);
      }
      if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault();
        return goDriving(e.key === 'ArrowLeft' ? 'pred' : 'succ');
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
        const k = e.key.toLowerCase();
        if (k === 'c' || k === 'x' || k === 'v' || k === 'e') {
          e.preventDefault();
          return k === 'c' ? doCopy(false) : k === 'x' ? doCopy(true) : k === 'v' ? doPaste() : fillDown();
        }
        if (e.code === 'NumpadAdd' || e.key === '+') {
          e.preventDefault();
          return setCollapsed(new Set());
        }
        if (e.code === 'NumpadSubtract' || e.key === '-') {
          e.preventDefault();
          return collapseAll();
        }
      }
      if (e.key === 'Escape' && ctxMenu) return setCtxMenu(null);
      if (e.key === 'Insert') return addActivity();
      if (e.key === 'Delete') return del();
      if (!cell || !project) return;
      const nav: Record<string, 'up' | 'down' | 'left' | 'right'> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
      if (nav[e.key]) {
        e.preventDefault();
        moveCell(nav[e.key]);
      } else if (e.key === 'Tab') {
        e.preventDefault();
        moveCell(e.shiftKey ? 'left' : 'right');
      } else if (e.key === 'Enter' || e.key === 'F2') {
        e.preventDefault();
        startEdit(cell.id, cell.k);
      } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const a = project.activities.find((x) => x.id === cell.id);
        const ed = a ? getEditor(cell.k, project, calendars, a) : null;
        if (ed && ['text', 'days', 'pct', 'number', 'relations'].includes(ed.kind)) {
          e.preventDefault();
          startEdit(cell.id, cell.k, e.key);
        }
      }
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

  // ---------- change the level of a WBS element or activity (Promote / Demote / Move Up / Down) ----------
  const levelMove = (op: 'promote' | 'demote' | 'up' | 'down') => {
    const p = latest.current;
    if (!p || !sel) return notify('Select a WBS row or an activity first.', true);
    try {
      let next: Project;
      if (sel.kind === 'group') {
        if (!p.wbs.some((w) => w.id === sel.id)) return notify('Levels can be changed on WBS rows. Group by WBS (Layout ▾ → Group and Sort).', true);
        next = op === 'promote' ? promoteWbs(p, sel.id) : op === 'demote' ? demoteWbs(p, sel.id) : moveWbs(p, sel.id, op);
        const parent = next.wbs.find((w) => w.id === sel.id)?.parentId;
        if (parent && collapsed.has(parent)) setCollapsed((c) => new Set([...c].filter((x) => x !== parent)));
      } else {
        if (op === 'up' || op === 'down') return notify('Activities are ordered by the sort (Layout ▾ → Group and Sort). Move Up / Down applies to WBS rows.', true);
        next = op === 'promote' ? promoteActivity(p, sel.id) : demoteActivity(p, sel.id);
        pendingReveal.current = sel.id;
        const w = next.activities.find((a) => a.id === sel.id)?.wbsId;
        if (w && collapsed.has(w)) setCollapsed((c) => new Set([...c].filter((x) => x !== w)));
      }
      setProject(() => next);
      if (layout.groupBy !== 'wbs') notify('Done. Group by WBS to see the new level.');
    } catch (e) {
      notify((e as Error).message, true);
    }
  };

  // ---------- driving logic navigation (Back / Fwd / Driving pred / Driving succ / Trace) ----------
  const selActId = sel?.kind === 'act' ? sel.id : null;
  /** selected activities: the multi-selection when the focused activity is part of it */
  const selIds = !selActId ? [] : multi.includes(selActId) ? multi : [selActId];
  const actOrder = () => rows.filter((r) => r.kind === 'act').map((r) => (r as Extract<Row, { kind: 'act' }>).act.id);
  const inRowOrder = (ids: string[]) => {
    const o = new Map(actOrder().map((id, i) => [id, i]));
    return [...ids].sort((a, b) => (o.get(a) ?? 1e9) - (o.get(b) ?? 1e9));
  };
  const selectRow = (e: React.MouseEvent, id: string) => {
    if (e.ctrlKey || e.metaKey) {
      const next = selIds.includes(id) ? selIds.filter((x) => x !== id) : [...selIds, id];
      setMulti(next);
      setSel(next.length ? { kind: 'act', id: next.includes(id) ? id : next[next.length - 1] } : null);
      anchorId.current = id;
      return;
    }
    if (e.shiftKey && (anchorId.current || selActId)) {
      const order = actOrder();
      const i = order.indexOf(anchorId.current || selActId!);
      const j = order.indexOf(id);
      if (i >= 0 && j >= 0) {
        setMulti(order.slice(Math.min(i, j), Math.max(i, j) + 1));
        setSel({ kind: 'act', id });
        return;
      }
    }
    anchorId.current = id;
    setMulti([id]);
    setSel({ kind: 'act', id });
  };
  const collapseAll = () => setCollapsed(new Set(rows.filter((r) => r.kind === 'group').map((r) => (r as Extract<Row, { kind: 'group' }>).id).concat(layout.groupBy === 'wbs' ? (latest.current?.wbs || []).map((w) => w.id) : [])));
  const collapseTo = (level: number) => {
    const p = latest.current;
    if (!p) return;
    if (layout.groupBy !== 'wbs') return collapseAll();
    setCollapsed(new Set(p.wbs.filter((w) => wbsLevel(p, w.id) >= level).map((w) => w.id)));
  };
  const plural = (n: number) => `${n} activit${n === 1 ? 'y' : 'ies'}`;
  const doCopy = (cut: boolean) => {
    const p = latest.current;
    if (!p || !selIds.length) return notify('Select one or more activities first (Ctrl+click / Shift+click for several).', true);
    const ids = inRowOrder(selIds);
    clip.current = { kind: cut ? 'cut' : 'copy', data: copyActivities(p, ids), ids };
    if (ctx) {
      const text = [cols.map((c) => c.f.label).join('\t'), ...clip.current.data.activities.map((a) => cols.map((c) => fmtField(c.f, fieldValue(c.f, a, ctx), ctx.hpd(a), p.currency || '')).join('\t'))].join('\n');
      navigator.clipboard?.writeText(text).catch(() => undefined);
    }
    notify(cut ? `${plural(ids.length)} cut. Select a WBS row or an activity in the target WBS and Paste (Ctrl+V) to move them.` : `${plural(ids.length)} copied. Paste (Ctrl+V) into the selected WBS; also copied as text for Excel.`);
  };
  const pasteTargetWbs = () => {
    const p = latest.current;
    if (!p) return null;
    if (sel?.kind === 'group' && p.wbs.some((w) => w.id === sel.id)) return sel.id;
    return p.activities.find((a) => a.id === selActId)?.wbsId ?? null;
  };
  const doPaste = () => {
    const c = clip.current;
    const p = latest.current;
    if (!c || !p) return notify('Nothing to paste. Copy (Ctrl+C) or cut (Ctrl+X) activities first.', true);
    const wbs = pasteTargetWbs();
    const wname = wbs ? p.wbs.find((w) => w.id === wbs)?.code + ' ' + p.wbs.find((w) => w.id === wbs)?.name : p.code;
    try {
      if (c.kind === 'cut') {
        const ids = c.ids.filter((id) => p.activities.some((a) => a.id === id));
        setProject(() => moveActivities(p, ids, wbs));
        clip.current = null;
        setMulti(ids);
        notify(`${plural(ids.length)} moved to ${wname}.`);
      } else {
        const after = p.activities.find((a) => a.id === selActId) ?? null;
        const { project: next, newIds } = pasteActivities(p, c.data, wbs, after);
        setProject(() => reschedule(next, 'preds'));
        setMulti(newIds);
        setSel({ kind: 'act', id: newIds[0] });
        pendingReveal.current = newIds[0];
        notify(`${plural(newIds.length)} pasted into ${wname} as new, not-started activities.`);
      }
    } catch (e) {
      notify((e as Error).message, true);
    }
  };
  const fillDown = () => {
    const p = latest.current;
    if (!p || selIds.length < 2 || !cell) return notify('Select several activities (Shift+click), put the cell cursor in the column to copy down, then Fill Down (Ctrl+E).', true);
    const ids = inRowOrder(selIds);
    const src = p.activities.find((a) => a.id === ids[0]);
    if (!src || !getEditor(cell.k, p, calendars, src)) return notify('That column is calculated and cannot be filled.', true);
    try {
      const value = editorInitial(cell.k, src, p, calendars);
      let next = p;
      for (const id of ids.slice(1)) next = applyEdit(next, id, cell.k, value, calendars);
      setProject(() => reschedule(next, cell.k));
      notify(`Filled ${plural(ids.length - 1)} from ${src.code}.`);
    } catch (e) {
      notify((e as Error).message, true);
    }
  };
  const dissolve = () => {
    const p = latest.current;
    if (!p || !selIds.length) return;
    const codes = inRowOrder(selIds).map((id) => p.activities.find((a) => a.id === id)?.code).join(', ');
    if (!confirm(`Dissolve ${codes}? The activities are deleted and their predecessors are linked to their successors.`)) return;
    try {
      setProject(() => reschedule(dissolveActivities(p, selIds), 'preds'));
      setMulti([]);
      setSel(null);
    } catch (e) {
      notify((e as Error).message, true);
    }
  };
  const linkSel = () => {
    const p = latest.current;
    if (!p || selIds.length < 2) return notify('Select two or more activities (Ctrl+click / Shift+click) to link them in order.', true);
    try {
      const r = linkActivities(p, inRowOrder(selIds));
      setProject(() => reschedule(r.project, 'preds'));
      notify(r.added ? `Added ${r.added} Finish-to-Start relationship${r.added === 1 ? '' : 's'} in table order.` : 'These activities are already linked.');
    } catch (e) {
      notify((e as Error).message, true);
    }
  };
  const unlinkSel = () => {
    const p = latest.current;
    if (!p || selIds.length < 2) return notify('Select two or more activities to remove the relationships between them.', true);
    const r = unlinkActivities(p, selIds);
    if (!r.removed) return notify('There are no relationships between the selected activities.');
    setProject(() => reschedule(r.project, 'preds'));
    notify(`Removed ${r.removed} relationship${r.removed === 1 ? '' : 's'}.`);
  };
  const openDetailTab = (tab: string) => {
    if (!selActId) return notify('Select an activity first.', true);
    if (!(layout.panes?.details ?? true)) setLayout({ panes: { table: true, gantt: true, ...(layout.panes || {}), details: true } });
    setDetailTab({ tab, n: Date.now() });
  };
  const goTo = (id: string, record = true) => {
    const p = latest.current;
    if (!p || !p.activities.some((a) => a.id === id)) return;
    if (record && selActId && selActId !== id) {
      navBack.current.push(selActId);
      navFwd.current = [];
    }
    setSel({ kind: 'act', id });
    setCell((c) => ({ id, k: c?.k ?? 'code' }));
    pendingReveal.current = id;
    if (!rows.some((r) => r.kind === 'act' && r.act.id === id)) setCollapsed(new Set());
  };
  const goBack = () => {
    const id = navBack.current.pop();
    if (!id) return;
    if (selActId) navFwd.current.push(selActId);
    goTo(id, false);
  };
  const goFwd = () => {
    const id = navFwd.current.pop();
    if (!id) return;
    if (selActId) navBack.current.push(selActId);
    goTo(id, false);
  };
  const goDriving = (side: 'pred' | 'succ') => {
    const p = latest.current;
    if (!p || !selActId) return notify('Select an activity first.', true);
    const a = p.activities.find((x) => x.id === selActId);
    const list = side === 'pred' ? drivingPredecessors(p, selActId) : drivingSuccessors(p, selActId);
    const ids = list.map((r) => (side === 'pred' ? r.predId : r.succId));
    if (!ids.length) return notify(`${a?.code} has no driving ${side === 'pred' ? 'predecessor' : 'successor'}${side === 'pred' ? '' : ' (it does not drive any activity)'}.`, true);
    goTo(ids[0]);
    if (ids.length > 1) {
      const codes = ids.map((id) => p.activities.find((x) => x.id === id)?.code).join(', ');
      notify(`${ids.length} driving ${side === 'pred' ? 'predecessors' : 'successors'}: ${codes}. Showing the first; see the Relationships tab for all.`);
    }
  };
  const startTrace = (dir: 'back' | 'forward') => {
    const p = latest.current;
    if (!p || !selActId) return notify('Select an activity first.', true);
    const ids = traceDriving(p, selActId, dir);
    const code = p.activities.find((x) => x.id === selActId)?.code;
    setTrace({ ids: new Set(ids), label: `${dir === 'back' ? 'Driving path back from' : 'Driving path forward from'} ${code} (${ids.length})` });
    pendingReveal.current = selActId;
  };
  // ---------- view: which panes are shown, and following the selection in the Gantt ----------
  const panes = { table: true, gantt: true, details: true, ...(layout.panes || {}) };
  const follow = layout.followSelection !== false;
  const setPanes = (next: { table: boolean; gantt: boolean; details: boolean }) => {
    if (!next.table && !next.gantt) return notify('Keep the activity table or the Gantt chart on screen.', true);
    setLayout({ panes: next });
  };
  const selFromGantt = useRef(false);
  /** bring an activity's bar into the Gantt window (and its row, when the table is hidden) */
  const showBar = (id: string, force = false) => {
    const r = rightRef.current;
    if (!r) return;
    const ri = rows.findIndex((x) => x.kind === 'act' && x.act.id === id);
    if (ri < 0) return;
    const a = (rows[ri] as Extract<Row, { kind: 'act' }>).act;
    const pp = ppdLive ?? layout.pixelsPerDay;
    const s0 = a.type === 'FinishMilestone' ? a.finish : a.status === 'InProgress' ? a.actualStart : a.start;
    const f0 = a.type === 'StartMilestone' ? a.start : a.finish;
    if (s0 && f0) {
      const x1 = ((toMin(s0) - range.from) / 1440) * pp;
      const x2 = ((toMin(f0) - range.from) / 1440) * pp;
      const inView = x1 >= r.scrollLeft + 10 && x2 <= r.scrollLeft + r.clientWidth - 60;
      if (force || !inView) r.scrollLeft = Math.max(0, x2 - x1 > r.clientWidth - 200 ? x1 - 80 : (x1 + x2) / 2 - r.clientWidth / 2);
    }
    if (!leftRef.current) {
      const top = ri * ROW;
      if (top < r.scrollTop || top + ROW > r.scrollTop + r.clientHeight - HDR - 14) r.scrollTop = Math.max(0, top - (r.clientHeight - HDR) / 2);
    }
  };
  const lastFollowed = useRef<string | null>(null);
  useEffect(() => {
    if (!selActId || selActId === lastFollowed.current) {
      selFromGantt.current = false;
      return;
    }
    lastFollowed.current = selActId;
    if (selFromGantt.current) {
      selFromGantt.current = false;
      return;
    }
    if (follow && panes.gantt) showBar(selActId);
  });

  // after navigation: scroll the row into view and bring its bar into the Gantt window
  useEffect(() => {
    const id = pendingReveal.current;
    if (!id) return;
    const ri = rows.findIndex((r) => r.kind === 'act' && r.act.id === id);
    if (ri < 0) {
      if (trace || search || layout.filterIds.length) notify('That activity is hidden by the current filter, search or trace.', true);
      pendingReveal.current = null;
      return;
    }
    pendingReveal.current = null;
    const l = leftRef.current ?? rightRef.current;
    if (l) {
      const top = ri * ROW;
      if (top < l.scrollTop || top + ROW > l.scrollTop + l.clientHeight - HDR - 14) l.scrollTop = Math.max(0, top - (l.clientHeight - HDR) / 2);
    }
    const r = rightRef.current;
    const a = (rows[ri] as Extract<Row, { kind: 'act' }>).act;
    if (r && a.start) {
      const x = ((toMin(a.start) - range.from) / 1440) * (ppdLive ?? layout.pixelsPerDay);
      if (x < r.scrollLeft || x > r.scrollLeft + r.clientWidth - 80) r.scrollLeft = Math.max(0, x - 120);
    }
  });

  // ---------- in-place editing (engine rules) + automatic rescheduling ----------
  const reschedule = (p: Project, key: string): Project => {
    if (p.scheduleOptions.autoSchedule === false || !editAffectsDates(key)) return p;
    const r = schedule(p, calendars);
    if (!r.ok) {
      if (r.log.some((l) => l.category === 'Loops')) throw new EditError('That change would create circular logic (a loop), so it was not applied.');
      return p;
    }
    return r.project;
  };
  const commitCell = (actId: string, key: string, value: string): boolean => {
    const base = latest.current;
    if (!base) return false;
    try {
      const next = reschedule(applyEdit(base, actId, key, value, calendars), key);
      setProject(() => next);
      return true;
    } catch (e) {
      notify((e as Error).message, true);
      return false;
    }
  };
  const addLink = (predId: string, succId: string, type: RelType) => {
    const base = latest.current;
    if (!base) return;
    if (base.relationships.some((r) => r.predId === predId && r.succId === succId && r.type === type)) return notify('That relationship already exists.', true);
    const code = (id: string) => base.activities.find((a) => a.id === id)?.code;
    try {
      const next = reschedule({ ...base, relationships: [...base.relationships, { id: uid(), predId, succId, type, lag: 0 }] }, 'preds');
      setProject(() => next);
      notify(`Linked ${code(predId)} → ${code(succId)} (${type}). Change the lag on the Relationships tab.`);
    } catch (e) {
      notify((e as Error).message, true);
    }
  };
  const startEdit = (id: string, k: string, init?: string) => {
    const a = latest.current?.activities.find((x) => x.id === id);
    if (!a || !latest.current || !getEditor(k, latest.current, calendars, a)) return;
    setCell({ id, k });
    setEditing({ id, k, init });
  };
  const ensureVisible = (ri: number, ci: number) => {
    const el = leftRef.current;
    if (!el) return;
    const top = ri * ROW;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + ROW > el.scrollTop + el.clientHeight - HDR - 14) el.scrollTop = top + ROW - el.clientHeight + HDR + 14;
    let left = layout.lineNumbers ? 40 : 0;
    for (let i = 0; i < ci; i++) left += cols[i].width;
    const w = cols[ci]?.width ?? 0;
    if (left < el.scrollLeft) el.scrollLeft = left;
    else if (left + w > el.scrollLeft + el.clientWidth) el.scrollLeft = left + w - el.clientWidth;
  };
  const moveCell = (dir: 'up' | 'down' | 'left' | 'right') => {
    if (!cell) return;
    const ri = rows.findIndex((r) => r.kind === 'act' && r.act.id === cell.id);
    let ci = cols.findIndex((c) => c.key === cell.k);
    if (ri < 0 || ci < 0) return;
    let nr = ri;
    if (dir === 'left') ci = Math.max(0, ci - 1);
    if (dir === 'right') ci = Math.min(cols.length - 1, ci + 1);
    if (dir === 'up' || dir === 'down') {
      for (let i = ri + (dir === 'down' ? 1 : -1); i >= 0 && i < rows.length; i += dir === 'down' ? 1 : -1)
        if (rows[i].kind === 'act') {
          nr = i;
          break;
        }
    }
    const r = rows[nr];
    if (r.kind !== 'act') return;
    setCell({ id: r.act.id, k: cols[ci].key });
    setSel({ kind: 'act', id: r.act.id });
    ensureVisible(nr, ci);
  };
  // keep table and Gantt scrolled to the same rows
  const syncFromLeft = () => {
    const l = leftRef.current;
    const r = rightRef.current;
    if (l && r && r.scrollTop !== l.scrollTop) r.scrollTop = l.scrollTop;
  };
  const syncFromRight = () => {
    const l = leftRef.current;
    const r = rightRef.current;
    if (l && r && l.scrollTop !== r.scrollTop) l.scrollTop = r.scrollTop;
    if (!r || zoomAnchor.current) return;
    // unlimited timeline: add time at whichever end the user scrolls towards
    const p = ppdRef.current;
    const chunk = Math.ceil(Math.max(180, (r.clientWidth * 3) / p)); // days
    if (r.scrollLeft < 200 && pendingShift.current === 0) {
      pendingShift.current = chunk * p;
      setExtend((e) => ({ ...e, left: e.left + chunk }));
    } else if (r.scrollLeft + r.clientWidth > r.scrollWidth - 200) {
      setExtend((e) => ({ ...e, right: e.right + chunk }));
    }
  };
  const startDivider = (e: React.MouseEvent) => {
    e.preventDefault();
    const x0 = e.clientX;
    const w0 = leftRef.current?.getBoundingClientRect().width ?? 600;
    let w = w0;
    document.body.classList.add('col-resizing');
    const move = (ev: MouseEvent) => {
      w = Math.max(120, Math.min(window.innerWidth - 160, w0 + ev.clientX - x0));
      setLiveTableW(w);
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      document.body.classList.remove('col-resizing');
      setLiveTableW(null);
      setLayout({ tableWidth: Math.round(w) });
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };
  // after a zoom, keep the anchored date under the pointer
  const effPpd = ppdLive ?? layout.pixelsPerDay;
  useLayoutEffect(() => {
    const a = zoomAnchor.current;
    const el = rightRef.current;
    if (!el) return;
    if (fitScrollTo.current) {
      // Zoom to Fit: start of the project at the left edge
      el.scrollLeft = Math.max(0, ((toMin(fitScrollTo.current) - range.from) / 1440) * effPpd - 15);
      fitScrollTo.current = null;
      pendingShift.current = 0;
      return;
    }
    if (!a) {
      // time was added on the left: keep the same dates in view
      if (pendingShift.current) {
        el.scrollLeft += pendingShift.current;
        pendingShift.current = 0;
      }
      return;
    }
    pendingShift.current = 0;
    const r = el.getBoundingClientRect();
    el.scrollLeft = Math.max(0, ((a.time - range.from) / 1440) * effPpd - (a.clientX - r.left));
    if (ppdLive == null) zoomAnchor.current = null;
  }, [effPpd, range.from]); // eslint-disable-line react-hooks/exhaustive-deps
  // track the Gantt pane width so the timescale always fills it
  useEffect(() => {
    const el = rightRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setPaneW(el.clientWidth));
    ro.observe(el);
    setPaneW(el.clientWidth);
    return () => ro.disconnect();
  }, [project !== null, layout.panes?.gantt]); // eslint-disable-line react-hooks/exhaustive-deps
  // Ctrl + mouse wheel over the Gantt zooms (passive:false so the browser page zoom is suppressed)
  useEffect(() => {
    const el = rightRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const cur = ppdRef.current;
      const n = Math.max(MIN_PPD, Math.min(MAX_PPD, cur * Math.exp(-e.deltaY / 400)));
      zoomAnchor.current = { time: range.from + ((el.scrollLeft + e.clientX - r.left) / cur) * 1440, clientX: e.clientX };
      ppdRef.current = n;
      setPpdLive(n);
      window.clearTimeout(wheelTimer.current);
      wheelTimer.current = window.setTimeout(() => {
        wheelTimer.current = undefined;
        setPpdLive(null);
        setLayout({ pixelsPerDay: ppdRef.current });
      }, 450);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  });
  const ppdRef = useRef(effPpd);
  if (!wheelTimer.current) ppdRef.current = effPpd;

  if (!project || !ctx) return <div className="page muted">Loading project…</div>;
  setRowHeight(layout.rowHeight ?? 24);
  const LNW = layout.lineNumbers ? 40 : 0;
  const lineNo = new Map<string, number>();
  if (LNW) rows.forEach((r) => r.kind === 'act' && lineNo.set(r.act.id, lineNo.size + 1));
  const widthOf = (c: { key: string; width: number }) => liveWidths[c.key] ?? c.width;
  const gridW = cols.reduce((s, c) => s + widthOf(c), 0) + LNW;
  const cur = project.currency || '';
  const activeFilters = layout.filterIds.length;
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
  const editorOf = (a: Activity, key: string): Editor | null => getEditor(key, project, calendars, a);
  const ppd = ppdLive ?? layout.pixelsPerDay;
  const tableW = Math.max(120, Math.min(liveTableW ?? layout.tableWidth ?? Math.min(gridW + 2, Math.round(window.innerWidth * 0.55)), window.innerWidth - 160));
  const scale = scaleFor(ppd);
  const PRESETS: [number, string][] = [[24, 'Days'], [7, 'Weeks'], [2.2, 'Months'], [0.7, 'Quarters'], [0.2, 'Years']];
  const zoomBy = (k: number) => {
    const el = rightRef.current;
    const n = Math.max(MIN_PPD, Math.min(MAX_PPD, ppd * k));
    if (el) {
      const r = el.getBoundingClientRect();
      const mid = r.left + el.clientWidth / 2;
      zoomAnchor.current = { time: range.from + ((el.scrollLeft + el.clientWidth / 2) / ppd) * 1440, clientX: mid };
    }
    setLayout({ pixelsPerDay: n });
  };
  const goToDate = (iso: string | null | undefined) => {
    const el = rightRef.current;
    if (!el || !iso) return;
    el.scrollLeft = Math.max(0, ((toMin(iso) - range.from) / 1440) * ppd - 60);
  };

  const bars = layout.bars;
  const setBar = (k: keyof Layout['bars']) => setLayout({ bars: { ...bars, [k]: !bars[k] } });
  const nav = (tab: string) => props.navigate?.(tab);
  const exportXer = () => (window.location.href = `/api/projects/${project.id}/export/xer`);
  const zoomToFit = () => {
    const el = rightRef.current;
    const from = project.activities.reduce((m, a) => (a.start && a.start < m ? a.start : m), project.plannedStart || project.dataDate);
    const to = project.scheduledFinish || project.dataDate;
    if (!el || !from || !to) return;
    const days = Math.max(7, (toMin(to) - toMin(from)) / 1440 + 4);
    fitScrollTo.current = from;
    zoomAnchor.current = null;
    setLayout({ pixelsPerDay: Math.max(MIN_PPD, Math.min(MAX_PPD, (el.clientWidth - 30) / days)) });
  };
  const paneSet = (t: boolean, g: boolean, d: boolean) => setPanes({ table: t, gantt: g, details: d });
  const layoutItems: CtxItem[] = [
    { icon: '▦', label: 'Open / Save Layouts…', action: () => setDialog('layouts') },
    { icon: '▥', label: 'Columns…', action: () => setDialog('columns') },
    { label: 'New formula column…', action: () => setDialog('newFormula') },
    { icon: '⇅', label: 'Group and Sort…', action: () => setDialog('groupsort') },
    { icon: '⏷', label: 'Filters…', action: () => setDialog('filters') },
    { icon: 'A', label: 'Table Font and Row…', action: () => setDialog('font') },
    { icon: '#', label: 'Line Numbers', tick: !!layout.lineNumbers, action: () => setLayout({ lineNumbers: !layout.lineNumbers }) },
  ];
  const barItems: CtxItem[] = [
    { label: 'Relationship lines', tick: bars.relationships, action: () => setBar('relationships') },
    { label: 'Baseline bars', tick: bars.baseline, action: () => setBar('baseline') },
    { label: 'Float bars', tick: bars.float, action: () => setBar('float') },
    { label: '% complete bars', tick: bars.progress, action: () => setBar('progress') },
    { label: 'Bar labels', tick: bars.labels, action: () => setBar('labels') },
    { label: 'Progress spotlight', tick: bars.spotlight, action: () => setBar('spotlight') },
  ];
  const timescaleItems: CtxItem[] = [
    ...PRESETS.map(([v, l]) => ({ label: l, tick: Math.abs(v - ppd) < 1e-6, action: () => zoomBy(v / ppd) })),
    '-',
    { label: 'Zoom In', action: () => zoomBy(1.5) },
    { label: 'Zoom Out', action: () => zoomBy(1 / 1.5) },
    { label: 'Zoom to Fit (whole project)', action: zoomToFit },
    { label: 'Go to Data Date', action: () => goToDate(project.dataDate) },
  ];
  const traceItems: CtxItem[] = [
    { label: 'Trace driving path back (to start)', disabled: !selActId, action: () => startTrace('back') },
    { label: 'Trace driving path forward (to finish)', disabled: !selActId, action: () => startTrace('forward') },
    { label: 'Clear trace', disabled: !trace, action: () => setTrace(null) },
  ];
  const scheduleItems: CtxItem[] = [
    { icon: '⏱', label: 'Schedule…', key: 'F9', action: () => setDialog('schedule') },
    { label: 'Level Resources…', action: () => setDialog('level') },
    { label: 'Update Progress…', action: () => setDialog('progress') },
    { label: 'Store Period Performance…', action: () => setDialog('period') },
    { label: 'Schedule Log', action: () => setDialog('log') },
  ];
  const menus: Record<string, CtxItem[]> = {
    File: [
      { label: 'New Project…', action: () => nav('projects') },
      { label: 'Open Project…', action: () => nav('projects') },
      { label: 'Close Project', action: () => nav('projects') },
      '-',
      { label: 'Import XER…', action: () => nav('projects') },
      { label: 'Export XER', action: exportXer },
      { icon: '▤', label: 'Export to Excel', action: exportExcel },
      '-',
      { label: 'Print Preview', action: () => window.print() },
      { icon: '⎙', label: 'Print…', key: 'Ctrl+P', action: () => window.print() },
    ],
    Edit: [
      { icon: '↶', label: 'Undo', key: 'Ctrl+Z', disabled: !undoStack.current.length, action: undo },
      { icon: '↷', label: 'Redo', key: 'Ctrl+Y', disabled: !redoStack.current.length, action: redo },
      '-',
      { icon: '✂', label: 'Cut', key: 'Ctrl+X', disabled: !selIds.length, action: () => doCopy(true) },
      { icon: '⧉', label: 'Copy', key: 'Ctrl+C', disabled: !selIds.length, action: () => doCopy(false) },
      { icon: '📋', label: 'Paste', key: 'Ctrl+V', disabled: !clip.current, action: doPaste },
      { icon: '⇩', label: 'Fill Down', key: 'Ctrl+E', disabled: selIds.length < 2, action: fillDown },
      '-',
      { icon: '✚', label: 'Add Activity', key: 'Ins', action: addActivity },
      { label: 'Add WBS', action: addWbs },
      { icon: '✖', label: 'Delete', key: 'Del', disabled: !sel, danger: true, action: del },
      { label: 'Dissolve', disabled: !selIds.length, action: dissolve },
      { label: 'Renumber Activity IDs…', disabled: !project.activities.length, action: () => setDialog('renumber') },
      '-',
      { label: 'Promote', key: 'Alt+Shift+←', disabled: !sel, action: () => levelMove('promote') },
      { label: 'Demote', key: 'Alt+Shift+→', disabled: !sel, action: () => levelMove('demote') },
      { label: 'Move WBS Up', key: 'Alt+Shift+↑', disabled: sel?.kind !== 'group', action: () => levelMove('up') },
      { label: 'Move WBS Down', key: 'Alt+Shift+↓', disabled: sel?.kind !== 'group', action: () => levelMove('down') },
      '-',
      { icon: '🔗', label: 'Link Activities', disabled: selIds.length < 2, action: linkSel },
      { icon: '⛓', label: 'Unlink Activities', disabled: selIds.length < 2, action: unlinkSel },
      '-',
      { label: 'Find…', key: 'Ctrl+F', action: () => searchRef.current?.focus() },
    ],
    View: [
      { label: 'Table + Gantt + Details', tick: panes.table && panes.gantt && panes.details, action: () => paneSet(true, true, true) },
      { label: 'Table + Gantt', tick: panes.table && panes.gantt && !panes.details, action: () => paneSet(true, true, false) },
      { label: 'Table + Details', tick: panes.table && !panes.gantt && panes.details, action: () => paneSet(true, false, true) },
      { label: 'Gantt + Details', tick: !panes.table && panes.gantt && panes.details, action: () => paneSet(false, true, true) },
      { label: 'Table only', tick: panes.table && !panes.gantt && !panes.details, action: () => paneSet(true, false, false) },
      { label: 'Gantt only', tick: !panes.table && panes.gantt && !panes.details, action: () => paneSet(false, true, false) },
      '-',
      { label: 'Show Activity Table', tick: panes.table, action: () => setPanes({ ...panes, table: !panes.table }) },
      { label: 'Show Gantt Chart', tick: panes.gantt, action: () => setPanes({ ...panes, gantt: !panes.gantt }) },
      { label: 'Show Activity Details', tick: panes.details, action: () => setPanes({ ...panes, details: !panes.details }) },
      '-',
      { label: 'Layout', sub: layoutItems },
      { label: 'Bars', sub: barItems },
      { label: 'Timescale', sub: timescaleItems },
      '-',
      { icon: '⊞', label: 'Expand All', action: () => setCollapsed(new Set()) },
      { icon: '⊟', label: 'Collapse All', action: collapseAll },
      { label: 'Collapse To', sub: [1, 2, 3, 4, 5].map((n) => ({ label: `Level ${n}`, action: () => collapseTo(n) })) },
      '-',
      { label: 'Scroll Gantt to selected activity', tick: follow, action: () => setLayout({ followSelection: !follow }) },
      { label: 'Show selected activity bar now', disabled: !selActId, action: () => selActId && showBar(selActId, true) },
      { label: 'Spotlight', tick: bars.spotlight, action: () => setBar('spotlight') },
    ],
    Project: [
      { label: 'Project Details…', action: () => setDialog('project') },
      { label: 'Baselines…', action: () => setDialog('baselines') },
      '-',
      ...scheduleItems,
      '-',
      { label: 'Go to Driving Predecessor', key: 'Alt+←', disabled: !selActId, action: () => goDriving('pred') },
      { label: 'Go to Driving Successor', key: 'Alt+→', disabled: !selActId, action: () => goDriving('succ') },
      { label: 'Trace Logic', sub: traceItems },
      { label: 'Back', disabled: !navBack.current.length, action: goBack },
      { label: 'Forward', disabled: !navFwd.current.length, action: goFwd },
    ],
    Enterprise: [
      { label: 'Projects', action: () => nav('projects') },
      { label: 'Resources', action: () => nav('resources') },
      { label: 'Calendars', action: () => nav('calendars') },
      '-',
      { label: 'Activity Codes…', action: () => setDialog('codes') },
      { label: 'User Defined Fields…', action: () => setDialog('udfs') },
      { label: 'Cost Accounts…', action: () => setDialog('accounts') },
    ],
    Tools: [
      ...scheduleItems,
      '-',
      { label: 'Earned Value', action: () => nav('evm') },
      { label: 'Reports (Claim Digger, Windows Analysis…)', action: () => nav('reports') },
      '-',
      { label: 'Renumber Activity IDs…', disabled: !project.activities.length, action: () => setDialog('renumber') },
    ],
    Admin: [
      { label: 'Project Defaults & Settings…', action: () => setDialog('project') },
      { label: 'Scheduling Options…', key: 'F9', action: () => setDialog('schedule') },
      { label: 'Table Font and Row…', action: () => setDialog('font') },
      { label: 'Calendars', action: () => nav('calendars') },
    ],
    Help: [
      { label: 'Keyboard Shortcuts', action: () => setDialog('shortcuts') },
      { label: 'About Keystone Scheduler', action: () => setDialog('about') },
    ],
    layoutDrop: layoutItems,
    barsDrop: barItems,
    timescaleDrop: timescaleItems,
    traceDrop: traceItems,
    previewDrop: [
      { label: 'Print Preview', action: () => window.print() },
      { label: 'Export to Excel', action: exportExcel },
      { label: 'Export XER', action: exportXer },
    ],
  };
  const openTop = (id: string, el: HTMLElement, hover = false) => {
    if (!hover && topMenu?.id === id) return setTopMenu(null);
    const r = el.getBoundingClientRect();
    setTopMenu({ id, x: r.left, y: r.bottom + 1 });
  };
  type IB = { icon: string; title: string; action?: () => void; on?: boolean; disabled?: boolean; drop?: string };
  const ICONBAR: IB[][] = [
    [
      { icon: 'print', title: 'Print (Ctrl+P)', action: () => window.print() },
      { icon: 'preview', title: 'Print Preview / Export', drop: 'previewDrop' },
    ],
    [
      { icon: 'table', title: 'Activity Table', on: panes.table, action: () => setPanes({ ...panes, table: !panes.table }) },
      { icon: 'gantt', title: 'Gantt Chart', on: panes.gantt, action: () => setPanes({ ...panes, gantt: !panes.gantt }) },
      { icon: 'network', title: 'Activity Network (not available yet)', disabled: true },
      { icon: 'trace', title: 'Trace Logic', on: !!trace, drop: 'traceDrop' },
      { icon: 'usage', title: 'Activity Usage Profile – Earned Value curves', action: () => nav('evm') },
    ],
    [
      { icon: 'details', title: 'Activity Details', on: panes.details, action: () => setPanes({ ...panes, details: !panes.details }) },
      { icon: 'bars', title: 'Bars', drop: 'barsDrop' },
      { icon: 'columns', title: 'Columns', action: () => setDialog('columns') },
      { icon: 'timescale', title: 'Timescale', drop: 'timescaleDrop' },
      { icon: 'filter', title: activeFilters ? `Filters (${activeFilters} active)` : 'Filters', on: !!activeFilters, action: () => setDialog('filters') },
      { icon: 'groupsort', title: 'Group and Sort', action: () => setDialog('groupsort') },
      { icon: 'hash', title: 'Line Numbers', on: !!layout.lineNumbers, action: () => setLayout({ lineNumbers: !layout.lineNumbers }) },
      { icon: 'layouts', title: 'Layout', drop: 'layoutDrop' },
    ],
    [
      { icon: 'schedule', title: 'Schedule (F9)', action: () => setDialog('schedule') },
      { icon: 'level', title: 'Level Resources', action: () => setDialog('level') },
      { icon: 'progress', title: 'Update Progress', action: () => setDialog('progress') },
      { icon: 'period', title: 'Store Period Performance', action: () => setDialog('period') },
      { icon: 'baseline', title: 'Baselines', action: () => setDialog('baselines') },
      { icon: 'resources', title: 'Assign Resources', disabled: !selActId, action: () => openDetailTab('resources') },
      { icon: 'relationships', title: 'Assign Predecessors / Successors', disabled: !selActId, action: () => openDetailTab('relationships') },
      { icon: 'codes', title: 'Activity Codes', action: () => setDialog('codes') },
      { icon: 'notebook', title: 'Notebook (activity notes)', disabled: !selActId, action: () => openDetailTab('notes') },
    ],
    [
      { icon: 'zoomIn', title: 'Zoom In', action: () => zoomBy(1.5) },
      { icon: 'zoomOut', title: 'Zoom Out', action: () => zoomBy(1 / 1.5) },
      { icon: 'zoomFit', title: 'Zoom to Fit (whole project)', action: zoomToFit },
      { icon: 'dataDate', title: 'Go to Data Date', action: () => goToDate(project.dataDate) },
      { icon: 'expand', title: 'Expand All', action: () => setCollapsed(new Set()) },
      { icon: 'collapse', title: 'Collapse All', action: collapseAll },
      { icon: 'spotlight', title: 'Spotlight – work due before the next period', on: bars.spotlight, action: () => setBar('spotlight') },
      { icon: 'excel', title: 'Export to Excel', action: exportExcel },
      { icon: 'help', title: 'Help – keyboard shortcuts', action: () => setDialog('shortcuts') },
    ],
    [
      { icon: 'undo', title: `Undo (Ctrl+Z)${undoStack.current.length ? ` – ${undoStack.current.length} step(s)` : ''}`, disabled: !undoStack.current.length, action: undo },
      { icon: 'redo', title: 'Redo (Ctrl+Y)', disabled: !redoStack.current.length, action: redo },
      { icon: 'addAct', title: 'Add Activity (Ins)', action: addActivity },
      { icon: 'addWbs', title: 'Add WBS', action: addWbs },
      { icon: 'del', title: 'Delete (Del)', disabled: !sel, action: del },
      { icon: 'cut', title: 'Cut (Ctrl+X)', disabled: !selIds.length, action: () => doCopy(true) },
      { icon: 'copy', title: 'Copy (Ctrl+C)', disabled: !selIds.length, action: () => doCopy(false) },
      { icon: 'paste', title: 'Paste (Ctrl+V)', disabled: !clip.current, action: doPaste },
    ],
    [
      { icon: 'promote', title: 'Promote – up one level (Alt+Shift+←)', disabled: !sel, action: () => levelMove('promote') },
      { icon: 'demote', title: 'Demote – down one level (Alt+Shift+→)', disabled: !sel, action: () => levelMove('demote') },
      { icon: 'moveUp', title: 'Move WBS up (Alt+Shift+↑)', disabled: sel?.kind !== 'group', action: () => levelMove('up') },
      { icon: 'moveDown', title: 'Move WBS down (Alt+Shift+↓)', disabled: sel?.kind !== 'group', action: () => levelMove('down') },
    ],
    [
      { icon: 'back', title: 'Back', disabled: !navBack.current.length, action: goBack },
      { icon: 'fwd', title: 'Forward', disabled: !navFwd.current.length, action: goFwd },
      { icon: 'drivPred', title: 'Go to Driving Predecessor (Alt+←)', disabled: !selActId, action: () => goDriving('pred') },
      { icon: 'drivSucc', title: 'Go to Driving Successor (Alt+→)', disabled: !selActId, action: () => goDriving('succ') },
    ],
  ];

  return (
    <div className="workspace" style={{ ['--row' as string]: `${layout.rowHeight ?? 24}px`, ['--grid-font' as string]: `${layout.fontSize ?? 12}px` } as React.CSSProperties}>
      <div className="menubar" onMouseDown={(e) => e.stopPropagation()}>
        {TOP_MENUS.map((m) => (
          <button
            key={m}
            className={'mb' + (topMenu?.id === m ? ' on' : '')}
            onClick={(e) => openTop(m, e.currentTarget)}
            onMouseEnter={(e) => topMenu && TOP_MENUS.includes(topMenu.id) && topMenu.id !== m && openTop(m, e.currentTarget, true)}
          >
            <u>{m[0]}</u>
            {m.slice(1)}
          </button>
        ))}
        <div className="grow" />
        <input ref={searchRef} className="in" placeholder="Find activity… (Ctrl+F)" value={search} onChange={(e) => setSearch(e.target.value)} style={{ width: 160 }} />
        <select className="in" title="Timescale – or drag the Gantt date header, or Ctrl + mouse wheel" value={PRESETS.find(([v]) => Math.abs(v - ppd) < 1e-6)?.[0] ?? ''} onChange={(e) => e.target.value && zoomBy(Number(e.target.value) / ppd)}>
          <option value="" disabled>{scale.name} (custom)</option>
          {PRESETS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <span className="muted">
          DD {fmtDate(project.dataDate)} · Finish {fmtDate(project.scheduledFinish)}{project.leveled ? ' · levelled' : ''} · {rows.filter((r) => r.kind === 'act').length}/{project.activities.length} shown {saving ? '· saving…' : ''}
        </span>
      </div>
      <div className="iconbar" onMouseDown={(e) => e.stopPropagation()}>
        {ICONBAR.map((grp, gi) => (
          <div className="ig" key={gi}>
            {grp.map((b) => (
              <button
                key={b.icon + b.title}
                className={'ib' + (b.on ? ' on' : '') + (b.drop ? ' drop' : '') + (topMenu?.id === b.drop ? ' open' : '')}
                disabled={b.disabled}
                title={b.title}
                aria-label={b.title}
                onClick={(e) => (b.drop ? openTop(b.drop, e.currentTarget) : (setTopMenu(null), b.action?.()))}
              >
                <Icon name={b.icon} />
                {b.drop && <span className="caret">▾</span>}
              </button>
            ))}
          </div>
        ))}
        {trace && (
          <button className="btn on" onClick={() => setTrace(null)} title="Show all activities again">
            {trace.label} ✕
          </button>
        )}
      </div>
      <div className="split">
        {panes.table && (
        <div className={'pane-left' + (panes.gantt ? '' : ' full')} ref={leftRef} style={panes.gantt ? { width: tableW } : undefined} onScroll={syncFromLeft}>
          <div className="grid" style={{ width: gridW }}>
            <div className="hdr">
              {LNW > 0 && <div className="hc ln" style={{ width: LNW }}>#</div>}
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
                  <div
                    key={'g' + r.id}
                    className={`r wbs d${r.depth}${isSel ? ' sel' : ''}`}
                    onClick={() => (setSel({ kind: 'group', id: r.id }), setMulti([]))}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setSel({ kind: 'group', id: r.id });
                      setMulti([]);
                      setCtxMenu({ x: e.clientX, y: e.clientY });
                    }}
                  >
                    {LNW > 0 && <div className="ln" style={{ width: LNW }} />}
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
                      else {
                        const gv = groupCell(c.f, r) as string | null;
                        v = gv && /^-\d/.test(gv) ? <span className="neg">{gv}</span> : gv;
                      }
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
              const isSel = selIds.includes(a.id) || (sel?.kind === 'act' && sel.id === a.id);
              return (
                <div
                  key={a.id}
                  className={'r' + (isSel ? ' sel' : '') + (a.critical ? ' crit' : '') + (spot?.has(a.id) ? ' spot' : '')}
                  onClick={(e) => selectRow(e, a.id)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    if (!selIds.includes(a.id)) {
                      setMulti([a.id]);
                      setSel({ kind: 'act', id: a.id });
                      anchorId.current = a.id;
                    }
                    setCtxMenu({ x: e.clientX, y: e.clientY });
                  }}
                >
                  {LNW > 0 && <div className="ln" style={{ width: LNW }}>{lineNo.get(a.id)}</div>}
                  {cols.map((c) => {
                    const ed = editorOf(a, c.key);
                    const isCur = cell?.id === a.id && cell.k === c.key;
                    const isEd = !!ed && editing?.id === a.id && editing.k === c.key;
                    return (
                      <div
                        key={c.key}
                        className={(c.f.type !== 'text' && c.f.type !== 'date' && c.f.type !== 'bool' ? 'num' : '') + (ed ? '' : ' ro') + (isCur ? ' cur' : '') + (isEd ? ' editing' : '')}
                        style={{ width: widthOf(c), paddingLeft: c.key === 'code' ? 6 + r.depth * 12 : undefined }}
                        title={isEd ? undefined : c.key === 'name' ? a.name : ed ? undefined : 'Calculated – read only'}
                        onClick={(e) => {
                          e.stopPropagation();
                          selectRow(e, a.id);
                          if (e.ctrlKey || e.metaKey || e.shiftKey) return;
                          if (isCur && ed && !isEd) startEdit(a.id, c.key);
                          else if (!isEd) setCell({ id: a.id, k: c.key });
                        }}
                        onDoubleClick={() => ed && !isEd && startEdit(a.id, c.key)}
                      >
                        {isEd ? (
                          <CellEditor
                            editor={ed}
                            init={editing!.init ?? editorInitial(c.key, a, project, calendars)}
                            typed={editing!.init !== undefined}
                            onCommit={(v, move) => {
                              setEditing(null);
                              if (v !== editorInitial(c.key, a, project, calendars) || editing!.init !== undefined) commitCell(a.id, c.key, v);
                              if (move !== 'none') moveCell(move);
                            }}
                            onCancel={() => setEditing(null)}
                          />
                        ) : (
                          cellText(a, c.f)
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}
            {!rows.length && <div className="muted" style={{ padding: 16 }}>{project.activities.length ? 'No activities match the current filters.' : 'No activities. Use “+ WBS” and “+ Activity” (Insert key) to build the schedule.'}</div>}
          </div>
          <div style={{ height: ROW * 2 }} />
        </div>
        )}
        {panes.table && panes.gantt && <div className="divider" onMouseDown={startDivider} onDoubleClick={() => setLayout({ tableWidth: gridW + 2 })} title="Drag to resize the activity table and Gantt chart (double-click: fit the table)" />}
        {panes.gantt && (
        <div
          className="pane-right"
          ref={rightRef}
          onScroll={syncFromRight}
          onContextMenu={(e) => {
            e.preventDefault();
            setCtxMenu({ x: e.clientX, y: e.clientY });
          }}
        >
          <Gantt
            rows={rows}
            project={project}
            baseline={ctx.bl1}
            baseline2={ctx.bl2}
            from={range.from}
            to={range.to}
            ppd={ppd}
            bars={bars}
            spotlightUntil={spotUntil}
            selectedId={sel?.kind === 'act' ? sel.id : null}
            onSelect={(r) => {
              selFromGantt.current = true;
              setSel(r.kind === 'act' ? { kind: 'act', id: r.act.id } : { kind: 'group', id: r.id });
              if (r.kind === 'act') setCell((c) => ({ id: r.act.id, k: c?.k ?? 'code' }));
            }}
            calendar={ctx.defCal}
            onZoom={(n, time, clientX, done) => {
              zoomAnchor.current = { time, clientX };
              if (done) {
                setPpdLive(null);
                setLayout({ pixelsPerDay: n });
              } else setPpdLive(n);
            }}
            onBarEdit={(id, key, date) => commitCell(id, key, date)}
            onLink={addLink}
            minWidth={paneW}
            pane={rightRef}
            rowHeight={layout.rowHeight ?? 24}
          />
          <div style={{ height: ROW * 2 }} />
        </div>
        )}
      </div>
      {selectedAct && panes.details && (
        <Details
          key={selectedAct.id}
          act={selectedAct}
          project={project}
          calendars={calendars}
          resources={props.resources}
          updateAct={(patch) => updateAct(selectedAct.id, patch)}
          setProject={setProject}
          onSelect={(id) => goTo(id)}
          requestTab={detailTab}
          applyField={(key, value) => commitCell(selectedAct.id, key, value)}
        />
      )}

      {topMenu && menus[topMenu.id] && (
        <ContextMenu key={topMenu.id} x={topMenu.x} y={topMenu.y} items={menus[topMenu.id]} onClose={() => setTopMenu(null)} />
      )}
      {dialog === 'shortcuts' && (
        <Modal title="Keyboard Shortcuts" width={560} onClose={() => setDialog(null)}>
          <table className="dt">
            <tbody>
              {SHORTCUTS.map(([k, d]) => (
                <tr key={k}><td style={{ whiteSpace: 'nowrap' }}><b>{k}</b></td><td>{d}</td></tr>
              ))}
            </tbody>
          </table>
        </Modal>
      )}
      {dialog === 'about' && (
        <Modal title="About Keystone Scheduler" width={440} onClose={() => setDialog(null)}>
          <p>Keystone Scheduler – CPM scheduling that follows Primavera P6 rules for dates, float, constraints, progress, resources, EVM and XER.</p>
          <p className="muted">Open source, kept in the OFFICE repository (keystone-scheduler branch).</p>
        </Modal>
      )}
      {ctxMenu && (
        <ContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          onClose={() => setCtxMenu(null)}
          items={[
            { icon: '🗔', label: 'Activity Details', tick: panes.details, action: () => setPanes({ ...panes, details: !panes.details }) },
            '-',
            { icon: '✂', label: 'Cut', key: 'Ctrl+X', disabled: !selIds.length, action: () => doCopy(true) },
            { icon: '⧉', label: 'Copy', key: 'Ctrl+C', disabled: !selIds.length, action: () => doCopy(false) },
            { icon: '📋', label: 'Paste', key: 'Ctrl+V', disabled: !clip.current, action: doPaste },
            { icon: '⇩', label: 'Fill Down', key: 'Ctrl+E', disabled: selIds.length < 2, action: fillDown },
            '-',
            { icon: '✚', label: 'Add', key: 'Ins', action: addActivity },
            { icon: '✖', label: 'Delete', key: 'Del', disabled: !sel, action: del, danger: true },
            { label: 'Dissolve', disabled: !selIds.length, action: dissolve },
            { label: 'Renumber Activity IDs', disabled: !project.activities.length, action: () => setDialog('renumber') },
            { label: 'Export to Excel', action: exportExcel },
            '-',
            {
              label: 'Assign',
              disabled: !selActId,
              sub: [
                { label: 'Predecessors…', action: () => openDetailTab('relationships') },
                { label: 'Successors…', action: () => openDetailTab('relationships') },
                { label: 'Resources…', action: () => openDetailTab('resources') },
                { label: 'Activity Codes…', action: () => openDetailTab('codes') },
                { label: 'Expenses…', action: () => openDetailTab('expenses') },
                { label: 'Steps…', action: () => openDetailTab('steps') },
                { label: 'User Defined Fields…', action: () => openDetailTab('udfs') },
              ],
            },
            { icon: '🔗', label: 'Link Activities', disabled: selIds.length < 2, action: linkSel },
            { icon: '⛓', label: 'Unlink Activities', disabled: selIds.length < 2, action: unlinkSel },
            '-',
            { icon: '▥', label: 'Columns…', action: () => setDialog('columns') },
            { icon: '#', label: 'Line Numbers', tick: !!layout.lineNumbers, action: () => setLayout({ lineNumbers: !layout.lineNumbers }) },
            { icon: 'A', label: 'Table Font and Row…', action: () => setDialog('font') },
            '-',
            { icon: '⏷', label: 'Filters…', action: () => setDialog('filters') },
            { icon: '⇅', label: 'Group and Sort…', action: () => setDialog('groupsort') },
            '-',
            { icon: '⊞', label: 'Expand All', key: 'Ctrl+Num +', action: () => setCollapsed(new Set()) },
            { icon: '⊟', label: 'Collapse All', key: 'Ctrl+Num −', action: collapseAll },
            {
              icon: '⊟',
              label: 'Collapse To',
              sub: [1, 2, 3, 4, 5].map((n) => ({ label: `Level ${n}`, action: () => collapseTo(n) })),
            },
          ]}
        />
      )}
      {dialog === 'renumber' && (
        <RenumberDialog
          selected={inRowOrder(selIds)}
          inView={actOrder()}
          project={project}
          onClose={() => setDialog(null)}
          onRun={(ids, prefix, start, inc) => {
            setProject((p) => renumberActivityIds(p, ids, prefix, start, inc));
            setDialog(null);
            notify(`Renumbered ${plural(ids.length)}.`);
          }}
        />
      )}
      {dialog === 'font' && (
        <FontDialog
          fontSize={layout.fontSize ?? 12}
          rowHeight={layout.rowHeight ?? 24}
          onClose={() => setDialog(null)}
          onApply={(fontSize, rowHeight) => (setLayout({ fontSize, rowHeight }), setDialog(null))}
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
            setProject((p) => ({ ...p, filters: userFilters, workingLayout: { ...layout, filterIds: ids, filterMatch: match } }), { history: false });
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
          onSave={(layouts, activeId) => setProject((p) => ({ ...p, layouts, activeLayoutId: activeId }), { history: false })}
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

// ---------------------------------------------------------------- right-click menu
const TOP_MENUS = ['File', 'Edit', 'View', 'Project', 'Enterprise', 'Tools', 'Admin', 'Help'];
const SHORTCUTS: [string, string][] = [
  ['F9', 'Schedule'],
  ['Ins', 'Add activity'],
  ['Del', 'Delete selected'],
  ['Ctrl+Z / Ctrl+Y', 'Undo / Redo'],
  ['Ctrl+X / C / V', 'Cut / Copy / Paste activities'],
  ['Ctrl+E', 'Fill down'],
  ['Ctrl+F', 'Find activity'],
  ['F2 or type', 'Edit the selected cell'],
  ['Alt+← / Alt+→', 'Go to driving predecessor / successor'],
  ['Alt+Shift+← / →', 'Promote / demote WBS or activity'],
  ['Alt+Shift+↑ / ↓', 'Move WBS up / down'],
  ['Ctrl + mouse wheel', 'Zoom the Gantt timescale'],
  ['Drag the date header', 'Zoom the Gantt timescale'],
  ['Right-click', 'Activity menu'],
];
type CtxItem = { icon?: string; label: string; key?: string; disabled?: boolean; tick?: boolean; danger?: boolean; action?: () => void; sub?: CtxItem[] } | '-';
function ContextMenu(props: { x: number; y: number; items: CtxItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: props.x, y: props.y });
  const [openSub, setOpenSub] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({ x: Math.min(props.x, window.innerWidth - r.width - 4), y: Math.max(4, Math.min(props.y, window.innerHeight - r.height - 4)) });
  }, [props.x, props.y]);
  useEffect(() => {
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && props.onClose();
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && props.onClose();
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', esc);
    window.addEventListener('resize', props.onClose);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', esc);
      window.removeEventListener('resize', props.onClose);
    };
  }, [props]);
  const render = (items: CtxItem[], sub = false) =>
    items.map((it, i) =>
      it === '-' ? (
        <div key={i} className="sep" />
      ) : (
        <div
          key={i}
          className={'ci' + (it.disabled ? ' dis' : '') + (it.danger ? ' danger' : '') + (it.sub ? ' has-sub' : '')}
          onMouseEnter={() => !sub && setOpenSub(it.sub ? i : null)}
          onClick={() => {
            if (it.disabled || it.sub) return;
            props.onClose();
            it.action?.();
          }}
        >
          <span className="ic">{it.tick ? '✔' : it.icon ?? ''}</span>
          <span className="lb">{it.label}</span>
          <span className="ky">{it.key ?? (it.sub ? '▸' : '')}</span>
          {it.sub && openSub === i && !it.disabled && <div className="ctx sub">{render(it.sub, true)}</div>}
        </div>
      ),
    );
  return (
    <div ref={ref} className="ctx" style={{ left: pos.x, top: pos.y }} onContextMenu={(e) => e.preventDefault()}>
      {render(props.items)}
    </div>
  );
}

function RenumberDialog(props: { selected: string[]; inView: string[]; project: Project; onClose: () => void; onRun: (ids: string[], prefix: string, start: number, inc: number) => void }) {
  const d = props.project.defaults;
  const [scope, setScope] = useState<'selected' | 'view'>(props.selected.length > 1 ? 'selected' : 'view');
  const [prefix, setPrefix] = useState(d?.idPrefix ?? 'A');
  const [start, setStart] = useState(d?.idSuffix ?? 1000);
  const [inc, setInc] = useState(d?.idIncrement ?? 10);
  const ids = scope === 'selected' ? props.selected : props.inView;
  const width = String(start).length;
  const preview = ids.slice(0, 4).map((_, i) => `${prefix}${String(start + i * inc).padStart(width, '0')}`);
  return (
    <Modal
      title="Renumber Activity IDs"
      width={520}
      onClose={props.onClose}
      footer={
        <>
          <button className="btn" onClick={props.onClose}>Cancel</button>
          <button className="btn primary" disabled={!ids.length} onClick={() => props.onRun(ids, prefix, start, Math.max(1, inc))}>Renumber</button>
        </>
      }
    >
      <div className="radio">
        <label><input type="radio" checked={scope === 'selected'} disabled={!props.selected.length} onChange={() => setScope('selected')} /> Selected activities ({props.selected.length})</label>
        <label><input type="radio" checked={scope === 'view'} onChange={() => setScope('view')} /> All activities shown in the table ({props.inView.length})</label>
      </div>
      <div className="form" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
        <label><span>Prefix</span><input className="in" value={prefix} onChange={(e) => setPrefix(e.target.value)} /></label>
        <label><span>Start at (suffix)</span><input className="in" type="number" value={start} onChange={(e) => setStart(Math.max(0, Math.round(Number(e.target.value) || 0)))} /></label>
        <label><span>Increment</span><input className="in" type="number" min={1} value={inc} onChange={(e) => setInc(Math.max(1, Math.round(Number(e.target.value) || 1)))} /></label>
      </div>
      <p className="muted">Activities are numbered in table order: {preview.join(', ')}{ids.length > 4 ? ' …' : ''}. IDs already used by other activities are skipped. Undo with Ctrl+Z.</p>
    </Modal>
  );
}

function FontDialog(props: { fontSize: number; rowHeight: number; onClose: () => void; onApply: (font: number, row: number) => void }) {
  const [font, setFont] = useState(props.fontSize);
  const [row, setRow] = useState(props.rowHeight);
  return (
    <Modal
      title="Table Font and Row"
      width={420}
      onClose={props.onClose}
      footer={
        <>
          <button className="btn" onClick={() => (setFont(12), setRow(24))} style={{ marginRight: 'auto' }}>Default</button>
          <button className="btn" onClick={props.onClose}>Cancel</button>
          <button className="btn primary" onClick={() => props.onApply(font, row)}>Apply</button>
        </>
      }
    >
      <div className="form" style={{ gridTemplateColumns: '1fr 1fr' }}>
        <label>
          <span>Font size</span>
          <select className="in" value={font} onChange={(e) => setFont(Number(e.target.value))}>
            {[10, 11, 12, 13, 14, 15, 16].map((n) => <option key={n} value={n}>{n} px</option>)}
          </select>
        </label>
        <label>
          <span>Row height</span>
          <select className="in" value={row} onChange={(e) => setRow(Number(e.target.value))}>
            {[20, 22, 24, 26, 28, 32, 36, 40].map((n) => <option key={n} value={n}>{n} px</option>)}
          </select>
        </label>
      </div>
      <div className="grid" style={{ marginTop: 12, border: '1px solid var(--line)', fontSize: font }}>
        <div className="r" style={{ height: row }}><div style={{ width: 90 }}>A1000</div><div style={{ width: 220 }}>Sample activity name</div></div>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- in-cell editor
function CellEditor(props: { editor: Editor; init: string; typed: boolean; onCommit: (v: string, move: 'down' | 'right' | 'left' | 'none') => void; onCancel: () => void }) {
  const { editor } = props;
  const [v, setV] = useState(editor.kind === 'date' ? props.init.slice(0, 10) : props.init);
  const done = useRef(false);
  const commit = (move: 'down' | 'right' | 'left' | 'none', value = v) => {
    if (done.current) return;
    done.current = true;
    props.onCommit(value, move);
  };
  const cancel = () => {
    if (done.current) return;
    done.current = true;
    props.onCancel();
  };
  const onKey = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      commit('down');
    } else if (e.key === 'Tab') {
      e.preventDefault();
      commit(e.shiftKey ? 'left' : 'right');
    } else if (e.key === 'Escape') {
      e.preventDefault();
      cancel();
    }
  };
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  if (editor.kind === 'select')
    return (
      <select
        className="cell"
        autoFocus
        value={v}
        onChange={(e) => (setV(e.target.value), commit('none', e.target.value))}
        onBlur={cancel}
        onKeyDown={onKey}
        onClick={stop}
        onDoubleClick={stop}
      >
        {!editor.options?.some((o) => o.value === v) && <option value={v}>{v}</option>}
        {editor.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    );
  return (
    <input
      className={'cell' + (editor.kind === 'relations' ? ' wide' : '')}
      type={editor.kind === 'date' ? 'date' : 'text'}
      autoFocus
      value={v}
      placeholder={editor.kind === 'relations' ? 'A1000, A1010:SS+2d, A1020:FF-1d' : undefined}
      onChange={(e) => setV(e.target.value)}
      onFocus={(e) => {
        if (props.typed && editor.kind !== 'date') {
          const el = e.target;
          requestAnimationFrame(() => el.setSelectionRange(el.value.length, el.value.length));
        } else if (editor.kind !== 'date') e.target.select();
      }}
      onBlur={() => commit('none')}
      onKeyDown={onKey}
      onClick={stop}
      onDoubleClick={stop}
    />
  );
}
