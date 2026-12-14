/** P6 Enterprise and Admin menus: enterprise dictionaries (EPS, OBS, Roles, codes, curves, …) and Tracking. */
import { useEffect, useMemo, useState } from 'react';
import {
  BUILTIN_CURVES,
  generatePeriods,
  summarizeProject,
  type ActivityCodeType,
  type AdminCategories,
  type AdminPreferences,
  type Calendar,
  type Currency,
  type EnterpriseKey,
  type ExternalApp,
  type FinancialPeriod,
  type Portfolio,
  type Project,
  type ProjectSummary,
  type ResourceCurve,
  type ResourceShift,
  type Role,
  type StepTemplate,
  type StoredImage,
  type TreeItem,
} from '@keystone/engine';
import { api } from '../api';
import { Modal, type Notify } from '../App';
import { fmtDate, money, round, uid } from '../util';
import { CodesDialog } from './dictionaries';
import { getDict, ListEditor, saveDict, useDict, type Col } from './p6common';

export type EnterpriseKind =
  | 'eps'
  | 'obs'
  | 'roles'
  | 'resourceCodes'
  | 'projectCodes'
  | 'roleCodes'
  | 'assignmentCodes'
  | 'fundingSources'
  | 'resourceCurves'
  | 'resourceShifts'
  | 'stepTemplates'
  | 'storedImages'
  | 'currencies'
  | 'financialPeriods'
  | 'adminCategories'
  | 'adminPreferences'
  | 'externalApps'
  | 'portfolios'
  | 'tracking';

const TREE_TITLES: Partial<Record<EnterpriseKind, [string, string]>> = {
  eps: ['Enterprise Project Structure (EPS)', 'The EPS groups projects into a hierarchy (e.g. Company › Division › Marine). Assign a project to an EPS node in Project Details → General; the Projects list groups by it.'],
  obs: ['Organizational Breakdown Structure (OBS)', 'The OBS lists the people / departments responsible for work. Pick an OBS element as Responsible Manager for a project (Project Details) or a WBS element (Project → WBS).'],
  fundingSources: ['Funding Sources', 'Where the money comes from. Assign sources and amounts to a project in Project Details → Funding.'],
};
const CODE_TITLES: Partial<Record<EnterpriseKind, string>> = {
  resourceCodes: 'Resource Codes',
  projectCodes: 'Project Codes',
  roleCodes: 'Role Codes',
  assignmentCodes: 'Assignment Codes',
};

/** One dialog component for every Enterprise / Admin dictionary */
export function EnterpriseDialog(props: { kind: EnterpriseKind; onClose: () => void; notify: Notify; calendars: Calendar[]; onOpenProject?: (id: string) => void }) {
  const { kind, onClose, notify } = props;
  const save = (key: EnterpriseKey, msg: string) => async (rows: unknown) => {
    await saveDict(key, rows);
    notify(msg);
    onClose();
  };
  const tree = TREE_TITLES[kind];
  if (tree)
    return (
      <ListEditor<TreeItem>
        title={tree[0]}
        help={tree[1]}
        tree
        rows={getDict<TreeItem[]>(kind as EnterpriseKey)}
        make={(parentId) => ({ id: uid(), parentId, code: '', name: 'New element' })}
        cols={[
          { key: 'code', label: 'Code', type: 'text', width: 160 },
          { key: 'name', label: 'Name', type: 'text', width: 260 },
          { key: 'description', label: 'Description', type: 'text' },
        ]}
        onSave={save(kind as EnterpriseKey, `${tree[0]} saved.`)}
        onClose={onClose}
      />
    );
  const codeTitle = CODE_TITLES[kind];
  if (codeTitle)
    return (
      <CodesDialog
        title={codeTitle}
        types={getDict<ActivityCodeType[]>(kind as EnterpriseKey)}
        onSave={async (types) => {
          await saveDict(kind as EnterpriseKey, types);
          notify(`${codeTitle} saved.`);
          onClose();
        }}
        onClose={onClose}
      />
    );
  switch (kind) {
    case 'roles':
      return (
        <ListEditor<Role>
          title="Roles"
          help="Job titles / skills. A resource has a primary role (Resources page) and an assignment can say which role the resource works as. Recalculate Assignment Costs uses the role price when an assignment has no resource price."
          rows={getDict<Role[]>('roles')}
          make={() => ({ id: uid(), code: '', name: 'New role', pricePerUnit: 0, maxUnitsPerHour: 1 })}
          cols={[
            { key: 'code', label: 'Role ID', type: 'text', width: 120 },
            { key: 'name', label: 'Role Name', type: 'text', width: 220 },
            { key: 'pricePerUnit', label: 'Price / Unit', type: 'number', width: 110 },
            { key: 'maxUnitsPerHour', label: 'Max Units / Time', type: 'number', width: 120 },
            { key: 'description', label: 'Responsibilities', type: 'text' },
          ]}
          onSave={save('roles', 'Roles saved.')}
          onClose={onClose}
        />
      );
    case 'resourceCurves':
      return <CurvesDialog onClose={onClose} notify={notify} />;
    case 'resourceShifts':
      return (
        <ListEditor<ResourceShift>
          title="Resource Shifts"
          help='Shift periods as "start hour = max units", e.g. "6=4; 14=3; 22=1" (three shifts a day). Assign a shift to a resource on the Resources page.'
          rows={getDict<ResourceShift[]>('resourceShifts')}
          make={() => ({ id: uid(), name: 'Day shift', periods: [{ startHour: 0, maxUnits: 1 }] })}
          cols={[
            { key: 'name', label: 'Shift Name', type: 'text', width: 220 },
            {
              key: 'periods',
              label: 'Shift Periods (start hour = max units)',
              type: 'text',
              get: (r) => r.periods.map((x) => `${x.startHour}=${x.maxUnits}`).join('; '),
              set: (_r, v) => ({
                periods: v
                  .split(/[;,]+/)
                  .map((x) => x.split('=').map((y) => Number(y.trim())))
                  .filter(([h, u]) => Number.isFinite(h) && h >= 0 && h < 24 && Number.isFinite(u))
                  .map(([h, u]) => ({ startHour: h, maxUnits: u }))
                  .sort((a, b) => a.startHour - b.startHour),
              }),
            },
            { key: 'hours', label: 'Hours covered', type: 'readonly', width: 110, show: (r) => `${r.periods.length} shift${r.periods.length === 1 ? '' : 's'}` },
          ]}
          onSave={save('resourceShifts', 'Resource shifts saved.')}
          onClose={onClose}
        />
      );
    case 'stepTemplates':
      return (
        <ListEditor<StepTemplate>
          title="Activity Step Templates"
          help='Steps as "name : weight", separated by semicolons, e.g. "Excavate : 30; Blind : 10; Fix rebar : 30; Pour : 30". Add a template to an activity on the Steps tab.'
          rows={getDict<StepTemplate[]>('stepTemplates')}
          make={() => ({ id: uid(), name: 'New template', steps: [] })}
          cols={[
            { key: 'name', label: 'Template Name', type: 'text', width: 220 },
            {
              key: 'steps',
              label: 'Steps (name : weight; …)',
              type: 'text',
              get: (r) => r.steps.map((x) => `${x.name} : ${x.weight}`).join('; '),
              set: (_r, v) => ({
                steps: v
                  .split(';')
                  .map((x) => x.split(':'))
                  .filter(([n]) => n && n.trim())
                  .map(([n, w]) => ({ name: n.trim(), weight: Number(w) || 1 })),
              }),
            },
            { key: 'n', label: 'Steps', type: 'readonly', width: 60, show: (r) => r.steps.length },
          ]}
          onSave={save('stepTemplates', 'Step templates saved.')}
          onClose={onClose}
        />
      );
    case 'storedImages':
      return (
        <ListEditor<StoredImage>
          title="Stored Images"
          help="Logos and pictures for report and published-page headers (Tools → Report Wizard / Publish)."
          rows={getDict<StoredImage[]>('storedImages')}
          make={() => ({ id: uid(), name: 'Image', dataUrl: '' })}
          cols={[
            { key: 'name', label: 'Name', type: 'text', width: 240 },
            { key: 'img', label: 'Image', type: 'readonly', show: (r) => (r.dataUrl ? <img src={r.dataUrl} alt={r.name} style={{ maxHeight: 40, maxWidth: 200 }} /> : <span className="muted">none</span>) },
          ]}
          tools={(rows, setRows) => (
            <label className="btn">
              Upload image…
              <input
                type="file"
                accept="image/*"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  if (f.size > 1_500_000) return notify('Images up to 1.5 MB please.', true);
                  const rd = new FileReader();
                  rd.onload = () => setRows([...rows, { id: uid(), name: f.name.replace(/\.[^.]+$/, ''), dataUrl: String(rd.result) }]);
                  rd.readAsDataURL(f);
                  e.target.value = '';
                }}
              />
            </label>
          )}
          onSave={save('storedImages', 'Stored images saved.')}
          onClose={onClose}
        />
      );
    case 'currencies':
      return (
        <ListEditor<Currency>
          title="Currencies"
          help="Exchange rate = units of this currency per 1 unit of the base currency. Pick a project's currency in Project Details."
          rows={getDict<Currency[]>('currencies').length ? getDict<Currency[]>('currencies') : DEFAULT_CURRENCIES}
          make={() => ({ id: uid(), code: '', name: '', symbol: '', rate: 1, decimals: 2 })}
          cols={[
            { key: 'code', label: 'Currency ID', type: 'text', width: 100 },
            { key: 'name', label: 'Name', type: 'text', width: 200 },
            { key: 'symbol', label: 'Symbol', type: 'text', width: 80 },
            { key: 'rate', label: 'Exchange Rate', type: 'number', width: 120 },
            { key: 'decimals', label: 'Decimals', type: 'number', width: 80 },
            { key: 'base', label: 'Base', type: 'bool', width: 60 },
          ]}
          onSave={async (rows) => {
            if (rows.filter((r) => r.base).length > 1) throw new Error('Only one base currency.');
            await save('currencies', 'Currencies saved.')(rows);
          }}
          onClose={onClose}
        />
      );
    case 'financialPeriods':
      return (
        <ListEditor<FinancialPeriod>
          title="Financial Period Calendar"
          help="Reporting periods. Store Period Performance offers the period that contains the data date."
          rows={getDict<FinancialPeriod[]>('financialPeriods')}
          make={() => ({ id: uid(), name: 'Period', start: '', end: '' })}
          cols={[
            { key: 'name', label: 'Period Name', type: 'text', width: 200 },
            { key: 'start', label: 'Start Date', type: 'date', width: 160 },
            { key: 'end', label: 'End Date', type: 'date', width: 160 },
            { key: 'days', label: 'Days', type: 'readonly', width: 70, show: (r) => (r.start && r.end ? Math.round((Date.parse(r.end) - Date.parse(r.start)) / 86400000) + 1 : '') },
          ]}
          tools={(rows, setRows) => <PeriodGenerator onAdd={(ps) => setRows([...rows, ...ps.filter((p) => !rows.some((r) => r.start === p.start))].sort((a, b) => a.start.localeCompare(b.start)))} />}
          onSave={save('financialPeriods', 'Financial periods saved.')}
          onClose={onClose}
        />
      );
    case 'externalApps':
      return (
        <ListEditor<ExternalApp>
          title="External Applications"
          help="Links or tools to launch from the Tools menu (e.g. a document system, a site diary, a shared drive)."
          rows={getDict<ExternalApp[]>('externalApps')}
          make={() => ({ id: uid(), name: 'New application', url: 'https://' })}
          cols={[
            { key: 'name', label: 'Application Name', type: 'text', width: 240 },
            { key: 'url', label: 'Address (URL or file path)', type: 'link' },
          ]}
          onSave={save('externalApps', 'External applications saved.')}
          onClose={onClose}
        />
      );
    case 'portfolios':
      return <PortfoliosDialog onClose={onClose} notify={notify} />;
    case 'adminCategories':
      return <AdminCategoriesDialog onClose={onClose} notify={notify} />;
    case 'adminPreferences':
      return <AdminPreferencesDialog onClose={onClose} notify={notify} />;
    case 'tracking':
      return <TrackingDialog onClose={onClose} calendars={props.calendars} onOpenProject={props.onOpenProject} />;
  }
  return null;
}

const DEFAULT_CURRENCIES: Currency[] = [
  { id: 'cur-omr', code: 'OMR', name: 'Omani Rial', symbol: 'OMR', rate: 1, base: true, decimals: 3 },
  { id: 'cur-usd', code: 'USD', name: 'US Dollar', symbol: '$', rate: 2.6008, decimals: 2 },
  { id: 'cur-aed', code: 'AED', name: 'UAE Dirham', symbol: 'AED', rate: 9.5511, decimals: 2 },
  { id: 'cur-inr', code: 'INR', name: 'Indian Rupee', symbol: '₹', rate: 216.5, decimals: 2 },
  { id: 'cur-eur', code: 'EUR', name: 'Euro', symbol: '€', rate: 2.4, decimals: 2 },
];

function PeriodGenerator(props: { onAdd: (ps: FinancialPeriod[]) => void }) {
  const [start, setStart] = useState(new Date().toISOString().slice(0, 8) + '01');
  const [n, setN] = useState(12);
  const [kind, setKind] = useState<'month' | 'week'>('month');
  return (
    <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center', marginLeft: 12 }}>
      <span className="muted">Generate</span>
      <input className="in" type="number" min={1} max={120} value={n} onChange={(e) => setN(Number(e.target.value))} style={{ width: 60 }} />
      <select className="in" value={kind} onChange={(e) => setKind(e.target.value as 'month' | 'week')}>
        <option value="month">months</option>
        <option value="week">weeks (ending Thursday)</option>
      </select>
      <span className="muted">from</span>
      <input className="in" type="date" value={start} onChange={(e) => setStart(e.target.value)} />
      <button className="btn" onClick={() => start && props.onAdd(generatePeriods(start, Math.max(1, Math.min(120, n)), kind))}>Add</button>
    </span>
  );
}

function Spark(props: { values: number[] }) {
  const max = Math.max(1, ...props.values);
  const pts = props.values.map((v, i) => `${(i / 20) * 120},${30 - (Math.max(0, v) / max) * 28}`).join(' ');
  return (
    <svg width={120} height={32} style={{ display: 'block' }}>
      <polyline points={`0,30 ${pts} 120,30`} fill="#d6e4f5" stroke="#2f6db5" />
    </svg>
  );
}
function CurvesDialog(props: { onClose: () => void; notify: Notify }) {
  return (
    <ListEditor<ResourceCurve>
      title="Resource Curves"
      help="21 points: how much of an assignment's units fall at 0 %, 5 % … 100 % of the activity duration (relative heights). Choose a curve per assignment on the Resources tab; the resource histogram spreads units along it. Built-in curves: Linear, Bell Shaped, Front Loaded, Back Loaded, Double Peak."
      rows={getDict<ResourceCurve[]>('resourceCurves')}
      make={() => ({ id: uid(), name: 'New curve', values: [...BUILTIN_CURVES[1].values] })}
      cols={[
        { key: 'name', label: 'Curve Name', type: 'text', width: 200 },
        {
          key: 'values',
          label: '21 values (0 % … 100 %)',
          type: 'text',
          get: (r) => r.values.join(', '),
          set: (_r, v) => {
            const xs = v.split(/[,;\s]+/).filter(Boolean).map(Number).filter((x) => Number.isFinite(x));
            return { values: xs.length === 21 ? xs : [...xs, ...Array(Math.max(0, 21 - xs.length)).fill(0)].slice(0, 21) };
          },
        },
        { key: 'shape', label: 'Shape', type: 'readonly', width: 130, show: (r) => <Spark values={r.values} /> },
      ]}
      tools={(rows, setRows) => (
        <select className="in" value="" onChange={(e) => {
          const c = BUILTIN_CURVES.find((x) => x.id === e.target.value);
          if (c) setRows([...rows, { id: uid(), name: `${c.name} (copy)`, values: [...c.values] }]);
        }}>
          <option value="">Copy a built-in curve…</option>
          {BUILTIN_CURVES.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      )}
      onSave={async (rows) => {
        await saveDict('resourceCurves', rows);
        props.notify('Resource curves saved.');
        props.onClose();
      }}
      onClose={props.onClose}
    />
  );
}

function PortfoliosDialog(props: { onClose: () => void; notify: Notify }) {
  const [projects, setProjects] = useState<{ id: string; code: string; name: string }[] | null>(null);
  useEffect(() => {
    api.projects().then(setProjects);
  }, []);
  if (!projects) return null;
  return (
    <ListEditor<Portfolio>
      title="Project Portfolios"
      help="Named groups of projects (type Project IDs separated by commas). Filter the Projects list by portfolio; Tracking shows each portfolio's totals."
      rows={getDict<Portfolio[]>('portfolios')}
      make={() => ({ id: uid(), name: 'New portfolio', projectIds: [] })}
      cols={[
        { key: 'name', label: 'Portfolio Name', type: 'text', width: 240 },
        { key: 'projectIds', label: 'Projects (Project IDs)', type: 'acts', options: projects.map((p) => ({ value: p.id, label: p.code })) },
        { key: 'n', label: 'Projects', type: 'readonly', width: 80, show: (r) => r.projectIds.length },
      ]}
      onSave={async (rows) => {
        await saveDict('portfolios', rows);
        props.notify('Portfolios saved.');
        props.onClose();
      }}
      onClose={props.onClose}
    />
  );
}

const CAT_LABELS: [keyof AdminCategories, string][] = [
  ['baselineTypes', 'Baseline Types'],
  ['expenseCategories', 'Expense Categories'],
  ['documentCategories', 'WP & Doc Categories'],
  ['documentStatus', 'WP & Doc Status'],
  ['riskTypes', 'Risk Types'],
  ['unitsOfMeasure', 'Units of Measure'],
  ['notebookTopics', 'Notebook Topics'],
];
function AdminCategoriesDialog(props: { onClose: () => void; notify: Notify }) {
  const [cats, setCats] = useState<AdminCategories>(() => structuredClone(getDict<AdminCategories>('adminCategories')));
  const [tab, setTab] = useState<keyof AdminCategories>('baselineTypes');
  return (
    <Modal
      title="Admin Categories"
      width={640}
      onClose={props.onClose}
      footer={
        <>
          <button className="btn" onClick={props.onClose}>Cancel</button>
          <button
            className="btn primary"
            onClick={async () => {
              const clean = Object.fromEntries(Object.entries(cats).map(([k, v]) => [k, (v as string[]).map((x) => x.trim()).filter(Boolean)]));
              await saveDict('adminCategories', clean);
              props.notify('Admin categories saved.');
              props.onClose();
            }}
          >
            Save
          </button>
        </>
      }
    >
      <div className="split2" style={{ gridTemplateColumns: '200px 1fr', height: 340 }}>
        <div className="list">
          {CAT_LABELS.map(([k, l]) => (
            <div key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
              {l} <span className="muted">({cats[k]?.length ?? 0})</span>
            </div>
          ))}
        </div>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span className="muted">One per line. Used as the choices for this field ({usedBy[tab]}).</span>
          <textarea className="in" style={{ flex: 1, fontFamily: 'inherit' }} value={(cats[tab] || []).join('\n')} onChange={(e) => setCats({ ...cats, [tab]: e.target.value.split('\n') })} />
        </label>
      </div>
    </Modal>
  );
}
const usedBy: Record<keyof AdminCategories, string> = {
  baselineTypes: 'baseline type when you save a baseline',
  expenseCategories: 'Project → Expenses',
  documentCategories: 'Project → WPs & Docs',
  documentStatus: 'Project → WPs & Docs',
  riskTypes: 'Project → Risks',
  unitsOfMeasure: 'resource unit of measure on the Resources page',
  notebookTopics: 'topic headings inserted into activity notes',
};

function AdminPreferencesDialog(props: { onClose: () => void; notify: Notify }) {
  const [p, setP] = useState<AdminPreferences>(() => structuredClone(getDict<AdminPreferences>('adminPreferences')));
  const num = (k: keyof AdminPreferences, label: string, help: string) => (
    <label title={help}>
      <span>{label}</span>
      <input className="in" type="number" min={0} value={p[k] as number} onChange={(e) => setP({ ...p, [k]: Number(e.target.value) })} />
    </label>
  );
  return (
    <Modal
      title="Admin Preferences"
      width={620}
      onClose={props.onClose}
      footer={
        <>
          <button className="btn" onClick={props.onClose}>Cancel</button>
          <button
            className="btn primary"
            onClick={async () => {
              await saveDict('adminPreferences', p);
              props.notify('Admin preferences saved.');
              props.onClose();
            }}
          >
            Save
          </button>
        </>
      }
    >
      <h4 style={{ margin: '0 0 6px' }}>Time Periods</h4>
      <div className="form">{num('hoursPerDay', 'Hours / Day for new calendars', 'work hours per day given to a calendar created on the Calendars page')}</div>
      <h4 style={{ margin: '14px 0 6px' }}>Data Limits and Defaults</h4>
      <div className="form">
        {num('maxBaselines', 'Maximum baselines per project', 'saving more baselines than this is refused')}
        {num('defaultPrice', 'Default price / unit for new resources', '')}
      </div>
    </Modal>
  );
}

/** Enterprise → Tracking: portfolio dashboard of every project (uses Tools → Summarize data, or calculates it) */
function TrackingDialog(props: { onClose: () => void; calendars: Calendar[]; onOpenProject?: (id: string) => void }) {
  const [rows, setRows] = useState<{ p: Project; s: ProjectSummary }[] | null>(null);
  const eps = useDict<TreeItem[]>('eps');
  const portfolios = useDict<Portfolio[]>('portfolios');
  const [pf, setPf] = useState('');
  useEffect(() => {
    api.projects().then(async (list) => {
      const full = await Promise.all(list.map((x) => api.project(x.id)));
      setRows(full.map((p) => ({ p, s: p.summary ?? summarizeProject(p, props.calendars, null) })));
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const epsPath = useMemo(() => {
    const m = new Map(eps.map((e) => [e.id, e]));
    return (id?: string | null) => {
      const names: string[] = [];
      let cur = id ? m.get(id) : undefined;
      let g = 0;
      while (cur && g++ < 20) (names.unshift(cur.name), (cur = cur.parentId ? m.get(cur.parentId) : undefined));
      return names.join(' › ');
    };
  }, [eps]);
  const shown = (rows || []).filter((r) => !pf || portfolios.find((x) => x.id === pf)?.projectIds.includes(r.p.id));
  const tot = shown.reduce((a, r) => ({ b: a.b + r.s.budgetCost, ac: a.ac + r.s.actualCost, eac: a.eac + r.s.atCompletionCost, ev: a.ev + r.s.earnedValue }), { b: 0, ac: 0, eac: 0, ev: 0 });
  return (
    <Modal title="Tracking – all projects" width={1180} onClose={props.onClose}>
      <div className="toolbar" style={{ padding: '0 0 8px', border: 0, background: 'none' }}>
        <span className="muted">Portfolio</span>
        <select className="in" value={pf} onChange={(e) => setPf(e.target.value)}>
          <option value="">All projects</option>
          {portfolios.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
        <div className="grow" />
        <span className="muted">Figures come from Tools → Summarize when available, otherwise they are calculated now.</span>
      </div>
      {!rows ? (
        <p className="muted">Loading projects…</p>
      ) : (
        <div style={{ maxHeight: 520, overflow: 'auto' }}>
          <table className="dt">
            <thead>
              <tr>
                <th>EPS</th><th>Project ID</th><th>Project Name</th><th>Status</th><th>Start</th><th>Finish</th><th>Data Date</th>
                <th className="num">% Complete</th><th className="num">Budget</th><th className="num">Actual</th><th className="num">At Completion</th>
                <th className="num">CPI</th><th className="num">Critical</th><th className="num">TF (d)</th><th>Summarized</th>
              </tr>
            </thead>
            <tbody>
              {shown.map(({ p, s }) => (
                <tr key={p.id} onDoubleClick={() => props.onOpenProject?.(p.id)} style={{ cursor: props.onOpenProject ? 'pointer' : undefined }} title="Double-click to open">
                  <td>{epsPath(p.epsId)}</td>
                  <td><b>{p.code}</b></td>
                  <td>{p.name}</td>
                  <td>{p.status ?? 'Active'}</td>
                  <td>{fmtDate(s.start)}</td>
                  <td>{fmtDate(s.finish)}</td>
                  <td>{fmtDate(p.dataDate)}</td>
                  <td className="num">
                    <span className="bar" style={{ display: 'inline-block', width: 50, height: 8, background: '#e6eaf0', marginRight: 6, verticalAlign: 'middle' }}>
                      <span style={{ display: 'block', height: 8, width: `${s.percentComplete}%`, background: '#3a9a4b' }} />
                    </span>
                    {round(s.percentComplete, 1)}%
                  </td>
                  <td className="num">{money(s.budgetCost, p.currency)}</td>
                  <td className="num">{money(s.actualCost, p.currency)}</td>
                  <td className="num">{money(s.atCompletionCost, p.currency)}</td>
                  <td className={'num' + (s.actualCost > 0 && s.earnedValue / s.actualCost < 1 ? ' neg' : '')}>{s.actualCost > 0 ? round(s.earnedValue / s.actualCost, 2) : '—'}</td>
                  <td className="num">{s.critical}</td>
                  <td className={'num' + (s.totalFloatDays != null && s.totalFloatDays < 0 ? ' neg' : '')}>{s.totalFloatDays ?? ''}</td>
                  <td className="muted">{p.summary ? fmtDate(p.summary.summarizedAt.slice(0, 16)) : 'live'}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={8}><b>Total ({shown.length} projects)</b></td>
                <td className="num"><b>{money(tot.b)}</b></td>
                <td className="num"><b>{money(tot.ac)}</b></td>
                <td className="num"><b>{money(tot.eac)}</b></td>
                <td className="num"><b>{tot.ac > 0 ? round(tot.ev / tot.ac, 2) : '—'}</b></td>
                <td colSpan={3} />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </Modal>
  );
}

export type { Col };
