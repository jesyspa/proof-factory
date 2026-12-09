import assert from 'node:assert/strict';
import test from 'node:test';
import { readChapter } from '../campaign/read.mjs';
import { paletteShapeProblems } from '../campaign/lints.mjs';
import { parseStatement } from '../campaign/solution.mjs';
import { Shift } from './level.ts';

const chapter = readChapter('fixtures/omega.json');
const shift = new Shift(chapter);
const at = (id: string) => chapter.levels.findIndex((l) => l.id === id);
const lean = (id: string) => shift.check(at(id), shift.machine(at(id), { solution: true })).machines.at(-1)!.verdict.lean;

test('a statement may bind types with a dependent arrow', () => {
  const { type } = parseStatement(': (α β : Type) → α → β → α × β');
  assert.equal(type.tag, 'forall');
  assert.deepEqual((type as { binders: { name: string }[] }).binders.map((b) => b.name), ['α', 'β']);
  assert.equal(parseStatement('(F : Type → Type) : (α : Type) → F α').type.tag, 'forall');
});

test('a def whose value is a type completes without hand-written cases', () => {
  for (const id of ['Pair', 'Comp', 'Twice', 'ListLists']) {
    const i = at(id), result = shift.check(i, shift.machine(i, { solution: true }));
    assert.deepEqual(result.machines.at(-1)!.verdict.errors, [], id);
    assert.ok(shift.solved(i, result), id);
  }
});

test('type-valued examples read as applications', () => {
  const inputs = shift.target(at('Comp')).examples.map((e) => `${e.input} = ${e.expected}`);
  assert.ok(inputs.includes('Comp Option List Bool = Option (List Bool)'), inputs.join('; '));
});

test('a wrong type operator gets a counterexample', () => {
  const i = at('Comp');
  const wrong = structuredClone(chapter);
  wrong.levels[i].solution = 'fun α => F α';
  const result = shift.check(i, new Shift(wrong).machine(i, { solution: true }));
  assert.ok(!shift.solved(i, result));
  assert.ok(shift.counterexample(i, result));
});

test('a bare type former is not eta-expanded', () => {
  assert.match(lean('ListLists')!, /Twice List\n/);
});

test('a theorem cannot have a type former as its type', () => {
  const [pair] = chapter.levels;
  assert.deepEqual(paletteShapeProblems(pair).filter((p) => p.field === 'kind'), []);
  assert.deepEqual(paletteShapeProblems({ ...pair, kind: 'theorem', statement: ': Type → Type' }).filter((p) => p.field === 'kind').length, 1);
});
