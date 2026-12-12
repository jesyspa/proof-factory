import { spine } from './terms.ts';
import type { Term, Var } from './terms.ts';
export type Infix = [op: string, arity: number, prec: number, assoc?: 'left' | 'right'];

export const atom = 1024, call = 1023, equality = 50, arrow = 25;
// Lean's precedences; `left` and `right` say which side may hold the same operator.
const infix: ReadonlyMap<string, Infix> = new Map([
  ['Eq', [' = ', 3, equality]],
  ['And', [' ∧ ', 2, 35, 'right']],
  ['Or', [' ∨ ', 2, 30, 'right']],
  ['Iff', [' ↔ ', 2, 20]],
  ['Prod', [' × ', 2, 35, 'right']],
  ['Sum', [' ⊕ ', 2, 30, 'right']],
  ['Nat.add', [' + ', 2, 65, 'left']],
  ['Nat.mul', [' * ', 2, 70, 'left']],
  ['Nat.le', [' ≤ ', 2, equality]],
  ['Nat.lt', [' < ', 2, equality]],
]);

// A board's definition lives in the core under a name no prelude, declared
// type or player-written name can take, since ':' is not an identifier
// character. Everything the player sees uses the bare name.
const FLOOR = 'floor:';
export const floorConstant = (name: string) => `${FLOOR}${name}`;
export const isFloorConstant = (name: string) => name.startsWith(FLOOR);
export const shownName = (name: string): string => isFloorConstant(name) ? name.slice(FLOOR.length) : name;

// A numeral is a constant named by its decimal digits; see Core.declaration.
export const numeral = (name: string) => /^(0|[1-9][0-9]*)$/.test(name);

// The board's words for these constants, with the symbol of the connective
// they belong to. A theorem is named by its statement, which its palette entry
// shows; its block on the board has no title, because its output shows what it
// proves. A constant that Lean users know by a short name (`refl`, `cons`,
// `map`) keeps that name, and the rest say what they do. Match arms use their constructor's word. A
// `Classical.em` block shows its proposition, as `q ∨ ¬q`, once one is known.
// Names without a dot, other than `congrArg`, are jobs, whose finished boards
// are blocks of later jobs.
const words: ReadonlyMap<string, [word: string, symbol?: string]> = new Map<string, [string, string?]>([
  ['True.intro', ['trivial', '⊤']],
  ['And.intro', ['both', '∧']], ['And.left', ['first', '∧']], ['And.right', ['second', '∧']],
  ['Or.inl', ['left', '∨']], ['Or.inr', ['right', '∨']], ['Classical.em', ['excluded middle', '∨']],
  ['Iff.intro', ['both ways', '↔']], ['Iff.mp', ['forwards', '↔']], ['Iff.mpr', ['backwards', '↔']],
  ['Exists.intro', ['witness', '∃']],
  ['Eq.refl', ['refl', '=']], ['Eq.symm', ['symm', '=']], ['Eq.trans', ['trans', '=']], ['congrArg', ['congrArg', '=']],
  ['Nat.succ', ['+1']],
  ['Shape.triangle', ['triangle']], ['Shape.square', ['square']], ['Shape.arrow', ['arrow']], ['Shape.turn', ['turn']],
  ['Color.red', ['red']], ['Color.blue', ['blue']], ['Color.yellow', ['yellow']], ['Image.paint', ['paint']], ['Image.stack', ['stack']],
  ['Design.plain', ['plain']], ['Design.solid', ['solid']], ['Design.duo', ['duo']],
  ['Prod.mk', ['pair', '×']], ['Prod.fst', ['first', '×']], ['Prod.snd', ['second', '×']],
  ['Sum.inl', ['left', '⊕']], ['Sum.inr', ['right', '⊕']],
  ['Option.some', ['some']], ['Option.none', ['none']],
  ['List.cons', ['cons']], ['List.nil', ['empty']], ['List.append', ['join']],
  ['Nat.zero', ['0']], ['Nat.le.refl', ['refl', '≤']], ['Nat.le.step', ['step', '≤']],
  ['Bool.false', ['false']], ['Bool.true', ['true']], ['Unit.unit', ['unit']],
  ['Even.zero', ['0 is even']], ['Even.step', ['n + 2 is even']],
  ['Light.red', ['red']], ['Light.amber', ['amber']], ['Light.green', ['green']],
  ['Batch.copies', ['copies']], ['Box.mk', ['box']],
  ['Vec.cons', ['cons']], ['Vec.nil', ['empty']],
  ['Tree.leaf', ['leaf']], ['Tree.node', ['branch']],
  ['Point.mk', ['point']], ['Point.x', ['x']], ['Point.y', ['y']],
  ['Order.mk', ['order']], ['Order.color', ['color']], ['Order.shape', ['shape']], ['Order.count', ['count']],
  ['Counter.mk', ['counter']], ['Counter.start', ['start']], ['Counter.step', ['step']],
  ['State.mk', ['state']], ['State.run', ['run']],

  ['match_and', ['swap', '∧']],
  ['paint_with', ['paint with']], ['paint_any', ['paint any']], ['paint_maker', ['paint maker']], ['paint_pair', ['paint pair']],
  ['two', ['two']], ['plusTwo', ['+2']], ['pred', ['−1']], ['add', ['add']], ['double', ['double']], ['mul', ['multiply']],
  ['succ_congr', ['∀ a b, a = b → a + 1 = b + 1']], ['zero_add', ['∀ n, 0 + n = n']], ['succ_add', ['∀ m n, m + 1 + n = m + n + 1']], ['add_comm', ['∀ m n, m + n = n + m']],
  ['iterate', ['repeat']], ['negate', ['not']], ['flag_to_number', ['flag as number']], ['swap', ['swap']], ['try_pred', ['−1 if possible']], ['both_true', ['both true']],
  ['length', ['length']], ['append', ['join']], ['map', ['map']],
  ['append_nil', ['join with empty']], ['reverse', ['reverse']],
  ['reverse_append_singleton', ['∀ xs x, reverse (join xs [x]) = cons x (reverse xs)']],
  ['next', ['next light']], ['single', ['single']], ['mirror', ['mirror']],
  ['count_up', ['count up']], ['run_twice', ['step twice']], ['tick', ['tick']],
  ['and_then', ['and then']], ['for_each', ['for each']], ['pass_count', ['state and then']],
  ['option_map', ['option map']], ['option_bind', ['option bind']], ['list_bind', ['list bind']], ['state_bind', ['state bind']],
]);
export const boardWords: ReadonlyMap<string, string> = new Map([...words].map(([name, [word]]) => [name, word]));

// Blocks otherwise show a constant's name, knowing nothing about what it
// means, except that the arithmetic constants show as their operator, as Lean
// writes them. A numeral's name is already how Lean writes it.
const arithmetic = new Set(['Nat.add', 'Nat.mul', 'Nat.le', 'Nat.lt']);
export const blockLabel = (name: string): string => words.get(shownName(name))?.[0] ?? ((arithmetic.has(name) && infix.get(name)?.[0].trim()) || shownName(name));
export const blockSymbol = (name: string): string | undefined => words.get(shownName(name))?.[1];
export const armLabel = (ctor: string): string => words.get(ctor)?.[0] ?? ctor.split('.').at(-1)!;

// Terms show a constant's name the same way, except that `Nat.zero` shows as
// `0`, as Lean writes the numeral.
export const termName = (name: string): string => name === 'Nat.zero' ? '0' : shownName(name);

// The board's printed terms say what the palette says. `Classical.em` keeps its
// name: its words stand for the claim it is applied to. A name of several words
// holds together where a long tag is shortened or wrapped.
export const boardName = (name: string): string =>
  name === 'Classical.em' ? name : blockLabel(name).replaceAll(' ', '\u00a0');

// Not is a leading parser: its operand extends through applications and equality.
export function logicNotation(head: Term, args: readonly Term[], render: (t: Term, min?: number) => string): [string, number] | undefined {
  if (head.tag !== 'const') return;
  if (head.name === 'Not' && args.length === 1) return [`¬${render(args[0], 40)}`, 40];
  const rule = infix.get(head.name);
  if (!rule || args.length !== rule[1]) return;
  const [op, , prec, assoc] = rule;
  const [left, right] = args.slice(-2);
  return [`${render(left, prec + (assoc === 'left' ? 0 : 1))}${op}${render(right, prec + (assoc === 'right' ? 0 : 1))}`, prec];
}

// Omit a quantifier's type only if a local function applied to the variable
// supplies it. Recurse through notation with no hidden type arguments.
export function inferBinder(v: Var, body: Term, inScope: (v: Var) => boolean): boolean {
  if (body.tag === 'pi') return inferBinder(v, body.domain, inScope) || inferBinder(v, body.body, inScope);
  const [head, args] = spine(body);
  if (head.tag === 'var') return inScope(head) && args[0] === v;
  return head.tag === 'const' && ['And', 'Or', 'Iff', 'Not'].includes(head.name) &&
    args.some((arg) => inferBinder(v, arg, inScope));
}
