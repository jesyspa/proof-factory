import { blockLabel } from './notation.ts';

// A small block's label: its type's symbol and a letter for the constructor
// or projection, or Lean's own notation where it has one. Hand-written; a
// constant missing here shows its usual label.
const short = new Map([
  ['And.intro', '∧I'], ['And.left', '∧L'], ['And.right', '∧R'],
  ['Or.inl', '∨l'], ['Or.inr', '∨r'],
  ['Iff.intro', '↔I'], ['Iff.mp', '↔mp'], ['Iff.mpr', '↔mpr'],
  ['Exists.intro', '∃I'], ['Exists.elim', '∃E'],
  ['Eq.refl', '=R'], ['Eq.symm', '=S'], ['Eq.trans', '=T'],
  ['Prod.mk', '(,)'], ['Prod.fst', '.1'], ['Prod.snd', '.2'],
  ['Sum.inl', '⊕l'], ['Sum.inr', '⊕r'],
  ['Unit.unit', '()'],
  ['List.nil', '[]'], ['List.cons', '::'],
  ['Nat.le.refl', '≤R'], ['Nat.le.step', '≤S'],
]);

export const shortLabel = (name: string) => short.get(name) ?? blockLabel(name);
