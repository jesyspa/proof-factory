// @ts-check
import { coreHooks, show, showDifference } from '../core/show.ts';
import { numeral, shownName } from '../core/notation.ts';
import { app, arm, constant, lam, match, variable } from '../core/terms.ts';
import { behaviorGoal, proofReading } from './behavior-goals.mjs';

/** @typedef {import('../core/terms.ts').Term} Term */
/** @typedef {import('../core/terms.ts').Var} Var */
/** @typedef {import('../core/checker.ts').Core} Core */
/** @typedef {import('../core/checker.ts').Definition} Definition */
/** @typedef {import('../core/checker.ts').Scope} Scope */
/**
 * A closed example applies the player's definition and the reference to the
 * same arguments; an open equation states two sides about the player's alone.
 * A type former has no cases of its own: they apply both sides to library types.
 * @typedef {{ args: Term[], observe: (value: Term) => Term, former?: boolean }
 *   | { scope: Scope, equation: (f: Term) => [Term, Term] }} Case
 */

/** @param {string} name @param {Term[]} args */
const call = (name, ...args) => app(constant(name), ...args);
/** @param {Term} type @param {(x: Var) => Term} body @param {string} [name] */
const fn = (type, body, name = 'x') => {
  const x = variable(name);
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
/** @param {Term} a @param {Term} b */
const sumType = (a, b) => call('Sum', a, b);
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
  const vars = types.map((type, i) => {
    const v = variable(type === nat ? ['m', 'n'][i] : 'ys');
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
// Worked examples can be simpler than the cases that catch wrong boards.
const mapExamples = examples([
  [nat, nat, inc, list(nat, one, two)],
  [nat, pairType(nat, nat), fn(nat, (x) => pair(nat, nat, x, x)), list(nat, one, two)],
]);
const naturals = {
  two: examples([[]]),
  plusTwo: examples([[zero], [one], [four]]),
  pred: examples([[zero], [one], [two], [four]]),
  pred_or: examples([[three, zero], [one, zero], [four, one], [one, four]]),
  replace_zero: examples([[three, zero], [one, zero], [four, one], [one, four]]),
  rebuild: [...examples([[zero], [one], [four]]),
    open([nat], (f, k) => [app(f, succ(k)), succ(app(f, k))])],
  double: doubling,
  add: addition(false),
  iterate: examples([[inc, zero, three], [inc, one, three], [twice, three, two],
    [inc, num(17), three], [fn(nat, () => two), zero, four], [fn(nat, () => two), three, four]]),
};
const lists = {
  nums: examples([[]]), two_list: examples([[three, one], [zero, four]]), length, append, plus: addition(true), map: listMap,
  reverse: examples([[nat, nil(nat)], [nat, list(nat, three)], [nat, xs], [bool, flags]]),
};

/** @param {Term} a @param {Term} n @param {Term} x @param {Term} xs */
const vcons = (a, n, x, xs) => call('Vec.cons', a, n, x, xs);
/** @param {Term} a @param {Term[]} items */
const vec = (a, ...items) => items.reduceRight((t, x, i) => vcons(a, num(items.length - 1 - i), x, t), call('Vec.nil', a));
const vecs = {
  one_item: examples([[nat, three], [bool, yes]]),
  first_item: examples([[nat, two, vec(nat, one, zero, three)], [bool, zero, vec(bool, yes)]]),
  copies: examples([[nat, three, zero], [nat, three, two], [bool, yes, three]]),
  count: examples([[nat, zero, vec(nat)], [nat, two, vec(nat, three, one)], [bool, three, vec(bool, yes, no, no)]]),
  join: [...examples([[nat, zero, zero, vec(nat), vec(nat)], [nat, one, zero, vec(nat, one), vec(nat)],
    [nat, zero, two, vec(nat), vec(nat, one, two)], [nat, two, one, vec(nat, one, two), vec(nat, three)]]),
    open([call('Vec', nat, two)], (f, tail) => [app(f, nat, zero, two, vec(nat), tail), tail])],
  pair_up: examples([[nat, bool, zero, vec(nat), vec(bool)], [nat, bool, two, vec(nat, one, two), vec(bool, yes, no)]]),
  unpair: examples([[nat, bool, zero, vec(pairType(nat, bool))],
    [nat, bool, two, vec(pairType(nat, bool), pair(nat, bool, one, yes), pair(nat, bool, two, no))]]),
  flatten: examples([[nat, two, zero, vec(call('Vec', nat, two))], [nat, zero, two, vec(call('Vec', nat, zero), vec(nat), vec(nat))],
    [nat, three, two, vec(call('Vec', nat, three), vec(nat, four, two, one), vec(nat, zero, three, two))]]),
};

const optionMaps = [
  [nat, nat, inc, none(nat)], [nat, nat, twice, some(nat, three)], [nat, bool, isZero, some(nat, zero)],
];
const sumsIn = [left(nat, bool, two), right(nat, bool, yes)];
const asNum = fn(bool, (b) => match(b, [], fn(bool, () => nat), [
  arm('Bool.false', [], zero), arm('Bool.true', [], four),
]));
const combine = fn(nat, (a) => fn(nat, (b) => call('Nat.add', app(twice, a), b), 'b'), 'a');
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
const state = (a, run) => call('State.mk', a, fn(nat, run, 's'));
/** @param {Term} a @param {Term} s @returns {(st: Term) => Term} */
const runAt = (a, s) => (st) => call('State.run', a, st, s);
const stateFirst = state(nat, (s) => pair(nat, nat, app(twice, s), succ(s)));
const stateStep = fn(nat, (x) => state(nat, (s) => pair(nat, nat, call('Nat.add', x, s), app(twice, s))));

const five = num(5);
const [shapeType, colorType] = ['Shape', 'Color'].map(constant);
const [triangle, square, arrow] = ['triangle', 'square', 'arrow'].map((n) => constant(`Shape.${n}`));
const [red, blue, yellow] = ['red', 'blue', 'yellow'].map((n) => constant(`Color.${n}`));
/** @param {Term} s */
const turn = (s) => call('Shape.turn', s);
/** @param {Term} c @param {Term} s */
const paint = (c, s) => call('Image.paint', c, s);
/** @param {Term} top @param {Term} bottom */
const stack = (top, bottom) => call('Image.stack', top, bottom);
const redArrow = paint(red, arrow), blueTriangle = paint(blue, triangle), yellowSquare = paint(yellow, square);
const twoImages = stack(blueTriangle, yellowSquare);
const packedImages = [redArrow, twoImages, stack(redArrow, twoImages), stack(twoImages, redArrow),
  stack(redArrow, stack(blueTriangle, twoImages)), stack(stack(redArrow, blueTriangle), twoImages)];
const designInputs = [[blue, red, arrow], [yellow, blue, triangle], [red, yellow, turn(arrow)]];
/** @param {Term} c */
const paintWith = (c) => fn(shapeType, (s) => paint(c, s));
/** @param {Term} c */
const paintTurned = (c) => fn(shapeType, (s) => paint(c, turn(s)));
const turnFn = fn(shapeType, turn);
/** @param {Term} s */
const shapeLeft = (s) => left(shapeType, colorType, s);
/** @param {Term} c */
const colorRight = (c) => right(shapeType, colorType, c);
/** @param {Term} s */
const regroupLeft = (s) => left(shapeType, sumType(colorType, nat), s);
/** @param {Term} y */
const regroupRight = (y) => right(shapeType, sumType(colorType, nat), y);
const stackBoth = fn(colorType, (c) => fn(shapeType, (s) => stack(paint(c, s), paint(c, turn(s))), 's'), 'c');
const paintAnyFn = fn(colorType, (c) => fn(shapeType, (s) => paint(c, s), 's'), 'c');
const choicePairs = [[pair(nat, nat, three, one)], [pair(nat, nat, zero, four)]];
/** @param {Term} c @param {Term} s @param {Term} n */
const order = (c, s, n) => call('Order.mk', c, s, n);
const orders = [[order(red, arrow, three)], [order(blue, turn(triangle), zero)]];
const paintPairType = pairType(colorType, shapeType);
const paintInputs = [[red, arrow], [blue, turn(square)]];
const paintPairs = paintInputs.map(([c, s]) => [pair(colorType, shapeType, c, s)]);
const pairRecipes = [paintAnyFn, stackBoth].map(recipe => fn(paintPairType, (p) => app(recipe,
  call('Prod.fst', colorType, shapeType, p), call('Prod.snd', colorType, shapeType, p))));
const addNat = fn(nat, (a) => fn(nat, (b) => call('Nat.add', a, b), 'b'), 'a');
const choices = {
  pack: examples([[three, yes], [zero, no]]),
  copy: examples([[four], [zero]]),
  first_number: examples(choicePairs),
  swap: examples([[pair(nat, bool, three, yes)], [pair(nat, bool, zero, no)]]),
  negate: examples([[no], [yes]]),
  uncurry: examples([[combine, pair(nat, nat, one, three)], [combine, pair(nat, nat, four, zero)]]),
  curry: [[one, three], [four, zero]].flatMap((ns) => examples([[combinePair]], (f) => app(f, ...ns))),
  pred: naturals.pred,
  both_true: examples([[no, no], [no, yes], [yes, no], [yes, yes]]),
  try_pred: examples([[zero], [one], [three]]),
};

/** The entries of a table for the named jobs. @template T @param {Record<string, T>} table @param {string[]} ids @returns {Record<string, T>} */
const only = (table, ...ids) => Object.fromEntries(ids.map((id) => [id, table[id]]));

const switchInputs = [yes, no].flatMap(b => [[colorType, b, red, blue], [shapeType, b, triangle, arrow], [nat, b, zero, three]]);
const polymorphism = {
  pair_types: examples([[three, yes], [zero, no]]),
  pair_values: examples([[arrow, red], [square, blue], [turn(triangle), yellow]]),
  switch: examples(switchInputs),
  independent: examples([[no, yes], [yes, no], [yes, yes], [no, no]]),
  whole_pair: examples([yes, no].flatMap(b => [
    [pair(colorType, shapeType, red, arrow), pair(colorType, shapeType, blue, square), b],
    [pair(colorType, shapeType, blue, triangle), pair(colorType, shapeType, yellow, turn(arrow)), b],
  ])),
  batch: examples([[three, arrow], [three, square], [five, arrow], [one, turn(triangle)]]
    .map(args => [...args, call('Batch.copies', five, square)])),
  batch_switch: examples([[yes], [no]]),
};

const records = {
  origin: examples([[]]), swap: examples(points), step_right: examples(points),
  coord_sum: examples(points),
  add_points: examples([[point(one, four), point(three, zero)], [point(two, two), point(zero, one)]]),
  run_twice: examples([[counter(three, inc)], [counter(two, twice)]]),
  count_up: [...examples([[zero], [three]], counterAt(zero)), ...examples([[four]], counterAt(three))],
  advance: [...examples([[counter(three, inc)]], counterAt(zero)),
    ...examples([[counter(two, twice)]], counterAt(three))],
};

/** @type {Record<string, Record<string, Case[]>>} */
const suiteTable = {
  Functions: {
    pick_shape: examples([[red, triangle], [blue, arrow]]),
    turn_shape: examples([[arrow], [triangle], [turn(arrow)]]),
    turn_twice: examples([[arrow], [triangle], [turn(arrow)]]),
    first_floor: examples([[blue, arrow], [yellow, triangle], [red, turn(arrow)]]),
    blue_arrow: examples([[]]),
    plus_five: doubling,
    shape_and_turn: examples([[red, arrow], [yellow, triangle], [blue, turn(arrow)]]),
    badge_zone: examples([[arrow], [triangle], [turn(arrow)]]),
    two_badges: [arrow, triangle].flatMap((s) => examples([[]], (f) => app(f, s))),
    apply: examples([[paintWith(red), arrow], [paintTurned(blue), arrow], [paintTurned(blue), triangle]]),
    twice: examples([[turnFn, arrow], [turnFn, triangle], [fn(shapeType, () => square), arrow]]),
    paint_with: [arrow, triangle].flatMap((s) => examples([[red, blue], [blue, red]], (f) => app(f, s))),
    paint_any: [[red, arrow], [blue, triangle]].flatMap((xs) => examples([[]], (f) => app(f, ...xs))),
    paint_blueprint: [[red, arrow], [blue, triangle]].flatMap((xs) => examples([[]], (f) => app(f, ...xs))),
    pick_color: [arrow, triangle].flatMap((s) => examples([[paintAnyFn, red], [stackBoth, blue]], (f) => app(f, s))),
  },
  Sums: {
    wrap: examples([[yellow], [blue]]),
    fill_part: examples([[shapeLeft(arrow), red, triangle], [colorRight(yellow), red, triangle],
      [shapeLeft(square), blue, arrow], [colorRight(red), blue, square]]),
    mirror: examples([[shapeLeft(arrow)], [colorRight(blue)], [shapeLeft(square)], [colorRight(red)]]),
    turn_if: examples([[yes, arrow], [no, arrow], [yes, triangle], [no, square]]),
    ...only(choices, 'both_true'),
    swap_red_blue: examples([[red], [blue], [yellow]]),
    nothing: examples([[no, square], [yes, square], [no, arrow], [yes, arrow]]),
    regroup: examples([[regroupLeft(triangle)], [regroupRight(left(colorType, nat, yellow))], [regroupRight(right(colorType, nat, three))]]),
    same_side: examples([[shapeLeft(arrow), shapeLeft(square)], [shapeLeft(arrow), colorRight(red)],
      [colorRight(blue), shapeLeft(triangle)], [colorRight(red), colorRight(yellow)]]),
  },
  InductiveTypes: {
    add_on_top: examples([[yellow, arrow, twoImages], [blue, square, redArrow]]),
    swap_stack: examples([[redArrow], [paint(blue, turn(square))], [twoImages],
      [stack(redArrow, twoImages)], [stack(twoImages, redArrow)]]),
    two_inks: examples(designInputs),
    print_design: examples(designInputs.flatMap(([ink, lower, shape]) => [
      [call('Design.plain', shape), lower], [call('Design.solid', ink, shape), lower],
      [call('Design.duo', ink, lower, shape), yellow],
    ])),
    packing_trays: examples(packedImages.map((image) => [image])),
  },
  NaturalNumbersAndRecursion: {
    ...only(naturals, 'two', 'pred', 'add', 'iterate'),
    ...only(choices, 'try_pred'),
    // Induction on numbers uses both reductions of this definition.
    double: [...doubling, open([nat], (f, k) => [app(f, succ(k)), succ(succ(app(f, k)))])],
    half: examples([[zero], [one], [two], [three], [four], [num(17)], [num(18)]]),
    try_sub: examples([[four, one], [three, three], [three, four], [zero, zero], [zero, one],
      [num(18), num(12)], [num(12), num(18)]]),
  },
  Polymorphism: polymorphism,
  InductionOnNumbers: naturals,
  ListsAndTrees: {
    ...lists,
    // Joined length uses the count of an opened list before its tail is known.
    length: [...length, open([nat, call('List', nat)], (f, h, t) => [
      app(f, nat, cons(nat, h, t)), succ(app(f, nat, t)),
    ])],
    single: examples([[nat, three], [bool, yes]]),
    mirror: examples([[nat, leaf(nat)], [nat, single(nat, two)], [nat, tree]]),
    first_or: examples([[four, nil(nat)], [four, xs], [zero, ys]]),
    flatten: examples([[nat, leaf(nat)], [nat, single(nat, two)], [nat, tree]]),
    zip: examples([[nat, nat, nil(nat), ys], [nat, nat, xs, nil(nat)], [nat, nat, xs, ys], [nat, nat, ys, xs], [nat, bool, xs, flags]]),
  },
  IndexedData: vecs,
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
    option_map: examples(optionMaps),
    distribute: examples(sumsIn.map((x) => [nat, nat, bool, pair(nat, call('Sum', nat, bool), three, x)])),
  },
  InductionOnListsAndTrees: {
    next: examples(['red', 'amber', 'green'].map((color) => [constant(`Light.${color}`)])),
    single: examples([[nat, three], [bool, yes]]),
    mirror: examples([[nat, leaf(nat)], [nat, single(nat, two)], [nat, tree]]),
    tree_map: examples([[nat, nat, inc, leaf(nat)], [nat, nat, twice, tree], [nat, bool, isZero, tree]]),
    total: examples([[leaf(nat)], [single(nat, two)], [tree]]),
    double: doubling,
  },
  Products: {
    pack: examples([[red, arrow], [yellow, turn(square)]]),
    paint_pair: examples(paintPairs), swap: examples(paintPairs),
    uncurry: paintPairs.flatMap(([p]) => examples([[paintAnyFn], [stackBoth]], (f) => app(f, p))),
    curry: paintInputs.flatMap((xs) => examples(pairRecipes.map(recipe => [recipe]), (f) => app(f, ...xs))),
    batch_shape: examples(paintPairs.map(([p], i) => [pair(paintPairType, nat, p, i === 0 ? three : zero)])),
    order_part: examples(orders),
    recolor_order: examples([[order(yellow, arrow, two), blue], [order(blue, turn(square), five), red]]),
    merge_orders: examples([[order(red, arrow, three), order(blue, square, one)],
      [order(yellow, turn(triangle), two), order(red, arrow, five)]]),
  },
  Records: records,

  TypeOperators: {
    shape_reply: examples([
      [left(constant('Unit'), shapeType, constant('Unit.unit'))],
      ...[square, arrow].map((s) => [right(constant('Unit'), shapeType, s)]),
    ]),
    with_default: examples([[three, none(nat)], [three, some(nat, two)], [four, some(nat, zero)]]),
    split_sides: examples([[left(nat, bool, three)], [left(nat, bool, zero)], [right(nat, bool, yes)], [right(nat, bool, no)]]),
    // An equation, so that no example spells out the type.
    MaybePair: [open([], (f) => [f, call('Option', pairType(nat, bool))])],
    ReportTypes: examples([[]]),
  },
  FunctorsAndMonads: {
    option_map: examples(optionMaps.map(([a, b, f, o]) => [a, b, o, f])),
    and_then: examples([...bindOptions, [nat, nat, some(nat, three), tryPred],
      [nat, bool, some(nat, three), fn(nat, (n) => some(bool, app(isZero, n)))]]),
    three_steps: examples([[wrap, two], [tryPred, one], [tryPred, two], [tryPred, three], [tryPred, four]]),
    pair_maybe: examples([[none(nat), some(nat, two)], [some(nat, two), none(nat)], [some(nat, one), some(nat, three)],
      [some(nat, four), some(nat, two)]]),
    for_each: examples([[nat, nat, nil(nat), expand], [nat, nat, list(nat, two, zero, five), expand], [nat, nat, ys, expand]]),
    all_pairs: examples([[nat, nat, nil(nat), ys], [nat, nat, xs, nil(nat)], [nat, nat, xs, ys], [nat, bool, xs, flags]]),
    tick: [zero, four].flatMap((s) => examples([[]], runAt(nat, s))),
    two_readings: examples([[stateFirst, four], [state(nat, (s) => pair(nat, nat, succ(s), app(twice, s))), three]]),
    pass_count: [zero, three].flatMap((s) => examples([[nat, nat, stateFirst, stateStep]], runAt(nat, s))),
    count_twice: [zero, four].flatMap((s) => examples([[]], runAt(pairType(nat, nat), s))),
    all_or_nothing: examples([[nat, nat, tryPred, nil(nat)], [nat, nat, wrap, xs], [nat, nat, tryPred, ys],
      [nat, nat, tryPred, xs], [nat, nat, tryPred, list(nat, zero, two)]]),
    number_all: [zero, three].flatMap((s) => [nil(nat), xs].flatMap((list_) =>
      examples([[nat, list_]], runAt(call('List', pairType(nat, nat)), s)))),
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
 * @param {Definition | null} reference @param {number} [inputs]
 * @returns {'not-tested' | 'passed' | 'failed'}
 */
export function behaviorVerdict(chapter, job, core, name, reference, inputs) {
  const cases = reference ? casesOf(chapter, job, reference, inputs) : [];
  if (!cases.length || !reference) return 'not-tested';
  const player = constant(name);
  const ref = installReference(core, reference);
  for (const c of cases) {
    const { a, b, scope } = comparison(c, player, ref);
    if (differs(core, a, b, scope)) return 'failed';
  }
  return 'passed';
}

// Library types to try for a binder of the given kind: a type, or a type operator.
/** @param {Term} domain @returns {Term[] | undefined} */
function typeChoices(domain) {
  if (domain.tag === 'sort' && domain.level === 1) return [nat, bool];
  if (domain.tag === 'pi' && domain.domain.tag === 'sort' && domain.domain.level === 1 && domain.body.tag === 'sort' && domain.body.level === 1)
    return [constant('Option'), constant('List')];
  return undefined;
}

// Cases for a definition whose value is a type or a type operator: each of its
// inputs, and the arguments the result takes, are library types, tried in
// every combination. `inputs` counts the statement's own inputs.
/** @param {Definition} reference @param {number} [inputs] @returns {Case[]} */
function formerCases(reference, inputs = Infinity) {
  /** @type {Term[][]} */
  const choices = [];
  let type = reference.type;
  for (; type.tag === 'pi'; type = type.body) {
    const options = typeChoices(type.domain);
    if (!options) return [];
    choices.push(options);
  }
  if (type.tag !== 'sort' || !choices.length) return [];
  const given = Math.min(inputs, choices.length);
  return Array.from({ length: Math.min(2 ** choices.length, 8) }, (_, k) => {
    const picked = choices.map((options, p) => options[(k >> p) & 1]);
    const rest = picked.slice(given);
    return { args: picked.slice(0, given), observe: (/** @type {Term} */ v) => app(v, ...rest), former: true };
  });
}

/** The job's own cases, or those a type former gets without any. @param {string} chapter @param {string} job @param {Definition} reference @param {number} [inputs] @returns {Case[]} */
function casesOf(chapter, job, reference, inputs) {
  const own = casesFor(chapter, job);
  return own.length ? own : formerCases(reference, inputs);
}

/** @param {string} chapter @param {string} job @returns {Case[]} */
function casesFor(chapter, job) {
  const suite = suites.get(chapter);
  return suite && Object.hasOwn(suite, job) ? suite[job] : [];
}

/** Whether this file or the goals name the job, so that its id is part of the code. @param {string} chapter @param {string} job */
export const namedInCode = (chapter, job) => casesFor(chapter, job).length > 0 || behaviorGoal(chapter, job) !== '' || proofReading(chapter, job) !== '';

/** @param {Case} c @param {Term} player @param {Term} ref */
function comparison(c, player, ref) {
  const scope = 'scope' in c ? c.scope : undefined;
  const [a, b] = 'equation' in c ? c.equation(player) : [c.observe(app(player, ...c.args)), c.observe(app(ref, ...c.args))];
  return { a, b, scope };
}

/** @param {Core} core @param {Term} a @param {Term} b @param {Scope} [scope] */
function differs(core, a, b, scope) {
  return !core.convertible(core.infer(a, scope), core.infer(b, scope), scope) || !core.convertible(a, b, scope);
}

/** Whether the build gives what the reference does for `args`; null where the
 *  two are functions that differ as written, which says nothing.
 *  @param {Core} core @param {string} name @param {Definition} reference @param {Term[]} args */
export function behaviorOutcome(core, name, reference, args) {
  const a = app(constant(name), ...args), b = app(installReference(core, reference), ...args);
  if (!differs(core, a, b)) return { ok: true };
  if (core.whnf(core.infer(b)).tag === 'pi') return null;
  const [actual, expected] = showDifference(evaluate(core, a), evaluate(core, b), displayHooks(core));
  return { ok: false, actual, expected };
}

/** @param {Core} core */
const displayHooks = (core) => ({ ...coreHooks(core), dataNotation: true, boardNames: true });

// Reduce constructor fields and stuck applications as well as their heads.
// Leave function literals intact so their computation is recognizable.
/** @param {Core} core @param {Term} term @param {{left: number}} [fuel] @returns {Term} */
export function evaluate(core, term, fuel = { left: 512 }) {
  if (--fuel.left < 0) return term;
  const t = core.whnf(term);
  if (t.tag === 'app') return app(t.fn, ...t.args.map((a) => evaluate(core, a, fuel)));
  if (t.tag === 'match') return { ...t, scrutinee: evaluate(core, t.scrutinee, fuel) };
  return t;
}

// Whether an example reads in forms the player has met: numbers, Bools, pairs,
// sums, lists and short functions. Lean's match, constructor and field syntax,
// and a constructor's hidden length index, do not.
/** @param {string} text */
export const readable = (text) => !/\bmatch\b|=>|[\w)]\.\w|“|\bresult\b/u.test(text);

/** @param {string} chapter @param {string} job @param {Core} core @param {Definition} reference @param {number} [inputs]
 *  @param {ReadonlySet<string>} [named] the inputs whose names the board shows; the others go by position */
export function behaviorExamples(chapter, job, core, reference, inputs, named) {
  const cases = (chapter === 'ListsAndTrees' && job === 'map' ? mapExamples : casesOf(chapter, job, reference, inputs))
    .filter((c) => 'args' in c);
  const ref = constant(reference.name);
  const hooks = displayHooks(core);
  const written = cases.map((c) => ({
    input: caseInput(c, reference, hooks, named), arrow: true,
    expected: show(evaluate(core, c.observe(app(ref, ...c.args))), hooks),
  })).filter((e) => readable(e.input) && readable(e.expected));
  return written.length > 3 ? [written[0], written[written.length - 2], written[written.length - 1]] : written;
}

// Prefer smaller concrete inputs: count term nodes plus the magnitude of
// numerals. Open equations are shown only when there is no concrete failure.
/** @param {Term} t @returns {number} */
function size(t) {
  switch (t.tag) {
    case 'const': return numeral(t.name) ? 1 + Number(t.name) : 1;
    case 'app': return size(t.fn) + t.args.reduce((sum, a) => sum + size(a), 0);
    case 'lam': case 'pi': return 1 + size(t.body);
    case 'match': return 1 + size(t.scrutinee) + t.arms.reduce((sum, a) => sum + size(a.body), 0);
    default: return 1;
  }
}

// A closed case by what each input is, and what its result is then used on.
/** @param {Extract<Case, { args: Term[] }>} c @param {Definition} reference
 *  @param {import('../core/show.ts').ShowHooks} hooks @param {ReadonlySet<string>} [named] */
function caseInput(c, reference, hooks, named) {
  // A type former reads as the application: `Comp Option List Nat`.
  if (c.former) return show(c.observe(app(constant(reference.name), ...c.args)), hooks);
  const parts = [];
  let type = reference.type;
  for (const arg of c.args) {
    if (type.tag !== 'pi') break;
    parts.push(`${!named || named.has(type.v.hint) ? `${type.v.hint} = ` : ''}${show(arg, hooks)}`);
    type = type.body;
  }
  const result = variable('result');
  const used = c.observe(result);
  if (used !== result) {
    parts.push(used.tag === 'app' && used.fn === result
      ? `then ${used.args.map((a) => show(a, hooks)).join(', ')}` : show(used, hooks));
  }
  return parts.join(', ') || behaviorCopy.none;
}

export const behaviorCopy = {
  goal: 'Goal:', examples: 'Examples',
  untested: 'Your board checks, but no counterexample is available.',
  expected: 'expected', for: 'for',
  stuck: ' (does not reduce)', build: 'your build', none: '(no inputs)',
};

/** @param {string} chapter @param {string} job @param {Core} core @param {string} name
 *  @param {Definition} reference @param {number} [inputs] @param {ReadonlySet<string>} [named] */
export function behaviorCounterexample(chapter, job, core, name, reference, inputs, named) {
  const cases = casesOf(chapter, job, reference, inputs).map((c) => ({ c, rank: 'args' in c
    ? c.args.reduce((sum, a) => sum + size(a), 0) : Infinity }));
  cases.sort((a, b) => a.rank - b.rank);
  const player = constant(name), ref = installReference(core, reference);
  const hooks = displayHooks(core);
  // The player knows the definition as their build, not by the job's id.
  const own = new RegExp(`(?<![\\w.])${shownName(name)}(?![\\w.'])`, 'g');
  const mine = (/** @type {string} */ text) => text.replace(own, behaviorCopy.build);
  for (const { c } of cases) {
    const { a, b, scope } = comparison(c, player, ref);
    if (!differs(core, a, b, scope)) continue;
    const stated = show(a, hooks);
    const [actual, expected] = showDifference(evaluate(core, a), scope ? b : evaluate(core, b), hooks);
    // What the case applies the build to, where it only applies it.
    const hole = variable('result'), used = 'args' in c && !c.former ? c.observe(hole) : undefined;
    const fed = used === hole ? [] : used?.tag === 'app' && used.fn === hole ? used.args : undefined;
    return {
      args: 'args' in c && fed ? [...c.args, ...fed] : undefined,
      input: 'args' in c ? caseInput(c, reference, hooks, named) : mine(stated),
      actual: mine(scope && actual === stated ? actual + behaviorCopy.stuck : actual), expected: mine(expected),
      scope: scope && [...scope].map(([v, type]) => `${v.hint} : ${show(type, hooks)}`).join(', '),
    };
  }
  return null;
}
