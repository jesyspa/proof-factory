// @ts-check
// Unification with holes, as Lean infers implicit arguments. Holes are
// variables with no binder; a solution may mention any local variable.
import { alphaEqual } from './alpha-equal.mjs';
import { anyTerm, app, bornBefore, instantiate, lam, spine, substitute, variable } from './terms.mjs';
/** @typedef {import('./term-types.mjs').Term} Term */
/** @typedef {import('./term-types.mjs').Var} Var */
/** @typedef {import('./term-types.mjs').Lam} Lam */
/** @typedef {import('./term-types.mjs').Binder} Binder */
/** @typedef {import('./checker.mjs').Core} Core */
/** @typedef {import('./checker.mjs').Scope} Scope */
/** @typedef {typeof OK | typeof FAIL | typeof STUCK} Outcome */
/** @typedef {(v: Var) => Term | undefined} TypeOf */
/** @typedef {{ v: Var, type: Term }} MotiveBinder */
/**
 * A delayed substitution: `values` applied to `hole` once it is solved.
 * `true` delays every pending hole, `'existing'` only holes already delayed.
 * @typedef {boolean | 'existing'} Delay
 */

export { alphaEqual };

export const OK = 'ok';
export const FAIL = 'fail';
export const STUCK = 'stuck';

/** @param {Term} t @param {(v: Var) => boolean} test */
const anyVar = (t, test) => anyTerm(t, (x) => x.tag === 'var' && test(x));

// Replaces every occurrence of each target by its variable.
/** @param {Term} t @param {readonly [Term, Var][]} targets @returns {Term} */
function abstractOver(t, targets) {
  const hit = targets.find(([target]) => alphaEqual(t, target));
  if (hit) return hit[1];
  /** @param {Term} x */
  const go = (x) => abstractOver(x, targets);
  switch (t.tag) {
    case 'pi': case 'lam': return { ...t, domain: go(t.domain), body: go(t.body) };
    case 'app': return app(go(t.fn), ...t.args.map(go));
    case 'self': return { ...t, args: t.args.map(go) };
    case 'match': return { ...t, scrutinee: go(t.scrutinee), indices: t.indices.map(go), motive: go(t.motive),
      arms: t.arms.map((arm) => ({ ...arm, body: go(arm.body) })) };
    default: return t;
  }
}

/** @param {readonly Outcome[]} results @returns {Outcome} */
const combine = (results) => results.includes(FAIL) ? FAIL : results.includes(STUCK) ? STUCK : OK;

export class Unifier {
  /** @type {Set<Var>} */
  holes = new Set();
  /** @type {Map<Var, Term>} */
  solutions = new Map();
  // Holes standing for a match motive, solved by abstracting the discriminants
  // out of the type the match must have.
  /** @type {Map<Var, { binders: readonly MotiveBinder[], discriminants: readonly Term[] }>} */
  #motives = new Map();

  /** @param {Core} core @param {TypeOf} [typeOf] */
  constructor(core, typeOf = () => undefined) {
    this.core = core;
    this.typeOf = typeOf;
  }

  /** @returns {Var} */
  hole(hint = '?') {
    const h = variable(hint);
    this.holes.add(h);
    return h;
  }

  // A hole that only a sort may fill: the type of a value that must be a type.
  /** @type {Set<Term>} */
  #sorts = new Set();
  sortHole(hint = 'type') {
    const h = this.hole(hint);
    this.#sorts.add(h);
    return h;
  }

  // Whether t is an open sort hole, or an open hole a sort hole was solved to.
  /** @param {Term} t */
  isSortHole = (t) => this.isHole(t) && this.#sorts.has(t);

  // binders: [{ v, type }] for the indices and then the scrutinee; a later
  // binder's type may mention earlier ones.
  /** @param {readonly MotiveBinder[]} binders @param {readonly Term[]} discriminants */
  motiveHole(binders, discriminants) {
    const h = this.hole('motive');
    this.#motives.set(h, { binders, discriminants });
    return h;
  }

  // A delayed hole stands for another hole with a substitution applied, as
  // the substitution can only be carried out once that hole is solved.
  /** @type {Map<Var, { hole: Var, values: ReadonlyMap<Var, Term> }>} */
  #delayed = new Map();

  // Holes that unification may assign.
  /** @param {Term} t */
  isHole = (t) => t.tag === 'var' && this.holes.has(t) && !this.solutions.has(t) && !this.#delayed.has(t);
  // Holes, assignable or delayed, whose value is not known yet.
  /** @type {(t: Term) => boolean} */
  #unknown = (t) => {
    if (t.tag !== 'var' || !this.holes.has(t) || this.solutions.has(t)) return false;
    const d = this.#delayed.get(t);
    return !d || this.#unknown(this.zonk(d.hole));
  };
  /** @param {Term} t */
  hasHole = (t) => anyVar(this.zonk(t), this.#unknown);

  // Substitutes values for variables without freshening binders. Variables are
  // identities, so nothing is captured, and a hole that is not solved yet
  // becomes a delayed hole, so its eventual solution is substituted too.
  // Only local variables, those with a type from typeOf, can occur in a
  // solution; substituting for a signature's own binders delays nothing.
  // 'existing' composes with pending substitutions without delaying bare holes.
  /** @param {Term} t @param {ReadonlyMap<Var, Term>} values @param {Delay} [delay] @returns {Term} */
  substitute(t, values, delay = [...values.keys()].some((v) => this.typeOf(v) !== undefined)) {
    /** @param {Term} x */
    const go = (x) => this.substitute(x, values, delay);
    t = this.zonk(t);
    switch (t.tag) {
      case 'var': {
        const value = values.get(t);
        if (value) return value;
        if (!this.holes.has(t) || !(delay === true || (delay === 'existing' && this.#delayed.has(t)))) return t;
        {
          const d = this.hole(t.hint);
          this.#delayed.set(d, { hole: t, values });
          return d;
        }
      }
      case 'pi': case 'lam': return { ...t, domain: go(t.domain), body: go(t.body) };
      case 'app': return app(go(t.fn), ...t.args.map(go));
      case 'self': return { ...t, args: t.args.map(go) };
      case 'match': return { ...t, scrutinee: go(t.scrutinee), indices: t.indices.map(go), motive: go(t.motive),
        arms: t.arms.map((a) => ({ ...a, body: go(a.body) })) };
      default: return t;
    }
  }

  // The types of the local variables the terms mention, and of those their
  // types mention, as core.convertible needs for proof irrelevance.
  /** @param {Term[]} terms @returns {Scope} */
  scope(...terms) {
    /** @type {Map<Var, Term>} */
    const scope = new Map();
    /** @param {Term} t */
    const visit = (t) => anyVar(t, (x) => {
      const type = !scope.has(x) && this.typeOf(x);
      if (type) {
        scope.set(x, this.zonk(type));
        visit(type);
      }
      return false;
    });
    terms.forEach(visit);
    return scope;
  }

  /** @param {Binder} binder @param {Term} value @param {Delay} [delay] */
  instantiate(binder, value, delay) {
    return this.substitute(binder.body, new Map([[binder.v, value]]), delay);
  }

  // Fills in solved holes. Binders are kept, not freshened: a solution may
  // mention variables bound around the hole, and variables are identities.
  // Export can override solutions without mutating the checker’s substitution.
  /** @param {Term} t @param {ReadonlyMap<Var, Term>} [overrides] @returns {Term} */
  zonk(t, overrides) {
    /** @param {Term} x */
    const go = (x) => this.zonk(x, overrides);
    switch (t.tag) {
      case 'var': {
        const override = overrides?.get(t);
        if (override) return override;
        const solution = this.solutions.get(t);
        if (solution) return go(solution);
        const d = this.#delayed.get(t);
        if (!d) return t;
        if (overrides) return substitute(go(d.hole), new Map([...d.values].map(([v, x]) => [v, go(x)])));
        const value = go(d.hole);
        if (this.#unknown(value)) return t;
        this.solutions.set(t, this.substitute(value, d.values));
        return go(t);
      }
      case 'pi': case 'lam': {
        const domain = go(t.domain), body = go(t.body);
        return domain === t.domain && body === t.body ? t : { ...t, domain, body };
      }
      case 'app': {
        const fn = go(t.fn), args = t.args.map(go);
        return fn === t.fn && args.every((a, i) => a === t.args[i]) ? t : app(fn, ...args);
      }
      case 'self': return { ...t, args: t.args.map(go) };
      case 'match': return { ...t, scrutinee: go(t.scrutinee), indices: t.indices.map(go), motive: go(t.motive),
        arms: t.arms.map((a) => ({ ...a, body: go(a.body) })) };
      default: return t;
    }
  }

  // Unifies a with b. On failure no solutions are kept; when stuck, the
  // solutions found so far are sound and stay.
  /** @param {Term} a @param {Term} b @returns {Outcome} */
  unify(a, b) {
    const before = this.solutions;
    this.solutions = new Map(before);
    const result = this.#unify(this.zonk(a), this.zonk(b));
    if (result === FAIL) this.solutions = before;
    return result;
  }

  // Replaces a solution with a convertible term, such as the term a player wired.
  /** @param {Var} h @param {Term} term */
  replace(h, term) {
    this.solutions.set(h, term);
  }

  // Whether every unsolved hole in a λ's body predates its binder.
  /** @param {Lam} lam */
  #outside = (lam) => !anyVar(this.zonk(lam.body), (x) => this.#unknown(x) && !bornBefore(x, lam.v));

  /** @param {Term} t */
  #whnf(t) {
    try { return this.core.whnf(t); } catch { return t; }
  }

  /** @param {Term} head */
  #injective(head) {
    if (head.tag === 'var') return true;
    if (head.tag !== 'const') return false;
    try { return this.core.declaration(head.name).kind !== 'definition'; } catch { return false; }
  }

  /** @param {Var} h @param {Term} t @returns {Outcome} */
  #assign(h, t) {
    t = this.zonk(t);
    if (t === h) return OK;
    if (this.#dependsOn(t, h)) return STUCK;
    if (this.#sorts.has(h)) {
      let w = t;
      try { w = this.core.whnf(t); } catch { /* not reducible here */ }
      if (this.isHole(w)) this.#sorts.add(w);
      else if (w.tag !== 'sort') {
        // Only a hole at the head, or a match it blocks, may still become a sort.
        const [head] = spine(w);
        return (head.tag === 'var' && this.hasHole(head)) || (head.tag === 'match' && this.hasHole(head)) ? STUCK : FAIL;
      }
    }
    this.solutions.set(h, t);
    return OK;
  }

  // Whether t mentions hole h, directly or through a delayed hole over it.
  /** @param {Term} t @param {Var} h */
  #dependsOn(t, h) {
    return anyVar(t, (x) => {
      for (let d = x; ;) {
        if (d === h) return true;
        const delayed = this.#delayed.get(d);
        if (!delayed) return false;
        const next = this.zonk(delayed.hole);
        if (next.tag !== 'var') return false;
        d = next;
      }
    });
  }

  // Whether no solution of a's holes can make a occur in t: a's head is a
  // constant or a local variable that t does not mention.
  /** @param {Term} a @param {Term} t */
  #absent(a, t) {
    const [h] = spine(a);
    if (h.tag === 'const') return !anyTerm(t, (x) => x.tag === 'const' && x.name === h.name);
    return h.tag === 'var' && !this.holes.has(h) && !anyVar(t, (x) => x === h);
  }

  /** @param {Var} head @param {readonly Term[]} args @param {Term} t @returns {Outcome} */
  #flex(head, args, t) {
    if (!args.length) return this.#assign(head, t);
    // Abstracting over t is only sound once its own holes are filled in:
    // a later solution could mention the variables abstracted away. The same
    // goes for the arguments, which are what gets abstracted, except that a
    // discriminant whose head t never mentions cannot occur in t whatever
    // its holes become, so abstracting it leaves t as it is.
    if (this.hasHole(t)) return STUCK;
    const motive = this.#motives.get(head);
    if (motive && args.length === motive.discriminants.length &&
      args.every((a, i) => alphaEqual(a, this.zonk(motive.discriminants[i])) && (!this.hasHole(a) || this.#absent(a, t)))) {
      // Name each binder after the discriminant it abstracts, when that is a variable.
      const vs = args.map((a, i) => variable(a.tag === 'var' ? a.hint : motive.binders[i].v.hint));
      const rename = new Map(motive.binders.map(({ v }, i) => [v, vs[i]]));
      const body = abstractOver(t, args.flatMap((a, i) => (this.hasHole(a) ? [] : [/** @type {[Term, Var]} */ ([a, vs[i]])])));
      return this.#assign(head, motive.binders.reduceRight((b, { type }, i) =>
        lam(vs[i], substitute(this.zonk(type), rename), b), body));
    }
    if (args.some(this.hasHole)) return STUCK;
    const [rigid, spineArgs] = spine(t);
    // A rigid application at the very same arguments determines the head.
    if (!motive && (rigid.tag === 'const' || rigid.tag === 'var') && spineArgs.length >= args.length &&
      args.every((a, i) => alphaEqual(a, spineArgs[spineArgs.length - args.length + i]))) {
      return this.#assign(head, app(rigid, ...spineArgs.slice(0, -args.length)));
    }
    // Miller pattern: a hole applied to distinct local variables.
    const locals = args.flatMap((a) => {
      const type = a.tag === 'var' && !this.holes.has(a) ? this.typeOf(a) : undefined;
      return a.tag === 'var' && type ? [{ v: a, type }] : [];
    });
    if (locals.length === args.length && new Set(args).size === args.length) {
      const fresh = locals.map(({ v }) => variable(v.hint));
      const rename = new Map(locals.map(({ v }, i) => [v, fresh[i]]));
      const body = substitute(t, rename);
      return this.#assign(head, fresh.reduceRight((b, v, i) => lam(v, substitute(this.zonk(locals[i].type), rename), b), body));
    }
    return STUCK;
  }

  /** @param {Term} a @param {Term} b @returns {Outcome} */
  #unify(a, b) {
    a = this.zonk(a);
    b = this.zonk(b);
    if (a === b) return OK;
    const [ha, xa] = spine(a);
    const [hb, xb] = spine(b);
    if (ha.tag === 'var' && this.isHole(ha)) {
      const r = this.#flex(ha, xa, b);
      if (r !== STUCK || !this.isHole(hb)) return r;
    }
    if (hb.tag === 'var' && this.isHole(hb)) return this.#flex(hb, xb, a);
    if (!this.hasHole(a) && !this.hasHole(b)) {
      try { return this.core.convertible(a, b, this.scope(a, b)) ? OK : FAIL; } catch { return FAIL; }
    }
    // Compare the expanded body without binding any holes on the other side
    // to the lambda's local variable.
    /** @param {Lam} expanded @param {Term} other */
    const eta = (expanded, other) => this.#unify(expanded.body, app(other, expanded.v));
    if (a.tag === 'lam' && b.tag !== 'lam' && !this.hasHole(b)) return eta(a, b);
    if (b.tag === 'lam' && a.tag !== 'lam' && !this.hasHole(a)) return eta(b, a);
    if (a.tag === b.tag) {
      switch (a.tag) {
        case 'sort': return b.tag === 'sort' && a.level === b.level ? OK : FAIL;
        case 'pi': case 'lam': {
          if (b.tag !== 'pi' && b.tag !== 'lam') break;
          const domain = this.#unify(a.domain, b.domain);
          if (domain === FAIL) return FAIL;
          // Open both bodies with the binder of a side whose body has holes, so
          // that solutions mention a variable that is bound there. If both
          // sides have holes, either may later need its own binder.
          const holesA = this.hasHole(a.body), holesB = this.hasHole(b.body);
          if (holesA && holesB && a.v !== b.v) return STUCK;
          const [v, type] = holesB ? [b.v, b.domain] : [a.v, a.domain];
          /** @param {Binder} t */
          const open = (t) => (t.v === v ? t.body : instantiate({ ...t, body: this.zonk(t.body) }, v));
          const typeOf = this.typeOf;
          this.typeOf = (/** @type {Var} */ x) => (x === v ? type : typeOf(x));
          try {
            return combine([domain, this.#unify(open(a), open(b))]);
          } finally {
            this.typeOf = typeOf;
          }
        }
        case 'app': {
          const sameHead = xa.length === xb.length && ((ha.tag === 'const' && hb.tag === 'const' && ha.name === hb.name) ||
            (ha.tag === 'var' && ha === hb));
          if (!sameHead) break;
          const snapshot = new Map(this.solutions);
          const r = combine(xa.map((x, i) => this.#unify(x, xb[i])));
          if (r === OK || this.#injective(ha)) return r;
          this.solutions = snapshot;
          break;
        }
        default: break;
      }
    }
    // Unfold whichever side reduces, but not into a body with holes: a later
    // solution could mention the variable that reduction substitutes away.
    /** @param {Term} h @param {readonly Term[]} xs */
    const blocked = (h, xs) => (h.tag === 'lam' && xs.length && this.hasHole(h.body)) ||
      (h.tag === 'match' && this.hasHole(h));
    // A λ applied to arguments does reduce when only holes made before its
    // binder remain: they cannot mention the bound variable, so substituting
    // the argument leaves them assignable.
    /** @param {Term} h @param {readonly Term[]} xs @param {Term} t */
    const beta = (h, xs, t) => (h.tag === 'lam' && xs.length && this.hasHole(h.body) && this.#outside(h)
      ? app(this.instantiate(h, xs[0], 'existing'), ...xs.slice(1)) : t);
    const ba = beta(ha, xa, a), bb = beta(hb, xb, b);
    if (ba !== a || bb !== b) return this.#unify(ba, bb);
    if (blocked(ha, xa) || blocked(hb, xb)) return STUCK;
    const wa = this.#whnf(a);
    const wb = this.#whnf(b);
    if (spine(wa)[0] !== ha || spine(wb)[0] !== hb) return this.#unify(wa, wb);
    /** @param {Term} h */
    const rigid = (h) => h.tag !== 'match' && (h.tag !== 'const' || this.#injective(h));
    if (rigid(ha) && rigid(hb) && !(this.#unknown(ha) || this.#unknown(hb))) {
      if (a.tag !== b.tag || ha.tag !== hb.tag || (ha.tag === 'const' && hb.tag === 'const' && ha.name !== hb.name) ||
        (ha.tag === 'var' && ha !== hb) || xa.length !== xb.length) return FAIL;
    }
    return STUCK;
  }
}
