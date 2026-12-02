// @ts-check
// The display printer both editors use for board labels and messages. It
// writes terms close to Lean's notation: `∀`/`∃` for propositions, dot
// notation for projections, and no implicit arguments unless asked for.
// What it knows about the board comes in through hooks.
import { implicitInfo } from './lean.mjs';
import { arrow, atom, call, inferBinder, logicNotation, numeral, termName } from './notation.mjs';
import { anyTerm, app, instantiate, occurs, spine, variable } from './terms.mjs';
/** @typedef {import('./term-types.mjs').Term} Term */
/** @typedef {import('./term-types.mjs').Var} Var */
/** @typedef {import('./term-types.mjs').Pi} Pi */
/** @typedef {import('./checker.mjs').Core} Core */
/** @typedef {ReadonlyMap<Var, Term>} Scope */

const dataNames = new Map([['List.nil', '[]'], ['Option.none', 'none'], ['Bool.true', 'true'], ['Bool.false', 'false']]);

/**
 * @typedef {object} ShowHooks
 * @property {(v: Var) => boolean} [isHole] An unsolved hole, which shows as `?`.
 * @property {(v: Var) => boolean} [isSortHole] A hole known to stand for a sort, which shows as `type`.
 * @property {string} [selfName] The name a recursive call shows.
 * @property {(t: Term, scope: Scope) => number | undefined} [sortOf] The sort level of a type; a dependent Π in Prop shows as `∀`.
 * @property {(name: string) => { family: { name: string, parameters: number, projections?: string[] }, index: number } | undefined} [projection]
 *   A structure projection's family and field index, to show its applications in dot notation.
 * @property {(name: string) => number} [hiddenPrefix] How many leading arguments of a constant to leave out.
 * @property {(v: Var) => void} [onVariable] Called for each variable not bound in the term and not a hole.
 * @property {boolean} [dataNotation] Use literal notation and show Match arms in worked examples.
 */

// Beta-normalizes for display; definitions stay folded.
/** @param {Term} t @param {{ n: number }} [fuel] @returns {Term} */
export function normalize(t, fuel = { n: 2000 }) {
  if (--fuel.n < 0) return t;
  /** @param {Term} x */
  const go = (x) => normalize(x, fuel);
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

/** @param {Term} term @param {ShowHooks} [hooks] @returns {string} */
export function show(term, hooks = {}) {
  const {
    isHole = () => false, isSortHole = () => false, selfName = 'self', sortOf = () => undefined,
    projection = () => undefined, hiddenPrefix = () => 0, onVariable, dataNotation = false,
  } = hooks;
  /** @param {[string, number]} printed @param {number} min */
  const wrap = ([s, p], min) => (p < min ? `(${s})` : s);
  /** @param {Scope} scope @param {Var} v @param {Term} type */
  const bind = (scope, v, type) => new Map(scope).set(v, type);
  /** @param {Term} t @param {Scope} scope @returns {[string, number]} */
  function pp(t, scope) {
    /** @param {Term} x @param {number} [min] */
    const sub = (x, min = 0) => wrap(pp(x, scope), min);
    /** @param {string} symbol @param {Var} v @param {Term} domain @param {Term} body @returns {[string, number]} */
    const quantifier = (symbol, v, domain, body) => {
      const annotation = inferBinder(v, body, (x) => !isHole(x)) ? '' : ` : ${sub(domain)}`;
      return [`${symbol} ${v.hint}${annotation}, ${pp(body, bind(scope, v, domain))[0]}`, 0];
    };
    switch (t.tag) {
      case 'var':
        if (isHole(t)) return [isSortHole(t) ? 'type' : '?', atom];
        if (!scope.has(t) && t.hint !== 'unused') onVariable?.(t);
        return [t.hint === 'unused' ? '_' : t.hint, atom];
      case 'sort': return [['Prop', 'Type'][t.level] ?? `Type ${t.level - 1}`, t.level < 2 ? atom : call];
      case 'const': return [(dataNotation && dataNames.get(t.name)) || termName(t.name), atom];
      case 'hole': return ['_', atom];
      case 'sorry': return ['sorry', atom];
      case 'pi': {
        const dependent = occurs(t.v, t.body);
        if (t.body.tag === 'const' && t.body.name === 'False') return /** @type {[string, number]} */ (logicNotation({ tag: 'const', name: 'Not' }, [t.domain], sub));
        if (dependent && sortOf(t, scope) === 0) return quantifier('∀', t.v, t.domain, t.body);
        const body = wrap(pp(t.body, bind(scope, t.v, t.domain)), arrow);
        const domain = dependent ? `(${t.v.hint} : ${sub(t.domain)})` : sub(t.domain, arrow + 1);
        return [`${domain} → ${body}`, arrow];
      }
      case 'lam': return [`fun ${t.v.hint} => ${pp(t.body, bind(scope, t.v, t.domain))[0]}`, 0];
      case 'match': return dataNotation
        ? [`match ${sub(t.scrutinee)} with${t.arms.map((a) =>
          `\n  | ${[a.ctor, ...a.fields.map((v) => v.hint)].join(' ')} => ${sub(a.body)}`).join('')}`, 0]
        : [`match ${sub(t.scrutinee)} …`, 0];
      case 'self': return [[selfName, ...t.args.map((a) => sub(a, atom))].join(' '), t.args.length ? call : atom];
      case 'app': {
        const [head, args] = spine(t);
        const literal = dataNotation && dataLiteral(head, args, sub);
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
        const notation = logicNotation(head, args, sub);
        if (notation) return notation;
        const visible = head.tag === 'const' ? args.slice(hiddenPrefix(head.name)) : args;
        return visible.length ? [[sub(head, call), ...visible.map((a) => sub(a, atom))].join(' '), call] : pp(head, scope);
      }
    }
  }
  return pp(normalize(term), new Map())[0];
}

/** @param {Term} head @param {readonly Term[]} args
 *  @param {(t: Term, min?: number) => string} sub @returns {[string, number] | undefined} */
function dataLiteral(head, args, sub) {
  if (head.tag !== 'const') return;
  if (head.name === 'Nat.succ' && args.length === 1) {
    let n = 1n, [h, a] = spine(args[0]);
    while (h.tag === 'const' && h.name === 'Nat.succ' && a.length === 1) {
      n++;
      [h, a] = spine(a[0]);
    }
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
/** @param {Term} a @param {Term} b @param {ShowHooks} [hooks] @returns {[string, string]} */
export function showDifference(a, b, hooks = {}) {
  const shown = /** @type {[string, string]} */ ([show(a, hooks), show(b, hooks)]);
  if (shown[0] !== shown[1]) return shown;
  const explicit = { ...hooks, hiddenPrefix: () => 0 };
  return [show(a, explicit), show(b, explicit)];
}

// The sort level of a type: 0 for a proposition, 1 for data, more for
// types of types. `typeOf` gives the type of a constant or free variable.
/**
 * @param {Term} t
 * @param {{ whnf: (t: Term) => Term, typeOf: (head: Term) => Term | undefined }} env
 * @param {Scope} [scope]
 * @returns {number | undefined}
 */
export function sortOf(t, env, scope = new Map()) {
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
/** @param {Core} core @returns {ShowHooks} */
export function coreHooks(core) {
  return {
    projection: (name) => {
      try {
        const entry = core.declaration(name);
        return 'projection' in entry ? entry.projection : undefined;
      } catch { return undefined; }
    },
    hiddenPrefix: (name) => implicitInfo(core, name)?.skip ?? 0,
  };
}
