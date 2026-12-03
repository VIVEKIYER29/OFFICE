import express, { type NextFunction, type Request, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_SCHEDULE_OPTIONS,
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
  type Interval,
  type Project,
} from '@keystone/engine';
import { Store } from './db';

const PORT = Number(process.env.PORT || 4000);
const DB_FILE = process.env.DB_FILE || resolve(process.cwd(), 'data/keystone.db');
const store = new Store(DB_FILE);

// ---------- seed (first run) ----------
if (!store.listCalendars().length) {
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
  const cur = schedule({ ...sampleProject(), baselineId: bl.id }, cals);
  store.saveProject(cur.project);
  store.saveLog(cur.project.id, cur.log);
  console.log('Seeded standard calendars, resources and demo project.');
}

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
  const r = schedule(p, store.listCalendars());
  if (r.ok) store.saveProject(r.project);
  store.saveLog(p.id, r.log);
  return { ok: r.ok, project: r.ok ? r.project : p, log: r.log };
}));
app.get('/api/projects/:id/log', wrap((req) => store.getLog(req.params.id)));

// ---------- baselines ----------
app.get('/api/projects/:id/baselines', wrap((req) =>
  store.listBaselines(req.params.id).map(({ activities, ...rest }) => ({ ...rest, activityCount: activities.length })),
));
app.get('/api/baselines/:bid', wrap((req) => store.getBaseline(req.params.bid)));
app.post('/api/projects/:id/baselines', wrap((req) => {
  const p = mustProject(req.params.id);
  const name = (req.body?.name as string) || `${p.code} BL ${new Date().toISOString().slice(0, 10)}`;
  return store.saveBaseline(makeBaseline(p, randomUUID(), name));
}));
app.put('/api/projects/:id/baseline', wrap((req) => {
  const p = mustProject(req.params.id);
  p.baselineId = req.body?.baselineId || null;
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
  return resourceHistogram(p, r, store.listCalendars(), (req.query.interval as Interval) || 'Week');
}));
app.get('/api/projects/:id/dcma', wrap((req) => {
  const p = mustProject(req.params.id);
  return dcmaCheck(p, store.listCalendars(), baselineOf(p));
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

// ---------- static front end (production) ----------
const here = dirname(fileURLToPath(import.meta.url));
const webDist = [resolve(here, '../../web/dist'), resolve(process.cwd(), '../web/dist'), resolve(process.cwd(), 'web/dist')].find(existsSync);
if (webDist) {
  app.use(express.static(webDist));
  app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(join(webDist, 'index.html')));
}

app.use((err: Error & { status?: number }, _req: Request, res: Response, _next: NextFunction) => {
  res.status(err.status || 500).json({ error: err.message });
});

app.listen(PORT, () => console.log(`Keystone Scheduler API on http://localhost:${PORT}${webDist ? ' (serving web UI)' : ''}`));
