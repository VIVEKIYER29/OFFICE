import express, { type NextFunction, type Request, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import {
  DEFAULT_SCHEDULE_OPTIONS,
  ENTERPRISE_KEYS,
  type ResourceCurve,
  dcmaCheck,
  earnedValue,
  exportXer,
  importXer,
  makeBaseline,
  resourceHistogram,
  sampleProject,
  sampleResources,
  schedule,
  standardCalendars,
  levelResources,
  storePeriodPerformance,
  updateProgress,
  type Interval,
  type Project,
} from '@keystone/engine';
import type { KeystoneStore } from './store';


/** Seed standard calendars, resources and the demo project on first run. */
export function seedIfEmpty(store: KeystoneStore) {
  if (store.listCalendars().length) return;
  standardCalendars().forEach((c) => store.saveCalendar(c));
  sampleResources().forEach((r) => store.saveResource(r));
  const cals = store.listCalendars();
  // Baseline = the original plan (no progress) so the demo shows real variances
  const plan = sampleProject();
  plan.dataDate = plan.plannedStart;
  for (const a of plan.activities) {
    if (a.code === 'A1000') continue;
    a.actualStart = null;
    a.actualFinish = null;
    a.remainingDuration = a.originalDuration;
  }
  plan.assignments.forEach((x) => {
    x.actualUnits = 0;
    x.remainingUnits = x.budgetedUnits;
  });
  const planned = schedule(plan, cals).project;
  const bl = makeBaseline(planned, 'bl-demo-original', 'Original Contract Programme');
  store.saveBaseline(bl);
  // a monthly update (statused as planned to 8-Oct) so Windows Analysis / Claim Digger have history
  const upd = updateProgress(planned, '2026-10-08T08:00', cals).project;
  const a2010 = upd.activities.find((a) => a.code === 'A2010');
  if (a2010) a2010.remainingDuration += 6 * 8; // design running late at the October update
  const u1 = schedule(upd, cals).project;
  const blU1 = makeBaseline(u1, 'bl-demo-upd1', 'Update 01 – 08 Oct 2026');
  blU1.createdAt = '2026-10-08T12:00:00.000Z';
  store.saveBaseline(blU1);
  const cur = schedule({ ...sampleProject(), baselineId: bl.id }, cals);
  store.saveProject(cur.project);
  store.saveLog(cur.project.id, cur.log);
  console.log('Seeded standard calendars, resources and demo project.');
}


/** Build the Express app (API + optional static web UI) on top of a store. */
export function createApp(store: KeystoneStore, webDist?: string | null) {
const app = express();
app.use(express.json({ limit: '100mb' }));
app.use(express.text({ limit: '200mb', type: ['text/plain', 'application/octet-stream'] }));

const wrap =
  (fn: (req: Request, res: Response) => unknown) =>
  (req: Request, res: Response, next: NextFunction) => {
    try {
      const out = fn(req, res);
      if (out !== undefined && !res.headersSent) res.json(out);
    } catch (e) {
      next(e);
    }
  };
const mustProject = (id: string): Project => {
  const p = store.getProject(id);
  if (!p) throw Object.assign(new Error('Project not found'), { status: 404 });
  return p;
};

// ---------- projects ----------
app.get('/api/projects', wrap(() =>
  store.listProjects().map((p) => ({
    id: p.id, code: p.code, name: p.name, plannedStart: p.plannedStart, dataDate: p.dataDate,
    scheduledFinish: p.scheduledFinish, mustFinishBy: p.mustFinishBy, activityCount: p.activities.length, lastScheduled: p.lastScheduled,
    epsId: p.epsId ?? null, status: p.status ?? 'Active', percentComplete: p.summary?.percentComplete ?? null,
  })),
));
app.post('/api/projects', wrap((req) => {
  const b = req.body as Partial<Project>;
  const start = b.plannedStart || new Date().toISOString().slice(0, 10) + 'T08:00';
  const p: Project = {
    id: randomUUID(), code: b.code || 'NEW', name: b.name || 'New Project', plannedStart: start, dataDate: b.dataDate || start,
    mustFinishBy: b.mustFinishBy || null, defaultCalendarId: b.defaultCalendarId || store.listCalendars()[0]?.id,
    wbs: [], activities: [], relationships: [], assignments: [], scheduleOptions: { ...DEFAULT_SCHEDULE_OPTIONS }, baselineId: null, currency: b.currency || 'USD',
  };
  return store.saveProject(p);
}));
app.get('/api/projects/:id', wrap((req) => mustProject(req.params.id)));
app.put('/api/projects/:id', wrap((req) => {
  mustProject(req.params.id);
  const p = req.body as Project;
  p.id = req.params.id;
  return store.saveProject(p);
}));
app.delete('/api/projects/:id', wrap((req) => {
  store.deleteProject(req.params.id);
  return { ok: true };
}));
app.post('/api/projects/:id/copy', wrap((req) => {
  const p = structuredClone(mustProject(req.params.id));
  p.id = randomUUID();
  p.code = p.code + '-COPY';
  p.name = p.name + ' (copy)';
  p.baselineId = null;
  return store.saveProject(p);
}));

// Schedule (F9)
app.post('/api/projects/:id/schedule', wrap((req) => {
  const p = mustProject(req.params.id);
  if (req.body && typeof req.body === 'object') {
    if (req.body.dataDate) p.dataDate = req.body.dataDate;
    if (req.body.options) p.scheduleOptions = { ...p.scheduleOptions, ...req.body.options };
  }
  return runSchedule(p);
}));

/** F9: plain CPM (clears levelling, as P6 does) or CPM + levelling when "Level resources during scheduling" is on */
function runSchedule(p: Project) {
  const cals = store.listCalendars();
  if (p.scheduleOptions.levelResources) {
    const lv = levelResources(p, cals, store.listResources(), { withinFloat: !!p.scheduleOptions.levelWithinFloat });
    if (lv.ok) store.saveProject(lv.project);
    store.saveLog(p.id, lv.log);
    return { ok: lv.ok, project: lv.ok ? lv.project : p, log: lv.log, leveling: { delayed: lv.delayed, overAllocated: lv.overAllocated.slice(0, 200) } };
  }
  for (const a of p.activities) {
    a.levelStart = null;
    a.unleveledStart = null;
    a.unleveledFinish = null;
  }
  p.leveled = false;
  const r = schedule(p, cals);
  if (r.ok) store.saveProject(r.project);
  store.saveLog(p.id, r.log);
  return { ok: r.ok, project: r.ok ? r.project : p, log: r.log };
}

// Level resources (P6 Tools > Level Resources)
app.post('/api/projects/:id/level', wrap((req) => {
  const p = mustProject(req.params.id);
  const lv = levelResources(p, store.listCalendars(), store.listResources(), { withinFloat: !!req.body?.withinFloat });
  if (lv.ok) store.saveProject(lv.project);
  store.saveLog(p.id, lv.log);
  return { ok: lv.ok, project: lv.ok ? lv.project : p, log: lv.log, delayed: lv.delayed, overAllocated: lv.overAllocated.slice(0, 500) };
}));

// Update Progress (P6 Tools > Update Progress), then reschedule
app.post('/api/projects/:id/update-progress', wrap((req) => {
  const p = mustProject(req.params.id);
  const dd = req.body?.dataDate as string;
  if (!dd) throw Object.assign(new Error('New data date required'), { status: 400 });
  const { project, updated } = updateProgress(p, dd, store.listCalendars());
  const out = runSchedule(project);
  return { ...out, updated: updated.length };
}));

// Store Period Performance
app.post('/api/projects/:id/periods', wrap((req) => {
  const p = mustProject(req.params.id);
  const name = (req.body?.name as string) || `Period to ${p.dataDate.slice(0, 10)}`;
  return store.saveProject(storePeriodPerformance(p, name, randomUUID()));
}));
app.get('/api/projects/:id/log', wrap((req) => store.getLog(req.params.id)));

// ---------- baselines ----------
app.get('/api/projects/:id/baselines', wrap((req) =>
  store.listBaselines(req.params.id).map(({ activities, snapshot, ...rest }) => ({ ...rest, activityCount: activities.length, hasSnapshot: !!snapshot })),
));
app.get('/api/baselines/:bid', wrap((req) => store.getBaseline(req.params.bid)));
app.post('/api/projects/:id/baselines', wrap((req) => {
  const p = mustProject(req.params.id);
  const name = (req.body?.name as string) || `${p.code} BL ${new Date().toISOString().slice(0, 10)}`;
  // Admin → Admin Preferences → maximum baselines per project
  const max = (store.getDict('adminPreferences') as { maxBaselines?: number } | null)?.maxBaselines;
  if (max && store.listBaselines(p.id).length >= max)
    throw Object.assign(new Error(`This project already has ${max} baselines (the limit in Admin → Admin Preferences). Delete one first.`), { status: 400 });
  return store.saveBaseline(makeBaseline(p, randomUUID(), name));
}));
app.put('/api/projects/:id/baseline', wrap((req) => {
  const p = mustProject(req.params.id);
  const slot = Number(req.body?.slot || 1);
  const id = req.body?.baselineId || null;
  if (slot === 2) p.baselineId2 = id;
  else if (slot === 3) p.baselineId3 = id;
  else p.baselineId = id;
  return store.saveProject(p);
}));
app.delete('/api/baselines/:bid', wrap((req) => {
  store.deleteBaseline(req.params.bid);
  return { ok: true };
}));

// ---------- analysis ----------
const baselineOf = (p: Project) => (p.baselineId ? store.getBaseline(p.baselineId) : null);
app.get('/api/projects/:id/evm', wrap((req) => {
  const p = mustProject(req.params.id);
  return earnedValue(p, baselineOf(p), store.listCalendars(), (req.query.interval as Interval) || 'Month');
}));
app.get('/api/projects/:id/histogram/:rid', wrap((req) => {
  const p = mustProject(req.params.id);
  const r = store.listResources().find((x) => x.id === req.params.rid);
  if (!r) throw Object.assign(new Error('Resource not found'), { status: 404 });
  return resourceHistogram(p, r, store.listCalendars(), (req.query.interval as Interval) || 'Week', (store.getDict('resourceCurves') as ResourceCurve[] | null) || []);
}));
app.get('/api/projects/:id/dcma', wrap((req) => {
  const p = mustProject(req.params.id);
  return dcmaCheck(p, store.listCalendars(), baselineOf(p));
}));

// ---------- enterprise dictionaries (EPS, OBS, roles, codes, curves, currencies, …) ----------
const dictKey = (k: string) => {
  if (!(ENTERPRISE_KEYS as readonly string[]).includes(k)) throw Object.assign(new Error('Unknown dictionary'), { status: 404 });
  return k;
};
app.get('/api/enterprise', wrap(() => Object.fromEntries(ENTERPRISE_KEYS.map((k) => [k, store.getDict(k)]))));
app.get('/api/enterprise/:key', wrap((req) => store.getDict(dictKey(req.params.key))));
app.put('/api/enterprise/:key', wrap((req) => {
  store.saveDict(dictKey(req.params.key), req.body);
  return { ok: true };
}));

// ---------- enterprise data ----------
app.get('/api/calendars', wrap(() => store.listCalendars()));
app.post('/api/calendars', wrap((req) => store.saveCalendar({ ...req.body, id: req.body.id || randomUUID() })));
app.put('/api/calendars/:id', wrap((req) => store.saveCalendar({ ...req.body, id: req.params.id })));
app.delete('/api/calendars/:id', wrap((req) => {
  const used = store.listProjects().some((p) => p.defaultCalendarId === req.params.id || p.activities.some((a) => a.calendarId === req.params.id));
  if (used) throw Object.assign(new Error('Calendar is in use by a project'), { status: 409 });
  store.deleteCalendar(req.params.id);
  return { ok: true };
}));
app.get('/api/resources', wrap(() => store.listResources()));
app.post('/api/resources', wrap((req) => store.saveResource({ ...req.body, id: req.body.id || randomUUID() })));
app.put('/api/resources/:id', wrap((req) => store.saveResource({ ...req.body, id: req.params.id })));
app.delete('/api/resources/:id', wrap((req) => {
  const used = store.listProjects().some((p) => p.assignments.some((x) => x.resourceId === req.params.id));
  if (used) throw Object.assign(new Error('Resource is assigned in a project'), { status: 409 });
  store.deleteResource(req.params.id);
  return { ok: true };
}));

// ---------- XER ----------
app.post('/api/import/xer', wrap((req) => {
  const text = typeof req.body === 'string' ? req.body : '';
  if (!text.includes('%T')) throw Object.assign(new Error('Not a valid XER file'), { status: 400 });
  const stamp = Date.now().toString(36);
  // make imported ids unique per import so the same file can be imported twice
  const imp = JSON.parse(JSON.stringify(importXer(text)).replace(/"xer-/g, `"x${stamp}-`)) as ReturnType<typeof importXer>;
  imp.calendars.forEach((c) => store.saveCalendar(c));
  imp.resources.forEach((r) => store.saveResource(r));
  const cals = store.listCalendars();
  const created = imp.projects.map((p) => {
    const r = schedule(p, cals);
    const saved = store.saveProject(r.ok ? r.project : p);
    store.saveLog(saved.id, r.log);
    return { id: saved.id, code: saved.code, name: saved.name, activities: saved.activities.length };
  });
  return { projects: created, calendars: imp.calendars.length, resources: imp.resources.length, warnings: imp.warnings };
}));
app.get('/api/projects/:id/export/xer', (req, res, next) => {
  try {
    const p = mustProject(req.params.id);
    const xer = exportXer(p, store.listCalendars(), store.listResources());
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${p.code.replace(/[^\w.-]/g, '_')}.xer"`);
    res.send(xer);
  } catch (e) {
    next(e);
  }
});

  if (webDist) {
    app.use(express.static(webDist));
    app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(join(webDist, 'index.html')));
  }

app.use((err: Error & { status?: number }, _req: Request, res: Response, _next: NextFunction) => {
  res.status(err.status || 500).json({ error: err.message });
});

  return app;
}
