// @ts-check
// The result each board must deliver, independent of how it is built.
const numbers = {
  two: 'The result is 2.',
  plusTwo: 'The result is the number plus two.',
  pred: 'The result is the predecessor of n, or zero if n is zero.',
  double: 'The result is twice the number.',
  add: 'The result is m plus n, with Self working on smaller values of n.',
  mul: 'The result is m times n.',
  iterate: 'The result is what the function gives after n uses, starting at x.',
};
const lists = {
  nums: 'The result is the list [0, 1].',
  two_list: 'The result is the list [m, n].',
  length: 'The result is the number of values in the list.',
  append: 'The result contains the values of xs followed by the values of ys.',
  plus: 'The result is m plus n, with Self working on smaller values of m.',
  map: 'The result contains what the function gives for each list value, in the same order.',
  reverse: 'The result contains the list’s values in reverse order.',
};
const vecs = {
  no_items: 'The result is a row with no values.',
  one_item: 'The result is a row whose only value is the one given.',
  first_item: 'The result is the first value of the row.',
  copies: 'The result is a row with the given number of copies of the value.',
  count: 'The result is the number of values in the row.',
  join: 'The result contains the values of xs followed by the values of ys.',
  pair_up: 'The resulting row pairs the values of xs and ys, position by position.',
  unpair: 'The result is a pair of rows: one of first values and one of second values.',
  flatten: 'The result contains the values of every row in v, one row after another.',
};
const optionMap = 'The result holds f’s result for the value inside the option, or is empty if the input is empty.';
const optionBind = 'The result is what f gives for the value inside the option, or none if the option is empty.';

const choices = {
  pack: 'The result pairs the number with the flag.',
  copy: 'The result pairs the number with itself.',
  first_number: 'The result is the first number of the pair.',
  swap: 'The result is a pair with the flag first and the number second.',
  negate: 'The result is false for true, and true for false.',
  uncurry: 'The result is what the function gives for the two numbers in the pair, taken one at a time.',
  curry: 'The result is a function that takes two numbers one at a time and runs the given function on them as a pair.',
  pred: 'The result is the number one smaller, or 0 if the input is 0.',
  both_true: 'The result is true exactly when both inputs are true.',
  try_pred: 'The result is the number one smaller, or no number if the input is 0.',
  try_pred_twice: 'The result is the number two smaller, or no number if there is none.',
  is_zero: 'The result is true exactly when the number is zero.',
  add: 'The result is m plus n, found by counting n down to 0.',
  mul: numbers.mul,
};

const records = {
  origin: 'The result is the point (0, 0).',
  swap: 'The result is p with its x and y coordinates swapped.',
  step_right: 'The resulting point has its x one bigger.',
  coord_sum: 'The result is the sum of the point’s x and y.',
  add_points: 'The resulting point’s x and y are the sums of the two points’ x and y.',
  advance: 'The resulting counter starts one step after the given counter’s start and has the same step.',
  run_twice: 'The result is the number the counter reaches in two steps from its start.',
  count_up: 'The resulting counter starts at the given number and goes up by one at each step.',
};

/** The entries of a table for the named jobs. @param {Record<string, string>} table @param {string[]} ids */
const only = (table, ...ids) => Object.fromEntries(ids.map((id) => [id, table[id]]));

/** @type {Record<string, Record<string, string>>} */
const goals = {
  Products: {
    order_part: 'The result is the order’s shape painted in the order’s color.',
    turned_order: 'The resulting order has its shape turned a quarter turn clockwise.',
    pack: 'The result pairs the color with the shape.',
    first_number: 'The result is the number in the pair.',
    paint_pair: 'The result is the pair’s shape painted in the pair’s color.',
    swap: 'The result is a pair with the shape first and the color second.',
    uncurry: 'The result is what the function gives for the pair’s color and shape, taken one at a time.',
    curry: 'The result is a function that takes a color and a shape one at a time and uses the given function on them as a pair.',
    trade_colors: 'The two colors trade places in the result, and the shape stays in place.',
    merge_orders: 'The resulting order has the first order’s color, the second order’s shape and both counts added.',
  },
  Records: records,
  Sums: {
    ...only(choices, 'negate', 'both_true'),
    turn_if: 'The shape turns a quarter turn when the Bool is true and stays as it is when the Bool is false.',
    is_red: 'The result is true for red, and false for blue and yellow.',
    swap_red_blue: 'The result is blue for red, red for blue, and yellow for yellow.',
    wrap: 'The result holds the shape on the shape side.',
    fill_part: 'The result is the shape in the sum painted in the Color input, or the Shape input painted in the color in the sum.',
    mirror: 'In the result, a shape goes on the right and a color goes on the left.',
    nothing: 'The result is the value that holds no shape.',
    regroup: 'The result holds the original shape or color on the left, and the number on the right.',
    same_side: 'The result is true exactly when both sums hold the same side.',
  },
  InductiveTypes: {
    add_on_top: 'The result has the shape painted in the given color above the given image.',
    swap_stack: 'The top and bottom images of a stack trade places. A painted shape stays as it is.',
  },
  NaturalNumbersAndRecursion: { ...only(choices, 'pred', 'try_pred', 'try_pred_twice', 'is_zero', 'add', 'mul'), ...only(numbers, 'two', 'double', 'iterate'),
    half: 'The result is half the number, rounded down.',
    try_sub: 'The result is m minus n, or no number if the difference would be below 0.' },

  Polymorphism: {
    pair_types: 'The pair needs a type for each of its two values.',
    pair_values: 'The result pairs the color with the shape, in that order.',
    switch: 'The result is yes when the Bool is true and no when it is false.',
    independent: 'The color is red when useRed is true, blue otherwise. The shape is an arrow when useArrow is true, a square otherwise.',
    whole_pair: 'The result is the first pair when the Bool is true and the second pair when it is false.',
    route: 'The result is (x, y) when the Bool is true and (y, x) when it is false.',
    batch: 'The batch holds n copies of the shape.',
    batch_switch: 'The box holds three arrows when the Bool is true and five squares when it is false.',
  },
  Functions: {
    pick_shape: 'The result is the shape.',
    turn_shape: 'The result is the shape turned a quarter turn clockwise.',
    turn_twice: 'The result is the shape turned a quarter turn clockwise twice.',
    first_floor: 'The result is the turned shape painted in the color.',
    blue_arrow: 'The result is a blue arrow turned a quarter turn clockwise.',
    plus_two: 'The result is the number plus two.',
    plus_five: 'The result is the number plus five.',
    shape_and_turn: 'The result shows the shape painted in the color above the same shape turned and painted in the color.',
    two_colors: 'The result shows the turned shape painted in c above the same turned shape painted in d.',
    badge_zone: 'The result shows the shape painted yellow above the same shape turned and painted yellow.',
    two_badges: 'Both shapes are turned and painted yellow, with the first above the second.',
    apply: 'The result is what the function gives for the shape.',
    twice: 'The result is what the function gives after two uses, starting with the shape.',
    paint_red: 'The result is the function that paints a shape red.',
    paint_with: 'The result is the function that paints a shape in the color.',
    paint_any: 'The result is a function that takes a color and a shape, and shows the shape painted in that color above the same shape painted yellow.',
    paint_blueprint: 'The result is the function that paints a shape in a color, taking the color first.',
    paint_maker: 'The result is the function that paints a shape in a color, taking the color first.',
    use_both: 'The result is the image the function makes from the color and the shape.',
    pick_color: 'The result is what the function gives for the color alone, with the shape still to be given.',
    one_color_two_shapes: 'The result shows what the function gives for the color and s above what it gives for the color and t.',
  },
  InductionOnNumbers: {
    ...numbers,
    pred_or: 'The result is the predecessor of n, or m if n is zero.',
    replace_zero: 'The result is n if it is positive, or m if it is zero.',
    rebuild: 'The result is n unchanged.',
  },
  ListsAndTrees: {
    ...lists,
    single: 'The result is a tree with one branch holding the value.',
    mirror: 'The resulting tree has its two subtrees swapped at every branch.',
    total: 'The result is the sum of all the numbers in the tree.',
    first_or: 'The result is the first number of the list, or the given number if the list is empty.',
    top_or: 'The result is the top value of the tree, or the given number for a leaf.',
    flatten: 'The result lists the values of the tree from left to right.',
    zip: 'The result pairs the values of the two lists in order and ends when either runs out.',
  },
  Data: {
    negate: 'The result is the opposite Boolean value.',
    both: 'The result is true exactly when both inputs are true.',
    swap: 'The result is the pair with its two values swapped.',
    curry: 'The result is what f gives for the pair (a, b).',
    uncurry: 'The result is what f gives for the two values in the pair, taken as separate inputs.',
    mirror: 'The result keeps the value and switches its tag from left to right or right to left.',
    sum_cases: 'The result is what the matching function gives for the value on the left or right.',
    with_default: 'The result is the value inside the option, or d if the option is empty.',
    option_map: optionMap,
    distribute: 'The result pairs the first value with the tagged value, with the same tag on the whole pair.',
  },
  InductionOnListsAndTrees: {
    next: 'The light advances from red to green, green to amber, and amber to red.',
    single: 'The result is a tree with one branch holding the value.',
    mirror: 'The resulting tree has its two subtrees swapped at every branch.',
    total: 'The result is the sum of all the numbers in the tree.',
    tree_map: 'The resulting tree keeps its shape and holds what f gives for each value.',
    double: numbers.double,
  },

  TypeOperators: {
    with_default: 'The result is the number inside the option, or the default if the option is empty.',
    first_of: 'The result is the number in a if present, otherwise the one in b if present, otherwise d.',
    split_sides: 'The result is a pair of options: one for the number and one for the Bool, with the absent side empty.',
    MaybePair: 'The result is the type of an option holding a number and a Bool together.',
    MaybeTwo: 'The result is a type operator that gives the type of an option holding two values of the given type.',
    TwoDeep: 'The result is a type operator that uses F, then F again.',
  },
  IndexedData: vecs,
  FunctorsAndMonads: {
    option_map: 'The result holds what the function gives for the number inside the option, or is empty if the option is empty.',
    and_then: 'The result is what the function gives for the value inside the option, or none if the option is empty.',
    three_steps: 'The function runs up to three times, starting from the number. The first missing value makes the result empty.',
    add_maybe: 'The result holds the sum of the two numbers, or is none if either option is empty.',
    for_each: 'The result joins the lists the function gives for each input value, in order.',
    all_pairs: 'Each value of the first list is paired with every value of the second, in order.',
    tick: 'The reading is the current count, and the new count is one greater.',
    two_readings: 'The result pairs the two readings from tick in order, starting with the reading at the given count.',
    pass_count: 'The earlier computation gives a value to the function. What the function makes from that value runs from the count where the earlier computation stopped.',
    count_twice: 'The result holds the two readings in order, with the count going up by one at each reading.',
    all_or_nothing: 'The result holds what the function gives for every value, or is none if it fails on any.',
    number_all: 'The result pairs each value with the next count, front to back.',
  },
  ContainerZones: {
    crate_map: 'The result holds what the function gives for the value in the crate.',
    option_map: optionMap,
    option_bind: optionBind,
    list_map: lists.map,
    map_crate: 'The result holds the changed value from the crate.',
    map_into_bind: 'The result uses bind to change the value in the option and is empty if the option is empty.',
    map_list: 'The result holds the changed list values in their original order.',
  },
};

/** @type {Record<string, Record<string, string>>} */
const readings = {
  PropositionalLogic: {
    use_rule: 'the lamp is lit',
    use_true: 'the lamp is lit',
    both: 'the arrow is red and the lamp is lit',
    end_signals: 'the arrow is red and the gate is open',
    both_panels: 'the arrow is red or the lamp is lit, and the lamp is lit or the gate is open',
    cases: 'the gate is open',
    compose: 'if the arrow is red, then the gate is open',
    from_curried: 'if the arrow is red and the lamp is lit, then the gate is open',
    modus_tollens: 'the arrow is not red',
    double_negation: 'not not p',
    not_or_to_and_not: 'neither p nor q',
    or_not_to_not_and: 'not both p and q',
    and_or: 'either both p and q, or both p and r',
    sensor_rule: 'the arrow is red if and only if the lamp is lit',
    not_iff: 'the arrow is not red if and only if the lamp is off',
  },
  PredicateLogic: {
    generalize: 'for every x, Q x',
    forall_trans: 'for every x, Q x',
    some_number: 'there is a number n with Q n',
    witness: 'there is an x with P x',
    match_exists: 'there is an x with P x',
    not_exists: 'there is no x with P x',
    forall_not: 'for every x, not P x',
    moved_witness: 'there is a y with Q y',
  },
  ClassicalLogic: {
    de_morgan: 'not p or not q',
    forall_em: 'either every number satisfies P or not every number does',
    no_counterexample: 'for every x, P x',
    exists_counterexample: 'there is an x for which P fails',
  },
  Equality: {
    flip_rule: 'a equals what f gives for a',
    congruence: 'f gives the same result for a and b',
    congr_chain: 'g gives c for a',
    both_arguments: 'f gives the same result for a and c as for b and d',
    through_witness: 'f gives b for a',
  },
  ComputationAndCases: {
    both_false: 'testing whether true and false are both true gives false',
    both_same: 'testing two copies of the same Bool gives back that Bool',
    either_order: 'testing whether both Bools are true gives the same result in either order',
  },
  InductionOnNumbers: {
    add_succ: 'increasing the second number by one increases the sum by one',
    succ_congr: 'the number after a equals the number after b',
    succ_add: 'increasing the first number by one increases the sum by one',
    add_assoc: 'adding a and b first gives the same sum as adding b and c first',
    add_comm: 'swapping the two numbers leaves their sum unchanged',
    add_right_comm: 'swapping the last two numbers leaves the sum unchanged',
    double_is_sum: 'doubling n gives the same result as adding n to itself',
  },
  InductionOnListsAndTrees: {
    length_append: 'the length of the joined list is the sum of the two lengths',
    append_nil: 'joining an empty list onto xs leaves xs unchanged',
    reverse_append_singleton: 'reversing xs with x at the end gives the reversed xs with x at the front',
    reverse_reverse: 'reversing a list twice gives back the original list',
    mirror_mirror: 'swapping left and right at every branch twice gives back the original tree',
    length_reverse: 'reversing a list leaves its length unchanged',
  },
  InductivePredicates: {
    even_double: 'twice n is even',
    even_half: 'there is a number k whose double is n',
    even_or_next: 'n is even or the number after n is even',
    even_iff_double: 'n is even if and only if it is twice some number',
  },
  IndexedData: {
    count_is_index: 'counting the values in the row gives its length n',
  },
};

/** @param {string} chapter @param {string} job */
export const proofReading = (chapter, job) => Object.hasOwn(readings[chapter] ?? {}, job) ? readings[chapter][job] : '';

// The proposition follows this phrase in the goal line for a theorem.
export const proofGoal = 'A proof of';

/** @param {string} chapter @param {string} job */
export const behaviorGoal = (chapter, job) => Object.hasOwn(goals[chapter] ?? {}, job) ? goals[chapter][job] : '';
