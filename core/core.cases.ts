import assert from 'node:assert/strict';
import test from 'node:test';
import { nightlyTest } from '../test-support/nightly.ts';
import { CheckError } from './checker.ts';
import { printDefinition, printInductive } from './lean.ts';
import { leanCore } from './prelude.ts';
import { coreHooks, show, showDifference, sortOf } from './show.ts';
import { leanAccepts } from './lean-batch.ts';
import { Prop, Type, Type1, app, arm, constant, lam, match, occurs, pi, replaceSelf, self, substitute, variable } from './terms.ts';
import { alphaEqual } from './unify.ts';
import type { App, Const, Lam, Match, Term, Var } from './terms.ts';
import type { InductiveEntry } from './checker.ts';
import type { ShowHooks } from './show.ts';

type Binding = [Var, Term];
type Step = (m: Var, n: Var, k: Var) => Term;
const C = (name: string, ...args: Term[]) => app(constant(name), ...args);
const nat = C('Nat');
const zero = C('Nat.zero');
const succ = (n: Term) => C('Nat.succ', n);
const eq = (A: Term, a: Term, b: Term) => C('Eq', A, a, b);
const refl = (A: Term, a: Term) => C('Eq.refl', A, a);
const and = (p: Term, q: Term) => C('And', p, q);
const arrow = (a: Term, b: Term) => pi(variable(), a, b);
const definition = (name: string, params: Binding[], result: Term, body: Term) => ({
  name,
  type: params.reduceRight((output, [v, type]) => pi(v, type, output), result),
  body: params.reduceRight((output, [v, type]) => lam(v, type, output), body),
});

function reflexive() {
  const A = variable('A'), a = variable('a');
  return definition('reflexive', [[A, Type], [a, A]], eq(A, a, a), refl(A, a));
}

function symmetric() {
  const a = variable('a'), b = variable('b'), h = variable('h');
  const k = variable('k'), e = variable('e');
  const motive = lam(k, nat, lam(e, eq(nat, a, k), eq(nat, k, a)));
  return definition('symmetric', [[a, nat], [b, nat], [h, eq(nat, a, b)]], eq(nat, b, a),
    match(h, [b], motive, [arm('Eq.refl', [], refl(nat, a))]));
}

function unpack() {
  const P = variable('P'), Q = variable('Q'), h = variable('hex'), use = variable('use');
  const n = variable('n'), hn = variable('hn');
  return definition('unpack', [[P, arrow(nat, Prop)], [Q, Prop], [h, C('Exists', nat, P)],
    [use, pi(n, nat, arrow(app(P, n), Q))]], Q,
    C('Exists.elim', nat, P, Q, h, lam(n, nat, lam(hn, app(P, n), app(use, n, hn)))));
}

function swapAnd() {
  const p = variable('p'), q = variable('q'), h = variable('h');
  return definition('swapAnd', [[p, Prop], [q, Prop], [h, and(p, q)]], and(q, p),
    C('And.intro', q, p, C('And.right', p, q, h), C('And.left', p, q, h)));
}

function add(step: Step = (m, _n, k) => succ(self(m, k)), motive = lam(variable(), nat, nat)) {
  const m = variable('m'), n = variable('n'), k = variable('k');
  return definition('add', [[m, nat], [n, nat]], nat, match(n, [], motive, [
    arm('Nat.zero', [], m),
    arm('Nat.succ', [k], step(m, n, k)),
  ]));
}

function addZero(base = refl(nat, zero)) {
  const n = variable('n'), j = variable('j'), k = variable('k'), x = variable('x');
  const goal = (t: Term) => eq(nat, C('add', zero, t), t);
  return definition('addZero', [[n, nat]], goal(n), match(n, [], lam(j, nat, goal(j)), [
    arm('Nat.zero', [], base),
    arm('Nat.succ', [k], C('congrArg', nat, nat, C('add', zero, k), k, lam(x, nat, succ(x)), self(k))),
  ]));
}

nightlyTest('alpha equality compares independent Match terms with arm-local renaming', () => {
  const build = (hint: string, step: (n: Var, k: Var) => Term) => {
    const n = variable(hint), k = variable(hint);
    return lam(n, nat, match(n, [], lam(variable(), nat, nat), [
      arm('Nat.zero', [], zero), arm('Nat.succ', [k], step(n, k)),
    ]));
  };
  const a = build('x', (_, k) => k), b = build('y', (_, k) => k), c = build('x', (n) => n);
  assert.ok(alphaEqual(a, b));
  assert.ok(!alphaEqual(a, c));
  const matchBody = b.body as Match;
  assert.ok(!alphaEqual(a, { ...b, body: { ...matchBody, indices: [zero] } }));
  assert.ok(!alphaEqual(a, { ...b, body: { ...matchBody, motive: lam(variable(), nat, Prop) } }));
  assert.ok(!alphaEqual(a, { ...b, body: { ...matchBody, arms: [...matchBody.arms].reverse() } }));

  const core = leanCore();
  const source = ([['stepA', a], ['stepB', b], ['stepC', c]] as const).map(([name, body]) => {
    core.addDefinition({ name, type: arrow(nat, nat), body });
    return printDefinition(core, name);
  });
  leanAccepts(`${source.join('\n')}
example : stepA = stepB := rfl
example : True := by
  fail_if_success
    have : stepA = stepC := rfl
  trivial`);
});

test('alpha equality does not confuse sharing, free variables or placeholders with binders', () => {
  const x = variable('x'), y = variable('x'), free = variable('x');
  const body = succ(x);
  assert.ok(!alphaEqual(lam(x, nat, body), lam(y, nat, body)));
  assert.ok(!alphaEqual(lam(y, nat, body), lam(x, nat, body)));
  assert.ok(alphaEqual(lam(x, nat, free), lam(y, nat, free)));
  assert.ok(!alphaEqual(lam(x, nat, x), lam(y, nat, free)));
  const scope = new Map([[x, y]]);
  assert.ok(alphaEqual(x, y, scope));
  assert.ok(!alphaEqual(x, x, scope));
  assert.ok(!alphaEqual(y, y, scope));

  const hole = { tag: 'hole' } as const, otherHole = { tag: 'hole' } as const;
  assert.ok(alphaEqual(lam(x, nat, self(x, hole)), lam(y, nat, self(y, hole))));
  assert.ok(!alphaEqual(lam(x, nat, self(x, hole)), lam(y, nat, self(y, otherHole))));
  assert.ok(!alphaEqual(variable('?'), variable('?')));
  const sorry = { tag: 'sorry', type: app(x, zero) } as const;
  assert.ok(!alphaEqual(sorry, { ...sorry }));
  assert.ok(!alphaEqual(lam(x, nat, sorry), lam(y, nat, sorry)));
});

test('substitution and Self replacement preserve Match arm binder identity', () => {
  const bound = variable('x'), field = variable('x'), free = variable('x');
  const term = lam(bound, nat, match(bound, [bound], nat, [arm('Nat.succ', [field], self(bound, field, free))]));
  // Inserting the original field from another invocation must not capture it.
  const subst = substitute(term, new Map([[free, field]]));
  const rewritten = replaceSelf(subst, (args) => C('recursiveCall', ...args)) as Lam;
  const matchBody = rewritten.body as Match;
  const [branch] = matchBody.arms;
  const call = branch.body as App;
  assert.notStrictEqual(rewritten.v, bound);
  assert.notStrictEqual(branch.fields[0], field);
  assert.strictEqual(matchBody.scrutinee, rewritten.v);
  assert.strictEqual(matchBody.indices[0], rewritten.v);
  assert.equal((call.fn as Const).name, 'recursiveCall');
  assert.strictEqual(call.args[0], rewritten.v);
  assert.strictEqual(call.args[1], branch.fields[0]);
  assert.strictEqual(call.args[2], field);
  assert.ok(occurs(field, rewritten));
  assert.ok(!occurs(free, rewritten));
});

nightlyTest('A–F type-check and compile together in Lean 4.33', () => {
  const core = leanCore();
  const examples = [reflexive(), symmetric(), unpack(), swapAnd(), add(), addZero()];
  const source = examples.map((example) => {
    core.addDefinition(example);
    return printDefinition(core, example.name);
  });
  assert.match(source[4], /^def add /);
  assert.match(source[5], /^theorem addZero /);
  leanAccepts(source.join('\n'));
});

nightlyTest('prints the logic constants Lean declares with implicit arguments', () => {
  const core = leanCore();
  const p = variable('p'), q = variable('q'), h = variable('h'), hp = variable('hp'), hn = variable('hn');
  const a = variable('a'), b = variable('b'), e = variable('e');
  const or = C('Or', p, q), back = C('Or', q, p);
  const x = variable('x'), y = variable('y');
  const mixed = C('Iff', arrow(and(or, C('Not', p)), q), and(
    pi(x, nat, eq(nat, x, x)), C('Exists', nat, lam(y, nat, eq(nat, y, y)))));
  const examples = [
    definition('orSwap', [[p, Prop], [q, Prop], [h, or]], back, C('Or.elim', p, q, back, h,
      lam(hp, p, C('Or.inr', q, p, hp)), lam(hp, q, C('Or.inl', q, p, hp)))),
    definition('iffSelf', [[p, Prop], [q, C('Iff', p, p)], [hp, p]], p, C('Iff.mpr', p, p, q, C('Iff.mp', p, p, q, hp))),
    definition('iffRefl', [[p, Prop]], C('Iff', p, p), C('Iff.intro', p, p, lam(h, p, h), lam(h, p, h))),
    definition('notNot', [[p, Prop], [hp, p]], C('Not', C('Not', p)), lam(hn, C('Not', p), app(hn, hp))),
    definition('mixed', [[p, Prop], [q, Prop], [h, mixed]], mixed, h),
    definition('loop', [[a, nat], [b, nat], [e, eq(nat, a, b)]], eq(nat, a, a),
      C('Eq.trans', nat, a, b, a, e, C('Eq.symm', nat, a, b, e))),
  ];
  const source = examples.map((d) => {
    core.addDefinition(d);
    return printDefinition(core, d.name);
  }).join('\n');
  leanAccepts(`${source}
example (p q : Prop)
    (h : Iff (And (Or p q) (Not p) → q) (And (∀ x : Nat, x = x) (Exists (fun y : Nat => y = y)))) :
    Iff (And (Or p q) (Not p) → q) (And (∀ x : Nat, x = x) (Exists (fun y : Nat => y = y))) :=
  mixed p q h
`);
});

test('rejects a motive for the wrong scrutinee type', () => {
  assert.throws(() => leanCore().addDefinition(add(undefined, lam(variable(), Prop, nat))),
    { name: CheckError.name, message: /Motive scrutinee: type mismatch/ });
});

test('rejects Self on the original parameter or an expression instead of a field', () => {
  const steps: Step[] = [(m, n) => self(m, n), (m, _n, k) => self(m, succ(k)), (m, _n, k) => self(k, m)];
  for (const step of steps) {
    assert.throws(() => leanCore().addDefinition(add(step)),
      { name: CheckError.name, message: /Self needs a smaller constructor field/ });
  }
});

test('unfolds several recursive steps with an open non-decreasing argument', () => {
  const core = leanCore();
  core.addDefinition(add());
  const x = variable('x');
  const twice = (t: Term) => succ(succ(t));
  core.check(lam(x, nat, refl(nat, twice(x))), pi(x, nat, eq(nat, C('add', x, twice(zero)), twice(x))));
});

test('checks Prop elimination restrictions independently of arm bodies', () => {
  const core = leanCore();
  const truth = C('True');
  const disjunction = C('Or', truth, truth);
  const h = variable('h');
  const arms = ['Or.inl', 'Or.inr'].map((ctor) => arm(ctor, [variable()], zero));
  assert.throws(() => core.infer(lam(h, disjunction, match(h, [], lam(variable(), disjunction, nat), arms))),
    { name: CheckError.name, message: /Or can only eliminate into Prop/ });
});

test('rejects a proof of the wrong equation after reduction', () => {
  const core = leanCore();
  core.addDefinition(add());
  assert.throws(() => core.addDefinition(addZero(refl(nat, succ(zero)))),
    { name: CheckError.name, message: /Arm Nat.zero: type mismatch/ });
});

nightlyTest('prints higher sorts, non-literal motives, and empty matches', () => {
  const core = leanCore();
  const h = variable('h'), f = variable('motive'), t = variable('ignore');
  core.addDefinition({ name: 'sortAlias', type: Type1, body: Type });
  const falsehood = C('False');
  core.addDefinition({ name: 'absurdNat', type: arrow(falsehood, nat), body: lam(h, falsehood,
    app(lam(f, arrow(falsehood, Type), match(h, [], f, [])), lam(t, falsehood, nat))) });
  leanAccepts(['sortAlias', 'absurdNat'].map((n) => printDefinition(core, n)).join('\n'));
});

nightlyTest('keeps Greek binder names, which Lean accepts, and replaces λ', () => {
  const core = leanCore();
  const a = variable('α'), l = variable('λ'), x = variable('x');
  core.addDefinition(definition('greek', [[a, Type], [l, Type]], arrow(a, a), lam(x, a, x)));
  const source = printDefinition(core, 'greek');
  assert.match(source, /\(α : Type\)/);
  assert.doesNotMatch(source, /\(λ/);
  leanAccepts(source);
});

nightlyTest('groups a negated quantifier before a following operator and groups negated infix operands', () => {
  const core = leanCore();
  const P = variable('P'), q = variable('q'), x = variable('x');
  const exists = C('Exists', nat, lam(x, nat, app(P, x)));
  const not = (p: Term) => C('Not', p);
  const defs = [
    definition('groupedQuantifier', [[P, arrow(nat, Prop)], [q, Prop]], Prop, and(not(not(exists)), q)),
    definition('groupedInfix', [[P, arrow(nat, Prop)], [q, Prop]], Prop, not(and(exists, q))),
  ];
  const source = defs.map((d) => {
    core.addDefinition(d);
    return printDefinition(core, d.name);
  }).join('\n');
  assert.match(source, /\(¬¬∃ x, P x\) ∧ q/);
  assert.match(source, /¬\(\(∃ x, P x\) ∧ q\)/);
  leanAccepts(`${source}
example (P : Nat → Prop) (q : Prop) : groupedQuantifier P q = ((¬¬(∃ x, P x)) ∧ q) := rfl
example (P : Nat → Prop) (q : Prop) : groupedInfix P q = ¬((∃ x, P x) ∧ q) := rfl`);
});

nightlyTest('prints necessary implicit arguments and preserves a match motive that captures the scrutinee', () => {
  const core = leanCore();
  const n = variable('Nat'), j = variable('match'), k = variable('Nat');
  const goal = eq(nat, n, n);
  const f = variable('f'), fn = app(f, n), same = eq(nat, fn, fn);
  const examples = [
    definition('NatAlias', [], Type, nat),
    definition('aliasZero', [], C('NatAlias'), zero),
    definition('natEq', [], arrow(nat, arrow(nat, Prop)), C('Eq', nat)),
    definition('fixedMotive', [[n, C('NatAlias')]], goal, match(n, [], lam(j, nat, goal), [
      arm('Nat.zero', [], refl(nat, n)),
      arm('Nat.succ', [k], refl(nat, n)),
    ])),
    definition('fixedExpressionMotive', [[f, arrow(nat, nat)], [n, nat]], same, match(fn, [], lam(j, nat, same), [
      arm('Nat.zero', [], refl(nat, fn)),
      arm('Nat.succ', [k], refl(nat, fn)),
    ])),
  ];
  leanAccepts(examples.map((d) => {
    core.addDefinition(d);
    return printDefinition(core, d.name);
  }).join('\n'));
});

nightlyTest('prints a matched variable as its constructor so Lean sees the recursion and refined hypotheses', () => {
  const core = leanCore();
  const n = variable('n'), m = variable('m'), k = variable('k'), a = variable('a'), b = variable('b');
  const toNat = lam(variable(), nat, nat);
  // Self takes the outer field m after an inner match has split m.
  core.addDefinition(definition('fib2', [[n, nat]], nat, match(n, [], toNat, [
    arm('Nat.zero', [], zero),
    arm('Nat.succ', [m], match(m, [], toNat, [
      arm('Nat.zero', [], succ(zero)),
      arm('Nat.succ', [k], app(lam(a, nat, lam(b, nat, succ(a))), self(k), self(m))),
    ])),
  ])));
  // Lean refines h : P x to P (Nat.succ j) in the arm, so x must print as Nat.succ j.
  const P = variable('P'), Q = variable('Q'), f = variable('f'), x = variable('x'), h = variable('h');
  const y = variable('y'), j = variable('j');
  core.addDefinition(definition('useAt', [[P, arrow(nat, Prop)], [Q, Prop], [f, pi(y, nat, arrow(app(P, y), Q))],
    [x, nat], [h, app(P, x)]], Q, match(x, [], lam(variable(), nat, Q), [
    arm('Nat.zero', [], app(f, x, h)),
    arm('Nat.succ', [j], app(f, x, h)),
  ])));
  const source = ['fib2', 'useAt'].map((d) => printDefinition(core, d)).join('\n');
  assert.match(source, /fib2 \(Nat\.succ k\)/);
  leanAccepts(source);
});

nightlyTest('keeps structural reduction when Lean has too many recursion candidates to infer it', () => {
  const core = leanCore();
  const n = variable('n'), k = variable('k');
  const others = Array.from({ length: 10 }, (_, i) => variable(`n${i}`));
  core.addDefinition(definition('wide', [n, ...others].map((v) => [v, nat]), nat,
    match(n, [], lam(variable(), nat, nat), [
      arm('Nat.zero', [], zero),
      arm('Nat.succ', [k], self(k, ...others.map(() => zero))),
    ])));
  const zeros = ' Nat.zero'.repeat(others.length);
  leanAccepts(`${printDefinition(core, 'wide')}
example (n : Nat) : wide (Nat.succ n)${zeros} = wide n${zeros} := rfl
`);
});

nightlyTest('identifies a function with its eta expansion and any two proofs of one proposition', () => {
  const core = leanCore();
  const f = variable('f'), x = variable('x'), fn = arrow(nat, nat);
  const p = variable('p'), g = variable('g'), h1 = variable('h1'), h2 = variable('h2'), q = variable('q');
  const a = variable('a'), b = variable('b');
  const examples = [
    definition('etaRight', [[f, fn]], eq(fn, f, lam(x, nat, app(f, x))), refl(fn, f)),
    definition('etaLeft', [[f, fn]], eq(fn, lam(x, nat, app(f, x)), f), refl(fn, f)),
    definition('proofIrrelevant', [[p, Prop], [g, arrow(p, nat)], [h1, p], [h2, p]],
      eq(nat, app(g, h1), app(g, h2)), refl(nat, app(g, h1))),
    // A binder's proofs are irrelevant too, under the lambda that binds them.
    definition('irrelevantUnderBinder', [[p, Prop], [g, arrow(arrow(p, p), nat)], [h1, p]],
      eq(nat, app(g, lam(q, p, q)), app(g, lam(q, p, h1))), refl(nat, app(g, lam(q, p, q)))),
  ];
  leanAccepts(examples.map((d) => {
    core.addDefinition(d);
    return printDefinition(core, d.name);
  }).join('\n'));
  assert.throws(() => core.addDefinition(definition('dataRelevant', [[a, nat], [b, nat]], eq(nat, a, b), refl(nat, a))),
    { name: CheckError.name, message: /type mismatch/ });
  assert.throws(() => core.addDefinition(definition('wrongProposition', [[p, Prop], [q, Prop], [g, arrow(p, nat)],
    [h1, p], [h2, q]], eq(nat, app(g, h1), app(g, h2)), refl(nat, app(g, h1)))),
  { name: CheckError.name, message: /type mismatch/ });
});

test('unification solves holes first-order, by patterns, and through delayed substitution', async () => {
  const { OK, STUCK, FAIL, Unifier } = await import('./unify.ts');
  const core = leanCore();
  const n = variable('n'), k = variable('k');
  const types = new Map([[n, nat], [k, nat]]);
  const U = new Unifier(core, (v) => types.get(v));
  const [A, a, b] = [U.hole(), U.hole(), U.hole()];
  assert.equal(U.unify(eq(A, a, b), eq(nat, succ(n), n)), OK);
  assert.deepEqual([A, a, b].map((h) => U.zonk(h)), [nat, succ(n), n]);
  assert.equal(U.unify(succ(n), zero), FAIL);
  // A hole applied to a local variable is solved by abstracting it.
  const P = U.hole();
  assert.equal(U.unify(app(P, n), eq(nat, n, zero)), OK);
  assert.ok(core.convertible(U.zonk(app(P, k)), eq(nat, k, zero)));
  // Substituting for n in a type whose hole may later mention n is delayed.
  const later = U.hole();
  const opened = U.substitute(eq(nat, later, n), new Map([[n, k]]));
  assert.equal(U.unify(opened, eq(nat, k, k)), STUCK);
  assert.equal(U.unify(later, succ(n)), OK);
  assert.ok(core.convertible(U.zonk(opened), eq(nat, succ(k), k)));
  // Two proofs of one open proposition agree once their variables have types.
  const Q = variable('Q'), h1 = variable('h1'), h2 = variable('h2');
  ([[Q, Prop], [h1, Q], [h2, Q]] as const).forEach(([v, t]) => types.set(v, t));
  assert.equal(U.unify(h1, h2), OK);
});

test('unification does not share unresolved bodies across different binders', async () => {
  const { OK, STUCK, Unifier } = await import('./unify.ts');
  const x = variable('x'), y = variable('x');
  const U = new Unifier(leanCore());
  const left = U.hole(), right = U.hole();
  const a = pi(x, nat, eq(nat, left, zero)), b = pi(y, nat, eq(nat, right, zero));
  assert.equal(U.unify(a, b), STUCK);
  assert.equal(U.zonk(left), left);
  assert.equal(U.zonk(right), right);
  assert.equal(U.unify(right, y), OK);
  assert.equal(U.unify(a, b), OK);
  assert.equal(U.zonk(left), x);
  assert.equal(U.zonk(right), y);
});

test('a sort hole takes only a sort, and passes that on to a hole it is solved to', async () => {
  const { FAIL, OK, Unifier } = await import('./unify.ts');
  const P = variable('P');
  const U = new Unifier(leanCore(), (v) => (v === P ? Prop : undefined));
  const s = U.sortHole();
  assert.ok(U.isSortHole(s));
  assert.equal(U.unify(s, P), FAIL);
  assert.equal(U.unify(s, pi(variable('unused'), nat, Prop)), FAIL);
  assert.equal(U.unify(s, pi(variable('unused'), nat, U.hole())), FAIL);
  const h = U.hole();
  assert.equal(U.unify(s, h), OK);
  assert.ok(U.isSortHole(h));
  assert.equal(U.unify(h, nat), FAIL);
  assert.equal(U.unify(h, Type), OK);
  assert.equal(U.zonk(s), Type);
  assert.ok(!U.isSortHole(h));
});

test('a match motive is solved before its discriminants when they cannot occur in the type', async () => {
  const { OK, STUCK, Unifier } = await import('./unify.ts');
  const core = leanCore();
  const P = variable('P'), Q = variable('Q'), x = variable('x');
  const types = new Map([[P, Prop], [Q, Prop]]);
  const U = new Unifier(core, (v) => types.get(v));
  const or = (a: Term) => C('Or', a, C('Not', a));
  const motive = (p: Term) => U.motiveHole([{ v: x, type: or(p) }], [C('Classical.em', p)]);
  // Q never mentions Classical.em, so `Classical.em ?p` cannot occur in it.
  const p = U.hole(), m = motive(p);
  assert.equal(U.unify(app(m, C('Classical.em', p)), Q), OK);
  assert.ok(core.convertible(U.zonk(app(m, C('Or.inl', P, C('Not', P), variable('h')))), Q));
  // `Classical.em ?p` may become `Classical.em P`, which this type mentions.
  const stuck = U.hole(), m2 = motive(stuck);
  const dependent = C('Eq', or(P), C('Classical.em', P), C('Classical.em', P));
  assert.equal(U.unify(app(m2, C('Classical.em', stuck)), dependent), STUCK);
  assert.equal(U.zonk(m2), m2);
});

nightlyTest('escapes binder names Lean parses as keywords', () => {
  const core = leanCore();
  const names = ['at', 'sorry', 'where', 'calc', 'deriving'];
  const params = names.map((n): Binding => [variable(n), nat]);
  core.addDefinition(definition('keywords', params, nat, app(lam(variable('x'), nat, params[0][0]), params[4][0])));
  leanAccepts(printDefinition(core, 'keywords'));
});

nightlyTest('gives an equation between implicit-only terms its type', () => {
  const core = leanCore();
  const list = C('List', nat), nil = C('List.nil', nat);
  core.addDefinition(definition('nilEq', [], eq(list, nil, nil), refl(list, nil)));
  leanAccepts(printDefinition(core, 'nilEq'));
});

test('rejects Self on a field of a second match on an already matched parameter', () => {
  // Lean sees the inner match split `Nat.succ k`, whose fields are not smaller.
  const n = variable('n'), k = variable('k'), k2 = variable('k2');
  const toNat = lam(variable(), nat, nat);
  assert.throws(() => leanCore().addDefinition(definition('again', [[n, nat]], nat, match(n, [], toNat, [
    arm('Nat.zero', [], zero),
    arm('Nat.succ', [k], match(n, [], toNat, [arm('Nat.zero', [], zero), arm('Nat.succ', [k2], self(k2))])),
  ]))), { name: CheckError.name, message: /Self needs a smaller constructor field/ });
});

nightlyTest('names binders Lean would warn about: used only where printing drops them, or named like constructors', () => {
  const core = leanCore();
  const h = variable('h'), y = variable('y'), A = variable('A'), z = variable('zero'), w = variable('w');
  const falsehood = C('False'), truth = C('True'), or = C('Or', truth, truth);
  const o = variable('o');
  // y occurs only in the dropped motive of `nomatch h`; A only in List.nil's dropped argument.
  const examples = [
    definition('dropped', [[h, falsehood], [o, or]], truth, match(o, [], lam(w, or, truth), ['Or.inl', 'Or.inr'].map((c) =>
      arm(c, [y], match(h, [], lam(variable(), falsehood, app(lam(variable(), or, truth), C(c, truth, truth, y))), []))))),
    definition('implicitOnly', [], pi(A, Type, C('List', A)), lam(A, Type, C('List.nil', A))),
    definition('ctorName', [], arrow(nat, nat), lam(z, nat, z)),
  ];
  leanAccepts(examples.map((d) => {
    core.addDefinition(d);
    return printDefinition(core, d.name);
  }).join('\n'));
});

nightlyTest('annotates the motive when an index variable also occurs in the parameters', () => {
  // Lean would abstract i from `i = i` as a whole, not only from the index.
  const core = leanCore();
  const i = variable('i'), h = variable('h'), k = variable('k'), e = variable('e');
  core.addDefinition(definition('indexInParameter', [[i, nat], [h, eq(nat, i, i)]], eq(nat, i, i),
    match(h, [i], lam(k, nat, lam(e, eq(nat, i, k), eq(nat, k, k))), [arm('Eq.refl', [], refl(nat, i))])));
  leanAccepts(printDefinition(core, 'indexInParameter'));
});

nightlyTest('avoids the Lean kernel error for an explicit motive on a variable with recursion in its arms', () => {
  const core = leanCore();
  const P = variable('P'), w = variable('w'), m = variable('m'), h = variable('h'), y = variable('y'), k = variable('k');
  const r = variable('r'), goal = app(P, m), toGoal = lam(variable(), nat, goal);
  const inner = match(w, [], toGoal, [arm('Nat.zero', [], h), arm('Nat.succ', [y], self(y, m, P, h))]);
  core.addDefinition(definition('offChain', [[w, nat], [m, nat], [P, arrow(nat, Prop)], [h, goal]], goal,
    app(lam(r, goal, r), match(m, [], toGoal, [arm('Nat.zero', [], h), arm('Nat.succ', [k], inner)]))));
  // The same motive on the decreasing argument itself must stay visible to Lean.
  const n = variable('n'), e = variable('e'), j = variable('j'), u = variable('u'), same = eq(nat, n, n);
  core.addDefinition(definition('onChain', [[n, nat], [e, same]], same, match(n, [], lam(variable(), nat, same), [
    arm('Nat.zero', [], e),
    arm('Nat.succ', [j], app(lam(u, eq(nat, j, j), e), self(j, refl(nat, j)))),
  ])));
  leanAccepts(['offChain', 'onChain'].map((d) => printDefinition(core, d)).join('\n'));
});

nightlyTest('keeps a later match unrefined when a hypothesis an earlier match refined depends on it', () => {
  // Lean refines h : P m to P (Nat.succ y), so the match on y must not refine y in its arms.
  const core = leanCore();
  const P = variable('P'), m = variable('m'), h = variable('h'), y = variable('y'), j = variable('j'), r = variable('r');
  const goal = C('Exists', nat, P), toGoal = lam(variable(), nat, goal), intro = C('Exists.intro', nat, P, m, h);
  core.addDefinition(definition('refinedHypothesis', [[P, arrow(nat, Prop)], [m, nat], [h, app(P, m)]], goal,
    match(m, [], toGoal, [
      arm('Nat.zero', [], intro),
      arm('Nat.succ', [y], app(lam(r, goal, r), match(y, [], toGoal, [arm('Nat.zero', [], intro), arm('Nat.succ', [j], intro)]))),
    ])));
  leanAccepts(printDefinition(core, 'refinedHypothesis'));
});

nightlyTest('prints programs on Unit, Bool, Prod, Sum and Option, and classical proofs, as Lean accepts', () => {
  const core = leanCore();
  const A = variable('α'), B = variable('β'), x = variable('x'), o = variable('o'), d = variable('d');
  const u = variable('u'), b = variable('b'), p = variable('p'), h = variable('h'), hp = variable('hp'), hn = variable('hn');
  const [f, s, v, w] = ['fst', 'snd', 'a', 'b'].map((n) => variable(n));
  const prod = C('Prod', A, B), sum = C('Sum', A, B), bool = C('Bool');
  const constantly = (domain: Term, result: Term) => lam(variable(), domain, result);
  const examples = [
    definition('unitId', [[u, C('Unit')]], C('Unit'), match(u, [], constantly(C('Unit'), C('Unit')), [
      arm('Unit.unit', [], C('Unit.unit')),
    ])),
    definition('negate', [[b, bool]], bool, match(b, [], constantly(bool, bool), [
      arm('Bool.false', [], C('Bool.true')), arm('Bool.true', [], C('Bool.false')),
    ])),
    definition('swap', [[A, Type], [B, Type], [x, prod]], C('Prod', B, A), match(x, [], constantly(prod, C('Prod', B, A)), [
      arm('Prod.mk', [f, s], C('Prod.mk', B, A, s, f)),
    ])),
    definition('swap2', [[A, Type], [B, Type], [x, prod]], C('Prod', B, A),
      C('Prod.mk', B, A, C('Prod.snd', A, B, x), C('Prod.fst', A, B, x))),
    definition('mirror', [[A, Type], [B, Type], [x, sum]], C('Sum', B, A), match(x, [], constantly(sum, C('Sum', B, A)), [
      arm('Sum.inl', [v], C('Sum.inr', B, A, v)), arm('Sum.inr', [w], C('Sum.inl', B, A, w)),
    ])),
    definition('getD', [[A, Type], [o, C('Option', A)], [d, A]], A, match(o, [], constantly(C('Option', A), A), [
      arm('Option.none', [], d), arm('Option.some', [v], v),
    ])),
    definition('noneEq', [], eq(C('Option', nat), C('Option.none', nat), C('Option.none', nat)),
      refl(C('Option', nat), C('Option.none', nat))),
    definition('dne', [[p, Prop], [h, C('Not', C('Not', p))]], p, C('Or.elim', p, C('Not', p), p, C('Classical.em', p),
      lam(hp, p, hp), lam(hn, C('Not', p), match(app(h, hn), [], constantly(C('False'), p), [])))),
  ];
  const source = examples.map((e) => {
    core.addDefinition(e);
    return printDefinition(core, e.name);
  }).join('\n');
  assert.match(source, /: β × α :=/);
  assert.match(source, /: β ⊕ α :=/);
  leanAccepts(source);
});

nightlyTest('declares new inductives, with Lean\'s elimination rule and strict positivity, and prints them as Lean accepts', () => {
  const core = leanCore();
  const declare = (name: string, type: Term, parameters: number, ctors: Record<string, Term>) => core.addInductive({ name, type, parameters, declared: true,
    constructors: Object.entries(ctors).map(([ctor, signature]) => ({ name: `${name}.${ctor}`, type: signature })) });
  const all = (hint: string, domain: Term, body: (v: Var) => Term) => {
    const v = variable(hint);
    return pi(v, domain, body(v));
  };
  // Le n m: n is a parameter, m an index.
  const le = (n: Term, m: Term) => C('Le', n, m);
  declare('Le', all('n', nat, () => arrow(nat, Prop)), 1, {
    refl: all('n', nat, (n) => le(n, n)),
    step: all('n', nat, (n) => all('m', nat, (m) => all('h', le(n, m), () => le(n, succ(m))))),
  });
  const tree = (A: Term) => C('Tree', A);
  declare('Tree', all('α', Type, () => Type), 1, {
    leaf: all('α', Type, (A) => tree(A)),
    node: all('α', Type, (A) => all('left', tree(A), () => all('value', A, () => all('right', tree(A), () => tree(A))))),
  });
  declare('Wrap', all('p', Prop, () => Prop), 1, { mk: all('p', Prop, (p) => all('h', p, () => C('Wrap', p))) });
  assert.deepEqual(['Le', 'Tree', 'Wrap'].map((n) => (core.declaration(n) as InductiveEntry).elimination), ['prop', 'any', 'any']);

  assert.throws(() => declare('Bad', Type, 0, { mk: all('f', arrow(C('Bad'), nat), () => C('Bad')) }), /left of an arrow/);
  assert.throws(() => declare('Bad', all('α', Type, () => Type), 1, { mk: all('α', Type, () => C('Bad', nat)) }), /own parameters/);
  assert.throws(() => declare('Bad', Type, 0, { mk: all('t', Type, () => C('Bad')) }), /too large/);
  assert.throws(() => declare('Bad', Type, 0, { mk: all('xs', C('List', C('Bad')), () => C('Bad')) }), /only appear as a field/);
  assert.throws(() => core.declaration('Bad'), /Unknown constant/);

  // le_succ (n) : Le n (succ n) := Le.step n n (Le.refl n), and a leaf at Nat.
  const n = variable('n');
  core.addDefinition(definition('le_succ', [[n, nat]], le(n, succ(n)), C('Le.step', n, n, C('Le.refl', n))));
  core.addDefinition(definition('empty', [], eq(tree(nat), C('Tree.leaf', nat), C('Tree.leaf', nat)), refl(tree(nat), C('Tree.leaf', nat))));
  const source = [...['Le', 'Tree', 'Wrap'].map((name) => printInductive(core, name)),
    ...['le_succ', 'empty'].map((name) => printDefinition(core, name))].join('\n');
  assert.match(source, /\| node \(left : Tree α\) \(value : α\) \(right : Tree α\) : Tree α/);
  assert.match(source, /Tree\.leaf \(α := Nat\)/);
  leanAccepts(`namespace Declared\n\n${source}\nend Declared\n`, { warnings: true });
});

nightlyTest('declares structures with projections and structure eta, and prints them as Lean accepts', () => {
  const core = leanCore();
  const all = (hint: string, domain: Term, body: (v: Var) => Term) => {
    const v = variable(hint);
    return pi(v, domain, body(v));
  };
  // fields(params...) gives [[name, type(earlier fields...)], ...].
  type Field = [string, (...earlier: Term[]) => Term];
  const structure = (name: string, type: Term, parameters: number, fields: (...params: Term[]) => Field[]) => {
    const telescope = (params: Term[], rest: Field[], earlier: Term[] = []): Term => {
      if (!rest.length) return C(name, ...params);
      const [[field, domain], ...more] = rest;
      return all(field, domain(...earlier), (v) => telescope(params, more, [...earlier, v]));
    };
    const ctor = (params: Term[], n: number): Term => (n ? all(`α${n}`, Type, (A) => ctor([...params, A], n - 1)) :
      telescope(params, fields(...params)));
    core.addStructure({ name, type, parameters, constructor: { name: `${name}.mk`, type: ctor([], parameters) },
      fields: fields(...Array(parameters).fill(nat)).map(([field]) => field) });
  };
  const point = C('Point');
  structure('Point', Type, 0, () => [['x', () => nat], ['y', () => nat]]);
  structure('Pair', all('α', Type, () => all('β', Type, () => Type)), 2, (A, B) => [['fst', () => A], ['snd', () => B]]);
  structure('Pos', Type, 0, () => [['n', () => nat], ['ok', (n) => eq(nat, n, n)]]);
  structure('Machine', Type, 0, () => [['start', () => nat], ['step', () => arrow(nat, nat)]]);
  assert.throws(() => structure('Bad', Type, 0, () => [['next', () => C('List', C('Bad'))]]));
  assert.throws(() => structure('Bad', Type, 0, () => [['self', () => C('Bad')]]), /must not mention/);
  assert.throws(() => core.declaration('Bad'), /Unknown constant/);
  assert.throws(() => core.declaration('Bad.self'), /Unknown constant/);

  const p = variable('p'), q = variable('q'), A = variable('α'), B = variable('β'), v = variable('v'), m = variable('m');
  const swap = (t: Term) => C('swap', t);
  core.addDefinition(definition('swap', [[p, point]], point, C('Point.mk', C('Point.y', p), C('Point.x', p))));
  core.addDefinition(definition('swap_x', [[p, point]], eq(nat, C('Point.x', swap(p)), C('Point.y', p)), refl(nat, C('Point.y', p))));
  // Lean proves this by rfl through structure eta.
  core.addDefinition(definition('swap_swap', [[p, point]], eq(point, swap(swap(p)), p), refl(point, p)));
  core.addDefinition(definition('first', [[A, Type], [B, Type], [q, C('Pair', A, B)]], A, C('Pair.fst', A, B, q)));
  core.addDefinition(definition('pos_ok', [[v, C('Pos')]], eq(nat, C('Pos.n', v), C('Pos.n', v)), C('Pos.ok', v)));
  core.addDefinition(definition('run', [[m, C('Machine')]], nat, C('Machine.step', m, C('Machine.step', m, C('Machine.start', m)))));
  assert.throws(() => core.check(refl(point, p), eq(point, C('Point.mk', C('Point.x', p), zero), p)));

  const source = [...['Point', 'Pair', 'Pos', 'Machine'].map((name) => printInductive(core, name)),
    ...['swap', 'swap_x', 'swap_swap', 'first', 'pos_ok', 'run'].map((name) => printDefinition(core, name))].join('\n');
  assert.match(source, /structure Pair \(α : Type\) \(β : Type\) : Type where\n  fst : α\n  snd : β\n/);
  assert.match(source, /ok : n = n/);
  assert.match(source, /Point\.mk p\.y p\.x/);
  assert.match(source, /\(swap p\)\.x = p\.y/);
  assert.match(source, /m\.step \(m\.step m\.start\)/);
  assert.match(source, /:=\n  q\.fst/);
  leanAccepts(`namespace Structures\n\n${source}\nend Structures\n`, { warnings: true });
});

nightlyTest('numerals unfold to Nat.succ, and arithmetic prints as Lean notation that Lean accepts', () => {
  const core = leanCore();
  const n = variable('n'), m = variable('m');
  const add = (a: Term, b: Term) => C('Nat.add', a, b), mul = (a: Term, b: Term) => C('Nat.mul', a, b);
  const num = (k: number) => constant(String(k));
  assert.ok(core.convertible(num(3), succ(succ(succ(zero)))));
  assert.ok(!core.convertible(num(3), num(4)));
  assert.throws(() => core.declaration('03'), CheckError);
  const defs = [
    definition('twoPlusTwo', [], eq(nat, add(num(2), num(2)), num(4)), refl(nat, num(4))),
    definition('grouping', [], eq(nat, mul(num(2), add(num(1), num(2))), add(add(num(1), num(2)), num(3))), refl(nat, num(6))),
    definition('plusTwo', [[n, nat]], eq(nat, add(n, num(2)), succ(succ(n))), refl(nat, succ(succ(n)))),
    definition('twoLeFour', [], C('Nat.le', num(2), num(4)),
      C('Nat.le.step', num(2), num(3), C('Nat.le.step', num(2), num(2), C('Nat.le.refl', num(2))))),
    definition('lessThan', [[m, nat]], C('Nat.lt', m, add(m, num(1))), C('Nat.le.refl', succ(m))),
  ];
  for (const d of defs) core.addDefinition(d);
  const source = defs.map((d) => printDefinition(core, d.name));
  assert.match(source[1], /2 \* \(1 \+ 2\) = 1 \+ 2 \+ 3/);
  assert.match(source[3], /: 2 ≤ 4 :=/);
  leanAccepts(source.join('\n'));
});

nightlyTest('refines hypotheses in an arm by the constructor\'s indices, as Lean generalizes them', () => {
  const core = leanCore();
  const P = variable('P'), a = variable('a'), b = variable('b'), h = variable('h'), hb = variable('hb');
  const k = variable('k'), e = variable('e'), r = variable('r');
  const params: Binding[] = [[P, arrow(nat, Prop)], [a, nat], [b, nat], [h, eq(nat, a, b)], [hb, app(P, b)]];
  const motive = lam(k, nat, lam(e, eq(nat, a, k), app(P, a)));
  // The arm sees hb : P a; the core accepts b in the arm as a.
  core.addDefinition(definition('back', params, app(P, a), match(h, [b], motive, [arm('Eq.refl', [], hb)])));
  // Without an expected type Lean needs an explicit motive, which does not generalize hb.
  core.addDefinition(definition('backExplicit', params, app(P, a),
    app(lam(r, app(P, a), r), match(h, [b], motive, [arm('Eq.refl', [], hb)]))));
  const t = variable('t');
  core.addDefinition(definition('backValue', params, eq(nat, a, a),
    match(h, [b], lam(k, nat, lam(e, eq(nat, a, k), eq(nat, a, a))), [arm('Eq.refl', [], refl(nat, b))])));
  // An index variable n of Even n is m + 2 in the step arm.
  const even = (n: Term) => C('Ev', n);
  core.addInductive({ name: 'Ev', type: arrow(nat, Prop), parameters: 0, declared: true, constructors: [
    { name: 'Ev.zero', type: even(zero) },
    { name: 'Ev.step', type: pi(t, nat, arrow(even(t), even(succ(succ(t))))) },
  ] });
  const n = variable('n'), ev = variable('ev'), Q = variable('Q'), p = variable('p'), z = variable('z');
  const s = variable('s'), m = variable('m'), hm = variable('hm'), y = variable('y');
  core.addDefinition(definition('cases', [[n, nat], [ev, even(n)], [P, arrow(nat, Prop)], [Q, Prop], [p, app(P, n)],
    [z, arrow(app(P, zero), Q)], [s, pi(y, nat, arrow(app(P, succ(succ(y))), Q))]], Q,
  match(ev, [n], lam(k, nat, lam(e, even(k), Q)), [
    arm('Ev.zero', [], app(z, p)),
    arm('Ev.step', [m, hm], app(s, m, p)),
  ])));
  const source = [printInductive(core, 'Ev'), ...['back', 'backExplicit', 'backValue', 'cases'].map((d) => printDefinition(core, d))].join('\n');
  assert.doesNotMatch(source.split('backValue')[1].split('theorem')[0], /Eq.refl b/);
  leanAccepts(source);
});

nightlyTest('a match on a variable generalizes hypotheses that depend on it when the motive abstracts it', () => {
  const core = leanCore();
  const P = variable('P'), n = variable('n'), x = variable('x'), m = variable('m'), k = variable('k');
  core.addDefinition(definition('natHyp', [[P, arrow(nat, Prop)], [n, nat], [x, app(P, n)]], app(P, n),
    match(n, [], lam(m, nat, app(P, m)), [arm('Nat.zero', [], x), arm('Nat.succ', [k], x)])));
  leanAccepts(printDefinition(core, 'natHyp'));
  // A motive that keeps the scrutinee does not generalize the hypothesis.
  core.addDefinition(definition('natKeep', [[P, arrow(nat, Prop)], [n, nat], [x, app(P, n)]], app(P, n),
    match(n, [], lam(m, nat, app(P, n)), [arm('Nat.zero', [], x), arm('Nat.succ', [k], x)])));
  leanAccepts(printDefinition(core, 'natKeep'));
});

test('shows terms as the board writes them: quantifiers, dot projections, hidden implicits, 0', () => {
  const core = leanCore();
  const n = variable('n'), p = variable('p'), x = variable('x'), A = variable('A');
  const types = new Map([[p, pi(variable(), nat, Prop)]]);
  const env = {
    whnf: (t: Term) => { try { return core.whnf(t); } catch { return t; } },
    typeOf: (head: Term) => head.tag === 'var' ? types.get(head) : core.declaration((head as Const).name).type,
  };
  const hooks: ShowHooks = { ...coreHooks(core), sortOf: (t, scope) => sortOf(t, env, scope) };
  // A Prop Π is a ∀; its binder type is left out where `p n` supplies it.
  assert.equal(show(pi(n, nat, app(p, n)), hooks), '∀ n, p n');
  assert.equal(show(pi(n, nat, eq(nat, n, zero)), hooks), '∀ n : Nat, n = 0');
  // A data Π stays an arrow, and without a sort lookup every Π does.
  assert.equal(show(pi(A, Type, arrow(A, A)), hooks), '(A : Type) → A → A');
  assert.equal(show(pi(n, nat, app(p, n))), '(n : Nat) → p n');
  assert.equal(show(C('Exists', nat, lam(x, nat, app(p, x))), hooks), '∃ x, p x');
  assert.equal(show(C('Exists', nat, p), hooks), '∃ x, p x');
  assert.equal(show(arrow(app(p, zero), C('False')), hooks), '¬p 0');
  const nested = arrow(Prop, arrow(Prop, C('False')));
  assert.equal(show(nested, { ...hooks, spelledOut: true }), 'Prop → (Prop → False)');
  const pt = variable('pt');
  core.addStructure({ name: 'Pt', type: Type, parameters: 0, fields: ['x'],
    constructor: { name: 'Pt.mk', type: arrow(nat, C('Pt')) } });
  assert.equal(show(succ(C('Pt.x', pt)), hooks), 'Nat.succ pt.x');
  assert.equal(show(refl(nat, zero), hooks), 'Eq.refl 0');
  assert.equal(show(refl(nat, zero), { ...hooks, boardNames: true }), 'refl 0');
  assert.equal(show(app(C('succ_add'), n, zero), { boardNames: true }), '“∀\u00a0m\u00a0n,\u00a0m\u00a0+\u00a01\u00a0+\u00a0n\u00a0=\u00a0m\u00a0+\u00a0n\u00a0+\u00a01” n 0');
  assert.equal(show(refl(nat, zero)), 'Eq.refl Nat 0');
  // A definition's type inputs are left out where a later input tells them.
  const T = variable('T'), item = variable('item');
  core.addDefinition({ name: 'keep_it', type: pi(T, Type, pi(item, T, T)), body: lam(T, Type, lam(item, T, item)) });
  assert.equal(show(C('keep_it', nat, zero), hooks), 'keep_it 0');
  // Holes show as `?`, sort holes as `type`, and Self by the floor's name.
  const h = variable('?'), s = variable('?');
  const holes: ShowHooks = { isHole: (v) => v === h || v === s, isSortHole: (v) => v === s, selfName: 'double' };
  assert.equal(show(arrow(h, s), holes), '? → type');
  assert.equal(show(self(zero), holes), 'double 0');
  // Types that print alike show their implicit arguments.
  assert.deepEqual(showDifference(refl(nat, zero), refl(nat, succ(zero)), hooks), ['Eq.refl 0', 'Eq.refl (Nat.succ 0)']);
  assert.deepEqual(showDifference(C('Eq.refl', nat, x), C('Eq.refl', Type, x), hooks), ['Eq.refl Nat x', 'Eq.refl Type x']);
});
