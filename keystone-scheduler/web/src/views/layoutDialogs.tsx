import { useMemo, useState } from 'react';
import { BUILTIN_FILTERS, FILTER_OPS, type FieldCtx, type FieldDef, type Filter, type FilterRule, type Layout, type Project } from '@keystone/engine';
import { Modal } from '../App';
import { uid } from '../util';

export const DEFAULT_LAYOUT: Layout = {
  id: 'default',
  name: 'Classic Schedule Layout',
  columns: [
    { key: 'code', width: 96 },
    { key: 'name', width: 250 },
    { key: 'od', width: 62 },
    { key: 'rd', width: 66 },
    { key: 'pct', width: 62 },
    { key: 'start', width: 92 },
    { key: 'finish', width: 92 },
    { key: 'tf', width: 56 },
    { key: 'ff', width: 56 },
    { key: 'bl1f', width: 92 },
    { key: 'vbl1f', width: 66 },
  ],
  groupBy: 'wbs',
  sort: [],
  filterIds: [],
  filterMatch: 'all',
  pixelsPerDay: 6,
  bars: { relationships: true, float: false, baseline: true, progress: false, labels: true, spotlight: false },
  baselineCompareId: null,
};

// ---------------------------------------------------------------- Columns
export function ColumnsDialog(props: {
  layout: Layout;
  ctx: FieldCtx;
  onApply: (cols: Layout['columns']) => void;
  onNewFormula: () => void;
  onClose: () => void;
}) {
  const [cols, setCols] = useState(props.layout.columns);
  const [q, setQ] = useState('');
  const [selAvail, setSelAvail] = useState<string | null>(null);
  const [selCol, setSelCol] = useState<string | null>(null);
  const all = [...props.ctx.fields.values()];
  const groups = useMemo(() => {
    const m = new Map<string, FieldDef[]>();
    for (const f of all) {
      if (cols.some((c) => c.key === f.key)) continue;
      if (q && !f.label.toLowerCase().includes(q.toLowerCase())) continue;
      if (!m.has(f.group)) m.set(f.group, []);
      m.get(f.group)!.push(f);
    }
    return [...m.entries()];
  }, [all, cols, q]);
  const add = (k: string | null) => {
    if (!k) return;
    const f = props.ctx.fields.get(k)!;
    const at = selCol ? cols.findIndex((c) => c.key === selCol) + 1 : cols.length;
    setCols([...cols.slice(0, at), { key: k, width: f.width }, ...cols.slice(at)]);
    setSelCol(k);
    setSelAvail(null);
  };
  const remove = (k: string | null) => k && k !== 'code' && setCols(cols.filter((c) => c.key !== k));
  const move = (d: number) => {
    if (!selCol) return;
    const i = cols.findIndex((c) => c.key === selCol);
    const j = i + d;
    if (j < 0 || j >= cols.length) return;
    const n = [...cols];
    [n[i], n[j]] = [n[j], n[i]];
    setCols(n);
  };
  return (
    <Modal
      title="Columns"
      width={820}
      onClose={props.onClose}
      footer={
        <>
          <button className="btn" onClick={props.onNewFormula} style={{ marginRight: 'auto' }}>+ New formula column…</button>
          <button className="btn" onClick={() => setCols(DEFAULT_LAYOUT.columns)}>Default</button>
          <button className="btn" onClick={props.onClose}>Cancel</button>
          <button className="btn primary" onClick={() => props.onApply(cols)}>Apply</button>
        </>
      }
    >
      <div className="picker">
        <div>
          <div className="inline" style={{ marginBottom: 6 }}>
            <b style={{ flex: 1 }}>Available Options</b>
            <input className="in" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 160 }} />
          </div>
          <div className="list tall">
            {groups.map(([g, fs]) => (
              <div key={g} className="grp">
                <div className="gh">{g}</div>
                {fs.map((f) => (
                  <div key={f.key} className={'it' + (selAvail === f.key ? ' on' : '')} title={f.description} onClick={() => setSelAvail(f.key)} onDoubleClick={() => add(f.key)}>
                    {f.label}
                    {f.group === 'User Defined Fields' && f.description ? <span className="muted"> ƒ</span> : null}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
        <div className="mid">
          <button className="btn" onClick={() => add(selAvail)} disabled={!selAvail}>›</button>
          <button className="btn" onClick={() => remove(selCol)} disabled={!selCol || selCol === 'code'}>‹</button>
          <button className="btn" onClick={() => move(-1)} disabled={!selCol}>▲</button>
          <button className="btn" onClick={() => move(1)} disabled={!selCol}>▼</button>
        </div>
        <div>
          <b style={{ display: 'block', marginBottom: 6, lineHeight: '26px' }}>Selected Options</b>
          <div className="list tall">
            {cols.map((c) => (
              <div key={c.key} className={'it' + (selCol === c.key ? ' on' : '')} onClick={() => setSelCol(c.key)} onDoubleClick={() => remove(c.key)}>
                {props.ctx.fields.get(c.key)?.label ?? c.key}
              </div>
            ))}
          </div>
        </div>
      </div>
      <p className="muted">Double-click to add or remove. In the activity table you can also drag a column edge to resize it, drag a header to move it, and click a header to sort (Shift+click for a second sort key).</p>
    </Modal>
  );
}

// ---------------------------------------------------------------- Filters
export function FiltersDialog(props: {
  project: Project;
  layout: Layout;
  ctx: FieldCtx;
  onApply: (filterIds: string[], match: 'all' | 'any', userFilters: Filter[]) => void;
  onClose: () => void;
}) {
  const [userFilters, setUserFilters] = useState<Filter[]>(props.project.filters || []);
  const [on, setOn] = useState<string[]>(props.layout.filterIds);
  const [match, setMatch] = useState(props.layout.filterMatch);
  const [edit, setEdit] = useState<Filter | null>(null);
  const toggle = (id: string) => setOn(on.includes(id) ? on.filter((x) => x !== id) : [...on, id]);
  const fields = [...props.ctx.fields.values()].sort((a, b) => a.label.localeCompare(b.label));
  if (edit)
    return (
      <Modal
        title={edit.name ? `Filter: ${edit.name}` : 'New Filter'}
        width={760}
        onClose={() => setEdit(null)}
        footer={
          <>
            <button className="btn" onClick={() => setEdit(null)}>Cancel</button>
            <button
              className="btn primary"
              disabled={!edit.name.trim()}
              onClick={() => {
                const exists = userFilters.some((f) => f.id === edit.id);
                setUserFilters(exists ? userFilters.map((f) => (f.id === edit.id ? edit : f)) : [...userFilters, edit]);
                if (!exists) setOn([...on, edit.id]);
                setEdit(null);
              }}
            >
              OK
            </button>
          </>
        }
      >
        <div className="inline" style={{ marginBottom: 10 }}>
          <input className="in" placeholder="Filter name" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} style={{ flex: 1 }} />
          <select className="in" value={edit.match} onChange={(e) => setEdit({ ...edit, match: e.target.value as Filter['match'] })}>
            <option value="all">All of the following</option>
            <option value="any">Any of the following</option>
          </select>
        </div>
        <table className="dt">
          <thead>
            <tr><th>Parameter</th><th>Is</th><th>Value</th><th /></tr>
          </thead>
          <tbody>
            {edit.rules.map((r, i) => {
              const f = props.ctx.fields.get(r.field);
              const need = FILTER_OPS.find((o) => o.v === r.op)?.needsValue !== false;
              const set = (patch: Partial<FilterRule>) => setEdit({ ...edit, rules: edit.rules.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
              return (
                <tr key={i}>
                  <td style={{ width: 240 }}>
                    <select className="in" value={r.field} onChange={(e) => set({ field: e.target.value })}>
                      {fields.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
                    </select>
                  </td>
                  <td style={{ width: 190 }}>
                    <select className="in" value={r.op} onChange={(e) => set({ op: e.target.value as FilterRule['op'] })}>
                      {FILTER_OPS.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
                    </select>
                  </td>
                  <td>
                    {need && (
                      <input
                        className="in"
                        value={r.value ?? ''}
                        onChange={(e) => set({ value: e.target.value })}
                        placeholder={f?.type === 'date' ? 'YYYY-MM-DD or @DD+14' : f?.type === 'duration' || f?.type === 'float' ? 'days' : f?.type === 'bool' ? 'true / false' : ''}
                      />
                    )}
                  </td>
                  <td style={{ width: 40 }}><button className="btn danger" onClick={() => setEdit({ ...edit, rules: edit.rules.filter((_, j) => j !== i) })}>✕</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <button className="btn" style={{ marginTop: 8 }} onClick={() => setEdit({ ...edit, rules: [...edit.rules, { field: 'tf', op: 'lt', value: '0' }] })}>+ Add rule</button>
        <p className="muted">Dates can be absolute (2027-03-31) or relative to the data date: @DD, @DD+14, @DD-7. Durations and float are in days.</p>
      </Modal>
    );
  return (
    <Modal
      title="Filters"
      width={640}
      onClose={props.onClose}
      footer={
        <>
          <button className="btn" style={{ marginRight: 'auto' }} onClick={() => setEdit({ id: uid(), name: '', match: 'all', rules: [{ field: 'tf', op: 'lt', value: '0' }] })}>+ New filter…</button>
          <button className="btn" onClick={() => setOn([])}>Show all activities</button>
          <button className="btn" onClick={props.onClose}>Cancel</button>
          <button className="btn primary" onClick={() => props.onApply(on, match, userFilters)}>Apply</button>
        </>
      }
    >
      <div className="inline" style={{ marginBottom: 8 }}>
        Show activities that match
        <select className="in" value={match} onChange={(e) => setMatch(e.target.value as 'all' | 'any')}>
          <option value="all">all selected filters</option>
          <option value="any">any selected filter</option>
        </select>
      </div>
      <div className="list" style={{ maxHeight: 420 }}>
        <div className="gh">Default filters</div>
        {BUILTIN_FILTERS.map((f) => (
          <label key={f.id} className="it chkrow">
            <input type="checkbox" checked={on.includes(f.id)} onChange={() => toggle(f.id)} /> {f.name}
          </label>
        ))}
        <div className="gh">User filters</div>
        {userFilters.map((f) => (
          <label key={f.id} className="it chkrow">
            <input type="checkbox" checked={on.includes(f.id)} onChange={() => toggle(f.id)} /> <span style={{ flex: 1 }}>{f.name}</span>
            <button className="btn" onClick={(e) => (e.preventDefault(), setEdit(f))}>Modify</button>
            <button className="btn danger" onClick={(e) => (e.preventDefault(), setUserFilters(userFilters.filter((x) => x.id !== f.id)), setOn(on.filter((x) => x !== f.id)))}>Delete</button>
          </label>
        ))}
        {!userFilters.length && <div className="it muted">None yet – click “New filter…”.</div>}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- Group & Sort
export function GroupSortDialog(props: { layout: Layout; ctx: FieldCtx; project: Project; onApply: (groupBy: string, sort: Layout['sort']) => void; onClose: () => void }) {
  const [groupBy, setGroupBy] = useState(props.layout.groupBy);
  const [sort, setSort] = useState(props.layout.sort);
  const fields = [...props.ctx.fields.values()].sort((a, b) => a.label.localeCompare(b.label));
  const groupFields = ['type', 'status', 'calendar', 'floatPath', 'critical', 'durationType', 'cstr', 'pctType', 'levelPri'];
  return (
    <Modal
      title="Group and Sort"
      width={560}
      onClose={props.onClose}
      footer={
        <>
          <button className="btn" onClick={props.onClose}>Cancel</button>
          <button className="btn primary" onClick={() => props.onApply(groupBy, sort)}>Apply</button>
        </>
      }
    >
      <fieldset>
        <legend>Group by</legend>
        <select className="in" value={groupBy} onChange={(e) => setGroupBy(e.target.value)} style={{ width: '100%' }}>
          <option value="wbs">WBS</option>
          <option value="none">&lt;None&gt;</option>
          {(props.project.codeTypes || []).length > 0 && (
            <optgroup label="Activity codes">
              {(props.project.codeTypes || []).map((t) => <option key={t.id} value={`code:${t.id}`}>{t.name}</option>)}
            </optgroup>
          )}
          <optgroup label="Fields">
            {groupFields.map((k) => <option key={k} value={k}>{props.ctx.fields.get(k)?.label}</option>)}
            {(props.project.udfs || []).filter((u) => u.dataType === 'Text' || u.dataType === 'Indicator').map((u) => <option key={u.id} value={`udf:${u.id}`}>{u.name}</option>)}
          </optgroup>
        </select>
      </fieldset>
      <fieldset>
        <legend>Sort (within each group)</legend>
        {sort.map((s, i) => (
          <div key={i} className="inline" style={{ marginBottom: 6 }}>
            <span className="muted" style={{ width: 54 }}>{i === 0 ? 'Sort by' : 'then by'}</span>
            <select className="in" style={{ flex: 1 }} value={s.key} onChange={(e) => setSort(sort.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)))}>
              {fields.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
            </select>
            <select className="in" value={s.dir} onChange={(e) => setSort(sort.map((x, j) => (j === i ? { ...x, dir: e.target.value as 'asc' | 'desc' } : x)))}>
              <option value="asc">Ascending</option>
              <option value="desc">Descending</option>
            </select>
            <button className="btn danger" onClick={() => setSort(sort.filter((_, j) => j !== i))}>✕</button>
          </div>
        ))}
        <button className="btn" onClick={() => setSort([...sort, { key: 'start', dir: 'asc' }])}>+ Add sort key</button>
        {!sort.length && <p className="muted">No sort: activities are ordered by start date, then Activity ID.</p>}
      </fieldset>
    </Modal>
  );
}

// ---------------------------------------------------------------- Layouts
export function LayoutsDialog(props: { project: Project; current: Layout; onOpen: (l: Layout) => void; onSave: (layouts: Layout[], activeId: string | null) => void; onClose: () => void }) {
  const [list, setList] = useState<Layout[]>(props.project.layouts || []);
  const [name, setName] = useState('');
  return (
    <Modal title="Layouts" width={560} onClose={props.onClose} footer={<button className="btn" onClick={() => (props.onSave(list, props.project.activeLayoutId ?? null), props.onClose())}>Close</button>}>
      <div className="inline" style={{ marginBottom: 10 }}>
        <input className="in" style={{ flex: 1 }} placeholder="Name for the current layout" value={name} onChange={(e) => setName(e.target.value)} />
        <button
          className="btn primary"
          disabled={!name.trim()}
          onClick={() => {
            const l = { ...structuredClone(props.current), id: uid(), name: name.trim() };
            const n = [...list, l];
            setList(n);
            setName('');
            props.onSave(n, l.id);
          }}
        >
          Save current as…
        </button>
      </div>
      <table className="dt">
        <thead>
          <tr><th>Layout</th><th className="num">Columns</th><th>Group by</th><th /></tr>
        </thead>
        <tbody>
          <tr>
            <td>{DEFAULT_LAYOUT.name} <span className="muted">(built-in)</span></td>
            <td className="num">{DEFAULT_LAYOUT.columns.length}</td>
            <td>WBS</td>
            <td><button className="btn" onClick={() => (props.onOpen(structuredClone(DEFAULT_LAYOUT)), props.onClose())}>Open</button></td>
          </tr>
          {list.map((l) => (
            <tr key={l.id}>
              <td>{l.name}{props.project.activeLayoutId === l.id ? <b> ✔</b> : null}</td>
              <td className="num">{l.columns.length}</td>
              <td>{l.groupBy}</td>
              <td className="inline">
                <button className="btn" onClick={() => (props.onSave(list, l.id), props.onOpen(structuredClone(l)), props.onClose())}>Open</button>
                <button
                  className="btn"
                  onClick={() => {
                    const n = list.map((x) => (x.id === l.id ? { ...structuredClone(props.current), id: l.id, name: l.name } : x));
                    setList(n);
                    props.onSave(n, l.id);
                  }}
                >
                  Overwrite
                </button>
                <button className="btn danger" onClick={() => setList(list.filter((x) => x.id !== l.id))}>Delete</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted">Layouts are saved with the project, so they travel with it (and with the desktop app's backups).</p>
    </Modal>
  );
}
