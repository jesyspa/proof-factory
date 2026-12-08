// @ts-check
// The result each machine must deliver, independent of how it is built.
const numbers = {
  two: 'Return the number 2.',
  plusTwo: 'Return n plus two.',
  pred: 'Return the predecessor of n, or zero if n is zero.',
  double: 'Return twice n.',
  add: 'Add m and n, recursing on n.',
  mul: 'Multiply m and n.',
  iterate: 'Starting at x, apply f a total of n times.',
};
const lists = {
  nums: 'Return the list [0, 1].',
  length: 'Count the items in xs.',
  append: 'Return the items of xs followed by the items of ys.',
  plus: 'Add m and n, recursing on m.',
  map: 'Apply f to each item of xs, in the same order.',
  reverse: 'Return the items of xs in reverse order.',
};
const optionMap = 'Apply the function to the item inside the option, leaving an empty option empty.';
const optionBind = 'Return f applied to the item inside the option, or none if it is empty.';

/** @type {Record<string, Record<string, string>>} */
const goals = {
  Machines: {
    plus_one: 'Return n plus one.',
    plus_two: 'Return n plus two.',
    plus_three: 'Return n plus three.',
    sum: 'Add m and n.',
    double: 'Return twice n.',
    double_plus_one: 'Return twice n, plus one.',
    double_next: 'Return twice the number after n.',
    add_on: 'Add m and n.',
    escape: 'Return twice n, plus one.',
    double_twice: 'Double n, then double the result.',
    double_plus_one_twice: 'Double n and add one, then do the same to the result.',
    apply: 'Return f applied to n.',
    twice: 'Apply f to n, then apply f to the result.',
    add_four: 'Return n plus four.',
    compose: 'Return the function that applies g, then f.',
  },
  Naturals: {
    ...numbers,
    pred_or: 'Return the predecessor of n, or m if n is zero.',
    replace_zero: 'Return n if it is positive, or m if it is zero.',
    rebuild: 'Return n unchanged.',
  },
  Lists: lists,
  workshop_numbers: numbers,
  workshop_lists: { ...lists, revAcc: 'Return xs reversed in front of acc.' },
  Data: {
    negate: 'Return the opposite Boolean value.',
    both: 'Return true exactly when both inputs are true.',
    swap: 'Swap the two items in the pair.',
    curry: 'Apply f to the pair (a, b).',
    uncurry: 'Apply f to the two items in the pair, as separate arguments.',
    mirror: 'Keep the value and switch its tag from left to right or right to left.',
    sum_cases: 'Apply the matching function to the value on the left or right.',
    with_default: 'Return the item inside the option, or d if it is empty.',
    safe_pred: 'Return the predecessor of n in an option, or none at zero.',
    option_map: optionMap,
    distribute: 'Pair the first item with the tagged value and put the same tag on the whole pair.',
  },
  Inductive: {
    next: 'Advance the light: red to green, green to amber, amber to red.',
    single: 'Return a tree with one node holding x.',
    mirror: 'Mirror the tree by swapping the two subtrees at every node.',
    tree_map: 'Apply f to every value in the tree without changing its shape.',
    double: numbers.double,
  },
  Records: {
    origin: 'Return the point (0, 0).',
    swap: 'Swap the x and y coordinates of p.',
    step_right: 'Increase the x coordinate of p by one and keep y unchanged.',
    run_twice: 'Advance the counter from its starting value by two steps and return its reading.',
    count_up: 'Return a counter that starts at n and adds one at each step.',
  },
  FunctorsAndMonads: {
    option_bind: optionBind,
    chain_option: 'Apply f and then g to the item in box. Stop at the first missing value.',
    chain_again: 'Apply step twice to the item in box. Stop at the first missing value.',
    option_map: optionMap,
    map_then_bind: 'Apply change and then step to the item in box, or return none if box is empty.',
    append: lists.append,
    list_bind: 'Apply f to each item of xs and join the resulting lists in order.',
    all_pairs: 'For each x in xs, pair it with every y in ys, in order.',
    tick: 'Return the current counter reading and advance the counter by one.',
    state_bind: 'Run the first computation, then use its value and updated counter to run the next.',
    count_twice: 'Advance the counter twice and return both readings in order, before their advances.',
  },
  ContainerZones: {
    crate_map: 'Apply the function to the item in the crate.',
    option_map: optionMap,
    option_bind: optionBind,
    list_map: lists.map,
    map_crate: 'Apply the change to the item in the crate.',
    map_into_bind: 'Transform the item in the option with bind, leaving an empty option empty.',
    map_list: 'Apply the change to each list item in order.',
  },
};

/** @param {string} chapter @param {string} job */
export const behaviorGoal = (chapter, job) => Object.hasOwn(goals[chapter] ?? {}, job) ? goals[chapter][job] : '';
