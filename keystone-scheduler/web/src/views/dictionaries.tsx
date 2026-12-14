import { useMemo, useState } from 'react';
import {
  FORMULA_FUNCTIONS,
  checkFormula,
  fieldValue,
  makeFieldCtx,
  type ActivityCodeType,
  type Calendar,
  type CostAccount,
  type FieldCtx,
  type Project,
  type UdfDef,
} from '@keystone/engine';
import { Modal } from '../App';
import { fmtField, uid } from '../util';

// ---------------------------------------------------------------- Activity codes
export function CodesDialog(props: { project?: Project; types?: ActivityCodeType[]; title?: string; onSave: (types: ActivityCodeType[]) => void; onClose: () => void }) {
  const [types, setTypes] = useState<ActivityCodeType[]>(structuredClone(props.types ?? props.project?.codeTypes ?? []));
  const [sel, setSel] = useState<string | null>(types[0]?.id ?? null);
  const t = types.find((x) => x.id === sel);
  const setT = (patch: Partial<ActivityCodeType>) => setTypes(types.map((x) => (x.id === sel ? { ...x, ...patch } : x)));
  const usage = (valueId: string) => (props.project?.activities || []).filter((a) => Object.values(a.codes || {}).includes(valueId)).length;
  return (
    <Modal
      title={props.title ?? 'Activity Codes'}
      width={860}
      onClose={props.onClose}
      footer={
        <>
          <button className="btn" onClick={props.onClose}>Cancel</button>
          <button className="btn primary" onClick={() => props.onSave(types)}>Save</button>
        </>
      }
    >
      <div className="split2" style={{ height: 420 }}>
        <div className="list">
          {types.map((x) => (
            <div key={x.id} className={x.id === sel ? 'on' : ''} onClick={() => setSel(x.id)}>
              {x.name} <span className="muted">({x.values.length})</span>
            </div>
          ))}
          <div className="it">
            <button
              className="btn"
              onClick={() => {
                const n = { id: uid(), name: 'New Code', values: [] };
                setTypes([...types, n]);
                setSel(n.id);
              }}
            >
              + Code type
            </button>
          </div>
        </div>
        {t ? (
          <div style={{ overflow: 'auto' }}>
            <div className="inline" style={{ marginBottom: 8 }}>
              <input className="in" style={{ flex: 1 }} value={t.name} onChange={(e) => setT({ name: e.target.value })} />
              <button className="btn danger" onClick={() => (setTypes(types.filter((x) => x.id !== t.id)), setSel(null))}>Delete code type</button>
            </div>
            <table className="dt">
              <thead>
                <tr><th>Code Value</th><th>Description</th><th>Parent</th><th>Colour</th><th className="num">Used by</th><th /></tr>
              </thead>
              <tbody>
                {t.values.map((v, i) => {
                  const setV = (patch: Partial<typeof v>) => setT({ values: t.values.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
                  return (
                    <tr key={v.id}>
                      <td style={{ width: 110 }}><input className="in" value={v.code} onChange={(e) => setV({ code: e.target.value })} /></td>
                      <td><input className="in" value={v.description} onChange={(e) => setV({ description: e.target.value })} /></td>
                      <td style={{ width: 120 }}>
                        <select className="in" value={v.parentId || ''} onChange={(e) => setV({ parentId: e.target.value || null })}>
                          <option value="">—</option>
                          {t.values.filter((x) => x.id !== v.id).map((x) => <option key={x.id} value={x.id}>{x.code}</option>)}
                        </select>
                      </td>
                      <td style={{ width: 60 }}><input type="color" value={v.color || '#888888'} onChange={(e) => setV({ color: e.target.value })} /></td>
                      <td className="num">{usage(v.id)}</td>
                      <td><button className="btn danger" onClick={() => setT({ values: t.values.filter((x) => x.id !== v.id) })}>✕</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <button className="btn" style={{ marginTop: 8 }} onClick={() => setT({ values: [...t.values, { id: uid(), code: `V${t.values.length + 1}`, description: '' }] })}>+ Code value</button>
          </div>
        ) : (
          <p className="muted">Create a code type such as Responsibility, Area, Phase or Subcontractor, then add its values. Assign codes to activities on the Codes tab of the activity details, and group or filter by them.</p>
        )}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- UDFs
export function UdfDialog(props: { project: Project; calendars: Calendar[]; ctx: FieldCtx; startNewFormula?: boolean; onSave: (udfs: UdfDef[], addColumnKey?: string) => void; onClose: () => void }) {
  const [udfs, setUdfs] = useState<UdfDef[]>(structuredClone(props.project.udfs || []));
  const [edit, setEdit] = useState<UdfDef | null>(props.startNewFormula ? { id: uid(), name: '', dataType: 'Formula', formula: '', format: 'Number', decimals: 2 } : null);
  const [addCol, setAddCol] = useState<string | undefined>(undefined);

  if (edit) return <UdfEditor project={props.project} calendars={props.calendars} udf={edit} others={udfs} onCancel={() => (props.startNewFormula && !udfs.some((u) => u.id === edit.id) ? props.onClose() : setEdit(null))} onOk={(u, add) => {
    const n = udfs.some((x) => x.id === u.id) ? udfs.map((x) => (x.id === u.id ? u : x)) : [...udfs, u];
    setUdfs(n);
    setEdit(null);
    if (add) setAddCol(`udf:${u.id}`);
    if (props.startNewFormula) props.onSave(n, add ? `udf:${u.id}` : undefined);
  }} />;

  return (
    <Modal
      title="User Defined Fields (Activities)"
      width={760}
      onClose={props.onClose}
      footer={
        <>
          <button className="btn" style={{ marginRight: 'auto' }} onClick={() => setEdit({ id: uid(), name: '', dataType: 'Text' })}>+ New field…</button>
          <button className="btn" style={{ marginRight: 'auto' }} onClick={() => setEdit({ id: uid(), name: '', dataType: 'Formula', formula: '', format: 'Number', decimals: 2 })}>+ New formula field…</button>
          <button className="btn" onClick={props.onClose}>Cancel</button>
          <button className="btn primary" onClick={() => props.onSave(udfs, addCol)}>Save</button>
        </>
      }
    >
      <table className="dt">
        <thead>
          <tr><th>Title</th><th>Data Type</th><th>Formula</th><th /></tr>
        </thead>
        <tbody>
          {udfs.map((u) => (
            <tr key={u.id}>
              <td>{u.name}</td>
              <td>{u.dataType}{u.dataType === 'Formula' && u.format ? ` (${u.format})` : ''}</td>
              <td className="muted" style={{ maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis' }}>{u.formula}</td>
              <td className="inline">
                <button className="btn" onClick={() => setEdit(structuredClone(u))}>Modify</button>
                <button className="btn danger" onClick={() => setUdfs(udfs.filter((x) => x.id !== u.id))}>Delete</button>
              </td>
            </tr>
          ))}
          {!udfs.length && <tr><td colSpan={4} className="muted">No user defined fields yet.</td></tr>}
        </tbody>
      </table>
      <p className="muted">Text, number, cost, date and indicator fields are typed in per activity (Activity Details → UDFs, or double-click the column). Formula fields are calculated from other columns and can be used as columns, in filters and in Excel export.</p>
    </Modal>
  );
}

function UdfEditor(props: { project: Project; calendars: Calendar[]; udf: UdfDef; others: UdfDef[]; onCancel: () => void; onOk: (u: UdfDef, addColumn: boolean) => void }) {
  const [u, setU] = useState<UdfDef>(props.udf);
  const [q, setQ] = useState('');
  const [addColumn, setAddColumn] = useState(true);
  // build a context that includes this (draft) formula so the preview evaluates it
  const ctx = useMemo(
    () => makeFieldCtx({ project: { ...props.project, udfs: [...props.others.filter((x) => x.id !== u.id), u] }, calendars: props.calendars }),
    [props.project, props.calendars, props.others, u],
  );
  const err = u.dataType === 'Formula' ? (u.formula?.trim() ? checkFormula(u.formula, ctx) : 'Enter a formula') : null;
  const self = ctx.fields.get(`udf:${u.id}`);
  const sample = props.project.activities.filter((a) => a.type !== 'WBSSummary').slice(0, 6);
  const fields = [...ctx.fields.values()].filter((f) => f.key !== `udf:${u.id}` && (!q || f.label.toLowerCase().includes(q.toLowerCase())));
  const insert = (label: string) => setU({ ...u, formula: `${u.formula || ''}${u.formula && !/\s$/.test(u.formula) ? ' ' : ''}[${label}]` });
  const dup = props.others.some((x) => x.id !== u.id && x.name.trim().toLowerCase() === u.name.trim().toLowerCase()) || ctx.byLabel.get(u.name.trim().toLowerCase())?.key.startsWith('udf:') === false;
  return (
    <Modal
      title={u.dataType === 'Formula' ? 'Formula Field' : 'User Defined Field'}
      width={900}
      onClose={props.onCancel}
      footer={
        <>
          {u.dataType === 'Formula' && (
            <label className="chk" style={{ marginRight: 'auto' }}>
              <input type="checkbox" checked={addColumn} onChange={(e) => setAddColumn(e.target.checked)} /> Add as a column to the current layout
            </label>
          )}
          <button className="btn" onClick={props.onCancel}>Cancel</button>
          <button className="btn primary" disabled={!u.name.trim() || dup || !!(u.dataType === 'Formula' && err)} onClick={() => props.onOk({ ...u, name: u.name.trim() }, u.dataType === 'Formula' && addColumn)}>
            OK
          </button>
        </>
      }
    >
      <div className="form" style={{ gridTemplateColumns: '2fr 1fr 1fr 1fr' }}>
        <label><span>Title (column name)</span><input className="in" autoFocus value={u.name} onChange={(e) => setU({ ...u, name: e.target.value })} style={{ borderColor: dup ? 'var(--neg)' : undefined }} /></label>
        <label>
          <span>Data type</span>
          <select className="in" value={u.dataType} onChange={(e) => setU({ ...u, dataType: e.target.value as UdfDef['dataType'] })}>
            {['Text', 'Number', 'Cost', 'Date', 'Indicator', 'Formula'].map((t) => <option key={t}>{t}</option>)}
          </select>
        </label>
        {u.dataType === 'Formula' && (
          <>
            <label>
              <span>Show result as</span>
              <select className="in" value={u.format || 'Number'} onChange={(e) => setU({ ...u, format: e.target.value as UdfDef['format'] })}>
                <option>Number</option>
                <option>Percent</option>
                <option>Cost</option>
                <option>Days</option>
              </select>
            </label>
            <label><span>Decimals</span><input className="in" type="number" min={0} max={6} value={u.decimals ?? 2} onChange={(e) => setU({ ...u, decimals: Number(e.target.value) })} /></label>
          </>
        )}
      </div>
      {dup && <p className="neg">A column with this name already exists.</p>}
      {u.dataType === 'Formula' && (
        <div className="formula">
          <div>
            <label className="muted">Formula</label>
            <textarea className="in mono" rows={4} style={{ width: '100%' }} value={u.formula || ''} onChange={(e) => setU({ ...u, formula: e.target.value })} placeholder="e.g. ([Original Duration] - [Remaining Duration]) / [Original Duration] * 100" />
            <div className={err ? 'neg' : 'pos'} style={{ minHeight: 18 }}>{err ? err : '✔ Formula is valid'}</div>
            <div className="muted" style={{ margin: '6px 0' }}>
              Operators + − × ÷ ^ & (join text), comparisons = &lt;&gt; &lt; &lt;= &gt; &gt;=. Functions: {FORMULA_FUNCTIONS}.<br />
              Durations and float are in days, dates are day numbers (so <code>[Finish] - [BL Project Finish]</code> gives calendar days), percents are 0–100.
            </div>
            <div className="muted" style={{ marginBottom: 4 }}>Examples (click to use):</div>
            <div className="chips">
              {[
                ['Duration % (from durations)', '([Original Duration] - [Remaining Duration]) / [Original Duration] * 100'],
                ['Earned %', '[Earned Value Cost] / [BL Budget at Completion] * 100'],
                ['Progress gap % (schedule − actual)', '[Schedule % Complete] - [Activity % Complete]'],
                ['Days late vs baseline', 'IF(ISBLANK([BL Project Finish]), BLANK(), [Finish] - [BL Project Finish])'],
                ['Productivity (qty/day)', '[Quantity] / [Actual Duration]'],
                ['Float status', 'IF([Total Float] < 0, "Late", IF([Total Float] <= 10, "Near critical", "OK"))'],
              ]
                .filter(([, f]) => !f.includes('[Quantity]') || ctx.byLabel.has('quantity'))
                .map(([l, f]) => (
                  <button key={l} className="btn" onClick={() => setU({ ...u, formula: f })}>{l}</button>
                ))}
            </div>
            {!err && self && (
              <table className="dt" style={{ marginTop: 10 }}>
                <thead><tr><th>Preview: Activity</th><th className="num">{u.name || 'Result'}</th></tr></thead>
                <tbody>
                  {sample.map((a) => (
                    <tr key={a.id}><td>{a.code} {a.name}</td><td className="num">{fmtField(self, fieldValue(self, a, ctx), ctx.hpd(a), props.project.currency || '')}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <div>
            <input className="in" placeholder="Find a field…" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: '100%', marginBottom: 4 }} />
            <div className="list" style={{ height: 330 }}>
              {fields.map((f) => (
                <div key={f.key} className="it" onClick={() => insert(f.label)} title="Click to insert">{f.label}</div>
              ))}
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------- Cost accounts
export function CostAccountsDialog(props: { project: Project; onSave: (accts: CostAccount[]) => void; onClose: () => void }) {
  const [list, setList] = useState<CostAccount[]>(structuredClone(props.project.costAccounts || []));
  return (
    <Modal
      title="Cost Accounts"
      width={620}
      onClose={props.onClose}
      footer={
        <>
          <button className="btn" style={{ marginRight: 'auto' }} onClick={() => setList([...list, { id: uid(), code: String((list.length + 1) * 100), name: 'New Account', parentId: null }])}>+ Account</button>
          <button className="btn" onClick={props.onClose}>Cancel</button>
          <button className="btn primary" onClick={() => props.onSave(list)}>Save</button>
        </>
      }
    >
      <table className="dt">
        <thead><tr><th>Cost Account ID</th><th>Name</th><th>Parent</th><th /></tr></thead>
        <tbody>
          {list.map((c, i) => {
            const set = (patch: Partial<CostAccount>) => setList(list.map((x, j) => (j === i ? { ...x, ...patch } : x)));
            return (
              <tr key={c.id}>
                <td style={{ width: 120 }}><input className="in" value={c.code} onChange={(e) => set({ code: e.target.value })} /></td>
                <td><input className="in" value={c.name} onChange={(e) => set({ name: e.target.value })} /></td>
                <td style={{ width: 140 }}>
                  <select className="in" value={c.parentId || ''} onChange={(e) => set({ parentId: e.target.value || null })}>
                    <option value="">—</option>
                    {list.filter((x) => x.id !== c.id).map((x) => <option key={x.id} value={x.id}>{x.code} {x.name}</option>)}
                  </select>
                </td>
                <td><button className="btn danger" onClick={() => setList(list.filter((x) => x.id !== c.id))}>✕</button></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Modal>
  );
}
