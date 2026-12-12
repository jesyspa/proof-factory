import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { readable } from '../campaign/behavior.mjs';
import { inputNames } from '../campaign/names.mjs';
import { readChapter } from '../campaign/read.mjs';
import { parseChapter } from '../campaign/schema.mjs';
import { Shift } from './level.ts';
import { exampleInputs, exampleLabel, hasTypeInput, hidesExamples, readableRows, toolInputs, valueExamples, wireValues } from './values.ts';

const shift = new Shift(readChapter('fixtures/values.json'));
function carried(statement: string, term: string, example: Record<string, string>) {
  const { machine, result } = shift.sceneBoard(0, { statement, term });
  return [...wireValues(machine, result.machines.at(-1)!, result.core, exampleInputs(shift, 0, statement, example)).values()].sort();
}

test('wires carry the values an example gives', () => {
  assert.deepEqual(carried('(m : Nat) : Nat', 'Nat.succ (Nat.succ m)', { m: '3' }), ['3', '4', '5']);
  // What waits on a missing wire has no value.
  assert.deepEqual(carried('(m : Nat) : Nat', 'Nat.add m (Nat.succ _)', { m: '3' }), ['3']);
  assert.deepEqual(carried('(m : Nat) : Nat', 'Nat.succ m', {}), []);
});

test('only the arm an example takes has values', () => {
  const term = 'match m with\n  | Nat.zero => Nat.succ 7\n  | Nat.succ k => Nat.succ (Nat.succ k)';
  assert.deepEqual(carried('(m : Nat) : Nat', term, { m: '3' }), ['2', '3', '3', '4', '4']);
});

test('an arm input shows its value before it is wired', () => {
  assert.deepEqual(carried('(m : Nat) : Nat', 'match m with\n  | Nat.zero => _\n  | Nat.succ k => _', { m: '3' }), ['2', '3']);
});

test('a zone used in place passes values inside', () => {
  assert.deepEqual(carried('(m : Nat) : Nat', '(fun x => Nat.succ x) (Nat.succ m)', { m: '3' }), ['3', '4', '4', '5', '5']);
  // A blueprint's input has no one value.
  assert.deepEqual(carried('(m : Nat) : Nat', 'let f := fun x => Nat.succ x; f m', { m: '3' }), ['3', '4']);
  // Nor do the pipes inside it that only take values from outside.
  assert.deepEqual(carried('(m : Nat) : Nat', 'let f := fun x => Nat.add x (Nat.succ m); f m', { m: '3' }), ['3', '7']);
});

test('scene values name inputs of the statement', () => {
  const chapter = structuredClone(shift.chapter);
  chapter.scenes![0].beats[0].board!.values = { n: '3' };
  assert.throws(() => new Shift(parseChapter(chapter, 'values')).validate(), /values: no input n/);
});

test('only def jobs take examples, and of their own inputs', () => {
  const chapter = structuredClone(shift.chapter);
  chapter.levels[0].values = [{ m: '3' }];
  assert.throws(() => new Shift(parseChapter(chapter, 'values')).validate(), /values\[0\]: no input m/);
  chapter.levels[0].kind = 'theorem';
  assert.throws(() => parseChapter(chapter, 'values'), /only a def job has examples/);
});

test('a shift with values is valid', () => { new Shift(readChapter('fixtures/values.json')).validate(); });

test('an example can hand an earlier job to an input', () => {
  const chapter = structuredClone(shift.chapter);
  chapter.levels.push({ ...chapter.levels[0], id: 'apply', statement: '(f : Nat → Nat) (n : Nat) : Nat', start: '_', solution: 'f n',
    allows: { ...chapter.levels[0].allows, constants: [], build: true }, values: [{ f: 'add_one', n: '3' }], showNames: ['n'] });
  const later = new Shift(parseChapter(chapter, 'values'));
  const { core, machines } = later.check(1, later.machine(1, { solution: true }));
  assert.deepEqual(valueExamples(later, 1, core, machines.at(-1)!.verdict.definition!.name).map((e) => [e.input, e.expected]),
    [['add_one, n = 3', '4']]);
});

test('a fed function shows what it makes on the output only', () => {
  const statement = '(m : Nat) : Nat → Nat → Nat';
  const { machine, result } = shift.sceneBoard(0, { statement, term: 'fun a b => Nat.add a (Nat.add b m)' });
  const values = wireValues(machine, result.machines.at(-1)!, result.core,
    exampleInputs(shift, 0, statement, { m: '3' }), toolInputs(shift, 0, statement, ['1', '4']));
  assert.deepEqual([...values.values()].sort(), ['1, 4 → 8']);
});

test('a type input needs authored labels to show examples', () => {
  assert.equal(hasTypeInput(shift, 0, '(α : Type) (a : α) : α'), true);
  assert.equal(hasTypeInput(shift, 0, '(F : Type → Type) (a : Nat) : Nat'), true);
  assert.equal(hasTypeInput(shift, 0, '(m : Nat) : Nat'), false);
});

test('a labeled example can specialize a type input and run a step', () => {
  const chapter = structuredClone(shift.chapter);
  chapter.levels = [{ ...chapter.levels[0], id: 'apply', statement: '(α : Type) (v : α) (step : α → Nat) : Nat',
    start: '_', solution: 'step v', allows: { constants: [], build: true },
    values: [{ α: 'Nat', v: '3', step: 'fun x => Nat.succ x' }], exampleLabels: ['Nat: 3, then the next number'] }];
  const later = new Shift(parseChapter(chapter, 'values'));
  const { statement } = later.level(0);
  const { core, machines } = later.check(0, later.machine(0, { solution: true }));
  assert.deepEqual(readableRows(later, 0, statement, core), [0]);
  const [example] = valueExamples(later, 0, core, machines.at(-1)!.verdict.definition!.name);
  assert.equal(example.expected, '4');
  delete chapter.levels[0].exampleLabels;
  assert.ok(hidesExamples(new Shift(parseChapter(chapter, 'values')), 0, statement));
});

const campaignChapters = (ids: string[]) => (JSON.parse(readFileSync(new URL('../campaign/campaign.json', import.meta.url), 'utf8')).chapters as string[])
  .map((file) => readChapter(file)).filter((chapter) => ids.includes(chapter.id));

test('an example function never reuses the name of an input', () => {
  for (const chapter of campaignChapters(['Functions', 'Products', 'NaturalNumbersAndRecursion', 'Polymorphism', 'FunctorsAndMonads', 'ListsAndTrees'])) {
    for (const { id, statement, values = [] } of chapter.levels) {
      for (const row of values) for (const [, binder] of Object.values(row).join(' ').matchAll(/\bfun (\w+) =>/g))
        assert.ok(!inputNames(statement).includes(binder), `${chapter.id}/${id}`);
    }
  }
});

test('examples use only forms the player has met, and a type input leaves none', () => {
  const shown = new Map<string, number>();
  for (const chapter of campaignChapters(['Products', 'NaturalNumbersAndRecursion', 'Polymorphism', 'FunctorsAndMonads', 'ListsAndTrees', 'TypeOperators'])) {
    const shift = new Shift(chapter);
    for (const [i, level] of chapter.levels.entries()) {
      if (level.kind !== 'def' || !['three_steps', 'tick', 'pass_count', 'no_items', 'switch', 'for_each', 'with_default', 'add'].includes(level.id)) continue;
      const examples = shift.target(i).examples;
      shown.set(level.id, examples.length);
      for (const e of examples) assert.ok(readable(e.input) && readable(e.expected), `${level.id}: ${e.input}`);
      if (hidesExamples(shift, i, level.statement)) assert.deepEqual(examples, [], level.id);
    }
  }
  // Examples that need Lean's match or field syntax drop out; the rest stay.
  assert.equal(shown.get('tick'), 0);
  assert.equal(shown.get('three_steps'), 2);
  assert.ok(shown.get('with_default')! > 0);
});

test('polymorphic jobs can opt into authored concrete examples', () => {
  const chapter = structuredClone(shift.chapter);
  chapter.levels = [{ ...chapter.levels[0], id: 'keep', statement: '(α : Type) (x : α) : α',
    start: '_', solution: 'x', values: [{ α: 'Nat', x: '2' }, { α: 'Bool', x: 'Bool.true' }] }];
  for (const showTypeExamples of [false, true]) {
    chapter.levels[0].showTypeExamples = showTypeExamples;
    const later = new Shift(parseChapter(chapter, 'values'));
    const { statement, values } = later.level(0);
    const result = later.check(0, later.machine(0, { solution: true }));
    assert.deepEqual(readableRows(later, 0, statement, result.core), showTypeExamples ? [0, 1] : []);
    assert.equal(later.target(0).examples.length, showTypeExamples ? 2 : 0);
    for (const row of values!) assert.equal(later.outcome(0, result, row)?.ok, true);
  }
});

test('a level whose examples all need Lean syntax offers none to pick', () => {
  const chapter = structuredClone(shift.chapter);
  const step = 'fun x => match x with | Nat.zero => Nat.zero | Nat.succ k => k';
  chapter.levels = [{ ...chapter.levels[0], id: 'use', statement: '(f : Nat → Nat) : Nat', start: '_', solution: 'f 3',
    allows: { ...chapter.levels[0].allows, constants: [], build: true, numerals: true }, values: [{ f: step }] }];
  const later = new Shift(parseChapter(chapter, 'values'));
  const i = 0;
  const { statement, values = [] } = later.level(i);
  const rows = readableRows(later, i, statement, later.check(i, later.machine(i, { solution: true })).core);
  assert.ok(values.length > 0);
  assert.deepEqual(rows, []);
});
