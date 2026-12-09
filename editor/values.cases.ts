import assert from 'node:assert/strict';
import test from 'node:test';
import { readChapter } from '../campaign/read.mjs';
import { parseChapter } from '../campaign/schema.mjs';
import { Shift } from './level.ts';
import { exampleInputs, exampleLabel, hasTypeInput, toolInputs, valueExamples, wireValues } from './values.ts';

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
});

test('an example is named as the board writes it', () => {
  const { result } = shift.sceneBoard(0, { statement: '(f : Nat → Nat) : Nat', term: '_' });
  const label = () => exampleLabel(shift, 0, '(f : Nat → Nat) : Nat', { f: 'fun x => Nat.succ x' }, result.core);
  // A name the board does not show stays out of the example.
  assert.equal(label(), 'x ↦ x + 1');
  shift.level(0).showNames = ['f'];
  assert.equal(label(), 'f = x ↦ x + 1');
  delete shift.level(0).showNames;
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

test('a fed function shows what it makes, inside its zone and on the output', () => {
  const statement = '(m : Nat) : Nat → Nat → Nat';
  const { machine, result } = shift.sceneBoard(0, { statement, term: 'fun a b => Nat.add a (Nat.add b m)' });
  const values = wireValues(machine, result.machines.at(-1)!, result.core,
    exampleInputs(shift, 0, statement, { m: '3' }), toolInputs(shift, 0, statement, ['1', '4']));
  assert.deepEqual([...values.values()].sort(), ['1', '1, 4 → 8', '3', '4', '7', '8']);
});

test('a job with a type input has no examples', () => {
  assert.equal(hasTypeInput(shift, 0, '(α : Type) (a : α) : α'), true);
  assert.equal(hasTypeInput(shift, 0, '(F : Type → Type) (a : Nat) : Nat'), true);
  assert.equal(hasTypeInput(shift, 0, '(m : Nat) : Nat'), false);
});
