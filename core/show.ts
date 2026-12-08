// The display printer for board labels and messages. It
// writes terms close to Lean's notation: `∀`/`∃` for propositions, dot
// notation for projections, and no implicit arguments unless asked for.
// What it knows about the board comes in through hooks.
import { implicitInfo } from './lean.ts';
import { arrow, atom, boardName, call, inferBinder, logicNotation, numeral, termName } from './notation.ts';
import { anyTerm, app, instantiate, occurs, spine, variable } from './terms.ts';
import type { Term, Var, Pi } from './terms.ts';
import type { Core } from './checker.ts';
export type Scope = ReadonlyMap<Var, Term>;

const dataNames = new Map([['List.nil', '[]'], ['Option.none', 'none'], ['Bool.true', 'true'], ['Bool.false', 'false']]);

export interface ShowHooks {
  // An unsolved hole, which shows as `?`.
  isHole?: (v: Var) => boolean;
  // A hole known to stand for a sort, which shows as `type`.
  isSortHole?: (v: Var) => boolean;
  // The name a recursive call shows.
  selfName?: string;
  // The sort level of a type; a dependent Π in Prop shows as `∀`.
  sortOf?: (t: Term, scope: Scope) => number | undefined;
  // A structure projection's family and field index, to show its applications in dot notation.
  projection?: (name: string) => { family: { name: string, parameters: number, projections?: string[] }, index: number } | undefined;
  // How many leading arguments of a constant to leave out.
  hiddenPrefix?: (name: string) => number;
  // Use literal notation and show Match arms in worked examples.
  dataNotation?: boolean;
  // Use literal notation for lists, pairs and options, as Lean writes them,
  // leaving numerals and Match arms as they are.
  literals?: boolean;
  // Name constants as the palette does (`boardName`).
  boardNames?: boolean;
  // Show `p → False` as written rather than as `¬p`, and parentheses around
  // an arrow's arrow result.
  spelledOut?: boolean;
}

// Beta-normalizes for display; definitions stay folded.
export function normalize(t: Term, fuel: { n: number } = { n: 2000 }): Term {
  if (--fuel.n < 0) return t;
  const go = (x: Term) => normalize(x, fuel);
  switch (t.tag) {
    case 'app': {
      let fn = go(t.fn);
      let args = t.args.map(go);
      while (fn.tag === 'lam' && args.length && fuel.n > 0) {
        fn = go(instantiate(fn, args[0]));
        args = args.slice(1);
      }
      return app(fn, ...args);
    }
    case 'pi': case 'lam': return { ...t, domain: go(t.domain), body: go(t.body) };
    case 'self': return { ...t, args: t.args.map(go) };
    default: return t;
  }
}

export function show(term: Term, hooks: ShowHooks = {}): string {
  const {
    isHole = () => false, isSortHole = () => false, selfName = 'self', sortOf = () => undefined,
    projection = () => undefined, hiddenPrefix = () => 0, dataNotation = false, spelledOut = false,
  } = hooks;
  const literals = dataNotation || !!hooks.literals;
  const nameOf = hooks.boardNames ? boardName : termName;
  const wrap = ([s, p]: [string, number], min: number) => (p < min ? `(${s})` : s);
  const bind = (scope: Scope, v: Var, type: Term) => new Map(scope).set(v, type);
  function pp(t: Term, scope: Scope): [string, number] {
    const sub = (x: Term, min: number = 0) => wrap(pp(x, scope), min);
    const quantifier = (symbol: string, v: Var, domain: Term, body: Term): [string, number] => {
      const annotation = inferBinder(v, body, (x) => !isHole(x)) ? '' : ` : ${sub(domain)}`;
      return [`${symbol} ${v.hint}${annotation}, ${pp(body, bind(scope, v, domain))[0]}`, 0];
    };
    switch (t.tag) {
      case 'var':
        if (isHole(t)) return [isSortHole(t) ? 'type' : '?', atom];
        return [t.hint === 'unused' ? '_' : t.hint, atom];
      case 'sort': return [['Prop', 'Type'][t.level] ?? `Type ${t.level - 1}`, t.level < 2 ? atom : call];
      case 'const': return [(literals && dataNames.get(t.name)) || nameOf(t.name), atom];
      case 'hole': return ['_', atom];
      case 'sorry': return ['sorry', atom];
      case 'pi': {
        const dependent = occurs(t.v, t.body);
        if (!spelledOut && t.body.tag === 'const' && t.body.name === 'False') return (logicNotation({ tag: 'const', name: 'Not' }, [t.domain], sub) as [string, number]);
        if (dependent && sortOf(t, scope) === 0) return quantifier('∀', t.v, t.domain, t.body);
        const body = wrap(pp(t.body, bind(scope, t.v, t.domain)), spelledOut ? arrow + 1 : arrow);
        const domain = dependent ? `(${t.v.hint} : ${sub(t.domain)})` : sub(t.domain, arrow + 1);
        return [`${domain} → ${body}`, arrow];
      }
      case 'lam': return [`${hooks.boardNames ? `${t.v.hint} ↦` : `fun ${t.v.hint} =>`} ${pp(t.body, bind(scope, t.v, t.domain))[0]}`, 0];
      case 'match': return dataNotation
        ? [`match ${sub(t.scrutinee)} with${t.arms.map((a) =>
          `\n  | ${[a.ctor, ...a.fields.map((v) => v.hint)].join(' ')} => ${sub(a.body)}`).join('')}`, 0]
        : [`match ${sub(t.scrutinee)} …`, 0];
      case 'self': return [[selfName, ...t.args.map((a) => sub(a, atom))].join(' '), t.args.length ? call : atom];
      case 'app': {
        const [head, args] = spine(t);
        const literal = literals && dataLiteral(head, args, sub, dataNotation);
        if (literal) return literal;
        if (head.tag === 'const' && head.name === 'Exists' && args.length === 2) {
          const [domain, pred] = args;
          if (pred.tag === 'lam') return quantifier('∃', pred.v, domain, pred.body);
          let name = 'x';
          for (let i = 1; anyTerm(term, (a) => a.tag === 'var' && a.hint === name) || [...scope.keys()].some((v) => v.hint === name); i++) name = `x${i}`;
          const v = variable(name);
          return quantifier('∃', v, domain, app(pred, v));
        }
        const field = head.tag === 'const' ? projection(head.name) : undefined;
        if (field?.family.projections && args.length > field.family.parameters) {
          const [value, ...rest] = args.slice(field.family.parameters);
          const name = field.family.projections[field.index].slice(field.family.name.length + 1);
          return [[`${sub(value, atom)}.${name}`, ...rest.map((a) => sub(a, atom))].join(' '), rest.length ? call : atom];
        }
        // The board keeps the brackets of an `and` or `or` nested on the right,
        // as it does on the left: the two groupings are different claims.
        const nested = head.tag === 'const' && (head.name === 'And' || head.name === 'Or') && args.length === 2
          && ((h) => h.tag === 'const' && h.name === head.name)(spine(args[1])[0]) ? args[1] : undefined;
        const notation = logicNotation(head, args, (x, min) => sub(x, x === nested ? atom : min));
        if (notation) return notation;
        const visible = head.tag === 'const' ? args.slice(hiddenPrefix(head.name)) : args;
        if (!visible.length) return pp(head, scope);
        // Quotes show where a block's name of several words ends and its inputs start.
        const written = sub(head, call);
        const named = head.tag === 'const' && written.includes('\u00a0') ? `“${written}”` : written;
        return [[named, ...visible.map((a) => sub(a, atom))].join(' '), call];
      }
    }
  }
  return pp(normalize(term), new Map())[0];
}

function dataLiteral(head: Term, args: readonly Term[], sub: (t: Term, min?: number) => string, numerals: boolean): [string, number] | undefined {
  if (head.tag !== 'const') return;
  if (head.name === 'Nat.succ' && args.length === 1) {
    let n = 1n, [h, a] = spine(args[0]);
    while (h.tag === 'const' && h.name === 'Nat.succ' && a.length === 1) {
      n++;
      [h, a] = spine(a[0]);
    }
    // Where numerals are not written out, `+1`s on one already written are.
    if (!numerals && !(h.tag === 'const' && numeral(h.name))) return;
    if (h.tag === 'const' && h.name === 'Nat.zero') return [String(n), atom];
    if (h.tag === 'const' && numeral(h.name)) return [String(n + BigInt(h.name)), atom];
    return [`${sub(app(h, ...a), 65)} + ${n}`, 65];
  }
  if (head.name === 'List.cons' && args.length === 3) {
    const items = [args[1]];
    let [h, a] = spine(args[2]);
    while (h.tag === 'const' && h.name === 'List.cons' && a.length === 3) {
      items.push(a[1]);
      [h, a] = spine(a[2]);
    }
    if (h.tag === 'const' && h.name === 'List.nil') return [`[${items.map((x) => sub(x)).join(', ')}]`, atom];
    return [[...items.map((x) => sub(x, 68)), sub(app(h, ...a), 67)].join(' :: '), 67];
  }
  if (head.name === 'Prod.mk' && args.length === 4) return [`(${sub(args[2])}, ${sub(args[3])})`, atom];
  if (head.name === 'Option.some' && args.length === 2) return [`some ${sub(args[1], atom)}`, call];
}

// Two types for a message about how they differ. Where they print alike,
// their implicit arguments show, since the difference is there.
export function showDifference(a: Term, b: Term, hooks: ShowHooks = {}): [string, string] {
  const shown = ([show(a, hooks), show(b, hooks)] as [string, string]);
  if (shown[0] !== shown[1]) return shown;
  const explicit = { ...hooks, hiddenPrefix: () => 0 };
  return [show(a, explicit), show(b, explicit)];
}

// The sort level of a type: 0 for a proposition, 1 for data, more for
// types of types. `typeOf` gives the type of a constant or free variable.
export function sortOf(t: Term, env: { whnf: (t: Term) => Term, typeOf: (head: Term) => Term | undefined }, scope: Scope = new Map()): number | undefined {
  const x = env.whnf(t);
  if (x.tag === 'sort') return x.level + 1;
  if (x.tag === 'pi') return sortOf(x.body, env, new Map(scope).set(x.v, x.domain));
  const [head, args] = spine(x);
  let type = head.tag === 'var' ? scope.get(head) ?? env.typeOf(head) : head.tag === 'const' ? env.typeOf(head) : undefined;
  if (!type) return undefined;
  for (const a of args) {
    const b = env.whnf(type);
    if (b.tag !== 'pi') return undefined;
    type = instantiate(b, a);
  }
  const s = env.whnf(type);
  return s.tag === 'sort' ? s.level : undefined;
}

// Hooks that read projections and implicit arguments from the core.
export function coreHooks(core: Core): ShowHooks {
  return {
    projection: (name) => {
      try {
        const entry = core.declaration(name);
        return 'projection' in entry ? entry.projection : undefined;
      } catch { return undefined; }
    },
    hiddenPrefix: (name) => implicitInfo(core, name)?.skip ?? typePrefix(core, name),
  };
}

// A definition's leading type inputs that a later input's type tells, as in a
// job used as a block: the board keeps them off the floor.
function typePrefix(core: Core, name: string): number {
  let t: Term;
  try {
    const entry = core.declaration(name);
    if (entry.kind !== 'definition') return 0;
    t = entry.type;
  } catch { return 0; }
  let count = 0;
  for (; t.tag === 'pi' && t.domain.tag === 'sort'; t = t.body, count++) {
    let rest: Term = t.body;
    while (rest.tag === 'pi' && !occurs(t.v, rest.domain)) rest = rest.body;
    if (rest.tag !== 'pi') break;
  }
  return count;
}

