import { toMin, workBetween } from './calendar';
import { percentComplete } from './evm';
import { fieldValue, type FieldCtx, type FieldDef } from './fields';
import { evalFormula, parseFormula, type FVal } from './formula';
import type { Activity } from './types';

/**
 * Roll-up of a column for a WBS band (or any group): the value of the upper level is derived from
 * all activities below it, the way P6 summarises WBS:
 *  - Start-type dates: earliest; Finish-type dates: latest (Actual Finish only when all are complete)
 *  - Durations: the working-day span of the group on the project calendar (Original = start→finish,
 *    Remaining = data date / remaining start → finish, Actual = actual start → data date / finish)
 *  - Costs, units, expenses, earned value, counts and numeric UDFs: sums
 *  - % complete: weighted (budgeted cost, or duration when there is no cost); Units / Cost % from summed
 *    actual and at-completion values; SPI / CPI from summed EV, PV, AC
 *  - Total / Free Float: smallest
 *  - Baseline dates, durations and variances from the group's own baseline span
 *  - Formula UDFs: the formula is evaluated on the rolled-up values (so ratios stay ratios)
 * Durations and float are returned in hours (like the field catalogue); dates as ISO strings.
 */
const START_KEYS = new Set(['start', 'es', 'ls', 'res', 'uls', 'as', 'bl1s', 'bl2s', 'bl3s']);
const FINISH_KEYS = new Set(['finish', 'ef', 'lf', 'ref', 'ulf', 'bl1f', 'bl2f', 'bl3f']);
const SUM_NUMBER_KEYS = new Set(['predCount', 'succCount', 'stepsCount']);
const BLANK_KEYS = new Set(['code', 'name', 'notes', 'preds', 'succs', 'floatPath', 'floatPathOrder', 'levelPri', 'cstrDate', 'cstr2Date', 'suspend', 'resume', 'cstr', 'cstr2']);

const formulaCache = new Map<string, ReturnType<typeof parseFormula> | null>();

export function summarizeField(f: FieldDef, acts: Activity[], c: FieldCtx, depth = 0): FVal {
  const live = acts.filter((a) => a.type !== 'WBSSummary');
  if (!live.length || depth > 8) return null;
  const k = f.key;
  const cal = c.defCal;
  const dd = c.project.dataDate;
  const g = (key: string): FVal => {
    const ff = c.fields.get(key);
    return ff ? summarizeField(ff, acts, c, depth + 1) : null;
  };
  const vals = () => live.map((a) => fieldValue(f, a, c));
  const nums = (key = k) => {
    const ff = c.fields.get(key);
    return ff ? live.map((a) => fieldValue(ff, a, c)).filter((v): v is number => typeof v === 'number' && isFinite(v)) : [];
  };
  const sum = (key = k) => nums(key).reduce((s, x) => s + x, 0);
  const wdH = (a: FVal, b: FVal) => (typeof a === 'string' && typeof b === 'string' && cal ? workBetween(cal, toMin(a), toMin(b)) / 60 : null);
  const isoMin = (xs: FVal[]) => xs.filter((x): x is string => typeof x === 'string' && !!x).reduce<string | null>((m, x) => (!m || x < m ? x : m), null);
  const isoMax = (xs: FVal[]) => xs.filter((x): x is string => typeof x === 'string' && !!x).reduce<string | null>((m, x) => (!m || x > m ? x : m), null);
  const allDone = live.every((a) => a.status === 'Completed');
  const clamp = (x: number) => Math.max(0, Math.min(100, x));
  const ratio = (a: number, b: number) => (b ? a / b : null);

  if (BLANK_KEYS.has(k)) return null;
  if (START_KEYS.has(k)) return isoMin(vals());
  if (FINISH_KEYS.has(k)) return isoMax(vals());
  if (k === 'af') return allDone ? isoMax(vals()) : null;

  switch (k) {
    case 'od':
      return wdH(g('start'), g('finish'));
    case 'rd': {
      if (allDone) return 0;
      const rs = isoMin(live.filter((a) => a.status !== 'Completed').map((a) => a.remainingEarlyStart ?? a.start ?? null));
      const from = rs && rs > dd ? rs : dd;
      const fin = g('finish');
      const h = wdH(from, fin);
      return h == null ? null : Math.max(0, h);
    }
    case 'ad': {
      const as = g('as');
      if (!as) return 0;
      const end = allDone ? g('af') : dd;
      return Math.max(0, wdH(as, end) ?? 0);
    }
    case 'atd': {
      const ad = g('ad') as number | null;
      const rd = g('rd') as number | null;
      return (ad ?? 0) + (rd ?? 0);
    }
    case 'bld':
    case 'bl1d':
      return wdH(g('bl1s'), g('bl1f'));
    case 'bl2d':
      return wdH(g('bl2s'), g('bl2f'));
    case 'bl3d':
      return wdH(g('bl3s'), g('bl3f'));
    case 'vbld': {
      const b = g('bld') as number | null;
      const a = g('atd') as number | null;
      return b == null || a == null ? null : b - a;
    }
    case 'tf':
    case 'ff':
    case 'bl1tf':
    case 'bl2tf':
    case 'bl3tf': {
      const v = nums();
      return v.length ? Math.min(...v) : null;
    }
    case 'pct':
    case 'physPct':
    case 'stepsPct': {
      // weighted by budgeted cost; by original duration when the group has no cost
      const totalCost = live.reduce((s, a) => s + c.costs(a.id).budget, 0);
      let w = 0;
      let s = 0;
      for (const a of live) {
        const wt = totalCost > 0 ? c.costs(a.id).budget : a.originalDuration || 0;
        const v = k === 'pct' ? percentComplete(a, c.project) : (fieldValue(f, a, c) as number | null);
        if (v == null || !wt) continue;
        w += wt;
        s += wt * v;
      }
      return w ? s / w : null;
    }
    case 'durPct': {
      const od = g('od') as number | null;
      const rd = g('rd') as number | null;
      return od ? clamp(((od - (rd ?? 0)) / od) * 100) : allDone ? 100 : 0;
    }
    case 'unitsPct': {
      const r = ratio(sum('au'), sum('au') + sum('ru'));
      return r == null ? null : clamp(r * 100);
    }
    case 'costPct': {
      const r = ratio(sum('ac'), sum('atc'));
      return r == null ? null : clamp(r * 100);
    }
    case 'perfPct': {
      const r = ratio(sum('ev'), sum('bac'));
      return r == null ? null : clamp(r * 100);
    }
    case 'schedPct': {
      const s = (g('bl1s') ?? g('start')) as string | null;
      const fin = (g('bl1f') ?? g('finish')) as string | null;
      if (!s || !fin || !cal) return null;
      const t = toMin(dd);
      if (t <= toMin(s)) return 0;
      if (t >= toMin(fin)) return 100;
      const tot = workBetween(cal, toMin(s), toMin(fin));
      return tot ? clamp((workBetween(cal, toMin(s), t) / tot) * 100) : 100;
    }
    case 'spi':
      return ratio(sum('ev'), sum('pv'));
    case 'cpi':
      return ratio(sum('ev'), sum('ac'));
    case 'critical':
    case 'longestPath':
      return live.some((a) => !!fieldValue(f, a, c));
  }
  const vb = k.match(/^vbl([123])([sf])$/);
  if (vb) return wdH(g(vb[2] === 's' ? 'start' : 'finish'), g(`bl${vb[1]}${vb[2]}`));
  if (SUM_NUMBER_KEYS.has(k)) return sum();

  // Formula UDFs: evaluate the formula on the rolled-up values
  if (k.startsWith('udf:')) {
    const u = (c.project.udfs || []).find((x) => `udf:${x.id}` === k);
    if (u?.dataType === 'Formula') {
      let node = formulaCache.get(u.formula || '');
      if (node === undefined) {
        try {
          node = parseFormula(u.formula || '');
        } catch {
          node = null;
        }
        formulaCache.set(u.formula || '', node);
      }
      if (!node) return '#ERR';
      const hpd = cal?.hoursPerDay || 8;
      try {
        return evalFormula(node, (name) => {
          const ff = c.byLabel.get(name.toLowerCase()) ?? c.fields.get(name);
          if (!ff) throw new Error(name);
          if (ff.key === k) throw new Error('self');
          const v = summarizeField(ff, acts, c, depth + 1);
          if (v == null) return null;
          if (ff.type === 'duration' || ff.type === 'float') return (v as number) / hpd;
          if (ff.type === 'date') return toMin(String(v)) / 1440;
          if (ff.type === 'bool') return v ? 1 : 0;
          return v;
        });
      } catch {
        return '#ERR';
      }
    }
  }

  switch (f.type) {
    case 'cost':
    case 'units':
    case 'number':
      return sum();
    case 'bool':
      return live.some((a) => !!fieldValue(f, a, c));
    case 'text': {
      const v = vals().filter((x) => x != null && x !== '');
      return v.length === live.length && v.every((x) => x === v[0]) ? v[0] : null;
    }
  }
  return null;
}
