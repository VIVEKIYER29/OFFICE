import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { calc } from "../engine/calc";
import { timeline } from "../engine/schedule";
import type { NumLike, Project } from "../engine/types";
import { useStore } from "../store";

export const useProject = () => useStore((s) => s.project!) as Project;
export const useUpdate = () => useStore((s) => s.update);
export const useNotify = () => useStore((s) => s.notify);

/** Pricing + programme results, recomputed only when the project changes. */
export function useModel() {
  const p = useProject();
  return useMemo(() => {
    const c = calc(p);
    return { p, c, t: timeline(p, c) };
  }, [p]);
}

export const fmt = (n: number, d = 3) =>
  (Number.isFinite(n) ? n : 0).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
export const fq = (n: number) => (Number.isFinite(n) ? n : 0).toLocaleString("en-US", { maximumFractionDigits: 3 });
export const pct = (n: number, d = 1) => (Number.isFinite(n) ? n : 0).toFixed(d) + "%";

/** Text or number field that commits on blur or Enter, so every edit is one undo step. */
export function Cell(props: {
  value: NumLike | undefined;
  onCommit: (v: string) => void;
  num?: boolean;
  label: string;
  placeholder?: string;
  width?: number | string;
  disabled?: boolean;
  type?: string;
  className?: string;
  list?: string;
  multiline?: boolean;
}) {
  const [v, setV] = useState(String(props.value ?? ""));
  const focused = useRef(false);
  useEffect(() => { if (!focused.current) setV(String(props.value ?? "")); }, [props.value]);
  const commit = () => { if (v !== String(props.value ?? "")) props.onCommit(props.num ? v.replace(/,/g, "").trim() : v); };
  const common = {
    "aria-label": props.label, value: v, placeholder: props.placeholder, disabled: props.disabled, list: props.list,
    className: (props.num ? "num " : "") + (props.className || ""), style: props.width ? { width: props.width } : undefined,
    onFocus: () => (focused.current = true),
    onBlur: () => { focused.current = false; commit(); }
  };
  if (props.multiline)
    return <textarea {...common} rows={2} onChange={(e) => setV(e.target.value)} />;
  return (
    <input {...common} type={props.type || "text"} inputMode={props.num ? "decimal" : undefined}
      onChange={(e) => setV(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        if (e.key === "Escape") { setV(String(props.value ?? "")); }
      }} />
  );
}

export function Sel<T extends string>(props: { value: T; options: (T | [T, string])[]; onChange: (v: T) => void; label: string; width?: number | string }) {
  return (
    <select aria-label={props.label} value={props.value} style={props.width ? { width: props.width } : undefined}
      onChange={(e) => props.onChange(e.target.value as T)}>
      {props.options.map((o) => {
        const [v, l] = Array.isArray(o) ? o : [o, o];
        return <option key={v} value={v}>{l}</option>;
      })}
    </select>
  );
}

export function Field(props: { label: string; children: ReactNode; hint?: string }) {
  return <label className="f"><span>{props.label}</span>{props.children}{props.hint && <small className="muted">{props.hint}</small>}</label>;
}

export function Head(props: { eyebrow: string; title: string; children?: ReactNode }) {
  return (
    <div className="head">
      <div><div className="eyebrow">{props.eyebrow}</div><h2>{props.title}</h2></div>
      {props.children && <div className="row">{props.children}</div>}
    </div>
  );
}

export function Stats(props: { items: [string, ReactNode, string?][] }) {
  return (
    <div className="stats">
      {props.items.map(([k, v, cls]) => <div key={k}><span className="eyebrow">{k}</span><b className={cls}>{v}</b></div>)}
    </div>
  );
}

/** Two-step delete: first click asks, second click deletes. */
export function DeleteButton(props: { onDelete: () => void; label?: string; what?: string }) {
  const [ask, setAsk] = useState(false);
  if (ask)
    return (
      <span className="confirm">
        Delete{props.what ? " " + props.what : ""}?
        <button className="danger" onClick={() => { setAsk(false); props.onDelete(); }}>Delete</button>
        <button onClick={() => setAsk(false)}>Keep</button>
      </span>
    );
  return <button className="ghost danger" aria-label={props.label || "Delete"} onClick={() => setAsk(true)}>{props.label ? props.label : "×"}</button>;
}

export function Empty(props: { title: string; children: ReactNode }) {
  return <div className="panel empty-state"><h3>{props.title}</h3><div className="muted">{props.children}</div></div>;
}

export function downloadBlob(name: string, data: Blob | string, type = "application/octet-stream") {
  const blob = typeof data === "string" ? new Blob([data], { type }) : data;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export const safeName = (s: string) => (s || "estimate").replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "_").slice(0, 60) || "estimate";
