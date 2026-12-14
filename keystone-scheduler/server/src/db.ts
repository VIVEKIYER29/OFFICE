import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Baseline, Calendar, LogEntry, Project, Resource } from '@keystone/engine';
import type { KeystoneStore } from './store';

/** Thin JSON-document store on SQLite. Each record is stored as a JSON blob keyed by id. */
export class Store implements KeystoneStore {
  db: DatabaseSync;
  constructor(file: string) {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS projects  (id TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS calendars (id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS resources (id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS baselines (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS schedule_logs (project_id TEXT PRIMARY KEY, data TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS dicts (key TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS ix_bl_project ON baselines(project_id);
    `);
  }
  private all<T>(sql: string, ...args: string[]): T[] {
    return (this.db.prepare(sql).all(...args) as { data: string }[]).map((r) => JSON.parse(r.data) as T);
  }
  private one<T>(sql: string, ...args: string[]): T | null {
    const r = this.db.prepare(sql).get(...args) as { data: string } | undefined;
    return r ? (JSON.parse(r.data) as T) : null;
  }

  // projects
  listProjects(): Project[] {
    return this.all<Project>('SELECT data FROM projects ORDER BY updated_at DESC');
  }
  getProject(id: string) {
    return this.one<Project>('SELECT data FROM projects WHERE id = ?', id);
  }
  saveProject(p: Project) {
    this.db
      .prepare('INSERT INTO projects(id, data, updated_at) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at')
      .run(p.id, JSON.stringify(p), new Date().toISOString());
    return p;
  }
  deleteProject(id: string) {
    this.db.prepare('DELETE FROM projects WHERE id = ?').run(id);
    this.db.prepare('DELETE FROM baselines WHERE project_id = ?').run(id);
    this.db.prepare('DELETE FROM schedule_logs WHERE project_id = ?').run(id);
  }

  // calendars / resources (enterprise-level, shared by all projects like P6 global calendars & resources)
  listCalendars() {
    return this.all<Calendar>('SELECT data FROM calendars ORDER BY id');
  }
  saveCalendar(c: Calendar) {
    this.db.prepare('INSERT INTO calendars(id, data) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(c.id, JSON.stringify(c));
    return c;
  }
  deleteCalendar(id: string) {
    this.db.prepare('DELETE FROM calendars WHERE id = ?').run(id);
  }
  listResources() {
    return this.all<Resource>('SELECT data FROM resources ORDER BY id');
  }
  saveResource(r: Resource) {
    this.db.prepare('INSERT INTO resources(id, data) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data').run(r.id, JSON.stringify(r));
    return r;
  }
  deleteResource(id: string) {
    this.db.prepare('DELETE FROM resources WHERE id = ?').run(id);
  }

  // baselines
  listBaselines(projectId: string) {
    return this.all<Baseline>('SELECT data FROM baselines WHERE project_id = ?', projectId);
  }
  getBaseline(id: string) {
    return this.one<Baseline>('SELECT data FROM baselines WHERE id = ?', id);
  }
  saveBaseline(b: Baseline) {
    this.db
      .prepare('INSERT INTO baselines(id, project_id, data) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data')
      .run(b.id, b.projectId, JSON.stringify(b));
    return b;
  }
  deleteBaseline(id: string) {
    this.db.prepare('DELETE FROM baselines WHERE id = ?').run(id);
  }

  // schedule log
  saveLog(projectId: string, log: LogEntry[]) {
    this.db
      .prepare('INSERT INTO schedule_logs(project_id, data, created_at) VALUES(?,?,?) ON CONFLICT(project_id) DO UPDATE SET data=excluded.data, created_at=excluded.created_at')
      .run(projectId, JSON.stringify(log), new Date().toISOString());
  }
  getLog(projectId: string) {
    return this.one<LogEntry[]>('SELECT data FROM schedule_logs WHERE project_id = ?', projectId) || [];
  }

  getDict(key: string) {
    return this.one<unknown>('SELECT data FROM dicts WHERE key = ?', key);
  }
  saveDict(key: string, value: unknown) {
    this.db.prepare('INSERT INTO dicts(key, data) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET data=excluded.data').run(key, JSON.stringify(value));
  }
}
