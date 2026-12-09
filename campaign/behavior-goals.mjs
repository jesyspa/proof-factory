// @ts-check
// The result each machine must deliver, independent of how it is built.
const numbers = {
  two: 'Return the number 2.',
  plusTwo: 'Return the number plus two.',
  pred: 'Return the predecessor of n, or zero if n is zero.',
  double: 'Return twice the number.',
  add: 'Add m and n, recursing on n.',
  mul: 'Multiply m and n.',
  iterate: 'Starting at x, apply the function n times.',
};
const lists = {
  nums: 'Return the list [0, 1].',
  two_list: 'Return the list [m, n].',
  length: 'Count the values in the list.',
  append: 'Return the values of xs followed by the values of ys.',
  plus: 'Add m and n, recursing on m.',
  map: 'Use the function on each value of the list, in the same order.',
  reverse: 'Return the values of the list in reverse order.',
};
const vecs = {
  no_items: 'Return the row with no values.',
  one_item: 'Return the row whose only value is the one given.',
  first_item: 'Return the first value of the row.',
  rest_items: 'Return the row without its first value.',
  copies: 'Return a row holding the value the given number of times.',
  count: 'Count the values in the row.',
  map_all: 'Use the function on each value of the row, in the same order.',
  join: 'Return the values of xs followed by the values of ys.',
  pair_up: 'Pair the values of xs and ys, position by position.',
};
const optionMap = 'Use f on the value inside the option, leaving an empty option empty.';
const optionBind = 'Return f applied to the value inside the option, or none if it is empty.';

const choices = {
  pack: 'Pair the number with the flag.',
  copy: 'Pair the number with itself.',
  first_number: 'Return the first number of the pair.',
  sum_pair: 'Add the two numbers in the pair.',
  swap: 'Return a pair with the flag first and the number second.',
  negate: 'Return the other flag: false for true, and true for false.',
  flag_to_number: 'Return 0 for false and 1 for true.',
  to_number: 'Return the number, or 1 for true and 0 for false.',
  wrap: 'Put the number on the number side.',
  mirror: 'Move a number to the right side and a flag to the left side.',
  uncurry: 'Run the function on the two numbers in the pair, one at a time.',
  curry: 'Return a function that takes two numbers one at a time and runs the given function on them as a pair.',
  pred: 'Return the number one smaller, or 0 if it is 0.',
  both_true: 'Return true exactly when both inputs are true.',
  nothing: 'Return the option that holds no number.',
  try_pred: 'Return the number one smaller, or no number if it is 0.',
  or_default: 'Return the number in the option, or the fallback if it holds none.',
  try_pred_twice: 'Return the number two smaller, or no number if there is none.',
  is_zero: 'Return true exactly when the number is zero.',
  add: 'Add m and n by counting n down to 0.',
  is_even: 'Return true exactly when the number is even.',
  mul: numbers.mul,
};

const records = {
  origin: 'Return the point (0, 0).',
  swap: 'Swap the x and y coordinates of p.',
  step_right: 'Make the point with its x one bigger.',
  coord_sum: 'Add the x and y of the point.',
  add_points: 'Make a point whose x and y are the sums of the two points’ x and y.',
  advance: 'Make a counter that starts one step after the counter’s start and has the same step.',
  run_twice: 'Send out the number the counter reaches in two steps from its start.',
  count_up: 'Make a counter that starts at the number and goes up by one at each step.',
};

/** The entries of a table for the named jobs. @param {Record<string, string>} table @param {string[]} ids */
const only = (table, ...ids) => Object.fromEntries(ids.map((id) => [id, table[id]]));

/** @type {Record<string, Record<string, string>>} */
const goals = {
  Products: {
    ...only(records, 'coord_sum', 'step_right', 'add_points', 'run_twice', 'count_up', 'advance'),
    ...only(choices, 'pack', 'copy', 'first_number', 'sum_pair', 'swap', 'uncurry', 'curry'),
  },
  Records: records,
  Choices: only(choices, 'negate', 'both_true', 'flag_to_number', 'to_number', 'wrap', 'mirror', 'nothing', 'or_default'),
  Recursion: { ...only(choices, 'pred', 'try_pred', 'try_pred_twice', 'is_zero', 'add', 'is_even', 'mul'), ...only(numbers, 'iterate') },

  Stamps: {
    same: 'Return the value unchanged.',
    swap: 'Swap the two parts of the pair.',
    swap_numbers: 'Swap the number and the flag in the pair.',
    swap_back: 'Swap the two parts of the pair.',
    mirror: 'Move a value on the left side to the right side, and one on the right to the left.',
    twice: 'Use f on x, then use it on the result.',
    twice_both: 'Pair f used twice on n with g used twice on b.',
    compose: 'Return the function that uses g, then f.',
    flip: 'Return the function that takes its two inputs in the other order and hands them to the function it was given.',
    uncurry: 'Use the function on the two parts of the pair, one at a time.',
  },
  Machines: {
    pick_shape: 'Return the shape.',
    turn_shape: 'Turn the shape a quarter turn clockwise.',
    first_floor: 'Turn the shape, then paint it in the colour.',
    blue_arrow: 'Return a blue arrow turned a quarter turn clockwise.',
    plus_two: 'Return the number plus two.',
    plus_five: 'Return the number plus five.',
    shape_and_turn: 'Paint the shape and its turn in the colour, with the shape above its turn.',
    two_colours: 'Turn the shape, then paint it in c above the same turned shape painted in d.',
    badge_zone: 'Turn the shape, then stack it painted red above it painted blue.',
    two_badges: 'Turn each shape and paint it yellow, with the part for the first shape above the part for the second.',
    apply: 'Return the result of using the function on the shape.',
    twice: 'Use the function on the shape, then use it on the result.',
    paint_red: 'Return the function that paints a shape red.',
    paint_with: 'Return the function that paints a shape in the colour.',
    paint_any: 'Return the function that paints a shape in a colour, taking the colour first.',
    paint_maker: 'Return the function that paints a shape in a colour, taking the colour first.',
    use_both: 'Use the function on the colour, then on the shape.',
    pick_colour: 'Use the function on the colour only, leaving the shape to be given later.',
    one_colour_two_shapes: 'Paint both shapes in the colour, with the part for the first shape above the part for the second.',
  },
  Naturals: {
    ...numbers,
    pred_or: 'Return the predecessor of n, or m if n is zero.',
    replace_zero: 'Return n if it is positive, or m if it is zero.',
    rebuild: 'Return n unchanged.',
  },
  Lists: {
    ...lists,
    single: 'Return a tree with one branch holding the value.',
    mirror: 'Mirror the tree by swapping the two subtrees at every branch.',
    total: 'Add up all the numbers in the tree.',
  },
  Data: {
    negate: 'Return the opposite Boolean value.',
    both: 'Return true exactly when both inputs are true.',
    swap: 'Swap the two values in the pair.',
    curry: 'Use f on the pair (a, b).',
    uncurry: 'Use f on the two values in the pair, as separate inputs.',
    mirror: 'Keep the value and switch its tag from left to right or right to left.',
    sum_cases: 'Use the matching function on the value on the left or right.',
    with_default: 'Return the value inside the option, or d if it is empty.',
    safe_pred: 'Return the predecessor of n in an option, or none at zero.',
    option_map: optionMap,
    distribute: 'Pair the first value with the tagged value and put the same tag on the whole pair.',
  },
  Inductive: {
    next: 'Advance the light: red to green, green to amber, amber to red.',
    single: 'Return a tree with one branch holding the value.',
    mirror: 'Mirror the tree by swapping the two subtrees at every branch.',
    total: 'Add up all the numbers in the tree.',
    tree_map: 'Use f on every value in the tree without changing its shape.',
    double: numbers.double,
  },

  Operators: {
    with_default: 'Return the number inside the option, or the default if it is empty.',
    safe_pred: 'Return the number one less, or an empty option at zero.',
  },
  Indexed: vecs,
  Chains: {
    option_map: 'Use the function on the number inside the option, leaving an empty option empty.',
    step_twice: 'Use the function on the number and then on its result. An empty option stops it there.',
    and_then: 'Use the function on the value inside, or return none if it is empty.',
    three_steps: 'Use the function three times, starting from the number. Stop at the first missing value.',
    add_maybe: 'Add the two numbers, or return none if either is empty.',
    for_each: 'Use the function on each value of the list and join the resulting lists in order.',
    all_pairs: 'For each value of the first list, pair it with every value of the second, in order.',
    tick: 'Return the current count and add one to it.',
    run_tick: 'Run tick from the given count.',
    pass_count: 'Run the earlier computation, then run what the function makes from its value, counting on from where it stopped.',
    count_twice: 'Read the count twice, adding one each time, and return the two readings in order.',
  },
  FunctorsAndMonads: {
    option_bind: optionBind,
    chain_option: 'Use f and then g on the value in box. Stop at the first missing value.',
    chain_again: 'Use step twice on the value in box. Stop at the first missing value.',
    option_map: optionMap,
    map_then_bind: 'Use change and then step on the value in box, or return none if box is empty.',
    append: lists.append,
    list_bind: 'Use f on each entry of xs and join the resulting lists in order.',
    all_pairs: 'For each value of the first list, pair it with every value of the second, in order.',
    tick: 'Return the current counter reading and advance the counter by one.',
    state_bind: 'Run the earlier computation, then use its value and updated counter to run the next.',
    count_twice: 'Advance the counter twice and return both readings in order, before their advances.',
  },
  ContainerZones: {
    crate_map: 'Apply the function to the value in the crate.',
    option_map: optionMap,
    option_bind: optionBind,
    list_map: lists.map,
    map_crate: 'Apply the change to the value in the crate.',
    map_into_bind: 'Transform the value in the option with bind, leaving an empty option empty.',
    map_list: 'Apply the change to each list value in order.',
  },
};

/** @param {string} chapter @param {string} job */
export const behaviorGoal = (chapter, job) => Object.hasOwn(goals[chapter] ?? {}, job) ? goals[chapter][job] : '';
