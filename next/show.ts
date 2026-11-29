// Prints terms for error messages and tests, close to Lean's notation.
// Unsolved metavariables print as `?`.
import { atom, call, logicNotation } from '../core/notation.mjs';
import { occurs, spine } from '../core/terms.mjs';
import type { Term, Var } from '../core/terms.mjs';

export function show(term: Term, isMeta: (v: Var) => boolean = () => false): string {
  const wrap = ([s, p]: [string, number], min: number) => (p < min ? `(${s})` : s);
  const pp = (t: Term): [string, number] => {
    const sub = (x: Term, min = 0) => wrap(pp(x), min);
    switch (t.tag) {
      case 'var': return [isMeta(t) ? '?' : t.hint === 'unused' ? '_' : t.hint, atom];
      case 'sort': return [['Prop', 'Type'][t.level] ?? `Type ${t.level - 1}`, t.level < 2 ? atom : call];
      case 'const': return [t.name === 'Nat.zero' ? '0' : t.name, atom];
      case 'hole': return ['_', atom];
      case 'sorry': return ['sorry', atom];
      case 'pi':
        if (!occurs(t.v, t.body)) {
          if (t.body.tag === 'const' && t.body.name === 'False') return [`¬${sub(t.domain, 40)}`, 40];
          return [`${sub(t.domain, 26)} → ${sub(t.body, 25)}`, 25];
        }
        return [`(${t.v.hint} : ${sub(t.domain)}) → ${sub(t.body, 25)}`, 25];
      case 'lam': return [`fun ${t.v.hint} => ${sub(t.body)}`, 0];
      case 'match': return [`match ${sub(t.scrutinee)} with …`, 0];
      case 'self': return [['self', ...t.args.map((a) => sub(a, atom))].join(' '), t.args.length ? call : atom];
      case 'app': {
        const [head, args] = spine(t);
        const notation = logicNotation(head, args, (x, min = 0) => sub(x, min));
        if (notation) return notation;
        return [[sub(head, call), ...args.map((a) => sub(a, atom))].join(' '), call];
      }
    }
  };
  return pp(term)[0];
}
