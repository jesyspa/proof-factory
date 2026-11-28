import { Core } from './checker.mjs';
import { Prop, Type, app, arm, constant, lam, match, pi, variable } from './terms.mjs';

const bind = (form) => (hint, domain, body) => {
  const v = variable(hint);
  return form(v, domain, body(v));
};
const all = bind(pi);
const fun = bind(lam);
const arrow = (a, b) => all('unused', a, () => b);
const call = (name, ...args) => app(constant(name), ...args);

const Nat = constant('Nat');
const eq = (A, a, b) => call('Eq', A, a, b);
const refl = (A, a) => call('Eq.refl', A, a);
const eqParams = (binder, body) => binder('A', Type, (A) => binder('a', A, (a) => body(A, a)));
const propPair = (binder, body) => binder('p', Prop, (p) => binder('q', Prop, (q) => body(p, q)));
const existsParams = (binder, body) => binder('A', Type, (A) => binder('P', arrow(A, Prop), (P) => body(A, P)));

export function leanCore() {
  const core = new Core();
  const inductive = (name, type, parameters, ctors, elimination) => core.addInductive({
    name, type, parameters, elimination,
    constructors: Object.entries(ctors).map(([name, type]) => ({ name, type })),
  });
  const def = (name, type, body) => core.addDefinition({ name, type, body });

  inductive('Nat', Type, 0, { 'Nat.zero': Nat, 'Nat.succ': arrow(Nat, Nat) });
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

  for (const [name, side] of [['And.left', 0], ['And.right', 1]]) {
    def(name, propPair(all, (p, q) => arrow(call('And', p, q), [p, q][side])),
      propPair(fun, (p, q) => fun('h', call('And', p, q), (h) => {
        const fields = [variable('left'), variable('right')];
        return match(h, [], fun('pair', call('And', p, q), () => [p, q][side]), [
          arm('And.intro', fields, fields[side]),
        ]);
      })));
  }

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

  const congrArg = (binder, body) => binder('A', Type, (A) => binder('B', Type, (B) =>
    binder('a', A, (a) => binder('b', A, (b) => binder('f', arrow(A, B), (f) =>
      binder('h', eq(A, a, b), (h) => body(A, B, a, b, f, h)))))));
  const congrResult = (B, a, b, f) => eq(B, app(f, a), app(f, b));
  def('congrArg', congrArg(all, (_A, B, a, b, f) => congrResult(B, a, b, f)),
    congrArg(fun, (A, B, a, b, f, h) => match(h, [b],
      fun('k', A, (k) => fun('e', eq(A, a, k), () => congrResult(B, a, k, f))), [
        arm('Eq.refl', [], refl(B, app(f, a))),
      ])));

  return core;
}
