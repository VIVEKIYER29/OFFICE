import { useEffect, useState, type ComponentType } from "react";
import { useStore } from "./store";
import Adjudication from "./pages/Adjudication";
import Boq from "./pages/Boq";
import CashFlow from "./pages/CashFlow";
import CostControl from "./pages/CostControl";
import Escalation from "./pages/Escalation";
import ImportExport from "./pages/ImportExport";
import Library from "./pages/Library";
import Prelims from "./pages/Prelims";
import Programme from "./pages/Programme";
import Projects from "./pages/Projects";
import Quotations from "./pages/Quotations";
import Reports from "./pages/Reports";
import Resources from "./pages/Resources";
import Revisions from "./pages/Revisions";
import Subcontracts from "./pages/Subcontracts";
import Takeoff from "./pages/Takeoff";
import Valuations from "./pages/Valuations";
import Variations from "./pages/Variations";

type Route = [key: string, label: string, page: ComponentType];
const NAV: [string, Route[]][] = [
  ["Estimate", [
    ["boq", "BOQ & pricing", Boq], ["takeoff", "Take-off", Takeoff], ["resources", "Resources", Resources],
    ["quotes", "Quotations", Quotations], ["prelims", "Preliminaries", Prelims], ["adjud", "Adjudication", Adjudication],
    ["revisions", "Revisions", Revisions]
  ]],
  ["Plan", [["programme", "Programme", Programme], ["cash", "Cash flow", CashFlow]]],
  ["Control", [
    ["valuations", "Valuations", Valuations], ["variations", "Variations", Variations], ["subs", "Subcontracts", Subcontracts],
    ["cost", "Cost control", CostControl], ["escalation", "Price adjustment", Escalation]
  ]],
  ["Data", [["library", "Item library", Library], ["reports", "Reports", Reports], ["io", "Import / export", ImportExport], ["projects", "Projects & settings", Projects]]]
];
const ROUTES = NAV.flatMap(([, r]) => r);
const current = () => {
  const h = location.hash.replace(/^#/, "");
  return ROUTES.find((r) => r[0] === h) ? h : "boq";
};

export default function App() {
  const { project, metas, status, toast, undo, redo, init, open, doUndo, doRedo } = useStore();
  const [route, setRoute] = useState(current);
  useEffect(() => { init(); }, [init]);
  useEffect(() => {
    const on = () => setRoute(current());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? doRedo() : doUndo(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") { e.preventDefault(); doRedo(); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [doUndo, doRedo]);
  useEffect(() => { if (project) document.title = project.settings.name + " · Ledgerline"; }, [project?.settings.name]);

  const Page = ROUTES.find((r) => r[0] === route)![2];
  const statusText = { loading: "Loading…", saved: "Saved in this browser", unsaved: "Saving…", saving: "Saving…", error: "Save failed — export a backup" }[status];
  return (
    <>
      <header className="top">
        <div className="bar">
          <div className="brand">Ledgerline <small>Estimate · Plan · Control</small></div>
          <div className="picker">
            <select aria-label="Open estimate" value={project?.id || ""} onChange={(e) => open(e.target.value)}>
              {[...metas].sort((a, b) => b.updated - a.updated).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </div>
          <button className="ghost" onClick={doUndo} disabled={!undo.length} title="Undo (Ctrl+Z)">↶ Undo</button>
          <button className="ghost" onClick={doRedo} disabled={!redo.length} title="Redo (Ctrl+Y)">↷ Redo</button>
          <span className={"status " + (status === "saved" ? "ok" : status === "error" ? "bad" : "")}>{statusText}</span>
        </div>
      </header>
      <div className="shell">
        <nav className="rail" aria-label="Modules">
          {NAV.map(([group, routes]) => (
            <div key={group} style={{ display: "contents" }}>
              <h4>{group}</h4>
              {routes.map(([k, l]) => <a key={k} href={"#" + k} aria-current={route === k ? "page" : undefined}>{l}</a>)}
            </div>
          ))}
        </nav>
        <main>{project ? <Page key={project.id} /> : <p className="muted">Loading estimates…</p>}</main>
      </div>
      {toast && <div className="toast" role="status">{toast}</div>}
    </>
  );
}
