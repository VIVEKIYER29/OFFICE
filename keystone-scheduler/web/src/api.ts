import type { Baseline, Calendar, LogEntry, Project, Resource, EvmResult, HistogramResult, CheckResult, ScheduleOptions } from '@keystone/engine';

async function req<T>(method: string, url: string, body?: unknown, text = false): Promise<T> {
  const r = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': text ? 'text/plain' : 'application/json' },
    body: body === undefined ? undefined : text ? (body as string) : JSON.stringify(body),
  });
  if (!r.ok) {
    let msg = r.statusText;
    try {
      msg = (await r.json()).error || msg;
    } catch {
      /* ignore */
    }
    throw new Error(msg);
  }
  return r.json() as Promise<T>;
}

export interface ProjectSummary {
  id: string;
  code: string;
  name: string;
  plannedStart: string;
  dataDate: string;
  scheduledFinish?: string | null;
  mustFinishBy?: string | null;
  activityCount: number;
  lastScheduled?: string | null;
  epsId?: string | null;
  status?: string;
  percentComplete?: number | null;
}
export interface BaselineSummary extends Omit<Baseline, 'activities'> {
  activityCount: number;
}

export const api = {
  enterprise: () => req<Record<string, unknown>>('GET', '/api/enterprise'),
  dict: <T,>(key: string) => req<T | null>('GET', `/api/enterprise/${key}`),
  saveDict: (key: string, value: unknown) => req<{ ok: true }>('PUT', `/api/enterprise/${key}`, value),
  projects: () => req<ProjectSummary[]>('GET', '/api/projects'),
  project: (id: string) => req<Project>('GET', `/api/projects/${id}`),
  createProject: (p: Partial<Project>) => req<Project>('POST', '/api/projects', p),
  saveProject: (p: Project) => req<Project>('PUT', `/api/projects/${p.id}`, p),
  deleteProject: (id: string) => req('DELETE', `/api/projects/${id}`),
  copyProject: (id: string) => req<Project>('POST', `/api/projects/${id}/copy`, {}),
  schedule: (id: string, dataDate: string, options: ScheduleOptions) =>
    req<{ ok: boolean; project: Project; log: LogEntry[] }>('POST', `/api/projects/${id}/schedule`, { dataDate, options }),
  log: (id: string) => req<LogEntry[]>('GET', `/api/projects/${id}/log`),
  baselines: (id: string) => req<BaselineSummary[]>('GET', `/api/projects/${id}/baselines`),
  baseline: (bid: string) => req<Baseline>('GET', `/api/baselines/${bid}`),
  createBaseline: (id: string, name: string) => req<Baseline>('POST', `/api/projects/${id}/baselines`, { name }),
  assignBaseline: (id: string, baselineId: string | null, slot: 1 | 2 | 3 = 1) => req<Project>('PUT', `/api/projects/${id}/baseline`, { baselineId, slot }),
  deleteBaseline: (bid: string) => req('DELETE', `/api/baselines/${bid}`),
  evm: (id: string, interval: string) => req<EvmResult>('GET', `/api/projects/${id}/evm?interval=${interval}`),
  histogram: (id: string, rid: string, interval: string) => req<HistogramResult>('GET', `/api/projects/${id}/histogram/${rid}?interval=${interval}`),
  dcma: (id: string) => req<CheckResult[]>('GET', `/api/projects/${id}/dcma`),
  calendars: () => req<Calendar[]>('GET', '/api/calendars'),
  saveCalendar: (c: Calendar) => (c.id ? req<Calendar>('PUT', `/api/calendars/${c.id}`, c) : req<Calendar>('POST', '/api/calendars', c)),
  deleteCalendar: (id: string) => req('DELETE', `/api/calendars/${id}`),
  resources: () => req<Resource[]>('GET', '/api/resources'),
  saveResource: (r: Resource) => (r.id ? req<Resource>('PUT', `/api/resources/${r.id}`, r) : req<Resource>('POST', '/api/resources', r)),
  deleteResource: (id: string) => req('DELETE', `/api/resources/${id}`),
  importXer: (text: string) =>
    req<{ projects: { id: string; code: string; name: string; activities: number }[]; calendars: number; resources: number; warnings: string[] }>(
      'POST',
      '/api/import/xer',
      text,
      true,
    ),
};

export const api2 = {
  level: (id: string, withinFloat: boolean) =>
    fetch(`/api/projects/${id}/level`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ withinFloat }) }).then(jsonOrThrow) as Promise<{
      ok: boolean;
      project: Project;
      log: LogEntry[];
      delayed: { id: string; code: string; days: number }[];
      overAllocated: { resource: string; day: string; demand: number; limit: number }[];
    }>,
  updateProgress: (id: string, dataDate: string) =>
    fetch(`/api/projects/${id}/update-progress`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ dataDate }) }).then(jsonOrThrow) as Promise<{
      ok: boolean;
      project: Project;
      log: LogEntry[];
      updated: number;
    }>,
  storePeriod: (id: string, name: string) =>
    fetch(`/api/projects/${id}/periods`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) }).then(jsonOrThrow) as Promise<Project>,
};
async function jsonOrThrow(r: Response) {
  if (!r.ok) {
    let msg = r.statusText;
    try {
      msg = (await r.json()).error || msg;
    } catch {
      /* ignore */
    }
    throw new Error(msg);
  }
  return r.json();
}
