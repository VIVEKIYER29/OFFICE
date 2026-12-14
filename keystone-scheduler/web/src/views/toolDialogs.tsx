/** P6 Tools / Edit / View menu dialogs */
import { Fragment, useMemo, useState } from 'react';
import {
  activityCosts,
  applyActuals,
  FILTER_OPS,
  fieldValue,
  getEditor,
  globalChange,
  percentComplete,
  projectChecker,
  recalcAssignmentCosts,
  replaceInActivities,
  topDownEstimate,
  type Calendar,
  type FieldCtx,
  type FilterRule,
  type GlobalChangeOp,
  type GlobalChangeResult,
  type GlobalChangeRule,
  type Project,
  type Resource,
  type Role,
  type StoredImage,
  type TopDownOptions,
  type Issue,
  type Risk,
} from '@keystone/engine';
import { Modal, type Notify } from '../App';
import { DEFAULT_PREFS, fmtDate, fmtField, money, PREFS, round, setPrefs, type UserPrefs } from '../util';
import { DETAIL_TABS } from './Details';
import { getDict } from './p6common';

const fieldOpts = (ctx: FieldCtx) =>
  [...ctx.fields.values()].sort((a, b) => a.group.localeCompare(b.group) || a.label.localeCompare(b.label));
const editableFields = (ctx: FieldCtx, p: Project, cals: Calendar[]) => fieldOpts(ctx).filter((f) => getEditor(f.key, p, cals));

// ============================================================================ Global Change
const OPS: { v: GlobalChangeOp; l: string; num?: boolean; text?: boolean }[] = [
  { v: 'set', l: '= (set to)' },
  { v: 'add', l: '+ (add)', num: true },
  { v: 'subtract', l: '− (subtract)', num: true },
  { v: 'multiply', l: '× (multiply by)', num: true },
  { v: 'divide', l: '÷ (divide by)', num: true },
  { v: 'append', l: 'append text', text: true },
  { v: 'prepend', l: 'prefix text', text: true },
  { v: 'replace', l: 'replace text', text: true },
];
export function GlobalChangeDialog(props: {
  project: Project;
  calendars: Calendar[];
  ctx: FieldCtx;
  resources: Resource[];
  selectedIds: string[];
  onApply: (p: Project, msg: string) => void;
  onClose: () => void;
}) {
  const saved = (() => {
    try {
      return JSON.parse(localStorage.getItem('ks.globalChange') || 'null') as { where: FilterRule[]; match: 'all' | 'any'; then: GlobalChangeRule[] } | null;
    } catch {
      return null;
    }
  })();
  const [where, setWhere] = useState<FilterRule[]>(saved?.where ?? [{ field: 'status', op: 'eq', value: 'Not Started' }]);
  const [match, setMatch] = useState<'all' | 'any'>(saved?.match ?? 'all');
  const [then, setThen] = useState<GlobalChangeRule[]>(saved?.then ?? [{ field: 'od', op: 'multiply', value: '1.1' }]);
  const [onlySel, setOnlySel] = useState(false);
  const [res, setRes] = useState<GlobalChangeResult | null>(null);
  const all = fieldOpts(props.ctx);
  const editable = editableFields(props.ctx, props.project, props.calendars);
  const label = (k: string) => props.ctx.fields.get(k)?.label ?? k;
  const run = () => {
    localStorage.setItem('ks.globalChange', JSON.stringify({ where, match, then }));
    setRes(globalChange(props.project, props.calendars, { rules: where, match }, then, { resources: props.resources, onlyIds: onlySel ? props.selectedIds : undefined }));
  };
  const valueInput = (r: GlobalChangeRule, upd: (x: Partial<GlobalChangeRule>) => void) => {
    const ed = getEditor(r.field, props.project, props.calendars);
    if (r.op === 'set' && ed?.kind === 'select')
      return (
        <select className="in" value={r.value} onChange={(e) => upd({ value: e.target.value })}>
          {ed.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      );
    return <input className="in" value={r.value} onChange={(e) => upd({ value: e.target.value })} placeholder={ed?.kind === 'days' ? 'days, or [Field Name]' : ed?.kind === 'date' ? 'YYYY-MM-DD or [Field Name]' : 'value or [Field Name]'} />;
  };
  return (
    <Modal
      title="Global Change"
      width={960}
      onClose={props.onClose}
      footer={
        <>
          <button className="btn" onClick={props.onClose}>Cancel</button>
          <button className="btn" onClick={run} disabled={!then.length}>Preview changes</button>
          <button
            className="btn primary"
            disabled={!res || !res.changes.length}
            onClick={() => res && (props.onApply(res.project, `Global Change: ${res.changes.length} change(s) on ${new Set(res.changes.map((c) => c.activityId)).size} activities.`), props.onClose())}
          >
            Commit changes
          </button>
        </>
      }
    >
      <h4 style={{ margin: '0 0 6px' }}>
        IF{' '}
        <select className="in" value={match} onChange={(e) => setMatch(e.target.value as 'all' | 'any')}>
          <option value="all">all of these are true</option>
          <option value="any">any of these is true</option>
        </select>
        <label style={{ marginLeft: 16, fontWeight: 400 }}>
          <input type="checkbox" checked={onlySel} disabled={!props.selectedIds.length} onChange={(e) => setOnlySel(e.target.checked)} /> only the {props.selectedIds.length} selected activities
        </label>
      </h4>
      <table className="dt le">
        <tbody>
          {where.map((w, i) => {
            const upd = (x: Partial<FilterRule>) => setWhere(where.map((y, j) => (j === i ? { ...y, ...x } : y)));
            return (
              <tr key={i}>
                <td style={{ width: 280 }}>
                  <select className="in" value={w.field} onChange={(e) => upd({ field: e.target.value })}>
                    {all.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
                  </select>
                </td>
                <td style={{ width: 200 }}>
                  <select className="in" value={w.op} onChange={(e) => upd({ op: e.target.value as FilterRule['op'] })}>
                    {FILTER_OPS.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
                  </select>
                </td>
                <td>{FILTER_OPS.find((o) => o.v === w.op)?.needsValue !== false && <input className="in" value={w.value ?? ''} onChange={(e) => upd({ value: e.target.value })} />}</td>
                <td style={{ width: 40 }}><button className="btn danger" onClick={() => setWhere(where.filter((_, j) => j !== i))}>✕</button></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <button className="btn" onClick={() => setWhere([...where, { field: 'status', op: 'eq', value: '' }])}>+ Add condition</button>
      <span className="muted" style={{ marginLeft: 8 }}>{where.length ? '' : 'No condition: applies to every activity.'}</span>
      <h4 style={{ margin: '14px 0 6px' }}>THEN</h4>
      <table className="dt le">
        <tbody>
          {then.map((t, i) => {
            const upd = (x: Partial<GlobalChangeRule>) => setThen(then.map((y, j) => (j === i ? { ...y, ...x } : y)));
            return (
              <tr key={i}>
                <td style={{ width: 280 }}>
                  <select className="in" value={t.field} onChange={(e) => upd({ field: e.target.value })}>
                    {editable.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
                  </select>
                </td>
                <td style={{ width: 170 }}>
                  <select className="in" value={t.op} onChange={(e) => upd({ op: e.target.value as GlobalChangeOp })}>
                    {OPS.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
                  </select>
                </td>
                {t.op === 'replace' && <td style={{ width: 150 }}><input className="in" placeholder="find" value={t.find ?? ''} onChange={(e) => upd({ find: e.target.value })} /></td>}
                <td colSpan={t.op === 'replace' ? 1 : 2}>{valueInput(t, upd)}</td>
                <td style={{ width: 40 }}><button className="btn danger" onClick={() => setThen(then.filter((_, j) => j !== i))}>✕</button></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <button className="btn" onClick={() => setThen([...then, { field: 'name', op: 'set', value: '' }])}>+ Add change</button>
      <span className="muted" style={{ marginLeft: 8 }}>Durations in days. Use [Field Name] to copy another field, e.g. Notes = [Activity Name].</span>
      {res && (
        <div style={{ marginTop: 12 }}>
          <b>{res.matched}</b> activities match · <b>{res.changes.length}</b> changes{res.errors.length ? <span className="neg"> · {res.errors.length} not possible</span> : null}
          <div style={{ maxHeight: 220, overflow: 'auto', marginTop: 6, border: '1px solid var(--line)' }}>
            <table className="dt">
              <thead><tr><th>Activity ID</th><th>Field</th><th>Old value</th><th>New value</th></tr></thead>
              <tbody>
                {res.changes.slice(0, 500).map((c, i) => (
                  <tr key={i}><td>{c.code}</td><td>{label(c.field)}</td><td>{c.from}</td><td><b>{c.to}</b></td></tr>
                ))}
                {res.errors.slice(0, 100).map((e, i) => (
                  <tr key={'e' + i} className="neg"><td>{e.code}</td><td colSpan={3}>{e.message}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Modal>
  );
}

// ============================================================================ Apply Actuals / Recalculate Costs / Top Down
export function ApplyActualsDialog(props: { project: Project; calendars: Calendar[]; onApply: (p: Project, msg: string) => void; onClose: () => void }) {
  const [dd, setDd] = useState('');
  return (
    <Modal
      title="Apply Actuals"
      width={560}
      onClose={props.onClose}
      footer={
        <>
          <button className="btn" onClick={props.onClose}>Cancel</button>
          <button
            className="btn primary"
            onClick={() => {
              const r = applyActuals(props.project, props.calendars, dd ? `${dd}T${props.project.dataDate.slice(11) || '08:00'}` : null);
              props.onApply(r.project, `Apply Actuals: actual units and costs updated on ${r.updated.length} activities${dd ? `, data date moved to ${fmtDate(dd)}` : ''}.`);
              props.onClose();
            }}
          >
            Apply
          </button>
        </>
      }
    >
      <p>Makes every started activity's <b>actual units</b> and <b>actual expense costs</b> match its % complete (Actual = At Completion × %).</p>
      <div className="form">
        <label><span>Current data date</span><div className="ro">{fmtDate(props.project.dataDate, true)}</div></label>
        <label>
          <span>New data date (optional)</span>
          <input className="in" type="date" min={props.project.dataDate.slice(0, 10)} value={dd} onChange={(e) => setDd(e.target.value)} />
        </label>
      </div>
      <p className="muted">With a new data date, work planned before it is first statused as scheduled (as Update Progress does). The project is rescheduled afterwards.</p>
    </Modal>
  );
}
export function RecalcCostsDialog(props: { project: Project; resources: Resource[]; selectedIds: string[]; onApply: (p: Project, msg: string) => void; onClose: () => void }) {
  const [scope, setScope] = useState<'all' | 'sel'>(props.selectedIds.length > 1 ? 'sel' : 'all');
  return (
    <Modal
      title="Recalculate Assignment Costs"
      width={520}
      onClose={props.onClose}
      footer={
        <>
          <button className="btn" onClick={props.onClose}>Cancel</button>
          <button
            className="btn primary"
            onClick={() => {
              const r = recalcAssignmentCosts(props.project, props.resources, getDict<Role[]>('roles'), scope === 'sel' ? props.selectedIds : undefined);
              props.onApply(r.project, r.changed ? `Recalculated ${r.changed} assignment price(s) from the current resource / role prices.` : 'All assignment prices already match the resource prices.');
              props.onClose();
            }}
          >
            Recalculate
          </button>
        </>
      }
    >
      <p>Sets each assignment's price / unit to its resource's current price (or its role's price when the resource has none), so budgeted, actual and remaining costs are recalculated.</p>
      <div className="radio">
        <label><input type="radio" checked={scope === 'all'} onChange={() => setScope('all')} /> All activities</label>
        <label><input type="radio" checked={scope === 'sel'} disabled={!props.selectedIds.length} onChange={() => setScope('sel')} /> Selected activities ({props.selectedIds.length})</label>
      </div>
    </Modal>
  );
}
export function TopDownDialog(props: { project: Project; resources: Resource[]; onApply: (p: Project, msg: string) => void; onClose: () => void; notify: Notify }) {
  const p = props.project;
  const [o, setO] = useState<TopDownOptions>({ wbsId: p.wbs[0]?.id ?? null, resourceId: props.resources[0]?.id ?? '', totalUnits: 1000, method: 'remainingDuration', includeStarted: false });
  const [prev, setPrev] = useState<{ project: Project; rows: { activityId: string; code: string; units: number }[] } | null>(null);
  const res = props.resources.find((r) => r.id === o.resourceId);
  const upd = (x: Partial<TopDownOptions>) => (setO({ ...o, ...x }), setPrev(null));
  const run = () => {
    try {
      setPrev(topDownEstimate(p, o, props.resources));
    } catch (e) {
      props.notify((e as Error).message, true);
    }
  };
  return (
    <Modal
      title="Top Down Estimation"
      width={720}
      onClose={props.onClose}
      footer={
        <>
          <button className="btn" onClick={props.onClose}>Cancel</button>
          <button className="btn" onClick={run}>Preview</button>
          <button className="btn primary" disabled={!prev} onClick={() => prev && (props.onApply(prev.project, `Top Down Estimation: ${o.totalUnits} units of ${res?.code} spread over ${prev.rows.length} activities.`), props.onClose())}>
            Apply
          </button>
        </>
      }
    >
      <p className="muted" style={{ marginTop: 0 }}>Spread a total estimate for one resource across the activities of a WBS element, weighted by duration. Existing remaining units for that resource are replaced.</p>
      <div className="form">
        <label>
          <span>WBS element</span>
          <select className="in" value={o.wbsId ?? ''} onChange={(e) => upd({ wbsId: e.target.value || null })}>
            <option value="">{p.code} (whole project)</option>
            {p.wbs.map((w) => <option key={w.id} value={w.id}>{w.code} {w.name}</option>)}
          </select>
        </label>
        <label>
          <span>Resource</span>
          <select className="in" value={o.resourceId} onChange={(e) => upd({ resourceId: e.target.value })}>
            {props.resources.map((r) => <option key={r.id} value={r.id}>{r.code} – {r.name}</option>)}
          </select>
        </label>
        <label><span>Total units to distribute ({res?.unitOfMeasure || 'units'})</span><input className="in" type="number" min={0} value={o.totalUnits} onChange={(e) => upd({ totalUnits: Number(e.target.value) })} /></label>
        <label><span>Price / unit</span><input className="in" type="number" min={0} value={o.pricePerUnit ?? res?.pricePerUnit ?? 0} onChange={(e) => upd({ pricePerUnit: Number(e.target.value) })} /></label>
        <label>
          <span>Weight by</span>
          <select className="in" value={o.method} onChange={(e) => upd({ method: e.target.value as TopDownOptions['method'] })}>
            <option value="remainingDuration">Remaining duration</option>
            <option value="originalDuration">Original duration</option>
            <option value="equal">Equally</option>
          </select>
        </label>
        <label className="chk" style={{ flexDirection: 'row', alignItems: 'center' }}><input type="checkbox" checked={o.includeStarted} onChange={(e) => upd({ includeStarted: e.target.checked })} /> <span>Include started activities</span></label>
      </div>
      {prev && (
        <div style={{ maxHeight: 220, overflow: 'auto', marginTop: 10 }}>
          <table className="dt">
            <thead><tr><th>Activity</th><th className="num">Remaining units</th><th className="num">Cost</th></tr></thead>
            <tbody>
              {prev.rows.map((r) => (
                <tr key={r.activityId}><td>{r.code} {p.activities.find((a) => a.id === r.activityId)?.name}</td><td className="num">{r.units}</td><td className="num">{money(r.units * (o.pricePerUnit ?? res?.pricePerUnit ?? 0), p.currency)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  );
}

// ============================================================================ Project Checker
export function ProjectCheckerDialog(props: { project: Project; calendars: Calendar[]; resources: Resource[]; goTo: (id: string) => void; onClose: () => void }) {
  const checks = useMemo(() => projectChecker(props.project, props.calendars, props.resources), [props.project, props.calendars, props.resources]);
  const [open, setOpen] = useState<string | null>(null);
  const byId = new Map(props.project.activities.map((a) => [a.id, a]));
  const wbsById = new Map(props.project.wbs.map((w) => [w.id, w]));
  const n = (c: (typeof checks)[number]) => c.activityIds.length + (c.wbsIds?.length || 0);
  return (
    <Modal title="Project Checker" width={900} onClose={props.onClose}>
      <p className="muted" style={{ marginTop: 0 }}>Data completeness and consistency checks. Click a row to list the items; Go To jumps to the activity. (For the DCMA 14-point assessment use Tools → Check Schedule Report.)</p>
      <div style={{ maxHeight: 520, overflow: 'auto' }}>
        <table className="dt">
          <thead><tr><th>Check</th><th>Description</th><th className="num">Items</th><th>Result</th></tr></thead>
          <tbody>
            {checks.map((c) => (
              <Fragment key={c.id}>
                <tr onClick={() => setOpen(open === c.id ? null : c.id)} style={{ cursor: n(c) ? 'pointer' : undefined }}>
                  <td><b>{c.name}</b></td>
                  <td>{c.description}</td>
                  <td className="num">{n(c)}</td>
                  <td>
                    <span className={'pill ' + (!n(c) ? 'pass' : c.severity === 'error' ? 'fail' : 'na')}>{!n(c) ? 'OK' : c.severity === 'error' ? 'Error' : c.severity === 'warning' ? 'Warning' : 'Review'}</span>
                    {n(c) ? <span className="muted"> ▾</span> : null}
                  </td>
                </tr>
                {open === c.id && (
                  <tr>
                    <td colSpan={4} style={{ background: '#fafbfc' }}>
                      {c.activityIds.slice(0, 300).map((id) => (
                        <div key={id} className="inline" style={{ padding: '2px 0' }}>
                          <button className="btn" onClick={() => (props.onClose(), props.goTo(id))}>Go To</button>
                          <span><b>{byId.get(id)?.code}</b> {byId.get(id)?.name}</span>
                        </div>
                      ))}
                      {(c.wbsIds || []).map((id) => <div key={id}>WBS <b>{wbsById.get(id)?.code}</b> {wbsById.get(id)?.name}</div>)}
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}

// ============================================================================ Reports: Report Wizard / Publish / Visualizer
export interface ReportInput {
  title: string;
  subtitle?: string;
  project: Project;
  ctx: FieldCtx;
  keys: string[];
  actIds: string[];
  groupByWbs: boolean;
  gantt: boolean;
  totals: boolean;
  logo?: string | null;
  extras?: { issues?: boolean; risks?: boolean; documents?: boolean; summary?: boolean };
}
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
/** Self-contained printable HTML: optional logo, project summary, activity table grouped by WBS with Gantt bars */
export function buildReportHtml(r: ReportInput): string {
  const { project: p, ctx } = r;
  const byId = new Map(p.activities.map((a) => [a.id, a]));
  const acts = r.actIds.map((id) => byId.get(id)!).filter(Boolean);
  const fields = r.keys.map((k) => ctx.fields.get(k)).filter(Boolean) as NonNullable<ReturnType<typeof ctx.fields.get>>[];
  const hpd = (a: (typeof acts)[number]) => ctx.hpd(a);
  const cur = p.currency || '';
  // timeline
  const ts = acts.flatMap((a) => [a.start, a.finish]).filter(Boolean).map((d) => Date.parse(d! + ':00Z'));
  const t0 = ts.length ? Math.min(...ts) : 0;
  const t1 = ts.length ? Math.max(...ts) : 1;
  const span = Math.max(1, t1 - t0);
  const pos = (d?: string | null) => (d ? ((Date.parse(d + ':00Z') - t0) / span) * 100 : 0);
  const months: string[] = [];
  if (r.gantt && ts.length) {
    const d = new Date(t0);
    d.setUTCDate(1);
    while (d.getTime() <= t1) {
      const left = Math.max(0, ((d.getTime() - t0) / span) * 100);
      months.push(`<span style="left:${left}%">${d.toLocaleString('en', { month: 'short', timeZone: 'UTC' })}${d.getUTCMonth() === 0 || !months.length ? ' ' + String(d.getUTCFullYear()).slice(2) : ''}</span>`);
      d.setUTCMonth(d.getUTCMonth() + 1);
    }
  }
  const ddPos = pos(p.dataDate);
  const ganttCell = (a: (typeof acts)[number]) => {
    if (!a.start || !a.finish) return '<td class="g"></td>';
    const l = pos(a.start);
    const w = Math.max(0.4, pos(a.finish) - l);
    const ms = a.type === 'StartMilestone' || a.type === 'FinishMilestone';
    const pc = percentComplete(a, p);
    const col = a.critical ? '#d2483c' : '#2f6db5';
    return `<td class="g"><div class="tl"><i class="dd" style="left:${ddPos}%"></i>${
      ms ? `<b class="ms" style="left:calc(${l}% - 5px)"></b>` : `<b style="left:${l}%;width:${w}%;background:${col}"><u style="width:${a.status === 'Completed' ? 100 : pc}%"></u></b>`
    }</div></td>`;
  };
  const row = (a: (typeof acts)[number]) =>
    `<tr>${fields.map((f) => `<td class="${['text', 'date', 'bool'].includes(f.type) ? '' : 'n'}">${esc(fmtField(f, fieldValue(f, a, ctx), hpd(a), cur))}</td>`).join('')}${r.gantt ? ganttCell(a) : ''}</tr>`;
  const sumRow = (label: string, list: typeof acts, depth: number) => {
    const b = list.reduce((s, a) => s + activityCosts(p, a.id).budget, 0);
    const st = list.map((a) => a.start).filter(Boolean).sort()[0];
    const fi = list.map((a) => a.finish).filter(Boolean).sort().slice(-1)[0];
    const cells = fields.map((f, i) => {
      if (i === 0) return `<td colspan="1" style="padding-left:${4 + depth * 12}px"><b>${esc(label)}</b></td>`;
      if (/^(start|es)$/.test(f.key)) return `<td>${esc(fmtDate(st))}</td>`;
      if (/^(finish|ef)$/.test(f.key)) return `<td>${esc(fmtDate(fi))}</td>`;
      if (f.type === 'cost' && /budget/i.test(f.label) && r.totals) return `<td class="n">${esc(money(b, cur))}</td>`;
      return '<td></td>';
    });
    const g = r.gantt && st && fi ? `<td class="g"><div class="tl"><i class="dd" style="left:${ddPos}%"></i><b class="sum" style="left:${pos(st)}%;width:${Math.max(0.4, pos(fi) - pos(st))}%"></b></div></td>` : r.gantt ? '<td class="g"></td>' : '';
    return `<tr class="wbs d${Math.min(depth, 3)}">${cells.join('')}${g}</tr>`;
  };
  let body = '';
  if (r.groupByWbs) {
    const kids = new Map<string | null, typeof p.wbs>();
    for (const w of [...p.wbs].sort((a, b) => a.seq - b.seq)) kids.set(w.parentId, [...(kids.get(w.parentId) || []), w]);
    const inSet = new Set(acts.map((a) => a.id));
    const under = (id: string): typeof acts => [
      ...acts.filter((a) => a.wbsId === id),
      ...(kids.get(id) || []).flatMap((w) => under(w.id)),
    ];
    const walk = (pid: string | null, depth: number) => {
      for (const w of kids.get(pid) || []) {
        const list = under(w.id);
        if (!list.length) continue;
        body += sumRow(`${w.code} ${w.name}`, list, depth);
        for (const a of acts.filter((x) => x.wbsId === w.id && inSet.has(x.id))) body += row(a);
        walk(w.id, depth + 1);
      }
    };
    const root = acts.filter((a) => !a.wbsId);
    for (const a of root) body += row(a);
    walk(null, 0);
  } else for (const a of acts) body += row(a);
  const tot = acts.reduce((s, a) => ({ b: s.b + activityCosts(p, a.id).budget, ac: s.ac + activityCosts(p, a.id).actual }), { b: 0, ac: 0 });
  const kpi = r.extras?.summary
    ? `<div class="kpis">${[
        ['Data Date', fmtDate(p.dataDate)],
        ['Start', fmtDate(acts.map((a) => a.start).filter(Boolean).sort()[0])],
        ['Finish', fmtDate(p.scheduledFinish)],
        ['Activities', String(acts.length)],
        ['Completed', String(acts.filter((a) => a.status === 'Completed').length)],
        ['Critical', String(acts.filter((a) => a.critical && a.status !== 'Completed').length)],
        ['Budget', money(tot.b, cur)],
        ['Actual Cost', money(tot.ac, cur)],
      ]
        .map(([k, v]) => `<div><small>${k}</small><b>${esc(v)}</b></div>`)
        .join('')}</div>`
    : '';
  const extraTable = (title: string, head: string[], rows: string[][]) =>
    rows.length ? `<h2>${title}</h2><table><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map((x) => `<tr>${x.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>` : '';
  const code = (id?: string | null) => (id ? byId.get(id)?.code ?? '' : '');
  const issues = r.extras?.issues ? extraTable('Issues', ['Issue', 'Priority', 'Status', 'Activity', 'Responsible', 'Identified'], (p.issues || []).filter((i: Issue) => i.status !== 'Closed').map((i) => [i.name, i.priority, i.status, code(i.activityId), i.responsible || '', fmtDate(i.identified)])) : '';
  const risks = r.extras?.risks
    ? extraTable('Risks', ['ID', 'Risk', 'Status', 'Owner', 'Score', 'Response', 'Plan'], (p.risks || []).map((x: Risk) => [x.code, x.title, x.status, x.owner || '', String(x.probability * Math.max(x.scheduleImpact, x.costImpact)), x.response, x.responsePlan || '']))
    : '';
  const docs = r.extras?.documents ? extraTable('Work Products and Documents', ['Title', 'Ref', 'Category', 'Version', 'Status', 'Author'], (p.documents || []).map((d) => [d.title, d.referenceNo || '', d.category || '', d.version || '', d.status || '', d.author || ''])) : '';
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(r.title)}</title><style>
body{font:12px/1.35 -apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#1d2430;margin:18px}
header{display:flex;align-items:center;gap:14px;border-bottom:2px solid #2f6db5;padding-bottom:8px;margin-bottom:10px}
header img{max-height:48px}h1{font-size:18px;margin:0}h2{font-size:14px;margin:18px 0 6px}header small{color:#667}
table{border-collapse:collapse;width:100%}th{background:#eef1f5;text-align:left;font-weight:600;border:1px solid #d5d9e0;padding:3px 5px;font-size:11px}
td{border:1px solid #e3e6eb;padding:2px 5px;white-space:nowrap}td.n{text-align:right}tr.wbs td{background:#f6eddc}tr.wbs.d1 td{background:#faf3e6}tr.wbs.d2 td,tr.wbs.d3 td{background:#fcf8f0}
td.g{width:420px;min-width:420px;padding:0}.tl{position:relative;height:16px}.tl b{position:absolute;top:4px;height:8px;border-radius:1px}.tl b u{display:block;height:8px;background:#3a9a4b}
.tl b.sum{background:#4a5262;height:5px;top:5px}.tl b.ms{width:9px;height:9px;transform:rotate(45deg);background:#1d2430;top:3px}.tl i.dd{position:absolute;top:0;bottom:0;border-left:1px dashed #2f6db5}
.months{position:relative;height:14px}.months span{position:absolute;font-size:10px;color:#667;border-left:1px solid #ccd;padding-left:2px}
.kpis{display:grid;grid-template-columns:repeat(8,1fr);gap:6px;margin:8px 0 12px}.kpis div{background:#f4f6f9;padding:6px 8px;border-radius:4px}.kpis small{display:block;color:#667}
@media print{body{margin:6mm}td.g{width:300px;min-width:300px}}
</style></head><body>
<header>${r.logo ? `<img src="${r.logo}" alt="">` : ''}<div><h1>${esc(r.title)}</h1><small>${esc(r.subtitle || `${p.code} — ${p.name} · Data date ${fmtDate(p.dataDate)} · printed ${fmtDate(new Date().toISOString().slice(0, 16))}`)}</small></div></header>
${kpi}
<table><thead><tr>${fields.map((f) => `<th>${esc(f.label)}</th>`).join('')}${r.gantt ? `<th class="g"><div class="months">${months.join('')}</div></th>` : ''}</tr></thead><tbody>${body}</tbody>
${r.totals ? `<tfoot><tr><td colspan="${fields.length + (r.gantt ? 1 : 0)}"><b>${acts.length} activities · Budget ${esc(money(tot.b, cur))} · Actual ${esc(money(tot.ac, cur))}</b></td></tr></tfoot>` : ''}</table>
${issues}${risks}${docs}
</body></html>`;
}
export function openHtml(html: string) {
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
  const w = window.open(url, '_blank');
  if (!w) return false;
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return true;
}
export function saveHtml(name: string, html: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export function ReportWizardDialog(props: {
  project: Project;
  ctx: FieldCtx;
  layoutKeys: string[];
  viewIds: string[];
  allIds: string[];
  onExcel: () => void;
  onClose: () => void;
  notify: Notify;
}) {
  const p = props.project;
  const [title, setTitle] = useState(`${p.name} – Activity Report`);
  const [keys, setKeys] = useState<string[]>(props.layoutKeys);
  const [scope, setScope] = useState<'view' | 'all'>('view');
  const [group, setGroup] = useState(true);
  const [gantt, setGantt] = useState(true);
  const [totals, setTotals] = useState(true);
  const [summary, setSummary] = useState(true);
  const [extra, setExtra] = useState({ issues: false, risks: false, documents: false });
  const imgs = getDict<StoredImage[]>('storedImages');
  const [logo, setLogo] = useState(imgs[0]?.id ?? '');
  const [q, setQ] = useState('');
  const all = fieldOpts(props.ctx);
  const html = () =>
    buildReportHtml({ title, project: p, ctx: props.ctx, keys, actIds: scope === 'view' ? props.viewIds : props.allIds, groupByWbs: group, gantt, totals, logo: imgs.find((i) => i.id === logo)?.dataUrl, extras: { ...extra, summary } });
  return (
    <Modal
      title="Report Wizard"
      width={920}
      onClose={props.onClose}
      footer={
        <>
          <button className="btn" onClick={props.onClose}>Close</button>
          <button className="btn" onClick={props.onExcel}>Excel (current layout)</button>
          <button className="btn" onClick={() => (saveHtml(`${p.code}-report.html`, html()), props.notify('Report saved as HTML.'))}>Save as HTML</button>
          <button className="btn primary" disabled={!keys.length} onClick={() => !openHtml(html()) && props.notify('The browser blocked the new window – use Save as HTML.', true)}>Run report (print / PDF)</button>
        </>
      }
    >
      <div className="split2" style={{ gridTemplateColumns: '1fr 1fr', height: 'auto' }}>
        <div>
          <div className="form" style={{ gridTemplateColumns: '1fr' }}>
            <label><span>Report title</span><input className="in" value={title} onChange={(e) => setTitle(e.target.value)} /></label>
            <label>
              <span>Header image (Enterprise → Stored Images)</span>
              <select className="in" value={logo} onChange={(e) => setLogo(e.target.value)}>
                <option value="">None</option>
                {imgs.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
              </select>
            </label>
          </div>
          <div className="radio" style={{ marginTop: 10 }}>
            <b>Activities</b>
            <label><input type="radio" checked={scope === 'view'} onChange={() => setScope('view')} /> As shown now – current filters ({props.viewIds.length})</label>
            <label><input type="radio" checked={scope === 'all'} onChange={() => setScope('all')} /> All activities ({props.allIds.length})</label>
          </div>
          <div className="radio">
            <b>Content</b>
            <label><input type="checkbox" checked={summary} onChange={(e) => setSummary(e.target.checked)} /> Project summary panel</label>
            <label><input type="checkbox" checked={group} onChange={(e) => setGroup(e.target.checked)} /> Group by WBS with summary rows</label>
            <label><input type="checkbox" checked={gantt} onChange={(e) => setGantt(e.target.checked)} /> Gantt bars</label>
            <label><input type="checkbox" checked={totals} onChange={(e) => setTotals(e.target.checked)} /> Totals</label>
            <label><input type="checkbox" checked={extra.issues} onChange={(e) => setExtra({ ...extra, issues: e.target.checked })} /> Open issues</label>
            <label><input type="checkbox" checked={extra.risks} onChange={(e) => setExtra({ ...extra, risks: e.target.checked })} /> Risk register</label>
            <label><input type="checkbox" checked={extra.documents} onChange={(e) => setExtra({ ...extra, documents: e.target.checked })} /> WPs &amp; Docs</label>
          </div>
        </div>
        <div>
          <b>Columns</b> <span className="muted">({keys.length}, in this order)</span>
          <div className="inline" style={{ margin: '4px 0' }}>
            <input className="in" placeholder="Search fields…" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: 1 }} />
            <button className="btn" onClick={() => setKeys(props.layoutKeys)}>Current layout</button>
          </div>
          <div className="list" style={{ height: 300 }}>
            {keys.map((k, i) => (
              <div key={k} className="chkrow on" style={{ display: 'flex', gap: 6 }}>
                <input type="checkbox" checked onChange={() => setKeys(keys.filter((x) => x !== k))} />
                <span style={{ flex: 1 }}>{props.ctx.fields.get(k)?.label ?? k}</span>
                <button className="btn" disabled={!i} onClick={() => setKeys(keys.map((x, j) => (j === i - 1 ? k : j === i ? keys[i - 1] : x)))}>▲</button>
              </div>
            ))}
            {all
              .filter((f) => !keys.includes(f.key) && (!q || f.label.toLowerCase().includes(q.toLowerCase())))
              .map((f) => (
                <div key={f.key} className="chkrow" style={{ display: 'flex', gap: 6 }} onClick={() => setKeys([...keys, f.key])}>
                  <input type="checkbox" checked={false} readOnly />
                  <span style={{ flex: 1 }}>{f.label}</span>
                  <span className="muted">{f.group}</span>
                </div>
              ))}
          </div>
        </div>
      </div>
    </Modal>
  );
}

// ============================================================================ Find / Replace / Spell Check
export interface FindState {
  text: string;
  field: string;
  matchCase: boolean;
  wholeWord: boolean;
}
const textFieldOpts = (ctx: FieldCtx) => [{ key: 'any', label: 'Activity ID, Name or Notes' }, ...fieldOpts(ctx).filter((f) => f.type === 'text')];
export function FindDialog(props: { ctx: FieldCtx; initial: FindState; onFind: (s: FindState, all: boolean) => number; onClose: () => void }) {
  const [s, setS] = useState(props.initial);
  const [msg, setMsg] = useState('');
  const go = (all: boolean) => {
    const n = props.onFind(s, all);
    setMsg(n ? (all ? `${n} activities selected.` : '') : 'No match.');
  };
  return (
    <Modal
      title="Find"
      width={520}
      onClose={props.onClose}
      footer={
        <>
          <span className="muted" style={{ marginRight: 'auto' }}>{msg}</span>
          <button className="btn" onClick={props.onClose}>Close</button>
          <button className="btn" disabled={!s.text} onClick={() => go(true)}>Find All (select)</button>
          <button className="btn primary" disabled={!s.text} onClick={() => go(false)}>Find Next (F3)</button>
        </>
      }
    >
      <div className="form" style={{ gridTemplateColumns: '1fr' }}>
        <label><span>Find what</span><input className="in" autoFocus value={s.text} onChange={(e) => setS({ ...s, text: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && s.text && go(false)} /></label>
        <label>
          <span>In field</span>
          <select className="in" value={s.field} onChange={(e) => setS({ ...s, field: e.target.value })}>
            {textFieldOpts(props.ctx).map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
          </select>
        </label>
      </div>
      <div className="radio" style={{ flexDirection: 'row', gap: 16, marginTop: 8 }}>
        <label><input type="checkbox" checked={s.matchCase} onChange={(e) => setS({ ...s, matchCase: e.target.checked })} /> Match case</label>
        <label><input type="checkbox" checked={s.wholeWord} onChange={(e) => setS({ ...s, wholeWord: e.target.checked })} /> Whole word</label>
      </div>
    </Modal>
  );
}
export function ReplaceDialog(props: { project: Project; calendars: Calendar[]; ctx: FieldCtx; initial: FindState; selectedIds: string[]; onApply: (p: Project, msg: string) => void; onClose: () => void }) {
  const [s, setS] = useState(props.initial);
  const [rep, setRep] = useState('');
  const [onlySel, setOnlySel] = useState(false);
  const [msg, setMsg] = useState('');
  const fields = textFieldOpts(props.ctx).filter((f) => f.key === 'any' || getEditor(f.key, props.project, props.calendars)?.kind === 'text');
  return (
    <Modal
      title="Replace"
      width={540}
      onClose={props.onClose}
      footer={
        <>
          <span className="muted" style={{ marginRight: 'auto' }}>{msg}</span>
          <button className="btn" onClick={props.onClose}>Close</button>
          <button
            className="btn primary"
            disabled={!s.text}
            onClick={() => {
              const r = replaceInActivities(props.project, props.calendars, { ...s, replace: rep }, onlySel ? props.selectedIds : undefined);
              if (!r.count) return setMsg('No match.' + (r.errors.length ? ' ' + r.errors[0] : ''));
              props.onApply(r.project, `Replaced in ${r.count} activities.`);
              props.onClose();
            }}
          >
            Replace All
          </button>
        </>
      }
    >
      <div className="form" style={{ gridTemplateColumns: '1fr' }}>
        <label><span>Find what</span><input className="in" autoFocus value={s.text} onChange={(e) => setS({ ...s, text: e.target.value })} /></label>
        <label><span>Replace with</span><input className="in" value={rep} onChange={(e) => setRep(e.target.value)} /></label>
        <label>
          <span>In field</span>
          <select className="in" value={s.field} onChange={(e) => setS({ ...s, field: e.target.value })}>
            {fields.map((f) => <option key={f.key} value={f.key}>{f.key === 'any' ? 'Activity Name' : f.label}</option>)}
          </select>
        </label>
      </div>
      <div className="radio" style={{ flexDirection: 'row', gap: 16, marginTop: 8 }}>
        <label><input type="checkbox" checked={s.matchCase} onChange={(e) => setS({ ...s, matchCase: e.target.checked })} /> Match case</label>
        <label><input type="checkbox" checked={s.wholeWord} onChange={(e) => setS({ ...s, wholeWord: e.target.checked })} /> Whole word</label>
        <label><input type="checkbox" checked={onlySel} disabled={!props.selectedIds.length} onChange={(e) => setOnlySel(e.target.checked)} /> Selected activities only ({props.selectedIds.length})</label>
      </div>
    </Modal>
  );
}
export function SpellCheckDialog(props: { project: Project; ids: string[]; onApply: (names: Record<string, string>) => void; onClose: () => void }) {
  const byId = new Map(props.project.activities.map((a) => [a.id, a]));
  const [names, setNames] = useState<Record<string, string>>(() => Object.fromEntries(props.ids.map((id) => [id, byId.get(id)?.name ?? ''])));
  const changed = Object.entries(names).filter(([id, n]) => byId.get(id)?.name !== n);
  return (
    <Modal
      title="Spell Check – Activity Names"
      width={760}
      onClose={props.onClose}
      footer={
        <>
          <span className="muted" style={{ marginRight: 'auto' }}>{changed.length} name(s) changed</span>
          <button className="btn" onClick={props.onClose}>Cancel</button>
          <button className="btn primary" disabled={!changed.length} onClick={() => (props.onApply(Object.fromEntries(changed)), props.onClose())}>Apply corrections</button>
        </>
      }
    >
      <p className="muted" style={{ marginTop: 0 }}>Misspelt words are underlined in red by the spell checker. Click into a name and right-click a word to pick a suggestion, or type the correction.</p>
      <div style={{ maxHeight: 460, overflow: 'auto' }}>
        <table className="dt le">
          <tbody>
            {props.ids.map((id) => (
              <tr key={id}>
                <td style={{ width: 90 }}><b>{byId.get(id)?.code}</b></td>
                <td>
                  <input className="in" spellCheck lang="en" value={names[id]} onChange={(e) => setNames({ ...names, [id]: e.target.value })} onFocus={(e) => e.currentTarget.setSelectionRange(0, 0)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}

// ============================================================================ Preferences / Bottom layout / Export
export function UserPrefsDialog(props: { onClose: () => void; onSaved: () => void }) {
  const [p, setP] = useState<UserPrefs>({ ...PREFS });
  const sample = '2026-11-08T08:00';
  const show = (f: UserPrefs['dateFormat']) => {
    const keep = { ...PREFS };
    setPrefs({ ...p, dateFormat: f, showTime: false });
    const s = fmtDate(sample);
    setPrefs(keep);
    return s;
  };
  return (
    <Modal
      title="User Preferences"
      width={520}
      onClose={props.onClose}
      footer={
        <>
          <button className="btn" onClick={() => setP({ ...DEFAULT_PREFS })}>Defaults</button>
          <button className="btn" onClick={props.onClose}>Cancel</button>
          <button className="btn primary" onClick={() => (setPrefs(p), props.onSaved(), props.onClose())}>Save</button>
        </>
      }
    >
      <h4 style={{ margin: '0 0 6px' }}>Dates</h4>
      <div className="radio">
        {(['dd-MMM-yy', 'dd-MMM-yyyy', 'dd/MM/yyyy', 'MM/dd/yyyy', 'yyyy-MM-dd'] as UserPrefs['dateFormat'][]).map((f) => (
          <label key={f}><input type="radio" checked={p.dateFormat === f} onChange={() => setP({ ...p, dateFormat: f })} /> {f} <span className="muted">— {show(f)}</span></label>
        ))}
        <label><input type="checkbox" checked={p.showTime} onChange={(e) => setP({ ...p, showTime: e.target.checked })} /> Show time with dates (24-hour)</label>
      </div>
      <h4 style={{ margin: '10px 0 6px' }}>Time Units</h4>
      <div className="form">
        <label>
          <span>Duration decimals</span>
          <select className="in" value={p.durationDecimals} onChange={(e) => setP({ ...p, durationDecimals: Number(e.target.value) })}>
            {[0, 1, 2, 3].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
      </div>
      <p className="muted">Kept for you in this browser / app.</p>
    </Modal>
  );
}
const TAB_LABEL: Record<string, string> = { general: 'General', status: 'Status', relationships: 'Relationships', resources: 'Resources', expenses: 'Expenses', steps: 'Steps', codes: 'Codes', udfs: 'UDFs', notes: 'Notebook' };
export function BottomLayoutDialog(props: { tabs: string[]; onApply: (tabs: string[]) => void; onClose: () => void }) {
  const [tabs, setTabs] = useState<string[]>(props.tabs.length ? props.tabs : [...DETAIL_TABS]);
  const hidden = DETAIL_TABS.filter((t) => !tabs.includes(t));
  return (
    <Modal
      title="Bottom Layout Options – Activity Details tabs"
      width={520}
      onClose={props.onClose}
      footer={
        <>
          <button className="btn" onClick={() => setTabs([...DETAIL_TABS])}>Show all</button>
          <button className="btn" onClick={props.onClose}>Cancel</button>
          <button className="btn primary" disabled={!tabs.length} onClick={() => (props.onApply(tabs), props.onClose())}>OK</button>
        </>
      }
    >
      <div className="split2" style={{ gridTemplateColumns: '1fr 1fr', height: 280 }}>
        <div className="list">
          <div className="gh">Displayed tabs</div>
          {tabs.map((t, i) => (
            <div key={t} className="it" style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
              <span style={{ flex: 1 }}>{TAB_LABEL[t]}</span>
              <button className="btn" disabled={!i} onClick={() => setTabs(tabs.map((x, j) => (j === i - 1 ? t : j === i ? tabs[i - 1] : x)))}>▲</button>
              <button className="btn" onClick={() => setTabs(tabs.filter((x) => x !== t))}>Hide ›</button>
            </div>
          ))}
        </div>
        <div className="list">
          <div className="gh">Available tabs</div>
          {hidden.map((t) => (
            <div key={t} className="it" style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
              <button className="btn" onClick={() => setTabs([...tabs, t])}>‹ Show</button>
              <span>{TAB_LABEL[t]}</span>
            </div>
          ))}
        </div>
      </div>
    </Modal>
  );
}
export function ExportDialog(props: { project: Project; onXer: () => void; onExcel: () => void; onWebsite: () => void; onJson: () => void; onClose: () => void }) {
  const [k, setK] = useState<'xer' | 'excel' | 'html' | 'json'>('xer');
  return (
    <Modal
      title="Export"
      width={520}
      onClose={props.onClose}
      footer={
        <>
          <button className="btn" onClick={props.onClose}>Cancel</button>
          <button className="btn primary" onClick={() => (({ xer: props.onXer, excel: props.onExcel, html: props.onWebsite, json: props.onJson })[k](), props.onClose())}>Export</button>
        </>
      }
    >
      <p className="muted" style={{ marginTop: 0 }}>Export {props.project.code} — {props.project.name}</p>
      <div className="radio">
        <label><input type="radio" checked={k === 'xer'} onChange={() => setK('xer')} /> Primavera PM – (XER) for P6</label>
        <label><input type="radio" checked={k === 'excel'} onChange={() => setK('excel')} /> Spreadsheet – (XLSX) of the current layout</label>
        <label><input type="radio" checked={k === 'html'} onChange={() => setK('html')} /> Project web site – (HTML) summary, Gantt, issues, risks and documents</label>
        <label><input type="radio" checked={k === 'json'} onChange={() => setK('json')} /> Keystone project file – (JSON) full backup</label>
      </div>
    </Modal>
  );
}

export { round };
