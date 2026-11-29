import { spine } from './terms.mjs';

export const atom = 1024, call = 1023, equality = 50, arrow = 25;
const infix = new Map([
  ['Eq', [' = ', 3, equality, false]],
  ['And', [' ∧ ', 2, 35, true]],
  ['Or', [' ∨ ', 2, 30, true]],
  ['Iff', [' ↔ ', 2, 20, false]],
  ['Prod', [' × ', 2, 35, true]],
  ['Sum', [' ⊕ ', 2, 30, true]],
]);

// Not is a leading parser: its operand extends through applications and equality.
export function logicNotation(head, args, render) {
  if (head.tag !== 'const') return;
  if (head.name === 'Not' && args.length === 1) return [`¬${render(args[0], 40)}`, 40];
  const rule = infix.get(head.name);
  if (!rule || args.length !== rule[1]) return;
  const [op, , prec, rightAssoc] = rule;
  const [left, right] = args.slice(-2);
  return [`${render(left, prec + 1)}${op}${render(right, prec + (rightAssoc ? 0 : 1))}`, prec];
}

// Omit a quantifier's type only if a local function applied to the variable
// supplies it. Recurse through notation with no hidden type arguments.
export function inferBinder(v, body, inScope) {
  if (body.tag === 'pi') return inferBinder(v, body.domain, inScope) || inferBinder(v, body.body, inScope);
  const [head, args] = spine(body);
  if (head.tag === 'var') return inScope(head) && args[0] === v;
  return head.tag === 'const' && ['And', 'Or', 'Iff', 'Not'].includes(head.name) &&
    args.some((arg) => inferBinder(v, arg, inScope));
}
