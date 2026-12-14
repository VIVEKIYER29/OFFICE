import { useCallback, useEffect, useState } from 'react';
import type { Calendar, Resource } from '@keystone/engine';
import { api, type ProjectSummary } from './api';
import { ProjectsView } from './views/ProjectsView';
import { ActivitiesView } from './views/ActivitiesView';
import { CalendarsView } from './views/CalendarsView';
import { ResourcesView } from './views/ResourcesView';
import { EvmView } from './views/EvmView';
import { ReportsView } from './views/ReportsView';

export type Notify = (msg: string, err?: boolean) => void;
type Tab = 'projects' | 'activities' | 'resources' | 'calendars' | 'evm' | 'reports';
const TABS: { k: Tab; l: string; needsProject?: boolean }[] = [
  { k: 'projects', l: 'Projects' },
  { k: 'activities', l: 'Activities', needsProject: true },
  { k: 'resources', l: 'Resources' },
  { k: 'calendars', l: 'Calendars' },
  { k: 'evm', l: 'Earned Value', needsProject: true },
  { k: 'reports', l: 'Reports', needsProject: true },
];

const lsGet = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const lsSet = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* storage unavailable */
  }
};

export function App() {
  const [tab, setTab] = useState<Tab>('projects');
  const [projectId, setProjectId] = useState<string | null>(lsGet('ks.defaultProject') || lsGet('ks.project'));
  const [reportTab, setReportTab] = useState<{ t: string; n: number } | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [calendars, setCalendars] = useState<Calendar[]>([]);
  const [resources, setResources] = useState<Resource[]>([]);
  const [toast, setToast] = useState<{ msg: string; err?: boolean } | null>(null);

  const notify: Notify = useCallback((msg, err) => {
    setToast({ msg, err });
    setTimeout(() => setToast(null), err ? 6000 : 3000);
  }, []);
  const reloadProjects = useCallback(() => api.projects().then(setProjects).catch((e) => notify(e.message, true)), [notify]);
  const reloadEnterprise = useCallback(() => {
    api.calendars().then(setCalendars);
    api.resources().then(setResources);
  }, []);
  useEffect(() => {
    reloadProjects();
    reloadEnterprise();
  }, [reloadProjects, reloadEnterprise]);
  // the Activities view saves on a short delay: refresh the list when coming back to Projects
  useEffect(() => {
    if (tab !== 'projects') return;
    const t = setTimeout(reloadProjects, 700);
    return () => clearTimeout(t);
  }, [tab, reloadProjects]);
  useEffect(() => {
    if (projectId && projects.length && !projects.some((p) => p.id === projectId)) setProjectId(null);
  }, [projects, projectId]);

  const open = (id: string) => {
    setProjectId(id);
    lsSet('ks.project', id);
    setTab('activities');
  };
  const current = projects.find((p) => p.id === projectId);

  return (
    <div className="app">
      <div className="topbar">
        <div className="logo">
          <i /> Keystone Scheduler
        </div>
        {TABS.map((t) => (
          <button
            key={t.k}
            className={'tab' + (tab === t.k ? ' on' : '')}
            disabled={t.needsProject && !projectId}
            style={t.needsProject && !projectId ? { opacity: 0.4 } : undefined}
            onClick={() => setTab(t.k)}
          >
            {t.l}
          </button>
        ))}
        <div className="proj">{current ? <><b>{current.code}</b> — {current.name}</> : 'No project open'}</div>
      </div>
      <div className="main">
        {tab === 'projects' && <ProjectsView projects={projects} calendars={calendars} reload={reloadProjects} reloadEnterprise={reloadEnterprise} open={open} currentId={projectId} notify={notify} />}
        {tab === 'activities' && projectId && (
          <ActivitiesView key={projectId} projectId={projectId} calendars={calendars} resources={resources} notify={notify} onChanged={reloadProjects} navigate={(t, sub) => (setTab(t as Tab), sub && setReportTab({ t: sub, n: Date.now() }))} />
        )}
        {tab === 'resources' && <ResourcesView resources={resources} calendars={calendars} projectId={projectId} reload={reloadEnterprise} notify={notify} />}
        {tab === 'calendars' && <CalendarsView calendars={calendars} reload={reloadEnterprise} notify={notify} />}
        {tab === 'evm' && projectId && <EvmView projectId={projectId} notify={notify} />}
        {tab === 'reports' && projectId && <ReportsView projectId={projectId} calendars={calendars} notify={notify} request={reportTab} />}
      </div>
      {toast && <div className={'toast' + (toast.err ? ' err' : '')}>{toast.msg}</div>}
    </div>
  );
}

export function Modal(props: { title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; width?: number }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && props.onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [props]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div className="modal" style={props.width ? { width: `min(${props.width}px, 94vw)` } : undefined}>
        <header>
          {props.title}
          <button className="btn" onClick={props.onClose}>✕</button>
        </header>
        <div className="mb">{props.children}</div>
        {props.footer && <footer>{props.footer}</footer>}
      </div>
    </div>
  );
}
