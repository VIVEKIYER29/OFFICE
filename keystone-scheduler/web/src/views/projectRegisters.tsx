/** P6 Project menu registers: Resource Assignments, WBS, Expenses, Thresholds, Issues, Risks, WPs & Docs. */
import {
  activityCosts,
  BUILTIN_CURVES,
  describeThreshold,
  renumberWbsCodes,
  THRESHOLD_PARAMS,
  type AdminCategories,
  type Assignment,
  type Calendar,
  type Expense,
  type Issue,
  type IssuePriority,
  type Project,
  type Resource,
  type ResourceCurve,
  type Risk,
  type Role,
  type Threshold,
  type TreeItem,
  type WBSNode,
  type WorkProduct,
} from '@keystone/engine';
import { fmtDate, money, uid } from '../util';
import { ListEditor, useDict } from './p6common';

export type RegisterKind = 'assignments' | 'wbs' | 'expenses' | 'thresholds' | 'issues' | 'risks' | 'documents';
const PRI: IssuePriority[] = ['Top', 'High', 'Normal', 'Low', 'Lowest'];
const opt = (xs: string[]) => xs.map((x) => ({ value: x, label: x }));
const today = () => new Date().toISOString().slice(0, 10);

export function RegisterDialog(props: {
  kind: RegisterKind;
  project: Project;
  calendars: Calendar[];
  resources: Resource[];
  /** apply a change to the project (one undo step) */
  apply: (fn: (p: Project) => Project, msg: string) => void;
  onClose: () => void;
  goTo: (activityId: string) => void;
}) {
  const { project: p, apply, onClose } = props;
  const roles = useDict<Role[]>('roles');
  const curves = useDict<ResourceCurve[]>('resourceCurves');
  const obs = useDict<TreeItem[]>('obs');
  const cats = useDict<AdminCategories>('adminCategories');
  const actOpts = p.activities.filter((a) => a.type !== 'WBSSummary').map((a) => ({ value: a.id, label: a.code }));
  const actSel = p.activities.filter((a) => a.type !== 'WBSSummary').map((a) => ({ value: a.id, label: `${a.code} – ${a.name}` }));
  const actById = new Map(p.activities.map((a) => [a.id, a]));
  const wbsOpts = [{ value: '', label: `${p.code} (whole project)` }, ...p.wbs.map((w) => ({ value: w.id, label: `${w.code} ${w.name}` }))];
  const obsNames = obs.map((o) => o.name);
  const cur = p.currency || '';
  const goBtn = (id?: string | null) =>
    id ? (
      <button className="btn" title="Go to the activity" onClick={() => (onClose(), props.goTo(id))}>
        Go To
      </button>
    ) : null;

  switch (props.kind) {
    case 'assignments':
      return (
        <ListEditor<Assignment>
          title="Resource Assignments"
          width={1220}
          help="Every resource assignment in the project. Edit units, price, role and resource curve here or on an activity's Resources tab."
          rows={p.assignments}
          make={() => ({ id: uid(), activityId: actOpts[0]?.value ?? '', resourceId: props.resources[0]?.id ?? '', budgetedUnits: 0, actualUnits: 0, remainingUnits: 0, pricePerUnit: props.resources[0]?.pricePerUnit ?? 0 })}
          cols={[
            { key: 'activityId', label: 'Activity', type: 'select', width: 220, options: actSel },
            { key: 'resourceId', label: 'Resource', type: 'select', width: 170, options: props.resources.map((r) => ({ value: r.id, label: `${r.code} – ${r.name}` })) },
            { key: 'roleId', label: 'Role', type: 'select', width: 120, options: roles.map((r) => ({ value: r.id, label: r.name })) },
            { key: 'curveId', label: 'Curve', type: 'select', width: 120, options: [...BUILTIN_CURVES, ...curves].map((c) => ({ value: c.id, label: c.name })) },
            { key: 'budgetedUnits', label: 'Budgeted Units', type: 'number', width: 95 },
            { key: 'actualUnits', label: 'Actual Units', type: 'number', width: 95 },
            { key: 'remainingUnits', label: 'Remaining Units', type: 'number', width: 95 },
            { key: 'pricePerUnit', label: 'Price / Unit', type: 'number', width: 85 },
            { key: 'bc', label: 'Budgeted Cost', type: 'readonly', width: 100, show: (r) => money(r.budgetedUnits * r.pricePerUnit, cur) },
            { key: 'atc', label: 'At Completion', type: 'readonly', width: 100, show: (r) => money((r.actualUnits + r.remainingUnits) * r.pricePerUnit, cur) },
          ]}
          rowActions={(r) => goBtn(r.activityId)}
          onSave={(rows) => {
            const bad = rows.find((r) => !actById.has(r.activityId) || !r.resourceId);
            if (bad) throw new Error('Every assignment needs an activity and a resource.');
            apply((x) => ({ ...x, assignments: rows }), `Resource assignments saved (${rows.length}).`);
            onClose();
          }}
          onClose={onClose}
        />
      );
    case 'wbs': {
      const under = (rows: WBSNode[], id: string) => {
        const ids = new Set([id]);
        let grew = true;
        while (grew) {
          grew = false;
          for (const w of rows) if (w.parentId && ids.has(w.parentId) && !ids.has(w.id)) (ids.add(w.id), (grew = true));
        }
        return ids;
      };
      const stats = (w: WBSNode) => {
        const ids = under(p.wbs, w.id);
        const acts = p.activities.filter((a) => a.wbsId && ids.has(a.wbsId) && a.type !== 'WBSSummary');
        const s = acts.map((a) => a.start).filter(Boolean).sort()[0];
        const f = acts.map((a) => a.finish).filter(Boolean).sort().slice(-1)[0];
        const budget = acts.reduce((t, a) => t + activityCosts(p, a.id).budget, 0);
        return { n: acts.length, s, f, budget };
      };
      return (
        <ListEditor<WBSNode>
          title="WBS"
          width={1100}
          tree
          help="Work Breakdown Structure. Codes in the form 1, 1.1, 1.2 are renumbered automatically when you save; custom codes are kept."
          rows={[...p.wbs].sort((a, b) => a.seq - b.seq)}
          make={(parentId) => ({ id: uid(), parentId, code: '', name: 'New WBS', seq: 0 })}
          cols={[
            { key: 'code', label: 'WBS Code', type: 'text', width: 120 },
            { key: 'name', label: 'WBS Name', type: 'text', width: 280 },
            { key: 'obsId', label: 'Responsible Manager (OBS)', type: 'select', width: 190, options: obs.map((o) => ({ value: o.id, label: o.name })) },
            { key: 'n', label: 'Activities', type: 'readonly', width: 70, show: (w) => stats(w).n },
            { key: 's', label: 'Start', type: 'readonly', width: 90, show: (w) => fmtDate(stats(w).s) },
            { key: 'f', label: 'Finish', type: 'readonly', width: 90, show: (w) => fmtDate(stats(w).f) },
            { key: 'b', label: 'Budget', type: 'readonly', width: 100, show: (w) => money(stats(w).budget, cur) },
          ]}
          canDelete={(w, rows) => {
            const ids = under(rows, w.id);
            const n = p.activities.filter((a) => a.wbsId && ids.has(a.wbsId)).length;
            return n ? `"${w.name}" has ${n} activities – move or delete them first (or use Edit → Dissolve).` : null;
          }}
          onSave={(rows) => {
            // keep the editor's order as the WBS sequence
            const wbs = rows.map((w, i) => ({ ...w, seq: i + 1, code: w.code || `${i + 1}` }));
            apply((x) => renumberWbsCodes({ ...x, wbs }), 'WBS saved.');
            onClose();
          }}
          onClose={onClose}
        />
      );
    }
    case 'expenses':
      return (
        <ListEditor<Expense>
          title="Expenses"
          width={1180}
          help="Non-resource costs (materials, subcontracts, hire). Categories come from Admin → Admin Categories."
          rows={p.expenses || []}
          make={() => ({ id: uid(), activityId: actOpts[0]?.value ?? '', name: 'New expense', budgetCost: 0, actualCost: 0, remainingCost: 0 })}
          cols={[
            { key: 'activityId', label: 'Activity', type: 'select', width: 220, options: actSel },
            { key: 'name', label: 'Expense Item', type: 'text', width: 200 },
            { key: 'category', label: 'Category', type: 'select', width: 140, options: opt(cats.expenseCategories) },
            { key: 'costAccountId', label: 'Cost Account', type: 'select', width: 140, options: (p.costAccounts || []).map((c) => ({ value: c.id, label: `${c.code} ${c.name}` })) },
            { key: 'budgetCost', label: 'Budgeted Cost', type: 'number', width: 100 },
            { key: 'actualCost', label: 'Actual Cost', type: 'number', width: 100 },
            { key: 'remainingCost', label: 'Remaining Cost', type: 'number', width: 100 },
            { key: 'atc', label: 'At Completion', type: 'readonly', width: 100, show: (r) => money((r.actualCost || 0) + (r.remainingCost || 0), cur) },
          ]}
          rowActions={(r) => goBtn(r.activityId)}
          onSave={(rows) => {
            apply((x) => ({ ...x, expenses: rows }), `Expenses saved (${rows.length}).`);
            onClose();
          }}
          onClose={onClose}
        />
      );
    case 'thresholds':
      return (
        <ListEditor<Threshold>
          title="Thresholds"
          width={1080}
          help={
            <>
              Limits to watch. <b>Tools → Monitor Thresholds</b> checks every enabled threshold and raises an Issue for each activity outside the limits.
              Days for float / duration / variance, money for cost and schedule variance, ratio for CPI / SPI. Variances need a project baseline.
            </>
          }
          rows={p.thresholds || []}
          make={() => ({ id: uid(), parameter: 'TotalFloat', lower: 0, upper: null, priority: 'High', enabled: true, wbsId: null })}
          cols={[
            { key: 'parameter', label: 'Threshold Parameter', type: 'select', width: 260, options: THRESHOLD_PARAMS.map((x) => ({ value: x.v, label: x.l })) },
            { key: 'lower', label: 'Lower Threshold', type: 'number', width: 110 },
            { key: 'upper', label: 'Upper Threshold', type: 'number', width: 110 },
            { key: 'wbsId', label: 'WBS to Monitor', type: 'select', width: 190, options: wbsOpts },
            { key: 'responsible', label: 'Responsible', type: 'text', width: 140, suggest: obsNames },
            { key: 'priority', label: 'Priority', type: 'select', width: 90, options: opt(PRI) },
            { key: 'enabled', label: 'Enabled', type: 'bool', width: 60 },
          ]}
          onSave={(rows) => {
            const bad = rows.find((r) => r.lower == null && r.upper == null);
            if (bad) throw new Error('Each threshold needs a lower or an upper limit.');
            apply((x) => ({ ...x, thresholds: rows }), `Thresholds saved (${rows.length}).`);
            onClose();
          }}
          onClose={onClose}
        />
      );
    case 'issues': {
      const th = new Map((p.thresholds || []).map((t) => [t.id, t]));
      return (
        <ListEditor<Issue>
          title="Issues"
          width={1240}
          help="Project issues, entered here or raised by Tools → Monitor Thresholds. Go To jumps to the activity."
          rows={p.issues || []}
          make={() => ({ id: uid(), name: 'New issue', priority: 'Normal', status: 'Open', identified: today() })}
          cols={[
            { key: 'name', label: 'Issue Name', type: 'text', width: 260 },
            { key: 'priority', label: 'Priority', type: 'select', width: 90, options: opt(PRI) },
            { key: 'status', label: 'Status', type: 'select', width: 90, options: opt(['Open', 'On Hold', 'Closed']) },
            { key: 'activityId', label: 'Activity', type: 'select', width: 190, options: actSel },
            { key: 'responsible', label: 'Responsible', type: 'text', width: 120, suggest: obsNames },
            { key: 'identified', label: 'Date Identified', type: 'date', width: 135 },
            { key: 'resolved', label: 'Resolution Date', type: 'date', width: 135 },
            { key: 'tracking', label: 'Tracking', type: 'readonly', width: 150, show: (r) => (r.thresholdId ? `${th.get(r.thresholdId) ? describeThreshold(th.get(r.thresholdId)!) : 'threshold'} (actual ${r.actual ?? ''})` : 'Manual') },
            { key: 'notes', label: 'Notes', type: 'text' },
          ]}
          rowActions={(r) => goBtn(r.activityId)}
          onSave={(rows) => {
            apply((x) => ({ ...x, issues: rows.map((r) => (r.status === 'Closed' && !r.resolved ? { ...r, resolved: today() } : r)) }), `Issues saved (${rows.length}).`);
            onClose();
          }}
          onClose={onClose}
        />
      );
    }
    case 'risks': {
      const score = (r: Risk) => r.probability * Math.max(r.scheduleImpact, r.costImpact);
      const sev = (s: number) => (s >= 15 ? '#d2483c' : s >= 8 ? '#e0a526' : '#3a9a4b');
      const n = (p.risks || []).length;
      const matrix = (
        <div style={{ display: 'flex', gap: 18, alignItems: 'flex-start' }}>
          <div style={{ flex: 1 }}>
            Risk register. Score = Probability × the larger of Schedule and Cost impact (1–25): <b style={{ color: '#3a9a4b' }}>low &lt; 8</b>, <b style={{ color: '#e0a526' }}>medium 8–14</b>,{' '}
            <b style={{ color: '#d2483c' }}>high ≥ 15</b>. Link risks to the activities they affect (Activity IDs, comma separated).
          </div>
          {n > 0 && (
            <table style={{ borderCollapse: 'collapse', fontSize: 11 }} title="Probability (rows) × impact (columns): number of risks">
              <tbody>
                {[5, 4, 3, 2, 1].map((pr) => (
                  <tr key={pr}>
                    <td className="muted" style={{ paddingRight: 4 }}>P{pr}</td>
                    {[1, 2, 3, 4, 5].map((im) => {
                      const c = (p.risks || []).filter((r) => r.probability === pr && Math.max(r.scheduleImpact, r.costImpact) === im).length;
                      return <td key={im} style={{ width: 22, height: 16, textAlign: 'center', background: sev(pr * im), color: '#fff', opacity: c ? 1 : 0.3, border: '1px solid #fff' }}>{c || ''}</td>;
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      );
      const lvl = opt(['1', '2', '3', '4', '5']).map((o, i) => ({ ...o, label: `${o.value} – ${['Very Low', 'Low', 'Medium', 'High', 'Very High'][i]}` }));
      const numSet = (k: keyof Risk) => (_r: Risk, v: string) => ({ [k]: Number(v) || 1 }) as Partial<Risk>;
      return (
        <ListEditor<Risk>
          title="Risks"
          width={1380}
          help={matrix}
          rows={p.risks || []}
          make={() => ({ id: uid(), code: `R${String((p.risks || []).length + 1).padStart(3, '0')}`, title: 'New risk', status: 'Proposed', probability: 3, scheduleImpact: 3, costImpact: 3, response: 'Reduce', identified: today() })}
          cols={[
            { key: 'code', label: 'Risk ID', type: 'text', width: 70 },
            { key: 'title', label: 'Risk Name', type: 'text', width: 220 },
            { key: 'type', label: 'Type', type: 'select', width: 110, options: opt(cats.riskTypes) },
            { key: 'status', label: 'Status', type: 'select', width: 95, options: opt(['Proposed', 'Open', 'Active', 'Managed', 'Impacted', 'Rejected', 'Closed']) },
            { key: 'owner', label: 'Owner', type: 'text', width: 100, suggest: obsNames },
            { key: 'probability', label: 'Probability', type: 'select', width: 110, options: lvl, get: (r) => String(r.probability), set: numSet('probability') },
            { key: 'scheduleImpact', label: 'Schedule Impact', type: 'select', width: 110, options: lvl, get: (r) => String(r.scheduleImpact), set: numSet('scheduleImpact') },
            { key: 'costImpact', label: 'Cost Impact', type: 'select', width: 110, options: lvl, get: (r) => String(r.costImpact), set: numSet('costImpact') },
            { key: 'score', label: 'Score', type: 'readonly', width: 50, show: (r) => <b style={{ color: sev(score(r)) }}>{score(r)}</b> },
            { key: 'exposure', label: 'Cost Exposure', type: 'number', width: 95 },
            { key: 'scheduleExposure', label: 'Sched. Exposure (d)', type: 'number', width: 90 },
            { key: 'response', label: 'Response', type: 'select', width: 90, options: opt(['Avoid', 'Transfer', 'Reduce', 'Accept', 'Exploit', 'Enhance', 'Share']) },
            { key: 'responsePlan', label: 'Response Plan', type: 'text', width: 180 },
            { key: 'activityIds', label: 'Activities', type: 'acts', width: 130, options: actOpts },
          ]}
          onSave={(rows) => {
            apply((x) => ({ ...x, risks: rows }), `Risks saved (${rows.length}).`);
            onClose();
          }}
          onClose={onClose}
        />
      );
    }
    case 'documents':
      return (
        <ListEditor<WorkProduct>
          title="Work Products and Documents"
          width={1300}
          help="Drawings, specifications, method statements and other deliverables. Location can be a file path or a web link (↗ opens it). Link documents to activities by Activity ID."
          rows={p.documents || []}
          make={() => ({ id: uid(), title: 'New document', status: 'Preliminary', version: 'A' })}
          cols={[
            { key: 'title', label: 'Title', type: 'text', width: 220 },
            { key: 'referenceNo', label: 'Reference No.', type: 'text', width: 120 },
            { key: 'category', label: 'Category', type: 'select', width: 130, options: opt(cats.documentCategories) },
            { key: 'version', label: 'Version', type: 'text', width: 60 },
            { key: 'status', label: 'Status', type: 'select', width: 110, options: opt(cats.documentStatus) },
            { key: 'author', label: 'Author', type: 'text', width: 110 },
            { key: 'deliverable', label: 'Deliverable', type: 'bool', width: 70 },
            { key: 'location', label: 'Location', type: 'link', width: 200 },
            { key: 'activityIds', label: 'Activities', type: 'acts', width: 140, options: actOpts },
          ]}
          onSave={(rows) => {
            apply((x) => ({ ...x, documents: rows }), `WPs & Docs saved (${rows.length}).`);
            onClose();
          }}
          onClose={onClose}
        />
      );
  }
  return null;
}

/** small summary line used in the status bar */
export function registerCounts(p: Project) {
  const openIssues = (p.issues || []).filter((i) => i.status !== 'Closed').length;
  const highRisks = (p.risks || []).filter((r) => !['Closed', 'Rejected'].includes(r.status) && r.probability * Math.max(r.scheduleImpact, r.costImpact) >= 15).length;
  return { openIssues, highRisks };
}
