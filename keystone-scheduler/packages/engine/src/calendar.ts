import type { Calendar, WorkInterval } from './types';

// Time is handled as integer MINUTES since 1970-01-01 00:00 of a naive (zone-less)
// local clock. UTC arithmetic is used purely as a calendar, so no DST effects.
export const DAY = 1440;
const MAX_DAYS_SCAN = 366 * 60; // guard against calendars with no working time

export function toMin(s: string): number {
  const [d, t = '00:00'] = s.trim().split(/[T ]/);
  const [y, m, dd] = d.split('-').map(Number);
  const [hh, mm] = t.split(':').map(Number);
  return Math.round(Date.UTC(y, m - 1, dd, hh || 0, mm || 0) / 60000);
}

export function fromMin(n: number): string {
  const d = new Date(n * 60000);
  const p = (x: number) => String(x).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

export function dayKey(dayStart: number): string {
  return fromMin(dayStart).slice(0, 10);
}

export function hm(s: string): number {
  const [h, m] = s.split(':').map(Number);
  return h * 60 + (m || 0);
}

export function iv(a: string, b: string): WorkInterval {
  return { start: hm(a), end: b === '24:00' ? 1440 : hm(b) };
}

export function intervalsFor(cal: Calendar, dayStart: number): WorkInterval[] {
  const ex = cal.exceptions[dayKey(dayStart)];
  if (ex) return ex;
  const wd = new Date(dayStart * 60000).getUTCDay();
  return cal.week[wd] || [];
}

const floorDay = (t: number) => Math.floor(t / DAY) * DAY;

/**
 * Move forward from t consuming `minutes` of working time.
 * minutes = 0 => snap forward to the next working moment (used for START dates):
 * a time equal to the end of a work period moves to the start of the next one.
 */
export function addWork(cal: Calendar, t: number, minutes: number): number {
  if (minutes < 0) return subWork(cal, t, -minutes);
  let remaining = minutes;
  let day = floorDay(t);
  for (let g = 0; g < MAX_DAYS_SCAN; g++, day += DAY) {
    for (const w of intervalsFor(cal, day)) {
      const s = day + w.start;
      const e = day + w.end;
      if (e <= t) continue;
      const from = Math.max(s, t);
      const avail = e - from;
      if (remaining < avail || (remaining === avail && remaining > 0)) return from + remaining;
      if (remaining === 0) return from;
      remaining -= avail;
    }
  }
  throw new Error(`Calendar "${cal.name}" has no working time`);
}

/**
 * Move backward from t consuming `minutes` of working time.
 * minutes = 0 => snap back to the previous working moment (used for FINISH dates):
 * a time equal to the start of a work period moves to the end of the previous one.
 */
export function subWork(cal: Calendar, t: number, minutes: number): number {
  if (minutes < 0) return addWork(cal, t, -minutes);
  let remaining = minutes;
  let day = floorDay(t);
  if (t === day) day -= DAY; // midnight belongs to the previous day for backward moves
  for (let g = 0; g < MAX_DAYS_SCAN; g++, day -= DAY) {
    const ivs = intervalsFor(cal, day);
    for (let i = ivs.length - 1; i >= 0; i--) {
      const s = day + ivs[i].start;
      const e = day + ivs[i].end;
      if (s >= t) continue;
      const to = Math.min(e, t);
      const avail = to - s;
      if (remaining < avail || (remaining === avail && remaining > 0)) return to - remaining;
      if (remaining === 0) return to;
      remaining -= avail;
    }
  }
  throw new Error(`Calendar "${cal.name}" has no working time`);
}

export const snapStart = (cal: Calendar, t: number) => addWork(cal, t, 0);
export const snapFinish = (cal: Calendar, t: number) => subWork(cal, t, 0);

/** Signed working minutes between a and b on the calendar (positive when b > a). */
export function workBetween(cal: Calendar, a: number, b: number): number {
  if (a === b) return 0;
  if (a > b) return -workBetween(cal, b, a);
  let total = 0;
  for (let day = floorDay(a); day < b; day += DAY) {
    for (const w of intervalsFor(cal, day)) {
      const s = Math.max(day + w.start, a);
      const e = Math.min(day + w.end, b);
      if (e > s) total += e - s;
    }
  }
  return total;
}

export function isWorkTime(cal: Calendar, t: number): boolean {
  const day = floorDay(t);
  return intervalsFor(cal, day).some((w) => t >= day + w.start && t < day + w.end);
}

// ---------- Factory helpers for standard calendars ----------
const std = [iv('08:00', '12:00'), iv('13:00', '17:00')];

export function makeCalendar(
  id: string,
  name: string,
  workDays: number[],
  intervals: WorkInterval[] = std,
  hoursPerDay?: number,
): Calendar {
  const week: WorkInterval[][] = [0, 1, 2, 3, 4, 5, 6].map((d) => (workDays.includes(d) ? intervals.map((x) => ({ ...x })) : []));
  const hpd = hoursPerDay ?? intervals.reduce((s, x) => s + (x.end - x.start), 0) / 60;
  return { id, name, hoursPerDay: hpd, week, exceptions: {} };
}

export const CAL_24H: Calendar = makeCalendar('__24h', '24 Hour', [0, 1, 2, 3, 4, 5, 6], [{ start: 0, end: 1440 }], 24);

export function standardCalendars(): Calendar[] {
  return [
    makeCalendar('cal-std5', 'Standard 5 Day Workweek (Mon-Fri)', [1, 2, 3, 4, 5]),
    makeCalendar('cal-gulf5', '5 Day Workweek (Sun-Thu)', [0, 1, 2, 3, 4]),
    makeCalendar('cal-gulf6', '6 Day Workweek (Sat-Thu)', [6, 0, 1, 2, 3, 4]),
    makeCalendar('cal-7d', '7 Day Workweek', [0, 1, 2, 3, 4, 5, 6]),
    makeCalendar('cal-24h', '24 Hour Calendar', [0, 1, 2, 3, 4, 5, 6], [{ start: 0, end: 1440 }], 24),
  ];
}
