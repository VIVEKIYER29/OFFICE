/** Shared pieces for the P6 menu dialogs: enterprise dictionary cache and a generic table editor. */
import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { DEFAULT_ADMIN_CATEGORIES, DEFAULT_ADMIN_PREFERENCES, type EnterpriseKey } from '@keystone/engine';
import { api } from '../api';
import { Modal } from '../App';
import { uid } from '../util';

// ------------------------------------------------------------------ enterprise dictionary cache
const cache = new Map<string, unknown>();
const listeners = new Set<() => void>();
const DEFAULTS: Partial<Record<EnterpriseKey, unknown>> = {
  adminCategories: DEFAULT_ADMIN_CATEGORIES,
  adminPreferences: DEFAULT_ADMIN_PREFERENCES,
};
export function dictDefault<T>(key: EnterpriseKey): T {
  return (DEFAULTS[key] ?? []) as T;
}
/** load every dictionary once (cheap: a single request) */
let loading: Promise<void> | null = null;
export function loadEnterprise(force = false): Promise<void> {
  if (loading && !force) return loading;
  loading = api
    .enterprise()
    .then((all) => {
      for (const [k, v] of Object.entries(all)) cache.set(k, v);
      listeners.forEach((f) => f());
    })
    .catch(() => {
      loading = null;
    });
  return loading;
}
export function getDict<T>(key: EnterpriseKey): T {
  const v = cache.get(key);
  const d = dictDefault<T>(key);
  if (v == null) return d;
  if (d && !Array.isArray(d) && typeof d === 'object') return { ...(d as object), ...(v as object) } as T;
  return v as T;
}
export async function saveDict(key: EnterpriseKey, value: unknown) {
  await api.saveDict(key, value);
  cache.set(key, value);
  listeners.forEach((f) => f());
}
/** React hook: current value of an enterprise dictionary (re-renders when it is saved) */
export function useDict<T>(key: EnterpriseKey): T {
  const [, bump] = useState(0);
  useEffect(() => {
    const f = () => bump((n) => n + 1);
    listeners.add(f);
    loadEnterprise();
    return () => {
      listeners.delete(f);
    };
  }, []);
  return getDict<T>(key);
}

// ------------------------------------------------------------------ generic table editor
export type ColType = 'text' | 'number' | 'select' | 'date' | 'bool' | 'textarea' | 'readonly' | 'link' | 'acts';
export interface Col<T> {
  key: string;
  label: string;
  type: ColType;
  width?: number;
  options?: { value: string; label: string }[];
  /** datalist suggestions for text columns */
  suggest?: string[];
  /** computed / custom display (readonly) */
  show?: (row: T) => ReactNode;
  /** custom value read / write (e.g. activity codes as text) */
  get?: (row: T) => string | number | boolean | null | undefined;
  set?: (row: T, v: string) => Partial<T>;
  min?: number;
  max?: number;
  step?: number;
}
type Row = { id: string; parentId?: string | null };

export function ListEditor<T extends Row>(props: {
  title: string;
  rows: T[];
  cols: Col<T>[];
  make: (parentId: string | null) => T;
  onSave: (rows: T[]) => void | Promise<void>;
  onClose: () => void;
  /** rows form a tree through parentId (EPS, OBS, WBS, Funding Sources) */
  tree?: boolean;
  width?: number;
  help?: ReactNode;
  /** extra toolbar content (e.g. Generate periods, Run) */
  tools?: (rows: T[], setRows: (r: T[]) => void) => ReactNode;
  /** per-row buttons (e.g. Go To) */
  rowActions?: (row: T) => ReactNode;
  /** return a message to block the delete */
  canDelete?: (row: T, rows: T[]) => string | null;
  saveLabel?: string;
  readOnly?: boolean;
}) {
  const [rows, setRows] = useState<T[]>(() => structuredClone(props.rows));
  const [sel, setSel] = useState<string | null>(props.rows[0]?.id ?? null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const patch = (id: string, p: Partial<T>) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...p } : r)));
  // tree order (depth-first)
  const ordered: { r: T; depth: number }[] = [];
  if (props.tree) {
    const kids = new Map<string | null, T[]>();
    for (const r of rows) {
      const k = r.parentId && rows.some((x) => x.id === r.parentId) ? r.parentId : null;
      kids.set(k, [...(kids.get(k) || []), r]);
    }
    const walk = (pid: string | null, d: number, guard: Set<string>) => {
      for (const r of kids.get(pid) || []) {
        if (guard.has(r.id)) continue;
        guard.add(r.id);
        ordered.push({ r, depth: d });
        walk(r.id, d + 1, guard);
      }
    };
    walk(null, 0, new Set());
  } else rows.forEach((r) => ordered.push({ r, depth: 0 }));
  const add = (child: boolean) => {
    const s = rows.find((r) => r.id === sel);
    const n = props.make(child ? s?.id ?? null : s?.parentId ?? null);
    const idx = s ? rows.indexOf(s) + 1 : rows.length;
    setRows([...rows.slice(0, idx), n, ...rows.slice(idx)]);
    setSel(n.id);
  };
  const del = () => {
    const s = rows.find((r) => r.id === sel);
    if (!s) return;
    const block = props.canDelete?.(s, rows);
    if (block) return setErr(block);
    const gone = new Set([s.id]);
    if (props.tree) {
      let grew = true;
      while (grew) {
        grew = false;
        for (const r of rows) if (r.parentId && gone.has(r.parentId) && !gone.has(r.id)) (gone.add(r.id), (grew = true));
      }
    }
    setRows(rows.filter((r) => !gone.has(r.id)));
    setSel(null);
    setErr('');
  };
  const move = (d: -1 | 1) => {
    const i = rows.findIndex((r) => r.id === sel);
    const j = i + d;
    if (i < 0 || j < 0 || j >= rows.length) return;
    const n = [...rows];
    [n[i], n[j]] = [n[j], n[i]];
    setRows(n);
  };
  const shift = (d: -1 | 1) => {
    const s = rows.find((r) => r.id === sel);
    if (!s) return;
    if (d > 0) {
      // indent under the previous sibling
      const vis = ordered.map((o) => o.r);
      const i = vis.indexOf(s);
      const prev = vis.slice(0, i).reverse().find((r) => (r.parentId ?? null) === (s.parentId ?? null));
      if (prev) patch(s.id, { parentId: prev.id } as Partial<T>);
    } else {
      const parent = rows.find((r) => r.id === s.parentId);
      patch(s.id, { parentId: parent?.parentId ?? null } as Partial<T>);
    }
  };
  const val = (c: Col<T>, r: T) => (c.get ? c.get(r) : ((r as Record<string, unknown>)[c.key] as string | number | boolean | null | undefined));
  const set = (c: Col<T>, r: T, v: string) => {
    if (c.set) return patch(r.id, c.set(r, v));
    const x = c.type === 'number' ? (v === '' ? null : Number(v)) : c.type === 'bool' ? v === 'true' : v === '' && c.type === 'select' ? null : v;
    patch(r.id, { [c.key]: x } as Partial<T>);
  };
  const save = async () => {
    setBusy(true);
    try {
      await props.onSave(rows);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      title={props.title}
      width={props.width ?? 900}
      onClose={props.onClose}
      footer={
        <>
          {err && <span className="neg" style={{ marginRight: 'auto' }}>{err}</span>}
          <button className="btn" onClick={props.onClose}>{props.readOnly ? 'Close' : 'Cancel'}</button>
          {!props.readOnly && (
            <button className="btn primary" disabled={busy} onClick={save}>
              {props.saveLabel ?? 'Save'}
            </button>
          )}
        </>
      }
    >
      {props.help && <div className="muted" style={{ marginBottom: 8 }}>{props.help}</div>}
      <div className="toolbar" style={{ padding: '0 0 8px', border: 0, background: 'none' }}>
        {!props.readOnly && (
          <>
            <button className="btn" onClick={() => add(false)}>+ Add</button>
            {props.tree && <button className="btn" disabled={!sel} onClick={() => add(true)}>+ Add child</button>}
            <button className="btn danger" disabled={!sel} onClick={del}>Delete</button>
            <button className="btn" disabled={!sel} onClick={() => move(-1)} title="Move up">▲</button>
            <button className="btn" disabled={!sel} onClick={() => move(1)} title="Move down">▼</button>
            {props.tree && (
              <>
                <button className="btn" disabled={!sel} onClick={() => shift(-1)} title="Promote (move up one level)">⇤</button>
                <button className="btn" disabled={!sel} onClick={() => shift(1)} title="Demote (indent under the item above)">⇥</button>
              </>
            )}
          </>
        )}
        {props.tools?.(rows, setRows)}
        <div className="grow" />
        <span className="muted">{rows.length} item{rows.length === 1 ? '' : 's'}</span>
      </div>
      <div style={{ maxHeight: 460, overflow: 'auto', border: '1px solid var(--line)', borderRadius: 6 }}>
        <table className="dt le">
          <thead>
            <tr>
              {props.cols.map((c) => (
                <th key={c.key} style={{ width: c.width, minWidth: c.width }}>{c.label}</th>
              ))}
              {props.rowActions && <th />}
            </tr>
          </thead>
          <tbody>
            {ordered.map(({ r, depth }) => (
              <tr key={r.id} className={r.id === sel ? 'sel' : ''} onMouseDown={() => setSel(r.id)}>
                {props.cols.map((c, ci) => {
                  const v = val(c, r);
                  const pad = props.tree && ci === 0 ? { paddingLeft: 6 + depth * 16 } : undefined;
                  if (c.type === 'readonly' || props.readOnly)
                    return (
                      <td key={c.key} style={pad} className={typeof v === 'number' ? 'num' : undefined}>
                        {c.show ? c.show(r) : c.type === 'bool' ? (v ? '✔' : '') : String(v ?? '')}
                      </td>
                    );
                  if (c.type === 'text' && c.set)
                    return (
                      <td key={c.key} style={pad}>
                        <LazyText value={String(v ?? '')} onCommit={(t) => set(c, r, t)} />
                      </td>
                    );
                  if (c.type === 'acts')
                    return (
                      <td key={c.key}>
                        <ActsCell ids={(v as unknown as string[]) || []} options={c.options || []} onChange={(ids) => patch(r.id, { [c.key]: ids } as Partial<T>)} />
                      </td>
                    );
                  if (c.type === 'link')
                    return (
                      <td key={c.key}>
                        <span style={{ display: 'flex', gap: 4 }}>
                          <input className="in" value={String(v ?? '')} onChange={(e) => set(c, r, e.target.value)} style={{ flex: 1 }} />
                          {v ? <a className="btn" href={String(v)} target="_blank" rel="noreferrer" title="Open">↗</a> : null}
                        </span>
                      </td>
                    );
                  return (
                    <td key={c.key} style={pad}>
                      {c.type === 'select' ? (
                        <select className="in" value={String(v ?? '')} onChange={(e) => set(c, r, e.target.value)}>
                          {!c.options?.some((o) => o.value === '') && <option value="">—</option>}
                          {c.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                        </select>
                      ) : c.type === 'bool' ? (
                        <input type="checkbox" checked={!!v} onChange={(e) => set(c, r, String(e.target.checked))} />
                      ) : c.type === 'textarea' ? (
                        <textarea className="in" rows={1} value={String(v ?? '')} onChange={(e) => set(c, r, e.target.value)} style={{ width: '100%', resize: 'vertical' }} />
                      ) : (
                        <Fragment>
                          <input
                            className="in"
                            type={c.type === 'number' ? 'number' : c.type === 'date' ? 'date' : 'text'}
                            min={c.min}
                            max={c.max}
                            step={c.step ?? (c.type === 'number' ? 'any' : undefined)}
                            list={c.suggest ? `dl-${c.key}` : undefined}
                            value={v == null ? '' : String(v)}
                            onChange={(e) => set(c, r, e.target.value)}
                            style={{ width: '100%' }}
                          />
                          {c.suggest && ci === props.cols.indexOf(c) && (
                            <datalist id={`dl-${c.key}`}>{c.suggest.map((x) => <option key={x} value={x} />)}</datalist>
                          )}
                        </Fragment>
                      )}
                    </td>
                  );
                })}
                {props.rowActions && <td style={{ whiteSpace: 'nowrap' }}>{props.rowActions(r)}</td>}
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={props.cols.length + 1} className="muted" style={{ padding: 16 }}>
                  Nothing here yet{props.readOnly ? '.' : ' – click + Add.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}

export const newId = uid;

/** Activity IDs typed as "A1000, A1010"; options = {value: id, label: Activity ID}. Commits on blur / Enter. */
function ActsCell(props: { ids: string[]; options: { value: string; label: string }[]; onChange: (ids: string[]) => void }) {
  const toText = (ids: string[]) => ids.map((i) => props.options.find((o) => o.value === i)?.label).filter(Boolean).join(', ');
  const [t, setT] = useState(toText(props.ids));
  const [bad, setBad] = useState<string[]>([]);
  useEffect(() => setT(toText(props.ids)), [props.ids.join()]); // eslint-disable-line react-hooks/exhaustive-deps
  const commit = () => {
    const parts = t.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);
    const ids: string[] = [];
    const miss: string[] = [];
    for (const p of parts) {
      const o = props.options.find((x) => x.label.toLowerCase() === p.toLowerCase());
      if (o) ids.push(o.value);
      else miss.push(p);
    }
    setBad(miss);
    props.onChange(ids);
  };
  return (
    <input
      className="in"
      style={{ width: '100%', borderColor: bad.length ? 'var(--neg)' : undefined }}
      title={bad.length ? `Not found: ${bad.join(', ')}` : 'Activity IDs separated by commas'}
      placeholder="A1000, A1010"
      value={t}
      onChange={(e) => setT(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && commit()}
    />
  );
}

/** text box that applies its value when you leave it (for values parsed from text) */
function LazyText(props: { value: string; onCommit: (v: string) => void }) {
  const [t, setT] = useState(props.value);
  useEffect(() => setT(props.value), [props.value]);
  return <input className="in" style={{ width: '100%' }} value={t} onChange={(e) => setT(e.target.value)} onBlur={() => t !== props.value && props.onCommit(t)} onKeyDown={(e) => e.key === 'Enter' && props.onCommit(t)} />;
}
