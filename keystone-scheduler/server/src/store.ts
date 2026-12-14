import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Baseline, Calendar, LogEntry, Project, Resource } from '@keystone/engine';

/** Storage used by the API. Implemented by the SQLite store (server) and the JSON file store (desktop app). */
export interface KeystoneStore {
  listProjects(): Project[];
  getProject(id: string): Project | null;
  saveProject(p: Project): Project;
  deleteProject(id: string): void;
  listCalendars(): Calendar[];
  saveCalendar(c: Calendar): Calendar;
  deleteCalendar(id: string): void;
  listResources(): Resource[];
  saveResource(r: Resource): Resource;
  deleteResource(id: string): void;
  listBaselines(projectId: string): Baseline[];
  getBaseline(id: string): Baseline | null;
  saveBaseline(b: Baseline): Baseline;
  deleteBaseline(id: string): void;
  saveLog(projectId: string, log: LogEntry[]): void;
  getLog(projectId: string): LogEntry[];
  /** enterprise dictionaries (EPS, OBS, roles, codes, curves, currencies, …) stored by key */
  getDict(key: string): unknown;
  saveDict(key: string, value: unknown): void;
}

type Table<T> = Record<string, T>;
interface Data {
  projects: Table<Project & { __updated?: string }>;
  calendars: Table<Calendar>;
  resources: Table<Resource>;
  baselines: Table<Baseline>;
  logs: Table<LogEntry[]>;
  dicts: Table<unknown>;
}

/**
 * Plain-JSON store: one file per collection in `dir`. No native modules, so it runs anywhere
 * Node/Electron runs. Writes go to a temp file first and are renamed into place, so a crash
 * mid-write never leaves a half-written file.
 */
export class JsonStore implements KeystoneStore {
  private d: Data;
  constructor(private dir: string) {
    mkdirSync(dir, { recursive: true });
    const load = <T>(name: keyof Data): Table<T> => {
      const f = join(dir, `${name}.json`);
      if (!existsSync(f)) return {};
      try {
        return JSON.parse(readFileSync(f, 'utf8')) as Table<T>;
      } catch {
        // keep the unreadable file for recovery and start the collection empty
        renameSync(f, `${f}.corrupt-${Date.now()}`);
        return {};
      }
    };
    this.d = {
      projects: load('projects'),
      calendars: load('calendars'),
      resources: load('resources'),
      baselines: load('baselines'),
      logs: load('logs'),
      dicts: load('dicts'),
    };
  }
  private flush(name: keyof Data) {
    const f = join(this.dir, `${name}.json`);
    writeFileSync(`${f}.tmp`, JSON.stringify(this.d[name]));
    renameSync(`${f}.tmp`, f);
  }
  private clone<T>(x: T): T {
    return structuredClone(x);
  }

  listProjects() {
    return Object.values(this.d.projects)
      .sort((a, b) => (b.__updated || '').localeCompare(a.__updated || ''))
      .map(({ __updated, ...p }) => this.clone(p as Project));
  }
  getProject(id: string) {
    const p = this.d.projects[id];
    if (!p) return null;
    const { __updated, ...rest } = p;
    return this.clone(rest as Project);
  }
  saveProject(p: Project) {
    this.d.projects[p.id] = { ...this.clone(p), __updated: new Date().toISOString() };
    this.flush('projects');
    return p;
  }
  deleteProject(id: string) {
    delete this.d.projects[id];
    for (const [k, b] of Object.entries(this.d.baselines)) if (b.projectId === id) delete this.d.baselines[k];
    delete this.d.logs[id];
    this.flush('projects');
    this.flush('baselines');
    this.flush('logs');
  }

  listCalendars() {
    return Object.values(this.d.calendars).sort((a, b) => a.id.localeCompare(b.id)).map((c) => this.clone(c));
  }
  saveCalendar(c: Calendar) {
    this.d.calendars[c.id] = this.clone(c);
    this.flush('calendars');
    return c;
  }
  deleteCalendar(id: string) {
    delete this.d.calendars[id];
    this.flush('calendars');
  }

  listResources() {
    return Object.values(this.d.resources).sort((a, b) => a.id.localeCompare(b.id)).map((r) => this.clone(r));
  }
  saveResource(r: Resource) {
    this.d.resources[r.id] = this.clone(r);
    this.flush('resources');
    return r;
  }
  deleteResource(id: string) {
    delete this.d.resources[id];
    this.flush('resources');
  }

  listBaselines(projectId: string) {
    return Object.values(this.d.baselines).filter((b) => b.projectId === projectId).map((b) => this.clone(b));
  }
  getBaseline(id: string) {
    const b = this.d.baselines[id];
    return b ? this.clone(b) : null;
  }
  saveBaseline(b: Baseline) {
    this.d.baselines[b.id] = this.clone(b);
    this.flush('baselines');
    return b;
  }
  deleteBaseline(id: string) {
    delete this.d.baselines[id];
    this.flush('baselines');
  }

  saveLog(projectId: string, log: LogEntry[]) {
    this.d.logs[projectId] = this.clone(log);
    this.flush('logs');
  }
  getLog(projectId: string) {
    return this.clone(this.d.logs[projectId] || []);
  }

  getDict(key: string) {
    const v = this.d.dicts[key];
    return v === undefined ? null : this.clone(v);
  }
  saveDict(key: string, value: unknown) {
    this.d.dicts[key] = this.clone(value);
    this.flush('dicts');
  }
}
