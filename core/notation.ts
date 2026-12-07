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

// A machine's definition lives in the core under a name no prelude, declared
// type or player-written name can take, since ':' is not an identifier
// character. Everything the player sees uses the bare name.
const FLOOR = 'floor:';
export const floorConstant = (name: string) => `${FLOOR}${name}`;
export const isFloorConstant = (name: string) => name.startsWith(FLOOR);
export const shownName = (name: string): string => isFloorConstant(name) ? name.slice(FLOOR.length) : name;

// A numeral is a constant named by its decimal digits; see Core.declaration.
export const numeral = (name: string) => /^(0|[1-9][0-9]*)$/.test(name);

// The board names these constants by what they do, with the symbol of the
// connective they belong to. Match arms use their constructor's word. A
// `Classical.em` block names its own proposition in place of `p` once known.
const words: ReadonlyMap<string, [word: string, symbol?: string]> = new Map<string, [string, string?]>([
  ['True.intro', ['trivial', '⊤']],
  ['And.intro', ['both', '∧']], ['And.left', ['first', '∧']], ['And.right', ['second', '∧']],
  ['Or.inl', ['left', '∨']], ['Or.inr', ['right', '∨']], ['Classical.em', ['p or ¬p', '∨']],
  ['Iff.intro', ['both ways', '↔']], ['Iff.mp', ['forwards', '↔']], ['Iff.mpr', ['backwards', '↔']],
  ['Exists.intro', ['example', '∃']],
  ['Eq.refl', ['same', '=']], ['Eq.symm', ['flip', '=']], ['Eq.trans', ['chain', '=']], ['congrArg', ['both sides', '=']],
  ['Nat.succ', ['+1']],
  ['Prod.mk', ['pair', '×']], ['Prod.fst', ['first', '×']], ['Prod.snd', ['second', '×']],
  ['Sum.inl', ['left', '⊕']], ['Sum.inr', ['right', '⊕']],
  ['Option.some', ['some']], ['Option.none', ['none']],
  ['List.cons', ['add front']], ['List.nil', ['empty']],
]);
export const boardWords: ReadonlyMap<string, string> = new Map([...words].map(([name, [word]]) => [name, word]));

// Blocks otherwise show a constant's name, knowing nothing about what it
// means, except that the arithmetic constants show as their operator, as Lean
// writes them. A numeral's name is already how Lean writes it.
const arithmetic = new Set(['Nat.add', 'Nat.mul', 'Nat.le', 'Nat.lt']);
export const blockLabel = (name: string): string => words.get(name)?.[0] ?? ((arithmetic.has(name) && infix.get(name)?.[0].trim()) || shownName(name));
export const blockSymbol = (name: string): string | undefined => words.get(name)?.[1];
export const armLabel = (ctor: string): string => words.get(ctor)?.[0] ?? ctor.split('.').at(-1)!;

// Terms show a constant's name the same way, except that `Nat.zero` shows as
// `0`, as Lean writes the numeral.
export const termName = (name: string): string => name === 'Nat.zero' ? '0' : shownName(name);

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
