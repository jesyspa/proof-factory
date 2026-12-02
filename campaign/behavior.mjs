// @ts-check
import { app, arm, constant, lam, match, variable } from '../core/terms.mjs';

/** @typedef {import('../core/term-types.mjs').Term} Term */
/** @typedef {import('../core/term-types.mjs').Var} Var */
/** @typedef {import('../core/checker.mjs').Core} Core */
/** @typedef {import('../core/checker.mjs').Definition} Definition */
/** @typedef {import('../core/checker.mjs').Scope} Scope */
/**
 * A closed example applies the player's definition and the reference to the
 * same arguments; an open equation states two sides about the player's alone.
 * @typedef {{ args: Term[], observe: (value: Term) => Term }
 *   | { scope: Scope, equation: (f: Term) => [Term, Term] }} Case
 */

/** @param {string} name @param {Term[]} args */
const call = (name, ...args) => app(constant(name), ...args);
/** @param {Term} type @param {(x: Var) => Term} body */
const fn = (type, body) => {
  const x = variable();
  return lam(x, type, body(x));
};
const nat = constant('Nat'), bool = constant('Bool');
/** @param {number} n */
const num = (n) => constant(String(n));
const [zero, one, two, three, four] = [0, 1, 2, 3, 4].map(num);
const [no, yes] = ['Bool.false', 'Bool.true'].map(constant);
/** @param {Term} x */
const succ = (x) => call('Nat.succ', x);
const inc = fn(nat, succ);
const twice = fn(nat, (x) => call('Nat.add', x, x));
/** @param {Term} a @param {Term} b @param {Term} x @param {Term} y */
const pair = (a, b, x, y) => call('Prod.mk', a, b, x, y);
/** @param {Term} a @param {Term} b */
const pairType = (a, b) => call('Prod', a, b);
/** @param {Term} a @param {Term} b @param {Term} x */
const left = (a, b, x) => call('Sum.inl', a, b, x);
/** @param {Term} a @param {Term} b @param {Term} x */
const right = (a, b, x) => call('Sum.inr', a, b, x);
/** @param {Term} a */
const nil = (a) => call('List.nil', a);
/** @param {Term} a @param {Term} h @param {Term} t */
const cons = (a, h, t) => call('List.cons', a, h, t);
/** @param {Term} a @param {Term[]} xs */
const list = (a, ...xs) => xs.reduceRight((t, h) => cons(a, h, t), nil(a));
/** @param {Term} a */
const none = (a) => call('Option.none', a);
/** @param {Term} a @param {Term} x */
const some = (a, x) => call('Option.some', a, x);
const wrap = fn(nat, (x) => some(nat, succ(x)));
/** @param {Term} result @param {Term} atZero @param {(k: Var) => Term} atSucc */
const onNat = (result, atZero, atSucc) => fn(nat, (x) => {
  const k = variable('k');
  return match(x, [], fn(nat, () => result), [
    arm('Nat.zero', [], atZero), arm('Nat.succ', [k], atSucc(k)),
  ]);
});
const tryPred = onNat(call('Option', nat), none(nat), (k) => some(nat, k));
const isZero = onNat(bool, yes, () => no);
const xs = list(nat, two, zero, one), ys = list(nat, one, three);
const flags = list(bool, no, yes, no, no);

/** @param {Term[][]} rows @param {(value: Term) => Term} observe @returns {Case[]} */
const examples = (rows, observe = (value) => value) => rows.map((args) => ({ args, observe }));
/** @param {Term[]} types @param {(f: Term, ...vars: Var[]) => [Term, Term]} equation @returns {Case} */
const open = (types, equation) => {
  /** @type {Map<Var, Term>} */
  const scope = new Map();
  const vars = types.map((type) => {
    const v = variable();
    scope.set(v, type);
    return v;
  });
  return { scope, equation: (f) => equation(f, ...vars) };
};

// Closed examples detect numerical errors. Open equations require the
// reduction direction used by later proofs, without prescribing the term.
const sums = examples([[zero, zero], [zero, three], [four, zero], [one, three], [two, two]]);
/** @param {boolean} onLeft */
const addition = (onLeft) => {
  /** @param {Term} f @param {Term} x @param {Term} y */
  const add = (f, x, y) => onLeft ? app(f, y, x) : app(f, x, y);
  return [...sums,
    open([nat], (f, x) => [add(f, x, zero), x]),
    open([nat, nat], (f, x, y) => [add(f, x, succ(y)), succ(add(f, x, y))]),
  ];
};
const doubling = examples([[zero], [one], [two], [four]]);
const length = examples([[nat, nil(nat)], [nat, list(nat, three)], [nat, xs], [bool, flags]]);
const listPairs = [[nat, nil(nat), ys], [nat, xs, nil(nat)], [nat, xs, ys], [bool, flags, list(bool, yes)]];
const append = [...examples(listPairs), open([call('List', nat)], (f, tail) => [app(f, nat, nil(nat), tail), tail])];
const listMap = examples([[nat, nat, inc, nil(nat)], [nat, nat, twice, xs], [nat, bool, isZero, xs]]);
const naturals = {
  two: examples([[]]),
  plusTwo: examples([[zero], [one], [four]]),
  pred: examples([[zero], [one], [two], [four]]),
  double: doubling,
  add: addition(false),
  mul: examples([[zero, three], [three, zero], [one, four], [two, three], [three, two]]),
  iterate: examples([[inc, zero, three], [inc, one, three], [twice, three, two]]),
};
const lists = {
  nums: examples([[]]), length, append, plus: addition(true), map: listMap,
  reverse: examples([[nat, nil(nat)], [nat, list(nat, three)], [nat, xs], [bool, flags]]),
};

const optionMaps = [
  [nat, nat, inc, none(nat)], [nat, nat, twice, some(nat, three)], [nat, bool, isZero, some(nat, zero)],
];
const sumsIn = [left(nat, bool, two), right(nat, bool, yes)];
const asNum = fn(bool, (b) => match(b, [], fn(bool, () => nat), [
  arm('Bool.false', [], zero), arm('Bool.true', [], four),
]));
const combine = fn(nat, (a) => fn(nat, (b) => call('Nat.add', app(twice, a), b)));
const combinePair = fn(pairType(nat, nat), (p) => app(combine,
  call('Prod.fst', nat, nat, p), call('Prod.snd', nat, nat, p)));

/** @param {Term} a */
const leaf = (a) => call('Tree.leaf', a);
/** @param {Term} a @param {Term} l @param {Term} x @param {Term} r */
const node = (a, l, x, r) => call('Tree.node', a, l, x, r);
/** @param {Term} a @param {Term} x */
const single = (a, x) => node(a, leaf(a), x, leaf(a));
const tree = node(nat, node(nat, leaf(nat), two, single(nat, zero)), three, single(nat, four));
/** @param {Term} x @param {Term} y */
const point = (x, y) => call('Point.mk', x, y);
const points = [[point(one, four)], [point(three, zero)]];
/** @param {Term} start @param {Term} step */
const counter = (start, step) => call('Counter.mk', start, step);
/** @param {Term} s @returns {(c: Term) => Term} */
const counterAt = (s) => (c) => pair(nat, nat, call('Counter.start', c), call('Counter.step', c, s));

const bindOptions = [
  [nat, nat, none(nat), wrap], [nat, nat, some(nat, two), wrap], [nat, nat, some(nat, zero), tryPred],
];
const chainOptions = [
  [none(nat), wrap, wrap], [some(nat, two), wrap, wrap],
  [some(nat, zero), tryPred, wrap], [some(nat, one), tryPred, tryPred],
  [some(nat, one), wrap, tryPred],
];
const expand = onNat(call('List', nat), nil(nat), (k) => list(nat, succ(k), k));
/** @param {Term} a @param {(s: Var) => Term} run */
const state = (a, run) => call('State.mk', a, fn(nat, run));
/** @param {Term} a @param {Term} s @returns {(st: Term) => Term} */
const runAt = (a, s) => (st) => call('State.run', a, st, s);
const stateFirst = state(nat, (s) => pair(nat, nat, app(twice, s), succ(s)));
const stateStep = fn(nat, (x) => state(nat, (s) => pair(nat, nat, call('Nat.add', x, s), app(twice, s))));

/** @type {Record<string, Record<string, Case[]>>} */
const suiteTable = {
  Naturals: naturals,
  Lists: lists,
  workshop_numbers: {
    ...naturals,
    pred_or: examples([[three, zero], [one, zero], [four, one], [one, four]]),
    replace_zero: examples([[three, zero], [one, zero], [four, one], [one, four]]),
    rebuild: [...examples([[zero], [one], [four]]),
      open([nat], (f, k) => [app(f, succ(k)), succ(app(f, k))])],
  },
  workshop_lists: { ...lists, revAcc: examples(listPairs) },
  Data: {
    negate: examples([[no], [yes]]),
    both: examples([[no, no], [no, yes], [yes, no], [yes, yes]]),
    swap: examples([[nat, bool, pair(nat, bool, two, yes)], [nat, nat, pair(nat, nat, zero, three)]]),
    curry: examples([[nat, nat, nat, combinePair, one, three], [nat, nat, nat, combinePair, four, zero]]),
    uncurry: examples([[nat, nat, nat, combine, pair(nat, nat, one, three)],
      [nat, nat, nat, combine, pair(nat, nat, four, zero)]]),
    mirror: examples(sumsIn.map((x) => [nat, bool, x])),
    sum_cases: examples(sumsIn.map((x) => [nat, bool, nat, inc, asNum, x])),
    with_default: examples([[nat, none(nat), three], [nat, some(nat, two), three], [bool, some(bool, no), yes]]),
    safe_pred: examples([[zero], [one], [four]]),
    option_map: examples(optionMaps),
    distribute: examples(sumsIn.map((x) => [nat, nat, bool, pair(nat, call('Sum', nat, bool), three, x)])),
  },
  Inductive: {
    next: examples(['red', 'amber', 'green'].map((color) => [constant(`Light.${color}`)])),
    single: examples([[nat, three], [bool, yes]]),
    mirror: examples([[nat, leaf(nat)], [nat, single(nat, two)], [nat, tree]]),
    tree_map: examples([[nat, nat, inc, leaf(nat)], [nat, nat, twice, tree], [nat, bool, isZero, tree]]),
    double: doubling,
  },
  Records: {
    origin: examples([[]]), swap: examples(points), step_right: examples(points),
    run_twice: examples([[counter(three, inc)], [counter(two, twice)]]),
    count_up: [...examples([[zero], [three]], counterAt(zero)), ...examples([[four]], counterAt(three))],
  },
  FunctorsAndMonads: {
    option_bind: examples(bindOptions),
    chain_option: examples(chainOptions.map((args) => [nat, nat, nat, ...args])),
    chain_again: examples([[none(nat), wrap], [some(nat, two), wrap],
      [some(nat, zero), tryPred], [some(nat, one), tryPred], [some(nat, three), tryPred]]),
    option_map: examples(optionMaps.map(([a, b, f, o]) => [a, b, o, f])),
    map_then_bind: examples([[nat, nat, nat, none(nat), inc, wrap], [nat, nat, nat, some(nat, three), twice, tryPred],
      [nat, nat, nat, some(nat, zero), twice, tryPred]]),
    append,
    list_bind: examples([[nat, nat, nil(nat), expand], [nat, nat, xs, expand], [nat, nat, ys, expand]]),
    all_pairs: examples([[nat, nat, nil(nat), ys], [nat, nat, xs, nil(nat)], [nat, nat, xs, ys], [nat, bool, xs, flags]]),
    tick: [zero, four].flatMap((s) => examples([[]], runAt(nat, s))),
    state_bind: [zero, three].flatMap((s) => examples([[nat, nat, stateFirst, stateStep]], runAt(nat, s))),
    count_twice: [zero, four].flatMap((s) => examples([[]], runAt(pairType(nat, nat), s))),
  },
  ContainerZones: {
    crate_map: examples([[nat, nat, inc, call('Crate.mk', nat, three)]]),
    option_map: examples(optionMaps.map(([a, b, f, o]) => [a, b, o, f])),
    option_bind: examples(bindOptions), list_map: listMap,
    map_crate: examples([[call('Crate.mk', nat, three)]]),
    map_into_bind: examples([[none(nat)], [some(nat, two)]]),
    map_list: examples([[nil(nat)], [xs]]),
  },
};
const suites = new Map(Object.entries(suiteTable));

// Recursive references need a separate name so their Self calls cannot run
// the player's code. The comparison core already holds the earlier jobs.
/** @type {WeakMap<Core, Map<Definition, Term>>} */
const installed = new WeakMap();
/** @param {Core} core @param {Definition} ref @returns {Term} */
function installReference(core, ref) {
  let refs = installed.get(core);
  if (!refs) installed.set(core, refs = new Map());
  let installedRef = refs.get(ref);
  if (!installedRef) {
    const names = new Set(core.names());
    let name = `${ref.name}.reference`;
    while (names.has(name)) name += '_';
    core.addDefinition({ ...ref, name });
    refs.set(ref, installedRef = constant(name));
  }
  return installedRef;
}

/**
 * @param {string} chapter @param {string} job @param {Core} core @param {string} name
 * @param {Definition | null} reference
 * @returns {'not-tested' | 'passed' | 'failed'}
 */
export function behaviorVerdict(chapter, job, core, name, reference) {
  const suite = suites.get(chapter);
  const cases = suite && Object.hasOwn(suite, job) ? suite[job] : undefined;
  if (!cases?.length || !reference) return 'not-tested';
  const player = constant(name);
  const ref = installReference(core, reference);
  for (const c of cases) {
    const scope = 'scope' in c ? c.scope : undefined;
    const [a, b] = 'equation' in c ? c.equation(player) : [c.observe(app(player, ...c.args)), c.observe(app(ref, ...c.args))];
    if (!core.convertible(core.infer(a, scope), core.infer(b, scope), scope) || !core.convertible(a, b, scope)) return 'failed';
  }
  return 'passed';
}
