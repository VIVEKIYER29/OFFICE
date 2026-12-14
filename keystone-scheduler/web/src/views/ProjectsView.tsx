import { useEffect, useRef, useState } from 'react';
import type { Calendar, Portfolio, Project, TreeItem } from '@keystone/engine';
import { useDict } from './p6common';
import { ProjectDetails } from './ProjectDetails';
import { api, type ProjectSummary } from '../api';
import { Modal, type Notify } from '../App';
import { fmtDate } from '../util';

export function ProjectsView(props: {
  projects: ProjectSummary[];
  calendars: Calendar[];
  reload: () => void;
  reloadEnterprise: () => void;
  open: (id: string) => void;
  currentId: string | null;
  notify: Notify;
}) {
  const { projects, calendars, reload, notify } = props;
  const [sel, setSel] = useState<string | null>(props.currentId);
  const [creating, setCreating] = useState(false);
  const eps = useDict<TreeItem[]>('eps');
  const portfolios = useDict<Portfolio[]>('portfolios');
  const [pf, setPf] = useState('');
  const shown = projects.filter((p) => !pf || portfolios.find((x) => x.id === pf)?.projectIds.includes(p.id));
  // EPS tree rows with their projects (P6 Projects window)
  type PRow = { kind: 'eps'; it: TreeItem; d: number; n: number } | { kind: 'p'; p: (typeof projects)[number]; d: number };
  const prow: PRow[] = [];
  if (eps.length) {
    const epsIds = new Set(eps.map((e) => e.id));
    const countUnder = (id: string): number => shown.filter((p) => p.epsId === id).length + eps.filter((e) => e.parentId === id).reduce((t, e) => t + countUnder(e.id), 0);
    const walk = (pid: string | null, d: number) => {
      for (const e of eps.filter((x) => (x.parentId ?? null) === pid)) {
        prow.push({ kind: 'eps', it: e, d, n: countUnder(e.id) });
        shown.filter((p) => p.epsId === e.id).forEach((p) => prow.push({ kind: 'p', p, d: d + 1 }));
        walk(e.id, d + 1);
      }
    };
    walk(null, 0);
    shown.filter((p) => !p.epsId || !epsIds.has(p.epsId)).forEach((p) => prow.push({ kind: 'p', p, d: 0 }));
  } else shown.forEach((p) => prow.push({ kind: 'p', p, d: 0 }));
  // full project for the details panel (P6 Projects window bottom layout)
  const [full, setFull] = useState<Project | null>(null);
  const [draft, setDraft] = useState<Project | null>(null);
  useEffect(() => {
    setFull(null);
    setDraft(null);
    if (!sel) return;
    api.project(sel).then((p) => (setFull(p), setDraft(p))).catch(() => undefined);
  }, [sel]);
  const dirty = !!draft && !!full && JSON.stringify(draft) !== JSON.stringify(full);
  const saveDetails = async () => {
    if (!draft) return;
    try {
      const fresh = await api.project(draft.id); // keep activities etc. current, apply only the detail fields
      const KEYS: (keyof Project)[] = ['code', 'name', 'status', 'responsibleManager', 'client', 'location', 'currency', 'description', 'plannedStart', 'mustFinishBy', 'anticipatedStart', 'anticipatedFinish', 'notebook', 'defaults', 'defaultCalendarId', 'scheduleOptions', 'epsId', 'obsId', 'projectCodes', 'funding'];
      const saved = await api.saveProject({ ...fresh, ...Object.fromEntries(KEYS.map((k) => [k, draft[k]])) });
      setFull(saved);
      setDraft(saved);
      reload();
      notify('Project details saved');
    } catch (e) {
      notify((e as Error).message, true);
    }
  };
  const fileRef = useRef<HTMLInputElement>(null);
  const [form, setForm] = useState({ code: '', name: '', plannedStart: new Date().toISOString().slice(0, 10), mustFinishBy: '', defaultCalendarId: '', currency: 'OMR' });

  const doImport = async (f: File) => {
    try {
      const text = await f.text();
      const r = await api.importXer(text);
      reload();
      props.reloadEnterprise();
      notify(`Imported ${r.projects.map((p) => `${p.code} (${p.activities} activities)`).join(', ')}; ${r.calendars} calendars, ${r.resources} resources.${r.warnings.length ? ` ${r.warnings.length} warnings.` : ''}`);
    } catch (e) {
      notify((e as Error).message, true);
    }
  };

  const create = async () => {
    try {
      const p = await api.createProject({
        code: form.code || 'NEW',
        name: form.name || 'New Project',
        plannedStart: form.plannedStart + 'T08:00',
        mustFinishBy: form.mustFinishBy ? form.mustFinishBy + 'T17:00' : null,
        defaultCalendarId: form.defaultCalendarId || calendars[0]?.id,
        currency: form.currency,
      });
      setCreating(false);
      await reload();
      props.open(p.id);
    } catch (e) {
      notify((e as Error).message, true);
    }
  };

  return (
    <>
      <div className="toolbar">
        <button className="btn primary" onClick={() => setCreating(true)}>+ New Project</button>
        <button className="btn" disabled={!sel} onClick={() => sel && props.open(sel)}>Open</button>
        <button className="btn" disabled={!sel} onClick={async () => sel && (await api.copyProject(sel), reload(), notify('Project copied'))}>Copy</button>
        <button
          className="btn danger"
          disabled={!sel}
          onClick={async () => {
            const p = projects.find((x) => x.id === sel);
            if (p && confirm(`Delete project ${p.code} and its baselines? This cannot be undone.`)) {
              await api.deleteProject(p.id);
              setSel(null);
              reload();
            }
          }}
        >
          Delete
        </button>
        <div className="sep" />
        <button className="btn" onClick={() => fileRef.current?.click()}>Import XER…</button>
        <select className="in" value={pf} onChange={(e) => setPf(e.target.value)} title="Enterprise → Project Portfolios">
          <option value="">All projects</option>
          {portfolios.map((x) => <option key={x.id} value={x.id}>Portfolio: {x.name}</option>)}
        </select>
        <input ref={fileRef} type="file" accept=".xer,.txt" hidden onChange={(e) => e.target.files?.[0] && doImport(e.target.files[0])} />
        <a className="btn" style={{ textDecoration: 'none', pointerEvents: sel ? 'auto' : 'none', opacity: sel ? 1 : 0.5 }} href={sel ? `/api/projects/${sel}/export/xer` : undefined}>
          Export XER
        </a>
      </div>
      <div className="page">
        <div className="card" style={{ padding: 0 }}>
          <table className="dt">
            <thead>
              <tr>
                <th>Project ID</th>
                <th>Project Name</th>
                <th>Planned Start</th>
                <th>Data Date</th>
                <th>Finish</th>
                <th>Must Finish By</th>
                <th className="num">Activities</th>
                <th>Last Scheduled</th>
              </tr>
            </thead>
            <tbody>
              {prow.map((r) =>
                r.kind === 'eps' ? (
                  <tr key={'e' + r.it.id} style={{ background: '#f6eddc' }}>
                    <td colSpan={8} style={{ paddingLeft: 8 + r.d * 16 }}>
                      <b>📁 {r.it.code ? `${r.it.code} ` : ''}{r.it.name}</b> <span className="muted">({r.n})</span>
                    </td>
                  </tr>
                ) : (
                <tr key={r.p.id} className={sel === r.p.id ? 'sel' : ''} onClick={() => setSel(r.p.id)} onDoubleClick={() => props.open(r.p.id)}>
                  <td style={{ paddingLeft: 8 + r.d * 16 }}><b>{r.p.code}</b></td>
                  <td>{r.p.name}</td>
                  <td>{fmtDate(r.p.plannedStart)}</td>
                  <td>{fmtDate(r.p.dataDate)}</td>
                  <td>{fmtDate(r.p.scheduledFinish)}</td>
                  <td>{fmtDate(r.p.mustFinishBy)}</td>
                  <td className="num">{r.p.activityCount}</td>
                  <td className="muted">{r.p.lastScheduled ? new Date(r.p.lastScheduled).toLocaleString() : '—'}</td>
                </tr>
                ),
              )}
              {!projects.length && (
                <tr>
                  <td colSpan={8} className="muted" style={{ padding: 20 }}>No projects yet. Create one or import a P6 XER file.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="muted">Double-click a project to open it. XER import brings in WBS, activities, relationships, calendars, resources and assignments; the project is rescheduled on import.</p>
        {draft && (
          <div className="card" style={{ padding: 0 }}>
            <div className="inline" style={{ justifyContent: 'space-between', padding: '8px 12px 0' }}>
              <h3 style={{ margin: 0 }}>{draft.code} — {draft.name}</h3>
              <span className="inline">
                {dirty && <span className="muted">Unsaved changes</span>}
                <button className="btn" disabled={!dirty} onClick={() => setDraft(full)}>Revert</button>
                <button className="btn primary" disabled={!dirty} onClick={saveDetails}>Save</button>
              </span>
            </div>
            <ProjectDetails project={draft} calendars={calendars} compact onChange={(patch) => setDraft((d) => (d ? { ...d, ...patch } : d))} />
          </div>
        )}
      </div>
      {creating && (
        <Modal
          title="New Project"
          onClose={() => setCreating(false)}
          footer={
            <>
              <button className="btn" onClick={() => setCreating(false)}>Cancel</button>
              <button className="btn primary" onClick={create}>Create</button>
            </>
          }
        >
          <div className="form">
            <label><span>Project ID</span><input className="in" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} /></label>
            <label><span>Project Name</span><input className="in" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
            <label><span>Planned Start</span><input className="in" type="date" value={form.plannedStart} onChange={(e) => setForm({ ...form, plannedStart: e.target.value })} /></label>
            <label><span>Must Finish By (optional)</span><input className="in" type="date" value={form.mustFinishBy} onChange={(e) => setForm({ ...form, mustFinishBy: e.target.value })} /></label>
            <label>
              <span>Default Calendar</span>
              <select className="in" value={form.defaultCalendarId} onChange={(e) => setForm({ ...form, defaultCalendarId: e.target.value })}>
                {calendars.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            <label><span>Currency</span><input className="in" value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })} /></label>
          </div>
        </Modal>
      )}
    </>
  );
}
