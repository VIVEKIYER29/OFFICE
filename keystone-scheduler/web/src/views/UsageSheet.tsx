/** P6 Activity Usage Spreadsheet (time-phased costs / units / earned value) and its Fields dialog */
import { useMemo, useState } from 'react';
import {
  DEFAULT_USAGE_FIELDS,
  sumUsage,
  USAGE_FIELDS,
  USAGE_FIELD_MAP,
  usageShortLabel,
  usageSpread,
  usageTotal,
  type Activity,
  type Baseline,
  type Calendar,
  type Interval,
  type Project,
  type Resource,
  type ResourceCurve,
  type UsageGroup,
} from '@keystone/engine';
import { Modal } from '../App';
import type { Row } from './ActivitiesView';

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const USAGE_INTERVALS: Interval[] = ['Day', 'Week', 'Month', 'Quarter', 'Year'];
const LABEL_W = 130;
const TOTAL_W = 104;

const fmtNum = (v: number, kind: 'cost' | 'units') => {
  if (Math.abs(v) < 0.005) return '';
  return v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};
function bucketLabel(start: string, iv: Interval): { top: string; bottom: string } {
  const y = start.slice(0, 4);
  const m = Number(start.slice(5, 7)) - 1;
  const d = start.slice(8, 10);
  switch (iv) {
    case 'Year':
      return { top: '', bottom: y };
    case 'Quarter':
      return { top: y, bottom: `Q${Math.floor(m / 3) + 1}` };
    case 'Month':
      return { top: y, bottom: MON[m] };
    case 'Week':
      return { top: `${MON[m]} ${y.slice(2)}`, bottom: d };
    default:
      return { top: `${MON[m]} ${y.slice(2)}`, bottom: d };
  }
}

export function UsageSheet(props: {
  rows: Row[];
  project: Project;
  calendars: Calendar[];
  resources: Resource[];
  blProject: Baseline | null;
  bl1: Baseline | null;
  curves: ResourceCurve[];
  fields: string[];
  interval: Interval;
  colWidth?: number;
  rowHeight: number;
  minWidth?: number;
  selectedId?: string | null;
  onSelect?: (r: Row) => void;
  onContextMenu?: (e: React.MouseEvent) => void;
  /** show Activity ID / Name columns (bottom pane) */
  showNames?: boolean;
  /** sticky header offset handled by the parent pane */
}) {
  const { project: p, fields, interval } = props;
  const colW = props.colWidth ?? (interval === 'Day' ? 74 : 92);
  // range: every date in the schedule and its baselines, whole buckets
  const range = useMemo(() => {
    const ds: string[] = [p.dataDate];
    for (const a of p.activities) for (const d of [a.start, a.finish, a.actualStart, a.lateFinish]) if (d) ds.push(d);
    for (const bl of [props.blProject, props.bl1]) for (const a of bl?.activities || []) for (const d of [a.start, a.finish]) if (d) ds.push(d);
    for (const r of p.periods || []) ds.push(r.periodEnd);
    ds.sort();
    return { from: ds[0], to: ds[ds.length - 1].slice(0, 10) + 'T23:59' };
  }, [p, props.blProject, props.bl1]);
  const data = useMemo(
    () => usageSpread(p, props.calendars, props.resources, { from: range.from, to: range.to, interval, fields, blProject: props.blProject, bl1: props.bl1, curves: props.curves }),
    [p, props.calendars, props.resources, range, interval, fields, props.blProject, props.bl1, props.curves],
  );
  const n = data.buckets.length;
  const kinds = fields.map((k) => USAGE_FIELD_MAP.get(k)?.kind ?? 'cost');
  const lineH = Math.max(12, Math.floor((props.rowHeight - 2) / Math.max(1, fields.length)));
  const nameW = props.showNames ? 300 : 0;
  const width = Math.max(props.minWidth ?? 0, nameW + LABEL_W + TOTAL_W + n * colW);
  const labels = data.buckets.map((b) => bucketLabel(b.start, interval));
  const dd = p.dataDate;
  const rowValues = (r: Row): number[][] => {
    const ids = r.kind === 'act' ? [r.act.id] : r.acts.map((a: Activity) => a.id);
    return fields.map((k) => sumUsage(data.values, ids, k, n));
  };
  // year/month band in the top header line: merge equal labels
  const bands: { label: string; from: number; span: number }[] = [];
  labels.forEach((l, i) => {
    const last = bands[bands.length - 1];
    if (last && last.label === l.top) last.span++;
    else bands.push({ label: l.top, from: i, span: 1 });
  });
  if (!fields.length)
    return (
      <div className="usage" style={{ width: props.minWidth }} onContextMenu={props.onContextMenu}>
        <div className="hdr" />
        <div className="muted" style={{ padding: 16 }}>No spreadsheet fields selected – right-click → Spreadsheet Fields…</div>
      </div>
    );
  return (
    <div className="usage" style={{ width, ['--uh' as string]: `${lineH}px` } as React.CSSProperties} onContextMenu={props.onContextMenu}>
      <div className="hdr">
        {props.showNames && (
          <div className="uc names sticky" style={{ width: nameW, left: 0 }}>
            <span className="h2">Activity</span>
          </div>
        )}
        <div className="uc lab sticky" style={{ width: LABEL_W, left: nameW }}>
          <span className="h2">{fields.length ? (kinds.every((k) => k === 'units') ? 'Units' : 'Cost') : ''}</span>
        </div>
        <div className="uc tot sticky" style={{ width: TOTAL_W, left: nameW + LABEL_W }}>
          <span className="h2">Total</span>
        </div>
        <div className="ubk" style={{ width: n * colW }}>
          <div className="ub-top">
            {bands.map((b) => (
              <div key={b.from} style={{ width: b.span * colW }}>{b.label}</div>
            ))}
          </div>
          <div className="ub-bot">
            {data.buckets.map((b, i) => (
              <div key={i} className={b.s <= Date.parse(dd + ':00Z') / 60000 && Date.parse(dd + ':00Z') / 60000 < b.e ? 'dd' : ''} style={{ width: colW }} title={`${b.start.slice(0, 10)} – ${b.end.slice(0, 10)}`}>
                {labels[i].bottom}
              </div>
            ))}
          </div>
        </div>
      </div>
      {props.rows.map((r, ri) => {
        const vals = rowValues(r);
        const sel = r.kind === 'act' ? r.act.id === props.selectedId : r.id === props.selectedId;
        const cls = 'ur' + (r.kind === 'group' ? ` grp d${Math.min(r.depth, 4)}` : '') + (sel ? ' sel' : '');
        return (
          <div key={(r.kind === 'act' ? r.act.id : r.id) + ri} className={cls} style={{ height: props.rowHeight, background: r.kind === 'group' && r.color ? r.color : undefined }} onMouseDown={() => props.onSelect?.(r)}>
            {props.showNames && (
              <div className="uc names sticky" style={{ width: nameW, left: 0 }}>
                {r.kind === 'act' ? (
                  <span>
                    <b>{r.act.code}</b> {r.act.name}
                  </span>
                ) : (
                  <b>{r.label}</b>
                )}
              </div>
            )}
            <div className="uc lab sticky" style={{ width: LABEL_W, left: nameW }}>
              {fields.map((k) => (
                <div key={k} className="ul" title={USAGE_FIELD_MAP.get(k)?.label}>{usageShortLabel(k)}</div>
              ))}
            </div>
            <div className="uc tot sticky num" style={{ width: TOTAL_W, left: nameW + LABEL_W }}>
              {fields.map((k, fi) => (
                <div key={k} className="ul">{fmtNum(usageTotal(k, vals[fi]), kinds[fi])}</div>
              ))}
            </div>
            {data.buckets.map((b, bi) => (
              <div key={bi} className="uc num" style={{ width: colW }}>
                {fields.map((k, fi) => (
                  <div key={k} className="ul">{fmtNum(vals[fi][bi], kinds[fi])}</div>
                ))}
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

// ------------------------------------------------------------------ Fields dialog (P6 "Spreadsheet Fields → Customize")
const GROUPS: UsageGroup[] = ['Costs', 'Earned Value', 'Financial Period Value', 'Units'];
export function UsageFieldsDialog(props: {
  fields: string[];
  interval: Interval;
  colWidth?: number;
  onApply: (fields: string[], interval: Interval, colWidth?: number) => void;
  onClose: () => void;
}) {
  const [sel, setSel] = useState<string[]>(props.fields);
  const [iv, setIv] = useState<Interval>(props.interval);
  const [cw, setCw] = useState<number | undefined>(props.colWidth);
  const [open, setOpen] = useState<Set<string>>(new Set(['Time Interval', 'Time Interval|Costs']));
  const [avail, setAvail] = useState<string | null>(null); // highlighted available field key, or a group 'cum|Costs'
  const [chosen, setChosen] = useState<string | null>(null);
  const toggle = (k: string) => setOpen((s) => {
    const n = new Set(s);
    n.has(k) ? n.delete(k) : n.add(k);
    return n;
  });
  const fieldsOf = (cum: boolean, g: UsageGroup) => USAGE_FIELDS.filter((f) => f.cumulative === cum && f.group === g && !sel.includes(f.key));
  const addOne = () => {
    if (!avail) return;
    if (USAGE_FIELD_MAP.has(avail)) {
      setSel([...sel, avail]);
      setChosen(avail);
      setAvail(null);
    }
  };
  const addAll = () => {
    // all fields of the highlighted group (or of the open groups)
    const [mode, g] = (avail && !USAGE_FIELD_MAP.has(avail) ? avail : '').split('|') as [string, UsageGroup];
    const pick = g
      ? fieldsOf(mode === 'Cumulative', g)
      : avail && USAGE_FIELD_MAP.has(avail)
        ? fieldsOf(USAGE_FIELD_MAP.get(avail)!.cumulative, USAGE_FIELD_MAP.get(avail)!.group)
        : [];
    setSel([...sel, ...pick.map((f) => f.key)]);
  };
  const remove = () => chosen && (setSel(sel.filter((k) => k !== chosen)), setChosen(null));
  const move = (d: -1 | 1) => {
    if (!chosen) return;
    const i = sel.indexOf(chosen);
    const j = i + d;
    if (j < 0 || j >= sel.length) return;
    const n = [...sel];
    [n[i], n[j]] = [n[j], n[i]];
    setSel(n);
  };
  return (
    <Modal title="Fields" width={860} onClose={props.onClose}>
      <div className="ufd">
        <div className="ufd-tree">
          <div className="ufd-h">▿ Available Options</div>
          <div className="ufd-list">
            {(['Cumulative', 'Time Interval'] as const).map((mode) => (
              <div key={mode}>
                <div className="ufd-mode" onClick={() => toggle(mode)}>
                  <span className="pm">{open.has(mode) ? '−' : '+'}</span> {mode}
                </div>
                {open.has(mode) &&
                  GROUPS.map((g) => {
                    const gk = `${mode}|${g}`;
                    const list = fieldsOf(mode === 'Cumulative', g);
                    return (
                      <div key={gk}>
                        <div className={'ufd-grp' + (avail === gk ? ' on' : '')} onClick={() => (toggle(gk), setAvail(gk))}>
                          <span className="pm">{open.has(gk) ? '−' : '+'}</span> {g}
                        </div>
                        {open.has(gk) &&
                          list.map((f) => (
                            <div key={f.key} className={'ufd-f' + (avail === f.key ? ' on' : '')} onClick={() => setAvail(f.key)} onDoubleClick={() => (setSel([...sel, f.key]), setAvail(null))}>
                              {f.label.replace(/^Cum /, '')}
                            </div>
                          ))}
                      </div>
                    );
                  })}
              </div>
            ))}
          </div>
        </div>
        <div className="ufd-arrows">
          <button className="btn" title="Add" disabled={!avail || !USAGE_FIELD_MAP.has(avail)} onClick={addOne}>▶</button>
          <button className="btn" title="Add all in group" disabled={!avail} onClick={addAll}>▶▶</button>
          <button className="btn" title="Remove" disabled={!chosen} onClick={remove}>◀</button>
          <button className="btn" title="Remove all" disabled={!sel.length} onClick={() => (setSel([]), setChosen(null))}>◀◀</button>
        </div>
        <div className="ufd-sel">
          <div className="ufd-h">Selected Options</div>
          <div className="ufd-list">
            {sel.map((k) => (
              <div key={k} className={'ufd-f' + (chosen === k ? ' on' : '')} onClick={() => setChosen(k)} onDoubleClick={() => (setSel(sel.filter((x) => x !== k)), setChosen(null))}>
                {USAGE_FIELD_MAP.get(k)?.label ?? k}
              </div>
            ))}
          </div>
          <div className="inline" style={{ marginTop: 8 }}>
            <span className="muted">Time interval</span>
            <select className="in" value={iv} onChange={(e) => setIv(e.target.value as Interval)}>
              {USAGE_INTERVALS.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
            <span className="muted">Column width</span>
            <input className="in" type="number" min={50} max={200} style={{ width: 70 }} value={cw ?? ''} placeholder="auto" onChange={(e) => setCw(e.target.value ? Number(e.target.value) : undefined)} />
          </div>
        </div>
        <div className="ufd-move">
          <button className="btn" title="Move up" disabled={!chosen} onClick={() => move(-1)}>▲</button>
          <button className="btn" title="Move down" disabled={!chosen} onClick={() => move(1)}>▼</button>
        </div>
        <div className="ufd-btns">
          <button className="btn primary" onClick={() => (props.onApply(sel, iv, cw), props.onClose())}>✔ OK</button>
          <button className="btn" onClick={props.onClose}>⊘ Cancel</button>
          <button className="btn" onClick={() => props.onApply(sel, iv, cw)}>Apply</button>
          <button className="btn" onClick={() => (setSel([...DEFAULT_USAGE_FIELDS]), setIv('Month'), setCw(undefined))}>▶ Default</button>
          <p className="muted" style={{ fontSize: 11, marginTop: 10 }}>Double-click a field to add or remove it. Time Interval shows each period's value; Cumulative shows the running total.</p>
        </div>
      </div>
    </Modal>
  );
}
