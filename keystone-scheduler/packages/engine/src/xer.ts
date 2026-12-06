import type {
  ActivityCodeType,
  CostAccount,
  Expense,
  UdfDef,
  Activity,
  ActivityType,
  Assignment,
  Calendar,
  ConstraintType,
  PercentCompleteType,
  Project,
  RelType,
  Resource,
  ResourceType,
  WBSNode,
  WorkInterval,
} from './types';
import { DEFAULT_SCHEDULE_OPTIONS } from './types';

// ---------------- generic XER table reader/writer ----------------
export interface XerTable {
  name: string;
  fields: string[];
  rows: Record<string, string>[];
}

export function readXerTables(text: string): Map<string, XerTable> {
  const tables = new Map<string, XerTable>();
  let cur: XerTable | null = null;
  for (const raw of text.split(/\r?\n/)) {
    if (!raw) continue;
    const parts = raw.split('\t');
    const tag = parts[0];
    if (tag === '%T') {
      cur = { name: parts[1].trim(), fields: [], rows: [] };
      tables.set(cur.name, cur);
    } else if (tag === '%F' && cur) cur.fields = parts.slice(1).map((s) => s.trim());
    else if (tag === '%R' && cur) {
      const row: Record<string, string> = {};
      cur.fields.forEach((f, i) => (row[f] = parts[i + 1] ?? ''));
      cur.rows.push(row);
    }
  }
  return tables;
}

const xerDate = (s: string | undefined | null): string | null => {
  if (!s) return null;
  const m = s.trim().match(/^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}):(\d{2})/);
  if (m) return `${m[1]}T${m[2].padStart(2, '0')}:${m[3]}`;
  const d = s.trim().match(/^(\d{4}-\d{2}-\d{2})$/);
  return d ? `${d[1]}T00:00` : null;
};
const toXerDate = (s: string | null | undefined) => (s ? s.replace('T', ' ') : '');
const num = (s: string | undefined) => (s && s.trim() !== '' ? Number(s) : 0);

// ---------------- calendar data (clndr_data) ----------------
interface CNode {
  name: string;
  attrs: string;
  children: CNode[];
}
function parseCNode(s: string, i: { p: number }): CNode | null {
  const ws = () => {
    while (i.p < s.length && /\s/.test(s[i.p])) i.p++;
  };
  ws();
  if (s[i.p] !== '(') return null;
  i.p++;
  let head = '';
  while (i.p < s.length && s[i.p] !== '(') head += s[i.p++];
  i.p++; // (
  let attrs = '';
  while (i.p < s.length && s[i.p] !== ')') attrs += s[i.p++];
  i.p++; // )
  ws();
  const children: CNode[] = [];
  if (s[i.p] === '(') {
    i.p++;
    ws();
    while (s[i.p] === '(') {
      const c = parseCNode(s, i);
      if (!c) break;
      children.push(c);
      ws();
    }
    if (s[i.p] === ')') i.p++;
  }
  ws();
  if (s[i.p] === ')') i.p++;
  const name = head.includes('||') ? head.split('||')[1] : head;
  return { name: name.trim(), attrs, children };
}

function intervalsFromNodes(nodes: CNode[]): WorkInterval[] {
  const out: WorkInterval[] = [];
  for (const n of nodes) {
    const m = n.attrs.split('|');
    const si = m.indexOf('s');
    const fi = m.indexOf('f');
    if (si < 0 || fi < 0) continue;
    const t = (x: string) => {
      const [h, mm] = x.split(':').map(Number);
      return h * 60 + (mm || 0);
    };
    const start = t(m[si + 1]);
    let end = t(m[fi + 1]);
    if (end <= start) end = end === 0 ? 1440 : end + 1440;
    // P6 sometimes stores 08:00-16:59 style; round xx:59 up
    if (end % 60 === 59) end += 1;
    out.push({ start, end: Math.min(end, 1440) });
  }
  return out.sort((a, b) => a.start - b.start);
}

const EXCEL_EPOCH = Date.UTC(1899, 11, 30);
const serialToKey = (n: number) => new Date(EXCEL_EPOCH + n * 86400000).toISOString().slice(0, 10);
const keyToSerial = (k: string) => Math.round((Date.parse(k + 'T00:00:00Z') - EXCEL_EPOCH) / 86400000);

export function parseCalendarData(data: string, id: string, name: string, hoursPerDay: number): Calendar {
  const clean = data.replace(/[\x00-\x1f\x7f]/g, ' ');
  const week: WorkInterval[][] = [[], [], [], [], [], [], []];
  const exceptions: Record<string, WorkInterval[]> = {};
  const root = parseCNode(clean, { p: 0 });
  const find = (n: CNode | null, nm: string): CNode | null => {
    if (!n) return null;
    if (n.name === nm) return n;
    for (const c of n.children) {
      const f = find(c, nm);
      if (f) return f;
    }
    return null;
  };
  const dow = find(root, 'DaysOfWeek');
  if (dow) for (const d of dow.children) {
    const k = Number(d.name);
    if (k >= 1 && k <= 7) week[k - 1] = intervalsFromNodes(d.children);
  }
  const ex = find(root, 'Exceptions');
  if (ex)
    for (const e of ex.children) {
      const m = e.attrs.match(/d\|(\d+)/);
      if (m) exceptions[serialToKey(Number(m[1]))] = intervalsFromNodes(e.children);
    }
  return { id, name, hoursPerDay: hoursPerDay || 8, week, exceptions };
}

export function encodeCalendarData(c: Calendar): string {
  const t = (m: number) => `${String(Math.floor((m % 1440) / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const ivs = (xs: WorkInterval[]) => xs.map((x, i) => `(0||${i}(s|${t(x.start)}|f|${t(x.end)})())`).join('');
  const days = c.week.map((xs, i) => `(0||${i + 1}()(${ivs(xs)}))`).join('');
  const exs = Object.keys(c.exceptions)
    .sort()
    .map((k, i) => `(0||${i}(d|${keyToSerial(k)})(${ivs(c.exceptions[k])}))`)
    .join('');
  return `(0||CalendarData()((0||DaysOfWeek()(${days}))(0||VIEW(ShowTotal|Y)())(0||Exceptions()(${exs}))))`;
}

// ---------------- enum maps ----------------
const TT: Record<string, ActivityType> = {
  TT_Task: 'TaskDependent',
  TT_Rsrc: 'ResourceDependent',
  TT_Mile: 'StartMilestone',
  TT_FinMile: 'FinishMilestone',
  TT_LOE: 'LevelOfEffort',
  TT_WBS: 'WBSSummary',
};
const CS: Record<string, ConstraintType> = {
  CS_MSO: 'StartOn',
  CS_MSOA: 'StartOnOrAfter',
  CS_MSOB: 'StartOnOrBefore',
  CS_MEO: 'FinishOn',
  CS_MEOA: 'FinishOnOrAfter',
  CS_MEOB: 'FinishOnOrBefore',
  CS_MANDSTART: 'MandatoryStart',
  CS_MANDFIN: 'MandatoryFinish',
  CS_ALAP: 'AsLateAsPossible',
};
const CP: Record<string, PercentCompleteType> = { CP_Drtn: 'Duration', CP_Phys: 'Physical', CP_Units: 'Units' };
const RT: Record<string, ResourceType> = { RT_Labor: 'Labor', RT_Equip: 'Nonlabor', RT_Mat: 'Material' };
const UDF_T: Record<string, UdfDef['dataType']> = {
  FT_TEXT: 'Text',
  FT_INT: 'Number',
  FT_FLOAT_2_DECIMALS: 'Number',
  FT_MONEY: 'Cost',
  FT_START_DATE: 'Date',
  FT_END_DATE: 'Date',
  FT_STATICTYPE: 'Indicator',
};
const inv = <T extends string>(o: Record<string, T>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [v, k])) as Record<T, string>;

export interface XerImport {
  projects: Project[];
  calendars: Calendar[];
  resources: Resource[];
  warnings: string[];
}

export function importXer(text: string): XerImport {
  const t = readXerTables(text);
  const rows = (n: string) => t.get(n)?.rows ?? [];
  const warnings: string[] = [];
  const calendars: Calendar[] = rows('CALENDAR').map((r) =>
    parseCalendarData(r.clndr_data || '', `xer-cal-${r.clndr_id}`, r.clndr_name || `Calendar ${r.clndr_id}`, num(r.day_hr_cnt) || 8),
  );
  const rates = new Map<string, { price: number; max: number }>();
  for (const r of rows('RSRCRATE'))
    if (!rates.has(r.rsrc_id)) rates.set(r.rsrc_id, { price: num(r.cost_per_qty), max: num(r.max_qty_per_hr) });
  const resources: Resource[] = rows('RSRC').map((r) => ({
    id: `xer-rsrc-${r.rsrc_id}`,
    code: r.rsrc_short_name || r.rsrc_id,
    name: r.rsrc_name || r.rsrc_short_name,
    type: RT[r.rsrc_type] || 'Labor',
    unitOfMeasure: r.rsrc_type === 'RT_Mat' ? 'unit' : 'h',
    pricePerUnit: rates.get(r.rsrc_id)?.price ?? 0,
    maxUnitsPerHour: rates.get(r.rsrc_id)?.max || 1,
    calendarId: r.clndr_id ? `xer-cal-${r.clndr_id}` : null,
  }));
  const defaultCal = rows('CALENDAR').find((r) => r.default_flag === 'Y');

  const projects: Project[] = rows('PROJECT')
    .filter((r) => r.export_flag !== 'N')
    .map((pr) => {
      const pid = pr.proj_id;
      const wbsRows = rows('PROJWBS').filter((w) => w.proj_id === pid);
      const root = wbsRows.find((w) => w.proj_node_flag === 'Y');
      const wbs: WBSNode[] = wbsRows
        .filter((w) => w.proj_node_flag !== 'Y')
        .map((w) => ({
          id: `xer-wbs-${w.wbs_id}`,
          parentId: !root || w.parent_wbs_id === root.wbs_id ? null : `xer-wbs-${w.parent_wbs_id}`,
          code: w.wbs_short_name,
          name: w.wbs_name,
          seq: num(w.seq_num),
        }));
      const wbsIds = new Set(wbs.map((w) => w.id));
      const fallbackCal = pr.clndr_id ? `xer-cal-${pr.clndr_id}` : defaultCal ? `xer-cal-${defaultCal.clndr_id}` : calendars[0]?.id;
      const activities: Activity[] = rows('TASK')
        .filter((r) => r.proj_id === pid)
        .map((r) => {
          const wid = `xer-wbs-${r.wbs_id}`;
          const a: Activity = {
            id: `xer-task-${r.task_id}`,
            code: r.task_code,
            name: r.task_name,
            wbsId: wbsIds.has(wid) ? wid : null,
            calendarId: r.clndr_id ? `xer-cal-${r.clndr_id}` : fallbackCal,
            type: TT[r.task_type] || 'TaskDependent',
            percentCompleteType: CP[r.complete_pct_type] || 'Duration',
            originalDuration: num(r.target_drtn_hr_cnt),
            remainingDuration: num(r.remain_drtn_hr_cnt),
            status: r.status_code === 'TK_Complete' ? 'Completed' : r.status_code === 'TK_Active' ? 'InProgress' : 'NotStarted',
            actualStart: xerDate(r.act_start_date),
            actualFinish: r.status_code === 'TK_Complete' ? xerDate(r.act_end_date) : null,
            physicalPercent: num(r.phys_complete_pct),
            constraint: CS[r.cstr_type] || 'None',
            constraintDate: xerDate(r.cstr_date),
            secondaryConstraint: CS[r.cstr_type2] || 'None',
            secondaryConstraintDate: xerDate(r.cstr_date2),
            earlyStart: xerDate(r.early_start_date),
            earlyFinish: xerDate(r.early_end_date),
            lateStart: xerDate(r.late_start_date),
            lateFinish: xerDate(r.late_end_date),
            totalFloat: r.total_float_hr_cnt ? num(r.total_float_hr_cnt) : null,
            freeFloat: r.free_float_hr_cnt ? num(r.free_float_hr_cnt) : null,
          };
          a.start = a.actualStart || a.earlyStart || xerDate(r.target_start_date);
          a.finish = a.actualFinish || a.earlyFinish || xerDate(r.target_end_date);
          return a;
        });
      const taskIds = new Set(activities.map((a) => a.id));
      const relationships = rows('TASKPRED')
        .filter((r) => taskIds.has(`xer-task-${r.task_id}`))
        .filter((r) => {
          const ok = taskIds.has(`xer-task-${r.pred_task_id}`);
          if (!ok) warnings.push(`Relationship to external activity ${r.pred_task_id} skipped (project ${pr.proj_short_name}).`);
          return ok;
        })
        .map((r) => ({
          id: `xer-pred-${r.task_pred_id}`,
          predId: `xer-task-${r.pred_task_id}`,
          succId: `xer-task-${r.task_id}`,
          type: (r.pred_type || 'PR_FS').replace('PR_', '') as RelType,
          lag: num(r.lag_hr_cnt),
        }));
      const assignments: Assignment[] = rows('TASKRSRC')
        .filter((r) => taskIds.has(`xer-task-${r.task_id}`) && r.rsrc_id)
        .map((r) => {
          const tq = num(r.target_qty);
          const price = num(r.cost_per_qty) || (tq ? num(r.target_cost) / tq : rates.get(r.rsrc_id)?.price ?? 0);
          return {
            id: `xer-tr-${r.taskrsrc_id}`,
            activityId: `xer-task-${r.task_id}`,
            resourceId: `xer-rsrc-${r.rsrc_id}`,
            budgetedUnits: tq,
            actualUnits: num(r.act_reg_qty) + num(r.act_ot_qty),
            remainingUnits: num(r.remain_qty),
            pricePerUnit: price,
          };
        });
      const dd = xerDate(pr.last_recalc_date) || xerDate(pr.plan_start_date)!;
      const actById = new Map(activities.map((a) => [a.id, a]));
      const tid = (x: string) => `xer-task-${x}`;

      // ---- activity codes (project and global code types used by this project) ----
      const taskActv = rows('TASKACTV').filter((r) => actById.has(tid(r.task_id)));
      const usedTypes = new Set(taskActv.map((r) => r.actv_code_type_id));
      const codeTypes: ActivityCodeType[] = rows('ACTVTYPE')
        .filter((t) => t.proj_id === pid || usedTypes.has(t.actv_code_type_id))
        .map((t) => ({
          id: `xer-actvtype-${t.actv_code_type_id}`,
          name: t.actv_code_type,
          values: rows('ACTVCODE')
            .filter((v) => v.actv_code_type_id === t.actv_code_type_id)
            .sort((a, b) => num(a.seq_num) - num(b.seq_num))
            .map((v) => ({
              id: `xer-actvcode-${v.actv_code_id}`,
              code: v.short_name,
              description: v.actv_code_name,
              parentId: v.parent_actv_code_id ? `xer-actvcode-${v.parent_actv_code_id}` : null,
              color: v.color ? `#${Number(v.color).toString(16).padStart(6, '0')}` : undefined,
            })),
        }));
      for (const r of taskActv) {
        const a = actById.get(tid(r.task_id))!;
        a.codes = { ...(a.codes || {}), [`xer-actvtype-${r.actv_code_type_id}`]: `xer-actvcode-${r.actv_code_id}` };
      }

      // ---- user defined fields on activities ----
      const udfVals = rows('UDFVALUE').filter((r) => actById.has(tid(r.fk_id)));
      const udfUsed = new Set(udfVals.map((r) => r.udf_type_id));
      const udfs: UdfDef[] = rows('UDFTYPE')
        .filter((u) => u.table_name === 'TASK' && udfUsed.has(u.udf_type_id))
        .map((u) => ({ id: `xer-udf-${u.udf_type_id}`, name: u.udf_type_label || u.udf_type_name, dataType: UDF_T[u.logical_data_type] || 'Text' }));
      const udfType = new Map(udfs.map((u) => [u.id, u.dataType]));
      for (const r of udfVals) {
        const a = actById.get(tid(r.fk_id))!;
        const id = `xer-udf-${r.udf_type_id}`;
        const t = udfType.get(id);
        if (!t) continue;
        const v = t === 'Number' || t === 'Cost' ? num(r.udf_number) : t === 'Date' ? xerDate(r.udf_date) : r.udf_text || r.udf_code_id || '';
        a.udf = { ...(a.udf || {}), [id]: v };
      }

      // ---- steps ----
      for (const r of rows('TASKPROC').filter((x) => actById.has(tid(x.task_id))).sort((x, y) => num(x.seq_num) - num(y.seq_num))) {
        const a = actById.get(tid(r.task_id))!;
        a.steps = [
          ...(a.steps || []),
          { id: `xer-step-${r.proc_id}`, name: r.proc_name, weight: num(r.proc_wt) || 1, percentComplete: r.complete_flag === 'Y' ? 100 : num(r.complete_pct) },
        ];
      }

      // ---- expenses & cost accounts ----
      const expenses: Expense[] = rows('PROJCOST')
        .filter((r) => actById.has(tid(r.task_id)))
        .map((r) => ({
          id: `xer-cost-${r.cost_item_id}`,
          activityId: tid(r.task_id),
          name: r.cost_name,
          costAccountId: r.acct_id ? `xer-acct-${r.acct_id}` : null,
          budgetCost: num(r.target_cost),
          actualCost: num(r.act_cost),
          remainingCost: num(r.remain_cost),
        }));
      const costAccounts: CostAccount[] = rows('ACCOUNT').map((r) => ({
        id: `xer-acct-${r.acct_id}`,
        code: r.acct_short_name,
        name: r.acct_name,
        parentId: r.parent_acct_id ? `xer-acct-${r.parent_acct_id}` : null,
      }));
      return {
        id: `xer-proj-${pid}`,
        code: pr.proj_short_name,
        name: root?.wbs_name || pr.proj_short_name,
        plannedStart: xerDate(pr.plan_start_date) || dd,
        mustFinishBy: xerDate(pr.plan_end_date),
        dataDate: dd,
        defaultCalendarId: fallbackCal,
        wbs,
        activities,
        relationships,
        assignments,
        scheduleOptions: { ...DEFAULT_SCHEDULE_OPTIONS },
        baselineId: null,
        scheduledFinish: xerDate(pr.scd_end_date),
        codeTypes,
        udfs,
        expenses,
        costAccounts,
      } satisfies Project;
    });
  return { projects, calendars, resources, warnings };
}

// ---------------- export ----------------
export function exportXer(p: Project, calendars: Calendar[], resources: Resource[]): string {
  const lines: string[] = [];
  const today = new Date().toISOString().slice(0, 10);
  lines.push(['ERMHDR', '19.12', today, 'Project', 'admin', 'Keystone', 'dbxDatabaseNoName', 'Project Management', 'USD'].join('\t'));
  const idx = <T extends { id: string }>(xs: T[], start: number) => new Map(xs.map((x, i) => [x.id, String(start + i)]));
  const usedCals = calendars.filter((c) => c.id === p.defaultCalendarId || p.activities.some((a) => a.calendarId === c.id));
  const calId = idx(usedCals, 1000);
  const wbsId = idx(p.wbs, 2001);
  const taskId = idx(p.activities, 10001);
  const usedRes = resources.filter((r) => p.assignments.some((x) => x.resourceId === r.id));
  const rsrcId = idx(usedRes, 3001);
  const PROJ = '100';
  const ROOTWBS = '2000';
  const table = (name: string, fields: string[], rows: Record<string, string | number | null | undefined>[]) => {
    lines.push(`%T\t${name}`);
    lines.push(['%F', ...fields].join('\t'));
    for (const r of rows) lines.push(['%R', ...fields.map((f) => String(r[f] ?? '').replace(/[\t\r\n]/g, ' '))].join('\t'));
  };
  const hpd = (id: string) => usedCals.find((c) => c.id === id)?.hoursPerDay ?? 8;

  table('CALENDAR', ['clndr_id', 'default_flag', 'clndr_name', 'proj_id', 'base_clndr_id', 'last_chng_date', 'clndr_type', 'day_hr_cnt', 'week_hr_cnt', 'month_hr_cnt', 'year_hr_cnt', 'rsrc_private', 'clndr_data'],
    usedCals.map((c) => {
      const wk = c.week.reduce((s, d) => s + d.reduce((x, v) => x + (v.end - v.start), 0), 0) / 60;
      return { clndr_id: calId.get(c.id), default_flag: c.id === p.defaultCalendarId ? 'Y' : 'N', clndr_name: c.name, proj_id: '', base_clndr_id: '', last_chng_date: today + ' 00:00', clndr_type: 'CA_Base', day_hr_cnt: c.hoursPerDay, week_hr_cnt: wk, month_hr_cnt: Math.round(wk * 4.33), year_hr_cnt: Math.round(wk * 52), rsrc_private: 'N', clndr_data: encodeCalendarData(c) };
    }));
  table('PROJECT', ['proj_id', 'proj_short_name', 'clndr_id', 'plan_start_date', 'plan_end_date', 'scd_end_date', 'last_recalc_date', 'export_flag', 'def_duration_type', 'def_complete_pct_type', 'task_code_base', 'task_code_step'],
    [{ proj_id: PROJ, proj_short_name: p.code, clndr_id: calId.get(p.defaultCalendarId), plan_start_date: toXerDate(p.plannedStart), plan_end_date: toXerDate(p.mustFinishBy), scd_end_date: toXerDate(p.scheduledFinish), last_recalc_date: toXerDate(p.dataDate), export_flag: 'Y', def_duration_type: 'DT_FixedDUR2', def_complete_pct_type: 'CP_Drtn', task_code_base: 1000, task_code_step: 10 }]);
  table('PROJWBS', ['wbs_id', 'proj_id', 'obs_id', 'seq_num', 'proj_node_flag', 'status_code', 'wbs_short_name', 'wbs_name', 'parent_wbs_id'], [
    { wbs_id: ROOTWBS, proj_id: PROJ, obs_id: '', seq_num: 0, proj_node_flag: 'Y', status_code: 'WS_Open', wbs_short_name: p.code, wbs_name: p.name, parent_wbs_id: '' },
    ...p.wbs.map((w) => ({ wbs_id: wbsId.get(w.id), proj_id: PROJ, obs_id: '', seq_num: w.seq, proj_node_flag: 'N', status_code: 'WS_Open', wbs_short_name: w.code, wbs_name: w.name, parent_wbs_id: w.parentId ? wbsId.get(w.parentId) : ROOTWBS })),
  ]);
  table('RSRC', ['rsrc_id', 'clndr_id', 'rsrc_short_name', 'rsrc_name', 'rsrc_type', 'active_flag'],
    usedRes.map((r) => ({ rsrc_id: rsrcId.get(r.id), clndr_id: calId.get(r.calendarId || p.defaultCalendarId) ?? calId.get(p.defaultCalendarId), rsrc_short_name: r.code, rsrc_name: r.name, rsrc_type: inv(RT)[r.type], active_flag: 'Y' })));
  table('RSRCRATE', ['rsrc_rate_id', 'rsrc_id', 'max_qty_per_hr', 'cost_per_qty', 'start_date'],
    usedRes.map((r, i) => ({ rsrc_rate_id: 4001 + i, rsrc_id: rsrcId.get(r.id), max_qty_per_hr: r.maxUnitsPerHour, cost_per_qty: r.pricePerUnit, start_date: '1900-01-01 00:00' })));
  const csInv = inv(CS);
  table('TASK', ['task_id', 'proj_id', 'wbs_id', 'clndr_id', 'phys_complete_pct', 'complete_pct_type', 'task_type', 'duration_type', 'status_code', 'task_code', 'task_name', 'total_float_hr_cnt', 'free_float_hr_cnt', 'remain_drtn_hr_cnt', 'target_drtn_hr_cnt', 'cstr_date', 'act_start_date', 'act_end_date', 'late_start_date', 'late_end_date', 'early_start_date', 'early_end_date', 'restart_date', 'reend_date', 'target_start_date', 'target_end_date', 'cstr_type', 'cstr_date2', 'cstr_type2', 'driving_path_flag'],
    p.activities.map((a) => ({
      task_id: taskId.get(a.id), proj_id: PROJ, wbs_id: a.wbsId ? wbsId.get(a.wbsId) : ROOTWBS, clndr_id: calId.get(a.calendarId) ?? calId.get(p.defaultCalendarId),
      phys_complete_pct: a.physicalPercent || 0, complete_pct_type: inv(CP)[a.percentCompleteType], task_type: inv(TT)[a.type], duration_type: 'DT_FixedDUR2',
      status_code: a.status === 'Completed' ? 'TK_Complete' : a.status === 'InProgress' ? 'TK_Active' : 'TK_NotStart', task_code: a.code, task_name: a.name,
      total_float_hr_cnt: a.totalFloat ?? '', free_float_hr_cnt: a.freeFloat ?? '', remain_drtn_hr_cnt: a.remainingDuration, target_drtn_hr_cnt: a.originalDuration,
      cstr_date: toXerDate(a.constraintDate), act_start_date: toXerDate(a.actualStart), act_end_date: toXerDate(a.actualFinish),
      late_start_date: toXerDate(a.lateStart), late_end_date: toXerDate(a.lateFinish), early_start_date: toXerDate(a.earlyStart), early_end_date: toXerDate(a.earlyFinish),
      restart_date: toXerDate(a.earlyStart), reend_date: toXerDate(a.earlyFinish), target_start_date: toXerDate(a.start), target_end_date: toXerDate(a.finish),
      cstr_type: a.constraint !== 'None' ? csInv[a.constraint] : '', cstr_date2: toXerDate(a.secondaryConstraintDate),
      cstr_type2: a.secondaryConstraint && a.secondaryConstraint !== 'None' ? csInv[a.secondaryConstraint] : '', driving_path_flag: a.longestPath ? 'Y' : 'N',
    })));
  table('TASKPRED', ['task_pred_id', 'task_id', 'pred_task_id', 'proj_id', 'pred_proj_id', 'pred_type', 'lag_hr_cnt'],
    p.relationships.map((r, i) => ({ task_pred_id: 50001 + i, task_id: taskId.get(r.succId), pred_task_id: taskId.get(r.predId), proj_id: PROJ, pred_proj_id: PROJ, pred_type: 'PR_' + r.type, lag_hr_cnt: r.lag })));
  table('TASKRSRC', ['taskrsrc_id', 'task_id', 'proj_id', 'rsrc_id', 'remain_qty', 'target_qty', 'act_reg_qty', 'cost_per_qty', 'target_cost', 'act_reg_cost', 'remain_cost', 'rsrc_type'],
    p.assignments.map((x, i) => ({ taskrsrc_id: 60001 + i, task_id: taskId.get(x.activityId), proj_id: PROJ, rsrc_id: rsrcId.get(x.resourceId), remain_qty: x.remainingUnits, target_qty: x.budgetedUnits, act_reg_qty: x.actualUnits, cost_per_qty: x.pricePerUnit, target_cost: x.budgetedUnits * x.pricePerUnit, act_reg_cost: x.actualUnits * x.pricePerUnit, remain_cost: x.remainingUnits * x.pricePerUnit, rsrc_type: inv(RT)[usedRes.find((r) => r.id === x.resourceId)?.type ?? 'Labor'] })));

  // ---- activity codes ----
  const codeTypes = p.codeTypes || [];
  const typeId = idx(codeTypes, 7001);
  const allValues = codeTypes.flatMap((t) => t.values.map((v, i) => ({ t, v, i })));
  const valId = new Map(allValues.map((x, i) => [x.v.id, String(8001 + i)]));
  if (codeTypes.length) {
    table('ACTVTYPE', ['actv_code_type_id', 'actv_short_len', 'seq_num', 'actv_code_type', 'proj_id', 'actv_code_type_scope'],
      codeTypes.map((t, i) => ({ actv_code_type_id: typeId.get(t.id), actv_short_len: 20, seq_num: i * 10, actv_code_type: t.name, proj_id: PROJ, actv_code_type_scope: 'AS_Project' })));
    table('ACTVCODE', ['actv_code_id', 'parent_actv_code_id', 'actv_code_type_id', 'actv_code_name', 'short_name', 'seq_num', 'color'],
      allValues.map(({ t, v, i }) => ({ actv_code_id: valId.get(v.id), parent_actv_code_id: v.parentId ? valId.get(v.parentId) : '', actv_code_type_id: typeId.get(t.id), actv_code_name: v.description, short_name: v.code, seq_num: i * 10, color: v.color ? parseInt(v.color.slice(1), 16) : '' })));
    const ta: Record<string, string | undefined>[] = [];
    for (const a of p.activities) for (const [t, v] of Object.entries(a.codes || {})) if (typeId.has(t) && valId.has(v)) ta.push({ task_id: taskId.get(a.id), actv_code_type_id: typeId.get(t), actv_code_id: valId.get(v), proj_id: PROJ });
    table('TASKACTV', ['task_id', 'actv_code_type_id', 'actv_code_id', 'proj_id'], ta);
  }
  // ---- UDFs (formula UDFs are calculated, not exported) ----
  const udfs = (p.udfs || []).filter((u) => u.dataType !== 'Formula');
  if (udfs.length) {
    const uId = idx(udfs, 9001);
    table('UDFTYPE', ['udf_type_id', 'table_name', 'udf_type_name', 'udf_type_label', 'logical_data_type'],
      udfs.map((u) => ({ udf_type_id: uId.get(u.id), table_name: 'TASK', udf_type_name: 'user_field_' + uId.get(u.id), udf_type_label: u.name, logical_data_type: inv(UDF_T)[u.dataType] })));
    const uv: Record<string, string | number | undefined>[] = [];
    for (const a of p.activities)
      for (const u of udfs) {
        const v = a.udf?.[u.id];
        if (v == null || v === '') continue;
        uv.push({ udf_type_id: uId.get(u.id), fk_id: taskId.get(a.id), proj_id: PROJ, udf_date: u.dataType === 'Date' ? toXerDate(String(v)) : '', udf_number: u.dataType === 'Number' || u.dataType === 'Cost' ? Number(v) : '', udf_text: u.dataType === 'Text' || u.dataType === 'Indicator' ? String(v) : '' });
      }
    table('UDFVALUE', ['udf_type_id', 'fk_id', 'proj_id', 'udf_date', 'udf_number', 'udf_text'], uv);
  }
  // ---- steps ----
  const steps = p.activities.flatMap((a) => (a.steps || []).map((st, i) => ({ a, st, i })));
  if (steps.length)
    table('TASKPROC', ['proc_id', 'task_id', 'proj_id', 'seq_num', 'proc_name', 'complete_flag', 'proc_wt', 'complete_pct'],
      steps.map(({ a, st, i }, k) => ({ proc_id: 70001 + k, task_id: taskId.get(a.id), proj_id: PROJ, seq_num: i * 10, proc_name: st.name, complete_flag: st.percentComplete >= 100 ? 'Y' : 'N', proc_wt: st.weight, complete_pct: st.percentComplete })));
  // ---- cost accounts & expenses ----
  const accts = p.costAccounts || [];
  const aId = idx(accts, 5001);
  if (accts.length)
    table('ACCOUNT', ['acct_id', 'parent_acct_id', 'acct_seq_num', 'acct_name', 'acct_short_name'],
      accts.map((x, i) => ({ acct_id: aId.get(x.id), parent_acct_id: x.parentId ? aId.get(x.parentId) : '', acct_seq_num: i * 10, acct_name: x.name, acct_short_name: x.code })));
  const ex = (p.expenses || []).filter((x) => taskId.has(x.activityId));
  if (ex.length)
    table('PROJCOST', ['cost_item_id', 'acct_id', 'proj_id', 'task_id', 'cost_name', 'target_cost', 'act_cost', 'remain_cost', 'cost_load_type'],
      ex.map((x, i) => ({ cost_item_id: 80001 + i, acct_id: x.costAccountId ? aId.get(x.costAccountId) : '', proj_id: PROJ, task_id: taskId.get(x.activityId), cost_name: x.name, target_cost: x.budgetCost, act_cost: x.actualCost, remain_cost: x.remainingCost, cost_load_type: 'CL_Uniform' })));
  lines.push('%E');
  return lines.join('\r\n') + '\r\n';
}
