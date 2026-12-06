import {
  CAL_24H,
  addWork,
  fromMin,
  snapFinish,
  snapStart,
  subWork,
  toMin,
  workBetween,
} from './calendar';
import type {
  Activity,
  ActivityStatus,
  Calendar,
  ConstraintType,
  LogEntry,
  Project,
  Relationship,
  ScheduleOptions,
  ScheduleResult,
} from './types';
import { DEFAULT_SCHEDULE_OPTIONS } from './types';
import { computeFloatPaths } from './paths';

/**
 * Critical Path Method scheduler following Primavera P6 conventions:
 *  - durations/lags/float in working hours on calendars
 *  - lag calendar option (predecessor / successor / 24h / project default)
 *  - start dates snap forward to next work time, finish dates snap back to previous work end
 *  - data date drives all remaining work
 *  - out-of-sequence progress: Retained Logic / Progress Override / Actual Dates
 *  - constraints: SNET, SNLT, FNET, FNLT, Start On, Finish On, Mandatory Start/Finish, ALAP
 *  - total float as Finish / Start / Smallest, free float, driving relationships, longest path
 *  - Level of Effort and WBS Summary activities derive their dates from other activities
 */

interface St {
  es: number; // early start (actual start once started)
  ef: number; // early finish (actual finish once complete)
  rs: number; // remaining early start
  ls: number;
  lf: number;
  dur: number; // remaining minutes used for scheduling
}

const isMilestone = (a: Activity) => a.type === 'StartMilestone' || a.type === 'FinishMilestone';
const isSpecial = (a: Activity) => a.type === 'LevelOfEffort' || a.type === 'WBSSummary';

export function deriveStatus(a: Activity): ActivityStatus {
  if (a.actualFinish) return 'Completed';
  if (a.actualStart) return 'InProgress';
  return 'NotStarted';
}

function constraintsOf(a: Activity): { type: ConstraintType; date: number }[] {
  const out: { type: ConstraintType; date: number }[] = [];
  if (a.constraint && a.constraint !== 'None' && (a.constraintDate || a.constraint === 'AsLateAsPossible'))
    out.push({ type: a.constraint, date: a.constraintDate ? toMin(a.constraintDate) : 0 });
  if (a.secondaryConstraint && a.secondaryConstraint !== 'None' && a.secondaryConstraintDate)
    out.push({ type: a.secondaryConstraint, date: toMin(a.secondaryConstraintDate) });
  return out;
}

export function schedule(input: Project, calendars: Calendar[]): ScheduleResult {
  const project: Project = structuredClone(input);
  const opt: ScheduleOptions = { ...DEFAULT_SCHEDULE_OPTIONS, ...(project.scheduleOptions || {}) };
  project.scheduleOptions = opt;
  const log: LogEntry[] = [];
  const calMap = new Map(calendars.map((c) => [c.id, c]));
  const defCal = calMap.get(project.defaultCalendarId) || calendars[0];
  if (!defCal) {
    log.push({ level: 'error', category: 'Calendars', message: 'No calendars defined - cannot schedule.' });
    return { project: input, log, ok: false };
  }
  const dd = toMin(project.dataDate || project.plannedStart);
  const acts = project.activities;
  const byId = new Map(acts.map((a) => [a.id, a]));

  log.push({
    level: 'info',
    category: 'Summary',
    message: `Scheduling project ${project.code} – ${project.name}. Data date ${fromMin(dd).replace('T', ' ')}. ${acts.length} activities, ${project.relationships.length} relationships.`,
  });
  log.push({
    level: 'info',
    category: 'Options',
    message: `Out-of-sequence: ${opt.outOfSequence}; Total float: ${opt.totalFloatMode} float; Critical: ${
      opt.criticalDefinition === 'LongestPath' ? 'Longest Path' : `TF <= ${opt.criticalFloatThreshold}h`
    }; Lag calendar: ${opt.lagCalendar}; Open-ended critical: ${opt.makeOpenEndedCritical ? 'Yes' : 'No'}.`,
  });

  const calOf = (a: Activity): Calendar => {
    const c = calMap.get(a.calendarId);
    if (!c) return defCal;
    return c;
  };
  const missingCal = acts.filter((a) => !calMap.has(a.calendarId));
  if (missingCal.length)
    log.push({
      level: 'warning',
      category: 'Calendars',
      message: `${missingCal.length} activities reference a missing calendar; project default calendar used.`,
      activityIds: missingCal.map((a) => a.id),
    });

  // ---- status normalisation ----
  for (const a of acts) {
    a.status = deriveStatus(a);
    if (a.status === 'Completed' && !a.actualStart) a.actualStart = a.actualFinish;
    if (a.status === 'Completed') a.remainingDuration = 0;
    if (a.status === 'NotStarted' && (a.remainingDuration == null || isNaN(a.remainingDuration)))
      a.remainingDuration = a.originalDuration;
    if (isMilestone(a)) {
      a.originalDuration = 0;
      a.remainingDuration = 0;
    }
  }
  const afterDD = acts.filter(
    (a) => (a.actualStart && toMin(a.actualStart) > dd) || (a.actualFinish && toMin(a.actualFinish) > dd),
  );
  if (afterDD.length)
    log.push({
      level: 'warning',
      category: 'Actual dates',
      message: `${afterDD.length} activities have actual dates later than the data date.`,
      activityIds: afterDD.map((a) => a.id),
    });

  // ---- relationship validation ----
  const rels = project.relationships.filter((r) => {
    const ok = byId.has(r.predId) && byId.has(r.succId) && r.predId !== r.succId;
    return ok;
  });
  const dropped = project.relationships.length - rels.length;
  if (dropped) log.push({ level: 'warning', category: 'Relationships', message: `${dropped} invalid relationships ignored.` });

  const net = acts.filter((a) => !isSpecial(a));
  const netIds = new Set(net.map((a) => a.id));
  const netRels = rels.filter((r) => netIds.has(r.predId) && netIds.has(r.succId));
  const preds = new Map<string, Relationship[]>();
  const succs = new Map<string, Relationship[]>();
  for (const a of acts) {
    preds.set(a.id, []);
    succs.set(a.id, []);
  }
  for (const r of netRels) {
    preds.get(r.succId)!.push(r);
    succs.get(r.predId)!.push(r);
  }

  // ---- topological order (Kahn) with loop detection ----
  const indeg = new Map(net.map((a) => [a.id, preds.get(a.id)!.length]));
  const queue = net.filter((a) => indeg.get(a.id) === 0).map((a) => a.id);
  const order: string[] = [];
  while (queue.length) {
    const id = queue.shift()!;
    order.push(id);
    for (const r of succs.get(id)!) {
      const d = indeg.get(r.succId)! - 1;
      indeg.set(r.succId, d);
      if (d === 0) queue.push(r.succId);
    }
  }
  if (order.length !== net.length) {
    const loopIds = net.filter((a) => !order.includes(a.id)).map((a) => a.id);
    log.push({
      level: 'error',
      category: 'Loops',
      message: `Circular logic detected involving ${loopIds.length} activities: ${loopIds
        .slice(0, 20)
        .map((id) => byId.get(id)!.code)
        .join(', ')}. Schedule not calculated.`,
      activityIds: loopIds,
    });
    return { project: input, log, ok: false };
  }

  // ---- out of sequence detection ----
  const oos: string[] = [];
  for (const r of netRels) {
    const p = byId.get(r.predId)!;
    const s = byId.get(r.succId)!;
    if (s.status === 'NotStarted') continue;
    const bad =
      (r.type === 'FS' && p.status !== 'Completed') ||
      (r.type === 'SS' && p.status === 'NotStarted') ||
      (r.type === 'FF' && s.status === 'Completed' && p.status !== 'Completed') ||
      (r.type === 'SF' && s.status === 'Completed' && p.status === 'NotStarted');
    if (bad) oos.push(s.id);
  }
  if (oos.length)
    log.push({
      level: 'warning',
      category: 'Out-of-sequence',
      message: `${new Set(oos).size} activities progressed out of sequence (handled using ${opt.outOfSequence}).`,
      activityIds: [...new Set(oos)],
    });

  const lagCal = (r: Relationship): Calendar => {
    switch (opt.lagCalendar) {
      case 'Successor':
        return calOf(byId.get(r.succId)!);
      case '24Hour':
        return CAL_24H;
      case 'ProjectDefault':
        return defCal;
      default:
        return calOf(byId.get(r.predId)!);
    }
  };
  const lagFwd = (c: Calendar, t: number, lagH: number) => (lagH ? addWork(c, t, Math.round(lagH * 60)) : t);
  const lagBack = (c: Calendar, t: number, lagH: number) => (lagH ? subWork(c, t, Math.round(lagH * 60)) : t);
  const ignored = (r: Relationship): boolean => {
    const s = byId.get(r.succId)!;
    if (s.status === 'Completed') return true;
    if (opt.outOfSequence === 'ProgressOverride' && s.status === 'InProgress') return true;
    // An SS link into a started successor is already satisfied once the predecessor has started
    if (s.status === 'InProgress' && r.type === 'SS' && byId.get(r.predId)!.status !== 'NotStarted') return true;
    return false;
  };

  const st = new Map<string, St>();

  // ================= FORWARD PASS =================
  for (const id of order) {
    const a = byId.get(id)!;
    const c = calOf(a);
    const dur = Math.round((isMilestone(a) ? 0 : a.remainingDuration) * 60);
    if (a.status === 'Completed') {
      const es = toMin(a.actualStart!);
      const ef = toMin(a.actualFinish!);
      st.set(id, { es, ef, rs: ef, ls: es, lf: ef, dur: 0 });
      continue;
    }
    const startC: number[] = [];
    const finC: number[] = [];
    for (const r of preds.get(id)!) {
      if (ignored(r)) continue;
      const p = st.get(r.predId)!;
      const L = lagCal(r);
      if (r.type === 'FS') startC.push(lagFwd(L, p.ef, r.lag));
      else if (r.type === 'SS') startC.push(lagFwd(L, p.es, r.lag));
      else if (r.type === 'FF') finC.push(lagFwd(L, p.ef, r.lag));
      else finC.push(lagFwd(L, p.es, r.lag));
    }

    if (a.status === 'InProgress') {
      let rs = snapStart(c, Math.max(dd, ...startC));
      let ef = dur > 0 ? addWork(c, rs, dur) : rs;
      for (const k of constraintsOf(a))
        if (k.type === 'FinishOnOrAfter' || k.type === 'FinishOn') finC.push(k.date);
      if (finC.length) {
        const fc = snapFinish(c, Math.max(...finC));
        if (fc > ef) {
          ef = fc;
          rs = dur > 0 ? subWork(c, ef, dur) : snapStart(c, fc);
        }
      }
      if (dur === 0) ef = rs;
      st.set(id, { es: toMin(a.actualStart!), ef, rs, ls: 0, lf: 0, dur });
      continue;
    }

    // Not started
    let mandatory: { type: ConstraintType; date: number } | null = null;
    // resource levelling delay (set by levelResources), acts like an extra Start On or After
    if (a.levelStart) startC.push(toMin(a.levelStart));
    for (const k of constraintsOf(a)) {
      if (k.type === 'StartOnOrAfter' || k.type === 'StartOn') startC.push(k.date);
      else if (k.type === 'FinishOnOrAfter' || k.type === 'FinishOn') finC.push(k.date);
      else if (k.type === 'MandatoryStart' || k.type === 'MandatoryFinish') mandatory = k;
    }
    let es: number;
    let ef: number;
    if (a.type === 'FinishMilestone') {
      const raw = Math.max(dd, ...startC, ...finC);
      ef = snapFinish(c, raw);
      if (ef < dd) ef = snapStart(c, raw);
      es = ef;
    } else {
      es = snapStart(c, Math.max(dd, ...startC));
      ef = dur > 0 ? addWork(c, es, dur) : es;
      if (finC.length) {
        const fcRaw = Math.max(...finC);
        const fc = dur > 0 ? snapFinish(c, fcRaw) : snapStart(c, fcRaw);
        if (fc > ef) {
          ef = fc;
          es = dur > 0 ? subWork(c, ef, dur) : fc;
        }
      }
    }
    if (mandatory) {
      if (a.type === 'FinishMilestone') {
        es = ef = snapFinish(c, mandatory.date);
      } else if (mandatory.type === 'MandatoryStart') {
        es = snapStart(c, mandatory.date);
        ef = dur > 0 ? addWork(c, es, dur) : es;
      } else {
        ef = dur > 0 ? snapFinish(c, mandatory.date) : snapStart(c, mandatory.date);
        es = dur > 0 ? subWork(c, ef, dur) : ef;
      }
    }
    st.set(id, { es, ef, rs: es, ls: 0, lf: 0, dur });
  }

  const remainingIds = order.filter((id) => byId.get(id)!.status !== 'Completed');
  let projectEF = dd;
  for (const id of order) projectEF = Math.max(projectEF, st.get(id)!.ef);
  const projectLF = project.mustFinishBy ? toMin(project.mustFinishBy) : projectEF;

  // ================= BACKWARD PASS =================
  const backward = (id: string) => {
    const a = byId.get(id)!;
    const s = st.get(id)!;
    if (a.status === 'Completed') return;
    const c = calOf(a);
    const dur = s.dur;
    const startC: number[] = [];
    const finC: number[] = [];
    for (const r of succs.get(id)!) {
      if (ignored(r)) continue;
      const q = st.get(r.succId)!;
      const L = lagCal(r);
      if (r.type === 'FS') finC.push(lagBack(L, q.ls, r.lag));
      else if (r.type === 'FF') finC.push(lagBack(L, q.lf, r.lag));
      else if (r.type === 'SS') startC.push(lagBack(L, q.ls, r.lag));
      else startC.push(lagBack(L, q.lf, r.lag));
    }
    // open finish => project late finish (P6 behaviour, the classic "dangling finish")
    if (!finC.length) finC.push(projectLF);
    let mandatory: { type: ConstraintType; date: number } | null = null;
    for (const k of constraintsOf(a)) {
      if ((k.type === 'StartOnOrBefore' || k.type === 'StartOn') && a.status === 'NotStarted') startC.push(k.date);
      else if (k.type === 'FinishOnOrBefore' || k.type === 'FinishOn') finC.push(k.date);
      else if ((k.type === 'MandatoryStart' || k.type === 'MandatoryFinish') && a.status === 'NotStarted') mandatory = k;
    }
    let ls: number;
    let lf: number;
    if (a.type === 'FinishMilestone') {
      lf = snapFinish(c, Math.min(...finC, ...startC));
      ls = lf;
    } else {
      lf = snapFinish(c, Math.min(...finC));
      ls = dur > 0 ? subWork(c, lf, dur) : snapStart(c, lf);
      if (startC.length) {
        const sc = snapStart(c, Math.min(...startC));
        if (sc < ls) {
          ls = sc;
          lf = dur > 0 ? addWork(c, ls, dur) : ls;
        }
      }
      if (dur === 0) lf = ls;
    }
    if (mandatory) {
      if (a.type === 'FinishMilestone') ls = lf = snapFinish(c, mandatory.date);
      else if (mandatory.type === 'MandatoryStart') {
        ls = snapStart(c, mandatory.date);
        lf = dur > 0 ? addWork(c, ls, dur) : ls;
      } else {
        lf = dur > 0 ? snapFinish(c, mandatory.date) : snapStart(c, mandatory.date);
        ls = dur > 0 ? subWork(c, lf, dur) : lf;
      }
    }
    s.ls = ls;
    s.lf = lf;
  };
  for (let i = order.length - 1; i >= 0; i--) backward(order[i]);

  // ---- relationship gap (free float) helper, measured on predecessor calendar ----
  const relGap = (r: Relationship): number => {
    const p = st.get(r.predId)!;
    const q = st.get(r.succId)!;
    const L = lagCal(r);
    const cp = calOf(byId.get(r.predId)!);
    const succStart = q.rs;
    if (r.type === 'FS') return workBetween(cp, lagFwd(L, p.ef, r.lag), succStart);
    if (r.type === 'SS') return workBetween(cp, lagFwd(L, p.es, r.lag), succStart);
    if (r.type === 'FF') return workBetween(cp, lagFwd(L, p.ef, r.lag), q.ef);
    return workBetween(cp, lagFwd(L, p.es, r.lag), q.ef);
  };
  const freeFloatOf = (id: string, tf: number): number => {
    const rs = succs.get(id)!.filter((r) => !ignored(r));
    if (!rs.length) return tf;
    return Math.min(tf, ...rs.map(relGap));
  };
  const totalFloatOf = (a: Activity, s: St): number => {
    const c = calOf(a);
    const ff = workBetween(c, s.ef, s.lf);
    const sf = workBetween(c, s.rs, s.ls);
    if (a.type === 'StartMilestone') return sf;
    if (a.type === 'FinishMilestone') return ff;
    if (opt.totalFloatMode === 'Start') return sf;
    if (opt.totalFloatMode === 'Smallest') return Math.min(sf, ff);
    return ff;
  };

  // ---- As Late As Possible: consume free float (reverse order so successors move first) ----
  for (let i = order.length - 1; i >= 0; i--) {
    const id = order[i];
    const a = byId.get(id)!;
    if (a.status !== 'NotStarted' || a.constraint !== 'AsLateAsPossible') continue;
    const s = st.get(id)!;
    const c = calOf(a);
    const tf = totalFloatOf(a, s);
    const ffree = freeFloatOf(id, tf);
    if (ffree > 0) {
      s.ef = addWork(c, s.ef, ffree);
      s.es = s.dur > 0 ? subWork(c, s.ef, s.dur) : snapStart(c, s.ef);
      s.rs = s.es;
    }
  }

  // ================= FLOAT, DRIVING, CRITICAL =================
  for (const r of rels) {
    r.driving = false;
    r.relFreeFloat = null;
  }
  for (const r of netRels) {
    if (ignored(r) || byId.get(r.predId)!.status === 'Completed') continue;
    const g = relGap(r);
    r.relFreeFloat = g / 60;
    r.driving = g <= 0;
  }

  // Longest path: from the activities finishing last, walk back through driving relationships
  const lp = new Set<string>();
  const lpRels = new Set<string>();
  const ends = remainingIds.filter((id) => st.get(id)!.ef === projectEF);
  const stack = [...ends];
  while (stack.length) {
    const id = stack.pop()!;
    if (lp.has(id)) continue;
    lp.add(id);
    for (const r of preds.get(id)!) {
      if (r.driving && byId.get(r.predId)!.status !== 'Completed') {
        lpRels.add(r.id);
        stack.push(r.predId);
      }
    }
  }

  let critCount = 0;
  let negCount = 0;
  for (const a of net) {
    const s = st.get(a.id)!;
    if (a.status === 'Completed') {
      Object.assign(a, {
        earlyStart: null,
        earlyFinish: null,
        lateStart: null,
        lateFinish: null,
        remainingEarlyStart: null,
        start: a.actualStart,
        finish: a.actualFinish,
        totalFloat: null,
        freeFloat: null,
        critical: false,
        longestPath: false,
      });
      continue;
    }
    const tf = totalFloatOf(a, s);
    const ffl = freeFloatOf(a.id, tf);
    const openEnded = succs.get(a.id)!.filter((r) => !ignored(r)).length === 0;
    const crit =
      opt.criticalDefinition === 'LongestPath'
        ? lp.has(a.id)
        : tf <= opt.criticalFloatThreshold * 60 || (opt.makeOpenEndedCritical && openEnded);
    if (crit) critCount++;
    if (tf < 0) negCount++;
    Object.assign(a, {
      earlyStart: fromMin(s.rs),
      earlyFinish: fromMin(s.ef),
      lateStart: fromMin(s.ls),
      lateFinish: fromMin(s.lf),
      remainingEarlyStart: fromMin(s.rs),
      start: a.status === 'InProgress' ? a.actualStart : fromMin(s.es),
      finish: fromMin(s.ef),
      totalFloat: tf / 60,
      freeFloat: ffl / 60,
      critical: crit,
      longestPath: lp.has(a.id),
    });
  }

  // ================= LEVEL OF EFFORT =================
  const allPreds = (id: string) => rels.filter((r) => r.succId === id);
  const allSuccs = (id: string) => rels.filter((r) => r.predId === id);
  for (const a of acts.filter((x) => x.type === 'LevelOfEffort')) {
    const c = calOf(a);
    if (a.status === 'Completed') {
      Object.assign(a, { start: a.actualStart, finish: a.actualFinish, totalFloat: null, freeFloat: null, critical: false });
      continue;
    }
    const startC: number[] = [];
    const finC: number[] = [];
    for (const r of allPreds(a.id)) {
      const p = st.get(r.predId);
      if (!p) continue;
      const L = lagCal(r);
      if (r.type === 'FS') startC.push(lagFwd(L, p.ef, r.lag));
      else if (r.type === 'SS') startC.push(lagFwd(L, p.es, r.lag));
      else if (r.type === 'FF') finC.push(lagFwd(L, p.ef, r.lag));
      else finC.push(lagFwd(L, p.es, r.lag));
    }
    for (const r of allSuccs(a.id)) {
      const q = st.get(r.succId);
      if (!q) continue;
      const L = lagCal(r);
      if (r.type === 'FS') finC.push(lagBack(L, q.rs, r.lag));
      else if (r.type === 'FF') finC.push(lagBack(L, q.ef, r.lag));
    }
    const es = a.status === 'InProgress' ? toMin(a.actualStart!) : snapStart(c, Math.max(dd, ...startC));
    const rs = a.status === 'InProgress' ? snapStart(c, dd) : es;
    let ef = finC.length ? snapFinish(c, Math.max(...finC)) : rs;
    if (ef < rs) ef = rs;
    const remH = workBetween(c, rs, ef) / 60;
    a.remainingDuration = remH;
    if (a.status === 'NotStarted') a.originalDuration = remH;
    a.derivedDuration = remH;
    Object.assign(a, {
      earlyStart: fromMin(rs),
      earlyFinish: fromMin(ef),
      lateStart: fromMin(rs),
      lateFinish: fromMin(ef),
      remainingEarlyStart: fromMin(rs),
      start: a.status === 'InProgress' ? a.actualStart : fromMin(es),
      finish: fromMin(ef),
      totalFloat: null,
      freeFloat: null,
      critical: false,
      longestPath: false,
    });
  }

  // ================= WBS SUMMARY =================
  const childrenOf = new Map<string | null, string[]>();
  for (const w of project.wbs) {
    if (!childrenOf.has(w.parentId)) childrenOf.set(w.parentId, []);
    childrenOf.get(w.parentId)!.push(w.id);
  }
  const descendants = (wbsId: string): Set<string> => {
    const out = new Set<string>([wbsId]);
    const q = [wbsId];
    while (q.length) for (const k of childrenOf.get(q.pop()!) || []) if (!out.has(k)) out.add(k), q.push(k);
    return out;
  };
  for (const a of acts.filter((x) => x.type === 'WBSSummary')) {
    if (!a.wbsId) continue;
    const ws = descendants(a.wbsId);
    const kids = acts.filter((k) => k.type !== 'WBSSummary' && k.wbsId && ws.has(k.wbsId) && k.start && k.finish);
    if (!kids.length) continue;
    const c = calOf(a);
    const mn = (xs: (string | null | undefined)[]) => {
      const v = xs.filter(Boolean).map((x) => toMin(x!));
      return v.length ? Math.min(...v) : null;
    };
    const mx = (xs: (string | null | undefined)[]) => {
      const v = xs.filter(Boolean).map((x) => toMin(x!));
      return v.length ? Math.max(...v) : null;
    };
    const start = mn(kids.map((k) => k.start))!;
    const finish = mx(kids.map((k) => k.finish))!;
    const allDone = kids.every((k) => k.status === 'Completed');
    a.actualStart = kids.some((k) => k.actualStart) ? fromMin(mn(kids.map((k) => k.actualStart))!) : null;
    a.actualFinish = allDone ? fromMin(finish) : null;
    a.status = deriveStatus(a);
    const tfs = kids.map((k) => k.totalFloat).filter((x): x is number => x != null);
    a.derivedDuration = workBetween(c, start, finish) / 60;
    a.originalDuration = a.derivedDuration;
    a.remainingDuration = allDone ? 0 : workBetween(c, Math.max(start, dd), finish) / 60;
    const ls = mn(kids.map((k) => k.lateStart));
    const lf = mx(kids.map((k) => k.lateFinish));
    Object.assign(a, {
      start: fromMin(start),
      finish: fromMin(finish),
      earlyStart: allDone ? null : fromMin(Math.max(start, dd)),
      earlyFinish: allDone ? null : fromMin(finish),
      lateStart: ls != null ? fromMin(ls) : null,
      lateFinish: lf != null ? fromMin(lf) : null,
      totalFloat: tfs.length ? Math.min(...tfs) : null,
      freeFloat: null,
      critical: kids.some((k) => k.critical),
      longestPath: false,
    });
  }

  // ================= LOG =================
  const noPred = net.filter((a) => preds.get(a.id)!.length === 0);
  const noSucc = net.filter((a) => succs.get(a.id)!.length === 0);
  if (noPred.length > 1)
    log.push({
      level: 'warning',
      category: 'Open ends',
      message: `${noPred.length} activities without predecessors.`,
      activityIds: noPred.map((a) => a.id),
    });
  if (noSucc.length > 1)
    log.push({
      level: 'warning',
      category: 'Open ends',
      message: `${noSucc.length} activities without successors.`,
      activityIds: noSucc.map((a) => a.id),
    });
  const constrained = acts.filter((a) => a.constraint && a.constraint !== 'None');
  if (constrained.length)
    log.push({
      level: 'info',
      category: 'Constraints',
      message: `${constrained.length} activities have constraints.`,
      activityIds: constrained.map((a) => a.id),
    });
  if (negCount)
    log.push({
      level: 'warning',
      category: 'Float',
      message: `${negCount} activities have negative total float.`,
      activityIds: net.filter((a) => (a.totalFloat ?? 0) < 0).map((a) => a.id),
    });
  log.push({
    level: 'info',
    category: 'Results',
    message: `Project early finish ${fromMin(projectEF).replace('T', ' ')}; late finish ${fromMin(projectLF).replace(
      'T',
      ' ',
    )}. ${critCount} critical activities, ${lp.size} on the longest path.`,
  });

  const fp = computeFloatPaths(project);
  if (fp) log.push({ level: 'info', category: 'Float paths', message: fp });

  project.scheduledFinish = fromMin(projectEF);
  project.lastScheduled = new Date().toISOString();
  project.relationships = project.relationships.map((r) => rels.find((x) => x.id === r.id) || r);
  return { project, log, ok: true };
}
