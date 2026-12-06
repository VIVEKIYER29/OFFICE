/**
 * Small, safe expression language for Formula UDF columns (no eval).
 *
 *   [Remaining Duration] / [Original Duration] * 100
 *   IF([Total Float] < 0, "Late", "OK")
 *   ROUND([Earned Value Cost] / [Budgeted Total Cost] * 100, 1)
 *
 * Fields are referenced by their column name in square brackets. Durations and float are in
 * days, dates are day numbers (so [Finish] - [BL Project Finish] gives calendar days), percents
 * are 0-100. Operators: + - * / ^ & (text join), = <> < <= > >=, unary -.
 * Functions: IF, AND, OR, NOT, MIN, MAX, ABS, ROUND, FLOOR, CEILING, SQRT, ISBLANK, BLANK,
 * LEN, UPPER, LOWER, LEFT, RIGHT, CONCAT, SUM, AVERAGE, DATE(y,m,d), TODAY().
 */

export type FVal = number | string | boolean | null;

type Node =
  | { k: 'num'; v: number }
  | { k: 'str'; v: string }
  | { k: 'field'; name: string }
  | { k: 'un'; op: string; a: Node }
  | { k: 'bin'; op: string; a: Node; b: Node }
  | { k: 'call'; fn: string; args: Node[] };

interface Tok {
  t: 'num' | 'str' | 'field' | 'id' | 'op' | '(' | ')' | ',' | 'end';
  v: string;
  pos: number;
}

export class FormulaError extends Error {}

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    const pos = i;
    if (/[0-9.]/.test(c)) {
      let j = i;
      while (j < src.length && /[0-9.]/.test(src[j])) j++;
      if (src[j] === 'e' || src[j] === 'E') {
        j++;
        if (src[j] === '+' || src[j] === '-') j++;
        while (j < src.length && /[0-9]/.test(src[j])) j++;
      }
      out.push({ t: 'num', v: src.slice(i, j), pos });
      i = j;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      let s = '';
      while (j < src.length && src[j] !== c) s += src[j++];
      if (j >= src.length) throw new FormulaError(`Unclosed text starting at position ${pos + 1}`);
      out.push({ t: 'str', v: s, pos });
      i = j + 1;
    } else if (c === '[') {
      const j = src.indexOf(']', i);
      if (j < 0) throw new FormulaError(`Missing ] for field starting at position ${pos + 1}`);
      out.push({ t: 'field', v: src.slice(i + 1, j).trim(), pos });
      i = j + 1;
    } else if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j++;
      out.push({ t: 'id', v: src.slice(i, j).toUpperCase(), pos });
      i = j;
    } else if (c === '(' || c === ')' || c === ',') {
      out.push({ t: c, v: c, pos });
      i++;
    } else {
      const two = src.slice(i, i + 2);
      if (['<=', '>=', '<>', '!='].includes(two)) {
        out.push({ t: 'op', v: two === '!=' ? '<>' : two, pos });
        i += 2;
      } else if ('+-*/^&=<>%'.includes(c)) {
        out.push({ t: 'op', v: c, pos });
        i++;
      } else throw new FormulaError(`Unexpected character "${c}" at position ${pos + 1}`);
    }
  }
  out.push({ t: 'end', v: '', pos: src.length });
  return out;
}

const PREC: Record<string, number> = { '=': 1, '<>': 1, '<': 1, '<=': 1, '>': 1, '>=': 1, '&': 2, '+': 3, '-': 3, '*': 4, '/': 4, '%': 4, '^': 5 };

export function parseFormula(src: string): Node {
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const next = () => toks[p++];
  const expect = (t: Tok['t']) => {
    const k = next();
    if (k.t !== t) throw new FormulaError(`Expected "${t}" at position ${k.pos + 1}`);
    return k;
  };
  const primary = (): Node => {
    const k = next();
    if (k.t === 'num') {
      const v = Number(k.v);
      if (isNaN(v)) throw new FormulaError(`Bad number "${k.v}"`);
      return { k: 'num', v };
    }
    if (k.t === 'str') return { k: 'str', v: k.v };
    if (k.t === 'field') return { k: 'field', name: k.v };
    if (k.t === 'op' && (k.v === '-' || k.v === '+')) return { k: 'un', op: k.v, a: binary(5) };
    if (k.t === '(') {
      const e = binary(1);
      expect(')');
      return e;
    }
    if (k.t === 'id') {
      if (k.v === 'TRUE') return { k: 'num', v: 1 };
      if (k.v === 'FALSE') return { k: 'num', v: 0 };
      expect('(');
      const args: Node[] = [];
      if (peek().t !== ')') {
        args.push(binary(1));
        while (peek().t === ',') {
          next();
          args.push(binary(1));
        }
      }
      expect(')');
      return { k: 'call', fn: k.v, args };
    }
    throw new FormulaError(k.t === 'end' ? 'Formula ends unexpectedly' : `Unexpected "${k.v}" at position ${k.pos + 1}`);
  };
  const binary = (minPrec: number): Node => {
    let left = primary();
    for (;;) {
      const k = peek();
      const prec = k.t === 'op' ? PREC[k.v] : undefined;
      if (prec === undefined || prec < minPrec) break;
      next();
      const right = binary(k.v === '^' ? prec : prec + 1);
      left = { k: 'bin', op: k.v, a: left, b: right };
    }
    return left;
  };
  if (!src.trim()) throw new FormulaError('Formula is empty');
  const e = binary(1);
  if (peek().t !== 'end') throw new FormulaError(`Unexpected "${peek().v}" at position ${peek().pos + 1}`);
  return e;
}

/** Field names referenced by a formula */
export function formulaFields(src: string): string[] {
  const out = new Set<string>();
  const walk = (n: Node) => {
    if (n.k === 'field') out.add(n.name);
    else if (n.k === 'un') walk(n.a);
    else if (n.k === 'bin') (walk(n.a), walk(n.b));
    else if (n.k === 'call') n.args.forEach(walk);
  };
  walk(parseFormula(src));
  return [...out];
}

const num = (v: FVal): number | null => {
  if (v === null || v === '') return null;
  if (typeof v === 'number') return isFinite(v) ? v : null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const n = Number(v);
  return isNaN(n) ? null : n;
};
const truthy = (v: FVal) => (typeof v === 'string' ? v !== '' : !!num(v));

export function evalFormula(node: Node, resolve: (field: string) => FVal): FVal {
  const ev = (n: Node): FVal => {
    switch (n.k) {
      case 'num':
        return n.v;
      case 'str':
        return n.v;
      case 'field':
        return resolve(n.name);
      case 'un': {
        const a = num(ev(n.a));
        return a == null ? null : n.op === '-' ? -a : a;
      }
      case 'bin': {
        const A = ev(n.a);
        const B = ev(n.b);
        if (n.op === '&') return `${A ?? ''}${B ?? ''}`;
        if (['=', '<>', '<', '<=', '>', '>='].includes(n.op)) {
          const an = num(A);
          const bn = num(B);
          const [x, y] = an != null && bn != null ? [an, bn] : [String(A ?? '').toLowerCase(), String(B ?? '').toLowerCase()];
          const r = n.op === '=' ? x === y : n.op === '<>' ? x !== y : n.op === '<' ? x < y : n.op === '<=' ? x <= y : n.op === '>' ? x > y : x >= y;
          return r ? 1 : 0;
        }
        const a = num(A);
        const b = num(B);
        if (a == null || b == null) return null;
        switch (n.op) {
          case '+':
            return a + b;
          case '-':
            return a - b;
          case '*':
            return a * b;
          case '/':
            return b === 0 ? null : a / b;
          case '%':
            return b === 0 ? null : a % b;
          case '^':
            return Math.pow(a, b);
        }
        return null;
      }
      case 'call': {
        const f = n.fn;
        const args = n.args;
        const need = (k: number) => {
          if (args.length < k) throw new FormulaError(`${f} needs ${k} argument${k > 1 ? 's' : ''}`);
        };
        const nums = () => args.map((x) => num(ev(x))).filter((x): x is number => x != null);
        switch (f) {
          case 'IF':
            need(2);
            return truthy(ev(args[0])) ? ev(args[1]) : args[2] ? ev(args[2]) : null;
          case 'AND':
            return args.every((x) => truthy(ev(x))) ? 1 : 0;
          case 'OR':
            return args.some((x) => truthy(ev(x))) ? 1 : 0;
          case 'NOT':
            need(1);
            return truthy(ev(args[0])) ? 0 : 1;
          case 'MIN': {
            const v = nums();
            return v.length ? Math.min(...v) : null;
          }
          case 'MAX': {
            const v = nums();
            return v.length ? Math.max(...v) : null;
          }
          case 'SUM':
            return nums().reduce((s, x) => s + x, 0);
          case 'AVERAGE': {
            const v = nums();
            return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
          }
          case 'ABS': {
            need(1);
            const a = num(ev(args[0]));
            return a == null ? null : Math.abs(a);
          }
          case 'ROUND':
          case 'FLOOR':
          case 'CEILING': {
            need(1);
            const a = num(ev(args[0]));
            const d = args[1] ? num(ev(args[1])) ?? 0 : 0;
            if (a == null) return null;
            const m = 10 ** d;
            const fn = f === 'ROUND' ? Math.round : f === 'FLOOR' ? Math.floor : Math.ceil;
            return fn(a * m) / m;
          }
          case 'SQRT': {
            need(1);
            const a = num(ev(args[0]));
            return a == null || a < 0 ? null : Math.sqrt(a);
          }
          case 'ISBLANK': {
            need(1);
            const v = ev(args[0]);
            return v === null || v === '' ? 1 : 0;
          }
          case 'BLANK':
            return null;
          case 'LEN':
            need(1);
            return String(ev(args[0]) ?? '').length;
          case 'UPPER':
            need(1);
            return String(ev(args[0]) ?? '').toUpperCase();
          case 'LOWER':
            need(1);
            return String(ev(args[0]) ?? '').toLowerCase();
          case 'LEFT':
          case 'RIGHT': {
            need(2);
            const s = String(ev(args[0]) ?? '');
            const k = num(ev(args[1])) ?? 0;
            return f === 'LEFT' ? s.slice(0, k) : s.slice(Math.max(0, s.length - k));
          }
          case 'CONCAT':
            return args.map((x) => ev(x) ?? '').join('');
          case 'DATE': {
            need(3);
            const [y, m, d] = args.map((x) => num(ev(x)) ?? 0);
            return Date.UTC(y, m - 1, d) / 86400000;
          }
          case 'TODAY': {
            const t = new Date();
            return Date.UTC(t.getFullYear(), t.getMonth(), t.getDate()) / 86400000;
          }
        }
        throw new FormulaError(`Unknown function ${f}()`);
      }
    }
  };
  return ev(node);
}

export const FORMULA_FUNCTIONS = 'IF, AND, OR, NOT, MIN, MAX, SUM, AVERAGE, ABS, ROUND, FLOOR, CEILING, SQRT, ISBLANK, BLANK, LEN, UPPER, LOWER, LEFT, RIGHT, CONCAT, DATE, TODAY';
