// @ts-check
import { spine } from './terms.mjs';
/** @typedef {import('./term-types.mjs').Term} Term */
/** @typedef {import('./term-types.mjs').Var} Var */
/** @typedef {[op: string, arity: number, prec: number, assoc?: 'left' | 'right']} Infix */

export const atom = 1024, call = 1023, equality = 50, arrow = 25;
// Lean's precedences; `left` and `right` say which side may hold the same operator.
/** @type {ReadonlyMap<string, Infix>} */
const infix = new Map([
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
/** @param {string} name */
export const floorConstant = (name) => `${FLOOR}${name}`;
/** @param {string} name */
export const isFloorConstant = (name) => name.startsWith(FLOOR);
/** @param {string} name @returns {string} */
export const shownName = (name) => isFloorConstant(name) ? name.slice(FLOOR.length) : name;

// A numeral is a constant named by its decimal digits; see Core.declaration.
/** @param {string} name */
export const numeral = (name) => /^(0|[1-9][0-9]*)$/.test(name);

// Blocks show a constant's name, knowing nothing about what it means, except
// here: the arithmetic constants show as their operator, as Lean writes them.
// A numeral's name is already how Lean writes it.
const arithmetic = new Set(['Nat.add', 'Nat.mul', 'Nat.le', 'Nat.lt']);
/** @param {string} name @returns {string} */
export const blockLabel = (name) => (arithmetic.has(name) && infix.get(name)?.[0].trim()) || shownName(name);

// Terms show a constant's name the same way, except that `Nat.zero` shows as
// `0`, as Lean writes the numeral.
/** @param {string} name @returns {string} */
export const termName = (name) => name === 'Nat.zero' ? '0' : shownName(name);

// Not is a leading parser: its operand extends through applications and equality.
/**
 * @param {Term} head @param {readonly Term[]} args
 * @param {(t: Term, min?: number) => string} render
 * @returns {[string, number] | undefined}
 */
export function logicNotation(head, args, render) {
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
/** @param {Var} v @param {Term} body @param {(v: Var) => boolean} inScope @returns {boolean} */
export function inferBinder(v, body, inScope) {
  if (body.tag === 'pi') return inferBinder(v, body.domain, inScope) || inferBinder(v, body.body, inScope);
  const [head, args] = spine(body);
  if (head.tag === 'var') return inScope(head) && args[0] === v;
  return head.tag === 'const' && ['And', 'Or', 'Iff', 'Not'].includes(head.name) &&
    args.some((arg) => inferBinder(v, arg, inScope));
}
