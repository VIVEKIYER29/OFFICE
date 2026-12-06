import { del, get, set } from "idb-keyval";
import { create } from "zustand";
import { calc } from "./engine/calc";
import { normalize, sampleProject, uid } from "./engine/factory";
import type { LibraryItem, Project, ProjectMeta, Revision } from "./engine/types";

const K_INDEX = "ll:index", K_LIB = "ll:library", K_LAST = "ll:last";
const kProj = (id: string) => "ll:p:" + id;
export const kDrawing = (id: string) => "ll:dwg:" + id;

type Status = "loading" | "saved" | "unsaved" | "saving" | "error";

interface State {
  metas: ProjectMeta[];
  project: Project | null;
  library: LibraryItem[];
  undo: string[];
  redo: string[];
  status: Status;
  toast: string;
  init(): Promise<void>;
  open(id: string): Promise<void>;
  create(p: Project): Promise<void>;
  remove(id: string): Promise<void>;
  update(fn: (p: Project) => void): void;
  doUndo(): void;
  doRedo(): void;
  setLibrary(fn: (l: LibraryItem[]) => LibraryItem[]): void;
  notify(msg: string): void;
  saveRevision(label: string): void;
  restoreRevision(id: string): void;
}

const meta = (p: Project): ProjectMeta => ({ id: p.id, name: p.settings.name, client: p.settings.client, updated: p.updated });
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let toastTimer: ReturnType<typeof setTimeout> | undefined;

export const useStore = create<State>((setS, getS) => {
  async function persist() {
    const { project, metas } = getS();
    if (!project) return;
    setS({ status: "saving" });
    try {
      const m = meta(project);
      const list = metas.some((x) => x.id === m.id) ? metas.map((x) => (x.id === m.id ? m : x)) : [...metas, m];
      await set(kProj(project.id), project);
      await set(K_INDEX, list);
      setS({ metas: list, status: getS().project === project ? "saved" : "unsaved" });
    } catch {
      setS({ status: "error" });
    }
  }
  const schedule = () => { clearTimeout(saveTimer); saveTimer = setTimeout(persist, 500); };
  const flushNow = async () => { clearTimeout(saveTimer); if (getS().status === "unsaved") await persist(); };
  if (typeof window !== "undefined") window.addEventListener("beforeunload", () => { if (getS().status === "unsaved") persist(); });

  return {
    metas: [], project: null, library: [], undo: [], redo: [], status: "loading", toast: "",
    async init() {
      let metas: ProjectMeta[] = [];
      let library: LibraryItem[] = [];
      try { metas = (await get(K_INDEX)) || []; library = (await get(K_LIB)) || []; } catch { /* storage blocked */ }
      setS({ metas, library });
      let last: string | undefined;
      try { last = await get(K_LAST); } catch { /* ignore */ }
      const pick = metas.find((m) => m.id === last) || [...metas].sort((a, b) => b.updated - a.updated)[0];
      if (pick) await getS().open(pick.id);
      else await getS().create(sampleProject());
    },
    async open(id) {
      await flushNow();
      try {
        const raw = await get(kProj(id));
        if (!raw) { getS().notify("That estimate could not be found."); return; }
        setS({ project: normalize(raw), undo: [], redo: [], status: "saved" });
        set(K_LAST, id).catch(() => {});
      } catch { getS().notify("Could not open the estimate from browser storage."); }
    },
    async create(p) {
      await flushNow();
      setS({ project: p, undo: [], redo: [], status: "unsaved" });
      await persist();
      set(K_LAST, p.id).catch(() => {});
    },
    async remove(id) {
      try { await del(kProj(id)); } catch { /* ignore */ }
      const metas = getS().metas.filter((m) => m.id !== id);
      await set(K_INDEX, metas).catch(() => {});
      setS({ metas });
      if (getS().project?.id === id) {
        setS({ project: null });
        if (metas[0]) await getS().open(metas[0].id);
        else await getS().create(sampleProject());
      }
    },
    update(fn) {
      const p = getS().project;
      if (!p) return;
      const next = structuredClone(p);
      fn(next);
      next.updated = Date.now();
      const undo = [...getS().undo, JSON.stringify(p)].slice(-60);
      setS({ project: next, undo, redo: [], status: "unsaved" });
      schedule();
    },
    doUndo() {
      const { undo, project } = getS();
      if (!undo.length || !project) return;
      const prev = JSON.parse(undo[undo.length - 1]);
      setS({ project: prev, undo: undo.slice(0, -1), redo: [...getS().redo, JSON.stringify(project)], status: "unsaved" });
      schedule();
    },
    doRedo() {
      const { redo, project } = getS();
      if (!redo.length || !project) return;
      const next = JSON.parse(redo[redo.length - 1]);
      setS({ project: next, redo: redo.slice(0, -1), undo: [...getS().undo, JSON.stringify(project)], status: "unsaved" });
      schedule();
    },
    setLibrary(fn) {
      const library = fn(getS().library);
      setS({ library });
      set(K_LIB, library).catch(() => getS().notify("Library could not be saved."));
    },
    notify(msg) {
      setS({ toast: msg });
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => setS({ toast: "" }), 3500);
    },
    saveRevision(label) {
      const p = getS().project;
      if (!p) return;
      const c = calc(p);
      const snap = JSON.stringify({ items: p.items, resources: p.resources, markup: p.markup, prelims: p.prelims, currencies: p.currencies });
      const r: Revision = { id: uid(), label, date: new Date().toISOString(), sell: c.sell, cost: c.cost, snapshot: snap };
      getS().update((q) => { q.revisions.push(r); });
      getS().notify(`Revision "${label}" saved`);
    },
    restoreRevision(id) {
      getS().update((q) => {
        const r = q.revisions.find((x) => x.id === id);
        if (!r) return;
        Object.assign(q, JSON.parse(r.snapshot));
      });
      getS().notify("Revision restored. Undo reverses this.");
    }
  };
});
