import { useEffect, useState } from 'react';
import type { AdminPreferences, Calendar, WorkInterval } from '@keystone/engine';
import { getDict } from './p6common';
import { api } from '../api';
import type { Notify } from '../App';
import { fmtDate, uid } from '../util';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const t2s = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const ivToText = (xs: WorkInterval[]) => xs.map((x) => `${t2s(x.start)}-${t2s(x.end)}`).join(', ');
export function textToIv(s: string): WorkInterval[] | null {
  if (!s.trim()) return [];
  const out: WorkInterval[] = [];
  for (const part of s.split(',')) {
    const m = part.trim().match(/^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/);
    if (!m) return null;
    const a = Number(m[1]) * 60 + Number(m[2]);
    const b = Number(m[3]) * 60 + Number(m[4]);
    if (b <= a || b > 1440) return null;
    out.push({ start: a, end: b });
  }
  return out.sort((x, y) => x.start - y.start);
}
const hoursOf = (xs: WorkInterval[]) => xs.reduce((s, x) => s + x.end - x.start, 0) / 60;

export function CalendarsView(props: { calendars: Calendar[]; reload: () => void; notify: Notify }) {
  const [selId, setSelId] = useState<string | null>(props.calendars[0]?.id ?? null);
  const [draft, setDraft] = useState<Calendar | null>(null);
  const [texts, setTexts] = useState<string[]>([]);
  const [exDate, setExDate] = useState('');
  const [exText, setExText] = useState('');

  useEffect(() => {
    const c = props.calendars.find((x) => x.id === selId) || null;
    setDraft(c ? structuredClone(c) : null);
    setTexts(c ? c.week.map(ivToText) : []);
  }, [selId, props.calendars]);

  const save = async () => {
    if (!draft) return;
    const week = texts.map(textToIv);
    const bad = week.findIndex((x) => x === null);
    if (bad >= 0) return props.notify(`Invalid work hours for ${DAYS[bad]}. Use e.g. 08:00-12:00, 13:00-17:00`, true);
    try {
      await api.saveCalendar({ ...draft, week: week as WorkInterval[][] });
      props.reload();
      props.notify('Calendar saved. Reschedule (F9) projects that use it.');
    } catch (e) {
      props.notify((e as Error).message, true);
    }
  };
  const create = async () => {
    const base = draft || props.calendars[0];
    const c: Calendar = base ? { ...structuredClone(base), id: uid(), name: base.name + ' (copy)' } : { id: uid(), name: 'New Calendar', hoursPerDay: getDict<AdminPreferences>('adminPreferences').hoursPerDay || 8, week: [[], [], [], [], [], [], []], exceptions: {} };
    await api.saveCalendar(c);
    props.reload();
    setSelId(c.id);
  };

  return (
    <>
      <div className="toolbar">
        <button className="btn primary" onClick={create}>+ New Calendar (copy of selected)</button>
        <button className="btn" disabled={!draft} onClick={save}>Save</button>
        <button className="btn danger" disabled={!draft} onClick={async () => {
          if (!draft || !confirm(`Delete calendar ${draft.name}?`)) return;
          try {
            await api.deleteCalendar(draft.id);
            setSelId(null);
            props.reload();
          } catch (e) {
            props.notify((e as Error).message, true);
          }
        }}>Delete</button>
        <span className="muted">Global calendars are shared by all projects, like P6 global calendars.</span>
      </div>
      <div className="page">
        <div className="split2">
          <div className="list">
            {props.calendars.map((c) => (
              <div key={c.id} className={c.id === selId ? 'on' : ''} onClick={() => setSelId(c.id)}>
                {c.name}
                <div className="muted" style={{ fontWeight: 400 }}>{c.hoursPerDay} h/day · {c.week.filter((d) => d.length).length} work days/week</div>
              </div>
            ))}
          </div>
          {draft && (
            <div>
              <div className="card">
                <div className="form">
                  <label><span>Calendar Name</span><input className="in" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
                  <label><span>Hours per Day (for duration display)</span><input className="in" type="number" value={draft.hoursPerDay} onChange={(e) => setDraft({ ...draft, hoursPerDay: Number(e.target.value) || 8 })} /></label>
                </div>
              </div>
              <div className="card">
                <h3>Standard Work Week</h3>
                <table className="dt">
                  <thead><tr><th>Day</th><th>Work periods (hh:mm-hh:mm, comma separated; blank = non-work)</th><th className="num">Hours</th></tr></thead>
                  <tbody>
                    {DAYS.map((d, i) => {
                      const iv = textToIv(texts[i] || '');
                      return (
                        <tr key={d}>
                          <td style={{ width: 110 }}>{d}</td>
                          <td><input className="in" value={texts[i] || ''} placeholder="Non-work day" onChange={(e) => setTexts(texts.map((t, j) => (j === i ? e.target.value : t)))} style={{ borderColor: iv === null ? 'var(--neg)' : undefined }} /></td>
                          <td className="num">{iv ? hoursOf(iv) : '?'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="card">
                <h3>Exceptions (holidays and special work days)</h3>
                <div className="inline" style={{ marginBottom: 8 }}>
                  <input className="in" type="date" value={exDate} onChange={(e) => setExDate(e.target.value)} />
                  <input className="in" placeholder="blank = holiday, or 08:00-12:00" value={exText} onChange={(e) => setExText(e.target.value)} style={{ width: 220 }} />
                  <button className="btn" disabled={!exDate} onClick={() => {
                    const iv = textToIv(exText);
                    if (iv === null) return props.notify('Invalid work periods', true);
                    setDraft({ ...draft, exceptions: { ...draft.exceptions, [exDate]: iv } });
                    setExDate('');
                    setExText('');
                  }}>Add exception</button>
                </div>
                <table className="dt">
                  <thead><tr><th>Date</th><th>Day</th><th>Work periods</th><th className="num">Hours</th><th /></tr></thead>
                  <tbody>
                    {Object.keys(draft.exceptions).sort().map((k) => (
                      <tr key={k}>
                        <td>{fmtDate(k)}</td>
                        <td>{DAYS[new Date(k + 'T00:00:00Z').getUTCDay()]}</td>
                        <td>{draft.exceptions[k].length ? ivToText(draft.exceptions[k]) : <span className="muted">Non-work (holiday)</span>}</td>
                        <td className="num">{hoursOf(draft.exceptions[k])}</td>
                        <td><button className="btn danger" onClick={() => { const ex = { ...draft.exceptions }; delete ex[k]; setDraft({ ...draft, exceptions: ex }); }}>✕</button></td>
                      </tr>
                    ))}
                    {!Object.keys(draft.exceptions).length && <tr><td colSpan={5} className="muted">No exceptions.</td></tr>}
                  </tbody>
                </table>
                <p className="muted">Press Save after editing. Changes take effect at the next schedule run.</p>
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
