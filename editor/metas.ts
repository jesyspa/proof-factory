// Metavariables and unification. A metavariable stands for an unknown term
// and has a local context: the local variables its solution may mention.
//
// Invariant: no binder in any term encloses an unsolved metavariable whose
// context holds the binder's variable. Binders are built with `lam` and `pi`
// here, which replace such a metavariable ?m by ?n x, ?n a new metavariable
// without x in its context (Lean's elimMVarDeps). Substituting for a bound
// variable then needs no special care, and a solution found later reaches
// every copy of the term through ?n.
import type { Core } from '../core/checker.ts';
import { anyTerm, children, app, instantiate as instantiateBinder, lam as rawLam, pi as rawPi, spine, substitute as rawSubstitute, variable } from '../core/terms.ts';
import type { Binder, Term, Var } from '../core/terms.ts';
import { alphaEqual } from '../core/alpha-equal.ts';
import { coreHooks, show, showDifference, sortOf } from '../core/show.ts';
import type { ShowHooks } from '../core/show.ts';

export const OK = 'ok';
export const FAIL = 'fail';
export const STUCK = 'stuck';
export type Outcome = typeof OK | typeof FAIL | typeof STUCK;

const combine = (rs: Outcome[]): Outcome => (rs.includes(FAIL) ? FAIL : rs.includes(STUCK) ? STUCK : OK);

// A Match motive: solved by abstracting the discriminants out of the type
// the Match must have, as Lean's match elaboration does.
export interface Motive { binders: { v: Var; type: Term }[]; discriminants: Term[] }

interface Meta {
  ctx: readonly Var[];
  solution?: Term;
  // The variables elimMVarDeps took out of the context: the metavariable is
  // applied to them (or to what was substituted for them) before anything else.
  params: readonly Var[];
  motive?: Motive;
  // Set when the solution only renames this metavariable to another, n: by
  // elimMVarDeps (n applied to variables) or by pruning (n itself, or a λ
  // over the parameters applying n to those kept).
  link?: Var;
  // A postponed value: unification never assigns it; its task defines it.
  opaque?: boolean;
}

// Replaces every occurrence of each target by its variable.
function abstractOver(t: Term, targets: [Term, Var][]): Term {
  const hit = targets.find(([target]) => alphaEqual(t, target));
  if (hit) return hit[1];
  const go = (x: Term) => abstractOver(x, targets);
  switch (t.tag) {
    case 'pi': case 'lam': return { ...t, domain: go(t.domain), body: go(t.body) };
    case 'app': return app(go(t.fn), ...t.args.map(go));
    case 'self': return { ...t, args: t.args.map(go) };
    case 'sorry': return { ...t, type: go(t.type) };
    case 'match': return { ...t, scrutinee: go(t.scrutinee), indices: t.indices.map(go), motive: go(t.motive),
      arms: t.arms.map((a) => ({ ...a, body: go(a.body) })) };
    default: return t;
  }
}

export class Metas {
  readonly #metas = new Map<Var, Meta>();
  // The types of local variables. Variables are identities, so one map serves.
  readonly types = new Map<Var, Term>();
  // Assignments in order, so a failed unification can take back its own.
  readonly #trail: Var[] = [];
  readonly core: Core;

  constructor(core: Core) {
    this.core = core;
  }

  // Copy the report along with the store whose variables it refers to.
  fork<T>(core: Core, report: T): [Metas, T] {
    const [metas, types, trail, copy] = structuredClone([this.#metas, this.types, this.#trail, report] as const);
    const store = new Metas(core);
    for (const [v, meta] of metas) store.#metas.set(v, meta);
    for (const [v, type] of types) store.types.set(v, type);
    store.#trail.push(...trail);
    return [store, copy];
  }

  // Grows with every assignment that is kept; callers compare it to see progress.
  get assignments() {
    return this.#trail.length;
  }

  fresh(ctx: readonly Var[], hint = '?', extra: { params?: readonly Var[]; motive?: Motive; opaque?: boolean } = {}): Var {
    const m = variable(hint);
    this.#metas.set(m, { ctx, params: extra.params ?? [], motive: extra.motive, opaque: extra.opaque });
    return m;
  }

  local(hint: string, type: Term): Var {
    const v = variable(hint);
    this.types.set(v, type);
    return v;
  }

  isMeta = (t: Term): t is Var => t.tag === 'var' && this.#metas.has(t);
  isUnsolved = (t: Term): t is Var => t.tag === 'var' && this.#metas.get(t)?.solution === undefined && this.#metas.has(t);
  isLocal = (t: Term): t is Var => t.tag === 'var' && this.types.has(t);
  contextOf = (m: Var) => this.#metas.get(m)!.ctx;

  // How labels and messages write a term: an unsolved metavariable shows as `?`
  // without the variables it may depend on.
  spelledOut = false;
  show = (t: Term): string => show(this.bare(this.instantiate(t)), this.#showHooks());
  // Two types for a message about how they differ; see showDifference.
  showDifference = (a: Term, b: Term): [string, string] =>
    showDifference(this.bare(this.instantiate(a)), this.bare(this.instantiate(b)), this.#showHooks());
  #showHooks(): ShowHooks {
    const env = {
      whnf: (t: Term) => this.whnf(t),
      typeOf: (head: Term): Term | undefined => {
        if (head.tag === 'var') return this.types.get(head);
        if (head.tag !== 'const') return undefined;
        try { return this.core.declaration(head.name).type; } catch { return undefined; }
      },
    };
    return { ...coreHooks(this.core), literals: true, boardNames: true, spelledOut: this.spelledOut, isHole: this.isUnsolved, sortOf: (t, scope) => sortOf(t, env, scope) };
  }

  // An instantiated term with the arguments of unsolved metavariables dropped.
  bare(t: Term): Term {
    const go = (x: Term) => this.bare(x);
    switch (t.tag) {
      case 'pi': case 'lam': return { ...t, domain: go(t.domain), body: go(t.body) };
      case 'app': {
        const [head, args] = spine(t);
        return this.isUnsolved(head) ? head : app(go(head), ...args.map(go));
      }
      case 'self': return { ...t, args: t.args.map(go) };
      case 'match': return { ...t, scrutinee: go(t.scrutinee) };
      default: return t;
    }
  }

  // Fills in solved metavariables, β-reducing where a solution is a λ.
  // `overrides` replace metavariables without assigning them.
  // An override met again inside its own value reads the solution instead.
  instantiate(t: Term, overrides?: ReadonlyMap<Var, Term>, active: ReadonlySet<Var> = new Set()): Term {
    const go = (x: Term) => this.instantiate(x, overrides, active);
    switch (t.tag) {
      case 'var': {
        const o = overrides?.get(t);
        if (o && !active.has(t)) return this.instantiate(o, overrides, new Set(active).add(t));
        const s = this.#metas.get(t)?.solution;
        return s ? go(s) : t;
      }
      case 'sorry': {
        const type = go(t.type);
        return type === t.type ? t : { ...t, type };
      }
      case 'pi': case 'lam': {
        const domain = go(t.domain), body = go(t.body);
        return domain === t.domain && body === t.body ? t : { ...t, domain, body };
      }
      case 'app': {
        const fn = go(t.fn), args = t.args.map(go);
        if (fn === t.fn && args.every((a, i) => a === t.args[i])) return t;
        // fn and args are instantiated already, and so is what β-reduction makes.
        if (fn.tag === 'lam' && fn !== t.fn) return this.#beta(fn, args);
        return app(fn, ...args);
      }
      case 'self': {
        const args = t.args.map(go);
        return args.every((a, i) => a === t.args[i]) ? t : { ...t, args };
      }
      case 'match': {
        const scrutinee = go(t.scrutinee), indices = t.indices.map(go), motive = go(t.motive), bodies = t.arms.map((a) => go(a.body));
        if (scrutinee === t.scrutinee && motive === t.motive && indices.every((x, i) => x === t.indices[i]) &&
          bodies.every((x, i) => x === t.arms[i].body)) return t;
        return { ...t, scrutinee, indices, motive, arms: t.arms.map((a, i) => ({ ...a, body: bodies[i] })) };
      }
      default: return t;
    }
  }

  // Overrides that make m read as w in every term, including terms where
  // elimMVarDeps or pruning replaced m by another metavariable: m's solution
  // is then that metavariable applied to variables, and it reads as w
  // abstracted over them.
  overridesFor(m: Var, w: Term, into: Map<Var, Term>) {
    into.set(m, w);
    let value = w;
    for (let meta = this.#metas.get(m); meta?.link && meta.solution;) {
      let s: Term = meta.solution;
      const ps: Var[] = [];
      for (; s.tag === 'lam'; s = s.body) ps.push(s.v);
      const [, args] = spine(s);
      if (!args.every((a) => a.tag === 'var')) return;
      // value is what this metavariable, applied to ps, reads as; the link
      // applied to args must read the same.
      const applied = this.#beta(value, ps);
      value = (args as Var[]).reduceRight((b: Term, v) => rawLam(v, { tag: 'sort', level: 0 }, b), applied);
      into.set(meta.link, value);
      meta = this.#metas.get(meta.link);
    }
  }

  #beta(fn: Term, args: readonly Term[]): Term {
    let i = 0;
    for (; fn.tag === 'lam' && i < args.length; i++) fn = instantiateBinder(fn, args[i]);
    return app(fn, ...args.slice(i));
  }

  // Whether t has more than `limit` nodes once written out with `values` and
  // then the solutions filled in. Shared subterms count at every use but are
  // visited once, so a term that doubles at each step is measured without
  // being walked.
  exceeds(limit: number, t: Term, values: ReadonlyMap<Var, Term>): boolean {
    const sizes = new Map<Term, number>();
    const size = (x: Term): number => {
      let n = sizes.get(x);
      if (n === undefined) {
        const solution = x.tag === 'var' ? values.get(x) ?? this.#metas.get(x)?.solution : undefined;
        sizes.set(x, 1);
        n = solution ? size(solution) : children(x).reduce((total, c) => total + size(c), 1);
        sizes.set(x, n);
      }
      return n;
    };
    return size(t) > limit;
  }

  unsolvedIn(t: Term): Var[] {
    const found = new Set<Var>();
    anyTerm(this.instantiate(t), (x) => {
      if (this.isUnsolved(x)) found.add(x);
      return false;
    });
    return [...found];
  }
  hasMeta = (t: Term) => anyTerm(this.instantiate(t), this.isUnsolved);

  // Whether t reaches m through solutions as written, before β-reduction.
  // instantiate visits arguments before reducing, so such a path must not
  // close a cycle even where β-reduction would drop it.
  #reaches(t: Term, m: Var, seen = new Set<Var>()): boolean {
    return anyTerm(t, (x) => {
      if (x === m) return true;
      if (x.tag !== 'var' || seen.has(x)) return false;
      seen.add(x);
      const s = this.#metas.get(x)?.solution;
      return s !== undefined && this.#reaches(s, m, seen);
    });
  }

  #assign(m: Var, value: Term) {

    this.#metas.get(m)!.solution = value;
    this.#trail.push(m);
  }
  #rollback(mark: number) {
    while (this.#trail.length > mark) {
      const meta = this.#metas.get(this.#trail.pop()!)!;
      meta.solution = meta.link = undefined;
    }
  }

  // Takes the variables xs out of the context of every unsolved metavariable
  // in t, along with the variables whose types mention them.
  elimDeps(xs: ReadonlySet<Var>, t: Term): Term {
    t = this.instantiate(t);
    if (!xs.size) return t;
    let changed = false;
    anyTerm(t, (x) => {
      if (!this.isUnsolved(x)) return false;
      const meta = this.#metas.get(x)!;
      if (!meta.ctx.some((v) => xs.has(v))) return false;
      const removed: Var[] = [];
      const keep: Var[] = [];
      for (const v of meta.ctx) {
        const type = this.types.get(v);
        if (xs.has(v) || (type && removed.some((r) => anyTerm(type, (y) => y === r)))) removed.push(v);
        else keep.push(v);
      }
      const n = this.fresh(keep, x.hint, { params: [...removed, ...meta.params], motive: meta.motive, opaque: meta.opaque });
      // A refinement of the metavariable, not a guess: never taken back.
      meta.solution = app(n, ...removed);
      meta.link = n;
      changed = true;
      return false;
    });
    return changed ? this.instantiate(t) : t;
  }

  // Takes the variables xs out of the context of every unsolved
  // metavariable in t, which may then never mention them: a parameter's type
  // cannot mention that parameter or later ones.
  prune(xs: ReadonlySet<Var>, t: Term) {
    anyTerm(this.instantiate(t), (x) => {
      if (!this.isUnsolved(x)) return false;
      const meta = this.#metas.get(x)!;
      if (meta.ctx.some((v) => xs.has(v))) {
        meta.solution = meta.link = this.fresh(meta.ctx.filter((v) => !xs.has(v)), x.hint, { params: meta.params, motive: meta.motive, opaque: meta.opaque });
      }
      return false;
    });
  }

  lam = (v: Var, domain: Term, body: Term) => rawLam(v, domain, this.elimDeps(new Set([v]), body));
  pi = (v: Var, domain: Term, body: Term) => rawPi(v, domain, this.elimDeps(new Set([v]), body));
  lams = (vs: readonly Var[], body: Term) => vs.reduceRight((b, v) => this.lam(v, this.types.get(v)!, b), body);
  pis = (vs: readonly Var[], body: Term) => vs.reduceRight((b, v) => this.pi(v, this.types.get(v)!, b), body);

  // Substitutes for free local variables, such as a Match arm's refinement.
  substitute(t: Term, values: ReadonlyMap<Var, Term>): Term {
    return values.size ? rawSubstitute(this.elimDeps(new Set(values.keys()), t), values) : this.instantiate(t);
  }
  instantiateBinder = (b: Binder, value: Term) => instantiateBinder(b, value);

  whnf(t: Term): Term {
    try { return this.core.whnf(this.instantiate(t)); } catch { return t; }
  }

  // The local variables the terms mention, with their types, for core.convertible.
  scope(...terms: Term[]): Map<Var, Term> {
    const scope = new Map<Var, Term>();
    const visit = (t: Term) => anyTerm(t, (x) => {
      if (x.tag === 'var' && !scope.has(x)) {
        const type = this.types.get(x);
        if (type) {
          const known = this.instantiate(type);
          scope.set(x, known);
          visit(known);
        }
      }
      return false;
    });
    terms.forEach(visit);
    return scope;
  }

  convertible(a: Term, b: Term): boolean {
    a = this.instantiate(a);
    b = this.instantiate(b);
    try { return this.core.convertible(a, b, this.scope(a, b)); } catch { return false; }
  }

  // Unifies a and b. A failure takes back its assignments; a stuck attempt
  // keeps them, as each is implied by the equation.
  unify(a: Term, b: Term): Outcome {
    const mark = this.#trail.length;
    const r = this.#unify(a, b);
    if (r === FAIL) this.#rollback(mark);
    return r;
  }

  // Whether each pair may unify, together, leaving every metavariable as it was.
  mayUnify(...pairs: [Term, Term][]): boolean {
    const mark = this.#trail.length;
    try { return pairs.every(([a, b]) => this.#unify(a, b) !== FAIL); } catch { return false; } finally { this.#rollback(mark); }
  }

  // Defines a postponed value's metavariable, wherever elimMVarDeps has
  // moved it: it reads as its link applied to variables.
  define(m: Var, value: Term): Outcome {
    const [h, args] = spine(this.instantiate(m));
    if (!this.isUnsolved(h)) return this.unify(m, value);
    if (!args.every((x) => this.isLocal(x)) || new Set(args).size !== args.length) return STUCK;
    const mark = this.#trail.length;
    const r = this.#assignPattern(h as Var, args as Var[], value);
    if (r === FAIL) this.#rollback(mark);
    return r;
  }

  // Last resort for a stuck `?n a… =?= t` whose t has no metavariables: take
  // ?n to be the constant function returning t. Lean approximates the same way.
  constantApproximation(a: Term, b: Term): boolean {
    for (const [x, y] of [[a, b], [b, a]]) {
      const [h, args] = spine(this.instantiate(x));
      const t = this.instantiate(y);
      if (!this.isUnsolved(h) || !args.length || this.hasMeta(t)) continue;
      const meta = this.#metas.get(h)!;
      if (meta.motive || meta.opaque || meta.params.length !== args.length) continue;
      const mark = this.#trail.length;
      const rename = new Map<Var, Term>();
      const fresh = meta.params.map((p) => {
        const v = variable(p.hint);
        const type = rawSubstitute(this.instantiate(this.types.get(p)!), rename);
        rename.set(p, v);
        this.types.set(v, type);
        return v;
      });
      this.#assign(h, fresh.reduceRight((body: Term, v) => rawLam(v, this.types.get(v)!, body), t));
      if (this.unify(a, b) === OK) return true;
      this.#rollback(mark);
    }
    return false;
  }

  #injective(head: Term) {
    if (head.tag === 'var') return true;
    if (head.tag !== 'const') return false;
    try { return this.core.declaration(head.name).kind !== 'definition'; } catch { return false; }
  }

  #unify(a: Term, b: Term): Outcome {
    a = this.instantiate(a);
    b = this.instantiate(b);
    if (a === b) return OK;
    const [ha, xa]: [Term, Term[]] = spine(a);
    const [hb, xb]: [Term, Term[]] = spine(b);
    // A type still being worked out (a Build's, say) must not become another
    // hole's value: that hole would lose what else is known about it.
    if (this.isUnsolved(ha as Term) && this.isUnsolved(hb) &&
      (this.#metas.get(ha as Var)!.opaque || this.#metas.get(hb as Var)!.opaque)) return STUCK;
    if (this.isUnsolved(ha as Term)) {
      // Flex-flex: when ?a cannot see what ?b's side mentions, solve ?b instead.
      const mark = this.#trail.length;
      const r = this.#flex(ha as Var, xa, b);
      if (r === OK || !this.isUnsolved(hb)) return r;
      this.#rollback(mark);
    }
    if (this.isUnsolved(hb)) return this.#flex(hb, xb, a);
    if (!this.hasMeta(a) && !this.hasMeta(b)) return this.convertible(a, b) ? OK : FAIL;
    if (a.tag === 'lam' && b.tag !== 'lam') {
      const z = this.local(a.v.hint, a.domain);
      return this.#unify(instantiateBinder(a, z), app(b, z));
    }
    if (b.tag === 'lam' && a.tag !== 'lam') return this.#unify(b, a);
    if (a.tag === b.tag) {
      switch (a.tag) {
        case 'sort': return a.level === (b as typeof a).level ? OK : FAIL;
        case 'pi': case 'lam': {
          const other = b as typeof a;
          const domain = this.#unify(a.domain, other.domain);
          if (domain === FAIL) return FAIL;
          const z = this.local(a.v.hint, a.domain);
          return combine([domain, this.#unify(instantiateBinder(a, z), instantiateBinder(other, z))]);
        }
        case 'app': {
          const sameHead = xa.length === xb.length && ((ha.tag === 'const' && hb.tag === 'const' && ha.name === hb.name) ||
            ((ha as Term).tag === 'var' && ha === hb));
          if (!sameHead) break;
          const mark = this.#trail.length;
          if (!this.#injective(ha)) {
            // A definition can erase an argument; comparing those arguments
            // first could infer values its result does not constrain.
            const wa = this.whnf(a), wb = this.whnf(b);
            if (!this.hasMeta(wa) && !this.hasMeta(wb) && this.convertible(wa, wb)) return OK;
          }
          const r = combine(xa.map((x, i) => this.#unify(x, xb[i])));
          if (r === OK || this.#injective(ha)) return r;
          this.#rollback(mark);
          break;
        }
        default: break;
      }
    }
    // Unfold whichever side reduces, but not into a body with metavariables:
    // their solutions could still mention the variable reduction removes.
    const blocked = (h: Term, xs: Term[]) => (h.tag === 'lam' && xs.length > 0 && this.hasMeta(h.body)) ||
      (h.tag === 'match' && this.hasMeta(h));
    if (blocked(ha, xa) || blocked(hb, xb)) return STUCK;
    // instantiate keeps a term that has nothing to fill in, so a head that
    // whnf leaves alone is the same object.
    const wa = this.whnf(a);
    const wb = this.whnf(b);
    if (spine(wa)[0] !== ha || spine(wb)[0] !== hb) return this.#unify(this.#dropAddZero(wa), this.#dropAddZero(wb));
    const rigid = (h: Term) => h.tag !== 'match' && (h.tag !== 'const' || this.#injective(h)) && !this.isUnsolved(h);
    if (rigid(ha) && rigid(hb)) {
      if (a.tag !== b.tag || ha.tag !== hb.tag || (ha.tag === 'const' && ha.name !== (hb as typeof ha).name) ||
        ((ha as Term).tag === 'var' && ha !== hb) || xa.length !== xb.length) return FAIL;
    }
    return STUCK;
  }

  // Peeling `+1`s off a sum leaves `x + 0` inside it, which a solution would
  // otherwise carry onto the board.
  #dropAddZero(t: Term): Term {
    const [head, args] = spine(t);
    if (head.tag !== 'const' || !args.length) return t;
    if (head.name === 'Nat.add' && args.length === 2) {
      const zero = this.whnf(args[1]);
      if (zero.tag === 'const' && zero.name === 'Nat.zero') return this.#dropAddZero(args[0]);
    }
    const settled = args.map((a) => this.#dropAddZero(a));
    return settled.every((a, i) => a === args[i]) ? t : app(head, ...settled);
  }

  #flex(h: Var, args: Term[], t: Term): Outcome {
    const meta = this.#metas.get(h)!;
    if (meta.opaque) return STUCK;
    if (meta.motive) {
      const r = this.#motive(h, meta, args, t);
      if (r) return r;
    }
    const pattern = (xs: Term[]) => xs.every(this.isLocal) && new Set(xs).size === xs.length;
    if (pattern(args)) return this.#assignPattern(h, args as Var[], t);
    // ?p t = P t can take P even when t is not a pattern variable.
    const prefix = args.slice(0, meta.params.length);
    const shared = args.slice(prefix.length);
    const [head, ts] = spine(t);
    const offset = ts.length - shared.length;
    if (!meta.motive && shared.length && offset >= 0 && this.#injective(head) && !this.isMeta(head) && pattern(prefix) &&
      shared.every((x, i) => !this.hasMeta(x) && alphaEqual(x, ts[offset + i]))) {
      return this.#assignPattern(h, prefix as Var[], app(head, ...ts.slice(0, offset)));
    }
    return STUCK;
  }

  // ?m y… := t, the ys distinct local variables (a Miller pattern).
  #assignPattern(h: Var, ys: Var[], t: Term): Outcome {
    t = this.instantiate(t);
    if (t === h && !ys.length) return OK;
    if (this.#reaches(t, h)) return STUCK;
    const allowed = new Set([...this.contextOf(h), ...ys]);
    // Metavariables in t may only see what ?m sees: prune their contexts, and
    // drop their arguments that are variables ?m cannot see.
    let stuck = false;
    const prune = (x: Term, bound: ReadonlySet<Var>): void => {
      if (stuck) return;
      const [k, kargs] = spine(x);
      if (this.isUnsolved(k)) {
        const meta = this.#metas.get(k)!;
        const sees = (v: Var) => allowed.has(v) || bound.has(v);
        const bad = kargs.map((a) => anyTerm(a, (y) => this.isLocal(y) && !sees(y)));
        const badCtx = meta.ctx.some((v) => !allowed.has(v));
        if (!badCtx && !bad.includes(true)) return;
        if (bad.includes(true) && (meta.motive || kargs.length !== meta.params.length ||
          kargs.some((a, i) => bad[i] && a.tag !== 'var'))) { stuck = true; return; }
        const kept = meta.params.filter((_, i) => !bad[i]);
        const fresh = this.fresh(meta.ctx.filter((v) => allowed.has(v)), k.hint, { params: kept, motive: meta.motive, opaque: meta.opaque });
        // Always applied, so β-reduced away; a domain that mentions k itself
        // would make k's solution cyclic, so it gives way to a placeholder.
        const domain = (v: Var): Term => {
          const type = this.types.get(v);
          return type && !this.#reaches(type, k as Var) ? type : { tag: 'sort', level: 0 };
        };
        this.#assign(k as Var, meta.params.reduceRight((b: Term, v) => rawLam(v, domain(v), b), app(fresh, ...kept)));
        meta.link = fresh;
        return;
      }
      switch (x.tag) {
        case 'pi': case 'lam': prune(x.domain, bound); prune(x.body, new Set(bound).add(x.v)); return;
        case 'app': prune(x.fn, bound); x.args.forEach((y) => prune(y, bound)); return;
        case 'self': x.args.forEach((y) => prune(y, bound)); return;
        case 'sorry': prune(x.type, bound); return;
        case 'match': {
          prune(x.scrutinee, bound); prune(x.motive, bound); x.indices.forEach((y) => prune(y, bound));
          for (const a of x.arms) prune(a.body, new Set([...bound, ...a.fields]));
          return;
        }
        default: return;
      }
    };
    prune(t, new Set());
    if (stuck) return STUCK;
    t = this.instantiate(t);
    // Free local variables of t must be in scope for the solution.
    let escapes = false;
    const visit = (x: Term, bound: ReadonlySet<Var>) => {
      if (escapes) return;
      switch (x.tag) {
        case 'var':
          if (this.isLocal(x) && !bound.has(x) && !allowed.has(x)) escapes = true;
          return;
        case 'pi': case 'lam': visit(x.domain, bound); visit(x.body, new Set(bound).add(x.v)); return;
        case 'app': visit(x.fn, bound); x.args.forEach((y) => visit(y, bound)); return;
        case 'self': x.args.forEach((y) => visit(y, bound)); return;
        case 'sorry': visit(x.type, bound); return;
        case 'match': {
          visit(x.scrutinee, bound); visit(x.motive, bound); x.indices.forEach((y) => visit(y, bound));
          for (const a of x.arms) visit(a.body, new Set([...bound, ...a.fields]));
          return;
        }
        default: return;
      }
    };
    visit(t, new Set());
    if (escapes) return FAIL;
    // ?m always appears applied to its ys, so the λs are β-reduced away; a
    // domain that mentions ?m would make the solution cyclic.
    const domain = (v: Var): Term => {
      const type = this.types.get(v)!;
      return this.#reaches(type, h) ? { tag: 'sort', level: 0 } : type;
    };
    this.#assign(h, ys.reduceRight((b: Term, v) => rawLam(v, domain(v), this.elimDeps(new Set([v]), b)), this.instantiate(t)));
    return OK;
  }

  // A discriminant whose head is a constant or local variable that t never
  // mentions cannot occur in t, whatever its metavariables become.
  #absent(a: Term, t: Term) {
    const [h] = spine(a);
    if (h.tag === 'const') return !anyTerm(t, (x) => x.tag === 'const' && x.name === h.name);
    return h.tag === 'var' && !this.isMeta(h) && !anyTerm(t, (x) => x === h);
  }

  // ?motive p… d… := fun i… x => t, with the discriminants d abstracted out of
  // t. Undefined when the arguments are not the discriminants.
  #motive(h: Var, meta: Meta, args: Term[], t: Term): Outcome | undefined {
    const { binders, discriminants } = meta.motive!;
    const P = meta.params.length;
    if (args.length !== P + discriminants.length) return undefined;
    const prefix = args.slice(0, P);
    if (!prefix.every((x) => this.isLocal(x)) || new Set(prefix).size !== P) return STUCK;
    const sigma = new Map<Var, Term>(meta.params.map((p, i) => [p, prefix[i]]));
    const discs = discriminants.map((d) => this.instantiate(rawSubstitute(this.instantiate(d), sigma)));
    const rest = args.slice(P).map((x) => this.instantiate(x));
    if (!rest.every((x, i) => alphaEqual(x, discs[i]))) return undefined;
    t = this.instantiate(t);
    if (this.hasMeta(t)) return STUCK;
    if (rest.some((x) => this.hasMeta(x) && !this.#absent(x, t))) return STUCK;
    const vs = rest.map((x, i) => variable(x.tag === 'var' ? x.hint : binders[i].v.hint));
    const rename = new Map<Var, Term>([...sigma, ...binders.map(({ v }, i): [Var, Term] => [v, vs[i]])]);
    const body = abstractOver(t, rest.flatMap((x, i): [Term, Var][] => (this.hasMeta(x) ? [] : [[x, vs[i]]])));
    const motive = binders.reduceRight((b: Term, { type }, i) => rawLam(vs[i], rawSubstitute(this.instantiate(type), rename), b), body);
    const domain = (v: Var): Term => (this.#reaches(this.types.get(v)!, h) ? { tag: 'sort', level: 0 } : this.instantiate(this.types.get(v)!));
    this.#assign(h, (prefix as Var[]).reduceRight((b: Term, v) => rawLam(v, domain(v), b), motive));
    return OK;
  }
}
