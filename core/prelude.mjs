// @ts-check
import { Core } from './checker.mjs';
import { Prop, Type, app, arm, constant, lam, match, pi, self, variable } from './terms.mjs';
/** @typedef {import('./term-types.mjs').Term} Term */
/** @typedef {import('./term-types.mjs').Var} Var */
// Builds a Pi or a lambda whose body sees the bound variable.
/** @typedef {(hint: string, domain: Term, body: (v: Var) => Term) => Term} Binder */
// Binds a fixed list of variables with `binder` and builds the body from them.
/** @typedef {(binder: Binder, body: (...vs: Var[]) => Term) => Term} Telescope */

/** @param {(v: Var, domain: Term, body: Term) => Term} form @returns {Binder} */
const bind = (form) => (hint, domain, body) => {
  const v = variable(hint);
  return form(v, domain, body(v));
};
const all = bind(pi);
const fun = bind(lam);
/** @param {Term} a @param {Term} b */
const arrow = (a, b) => all('unused', a, () => b);
/** @param {string} name @param {Term[]} args */
const call = (name, ...args) => app(constant(name), ...args);

const Nat = constant('Nat');
/** @param {Term} A @param {Term} a @param {Term} b */
const eq = (A, a, b) => call('Eq', A, a, b);
/** @param {Term} A @param {Term} a */
const refl = (A, a) => call('Eq.refl', A, a);
/** @type {Telescope} */
const eqParams = (binder, body) => binder('A', Type, (A) => binder('a', A, (a) => body(A, a)));
/** @type {Telescope} */
const propPair = (binder, body) => binder('p', Prop, (p) => binder('q', Prop, (q) => body(p, q)));
/** @type {Telescope} */
const existsParams = (binder, body) => binder('A', Type, (A) => binder('P', arrow(A, Prop), (P) => body(A, P)));

/** @returns {Core} */
export function leanCore() {
  const core = new Core();
  /**
   * @param {string} name @param {Term} type @param {number} parameters
   * @param {Record<string, Term>} ctors @param {'prop'} [elimination]
   */
  const inductive = (name, type, parameters, ctors, elimination) => core.addInductive({
    name, type, parameters, elimination,
    constructors: Object.entries(ctors).map(([name, type]) => ({ name, type })),
  });
  /** @param {string} name @param {Term} type @param {Term} body */
  const def = (name, type, body) => core.addDefinition({ name, type, body });

  inductive('Nat', Type, 0, { 'Nat.zero': Nat, 'Nat.succ': arrow(Nat, Nat) });
  /** @param {Term} A */
  const list = (A) => call('List', A);
  inductive('List', arrow(Type, Type), 1, {
    'List.nil': all('A', Type, (A) => list(A)),
    'List.cons': all('A', Type, (A) => arrow(A, arrow(list(A), list(A)))),
  });
  inductive('Eq', eqParams(all, (A) => arrow(A, Prop)), 2, { 'Eq.refl': eqParams(all, (A, a) => eq(A, a, a)) });
  inductive('Exists', existsParams(all, () => Prop), 2, {
    'Exists.intro': existsParams(all, (A, P) => all('w', A, (w) => arrow(app(P, w), call('Exists', A, P)))),
  }, 'prop');
  inductive('And', propPair(all, () => Prop), 2, {
    'And.intro': propPair(all, (p, q) => arrow(p, arrow(q, call('And', p, q)))),
  });
  inductive('Or', propPair(all, () => Prop), 2, {
    'Or.inl': propPair(all, (p, q) => arrow(p, call('Or', p, q))),
    'Or.inr': propPair(all, (p, q) => arrow(q, call('Or', p, q))),
  }, 'prop');
  inductive('True', Prop, 0, { 'True.intro': constant('True') });
  inductive('False', Prop, 0, {});
  inductive('Iff', propPair(all, () => Prop), 2, {
    'Iff.intro': propPair(all, (p, q) => arrow(arrow(p, q), arrow(arrow(q, p), call('Iff', p, q)))),
  });

  /** @type {Telescope} */
  const typePair = (binder, body) => binder('α', Type, (A) => binder('β', Type, (B) => body(A, B)));
  inductive('Unit', Type, 0, { 'Unit.unit': constant('Unit') });
  inductive('Bool', Type, 0, { 'Bool.false': constant('Bool'), 'Bool.true': constant('Bool') });
  inductive('Prod', typePair(all, () => Type), 2, {
    'Prod.mk': typePair(all, (A, B) => all('fst', A, () => all('snd', B, () => call('Prod', A, B)))),
  });
  inductive('Sum', typePair(all, () => Type), 2, {
    'Sum.inl': typePair(all, (A, B) => all('val', A, () => call('Sum', A, B))),
    'Sum.inr': typePair(all, (A, B) => all('val', B, () => call('Sum', A, B))),
  });
  /** @param {Term} A */
  const option = (A) => call('Option', A);
  inductive('Option', arrow(Type, Type), 1, {
    'Option.none': all('α', Type, (A) => option(A)),
    'Option.some': all('α', Type, (A) => all('val', A, () => option(A))),
  });

  // Lean's arithmetic on Nat, which `+`, `*`, `≤` and `<` stand for. Addition
  // and multiplication recurse on their second argument, as in Lean.
  /** @param {Term} n */
  const succ = (n) => call('Nat.succ', n);
  /** @param {string} name @param {(n: Var) => Term} zero @param {(n: Var, k: Var) => Term} step */
  const natRec = (name, zero, step) => {
    const [n, m, k] = [variable('n'), variable('m'), variable('k')];
    def(name, arrow(Nat, arrow(Nat, Nat)), lam(n, Nat, lam(m, Nat, match(m, [], fun('m', Nat, () => Nat), [
      arm('Nat.zero', [], zero(n)),
      arm('Nat.succ', [k], step(n, k)),
    ]))));
  };
  natRec('Nat.add', (n) => n, (n, k) => succ(self(n, k)));
  natRec('Nat.mul', () => constant('Nat.zero'), (n, k) => call('Nat.add', self(n, k), n));
  /** @param {Term} n @param {Term} m */
  const le = (n, m) => call('Nat.le', n, m);
  inductive('Nat.le', arrow(Nat, arrow(Nat, Prop)), 1, {
    'Nat.le.refl': all('n', Nat, (n) => le(n, n)),
    'Nat.le.step': all('n', Nat, (n) => all('m', Nat, (m) => arrow(le(n, m), le(n, succ(m))))),
  }, 'prop');
  def('Nat.lt', arrow(Nat, arrow(Nat, Prop)), fun('n', Nat, (n) => fun('m', Nat, (m) => le(succ(n), m))));

  def('Not', arrow(Prop, Prop), fun('a', Prop, (a) => arrow(a, constant('False'))));

  for (const [name, side] of /** @type {const} */ ([['And.left', 0], ['And.right', 1]])) {
    def(name, propPair(all, (p, q) => arrow(call('And', p, q), [p, q][side])),
      propPair(fun, (p, q) => fun('h', call('And', p, q), (h) => {
        const fields = [variable('left'), variable('right')];
        return match(h, [], fun('pair', call('And', p, q), () => [p, q][side]), [
          arm('And.intro', fields, fields[side]),
        ]);
      })));
  }

  /** @param {string} name @param {string[]} projections */
  const project = (name, projections) => {
    const family = core.declaration(name);
    if (family.kind !== 'inductive') throw new Error(`${name} is not an inductive type`);
    family.projections = projections;
  };
  project('Unit', []);
  project('Prod', ['Prod.fst', 'Prod.snd']);
  for (const [name, side] of /** @type {const} */ ([['Prod.fst', 0], ['Prod.snd', 1]])) {
    def(name, typePair(all, (A, B) => arrow(call('Prod', A, B), [A, B][side])),
      typePair(fun, (A, B) => fun('self', call('Prod', A, B), (pair) => {
        const fields = [variable('fst'), variable('snd')];
        return match(pair, [], fun('pair', call('Prod', A, B), () => [A, B][side]), [
          arm('Prod.mk', fields, fields[side]),
        ]);
      })));
  }

  core.addAxiom({ name: 'Classical.em', type: all('p', Prop, (p) => call('Or', p, call('Not', p))) });

  for (const [name, side] of /** @type {const} */ ([['Iff.mp', 0], ['Iff.mpr', 1]])) {
    /** @param {Term} p @param {Term} q */
    const direction = (p, q) => side ? arrow(q, p) : arrow(p, q);
    def(name, propPair(all, (p, q) => arrow(call('Iff', p, q), direction(p, q))),
      propPair(fun, (p, q) => fun('h', call('Iff', p, q), (h) => {
        const fields = [variable('mp'), variable('mpr')];
        return match(h, [], fun('iff', call('Iff', p, q), () => direction(p, q)), [
          arm('Iff.intro', fields, fields[side]),
        ]);
      })));
  }

  /** @type {Telescope} */
  const orElim = (binder, body) => propPair(binder, (p, q) => binder('c', Prop, (c) =>
    binder('h', call('Or', p, q), (h) => binder('left', arrow(p, c), (left) =>
      binder('right', arrow(q, c), (right) => body(p, q, c, h, left, right))))));
  def('Or.elim', orElim(all, (_p, _q, c) => c), orElim(fun, (p, q, c, h, left, right) => {
    const [hp, hq] = [variable('hp'), variable('hq')];
    return match(h, [], fun('or', call('Or', p, q), () => c), [
      arm('Or.inl', [hp], app(left, hp)),
      arm('Or.inr', [hq], app(right, hq)),
    ]);
  }));

  /** @type {Telescope} */
  const existsElim = (binder, body) => existsParams(binder, (A, P) =>
    binder('Q', Prop, (Q) => binder('hex', call('Exists', A, P), (h) =>
      binder('use', all('w', A, (w) => arrow(app(P, w), Q)), (use) => body(A, P, Q, h, use)))));
  def('Exists.elim', existsElim(all, (_A, _P, Q) => Q), existsElim(fun, (A, P, Q, h, use) => {
    const w = variable('w');
    const hw = variable('hw');
    return match(h, [], fun('ex', call('Exists', A, P), () => Q), [
      arm('Exists.intro', [w, hw], app(use, w, hw)),
    ]);
  }));

  /** @type {Telescope} */
  const congrArg = (binder, body) => binder('A', Type, (A) => binder('B', Type, (B) =>
    binder('a', A, (a) => binder('b', A, (b) => binder('f', arrow(A, B), (f) =>
      binder('h', eq(A, a, b), (h) => body(A, B, a, b, f, h)))))));
  /** @param {Term} B @param {Term} a @param {Term} b @param {Term} f */
  const congrResult = (B, a, b, f) => eq(B, app(f, a), app(f, b));
  def('congrArg', congrArg(all, (_A, B, a, b, f) => congrResult(B, a, b, f)),
    congrArg(fun, (A, B, a, b, f, h) => match(h, [b],
      fun('k', A, (k) => fun('e', eq(A, a, k), () => congrResult(B, a, k, f))), [
        arm('Eq.refl', [], refl(B, app(f, a))),
      ])));

  /** @type {Telescope} */
  const symm = (binder, body) => eqParams(binder, (A, a) => binder('b', A, (b) =>
    binder('h', eq(A, a, b), (h) => body(A, a, b, h))));
  def('Eq.symm', symm(all, (A, a, b) => eq(A, b, a)), symm(fun, (A, a, b, h) => match(h, [b],
    fun('k', A, (k) => fun('e', eq(A, a, k), () => eq(A, k, a))), [arm('Eq.refl', [], refl(A, a))])));

  /** @type {Telescope} */
  const trans = (binder, body) => eqParams(binder, (A, a) => binder('b', A, (b) => binder('c', A, (c) =>
    binder('hab', eq(A, a, b), (hab) => binder('hbc', eq(A, b, c), (hbc) => body(A, a, b, c, hab, hbc))))));
  def('Eq.trans', trans(all, (A, a, _b, c) => eq(A, a, c)), trans(fun, (A, a, b, c, hab, hbc) => match(hbc, [c],
    fun('k', A, (k) => fun('e', eq(A, b, k), () => eq(A, a, k))), [arm('Eq.refl', [], hab)])));

  return core;
}
