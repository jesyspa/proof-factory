import assert from 'node:assert/strict';
import test from 'node:test';
import { leanAccepts } from '../core/lean-batch.ts';
import { Shift } from '../editor/level.ts';
import { elaborateWorkspace } from '../editor/workspace.ts';
import { nightlyTest } from '../test-support/nightly.ts';
import { readChapter as load, readChapters } from './read.mjs';

// Import the candidate separately so victory is still judged against the job's reference.
function checkProgram(chapter, id, solution, wins = false) {
  const i = chapter.levels.findIndex((job) => job.id === id);
  assert.notEqual(i, -1, id);
  // Keep the full chapter when its zone registry names later jobs.
  const prefix = chapter.zones ? chapter : { ...chapter, levels: chapter.levels.slice(0, i + 1) };
  const candidate = structuredClone(prefix);
  candidate.levels[i].solution = solution;

  const shift = new Shift(prefix);
  const result = shift.check(i, new Shift(candidate).machine(i, { solution: true }));
  const { verdict } = result.machines.at(-1);
  assert.deepEqual(verdict.errors, []);
  assert.ok(verdict.lean && result.core.convertible(verdict.definition.type, shift.reference(i).type));
  assert.equal(shift.solved(i, result), wins);
  return shift.counterexample(i, result);
}

const staleState = load('functors-monads.json').levels.find((l) => l.id === 'state_bind').solution
  .replace('State.run (f x) next', 'State.run (f x) s');
const leftRecursiveAdd = 'match m with\n| Nat.zero => n\n| Nat.succ k => Nat.succ (add k n)';
const rightRecursivePlus = 'match n with\n| Nat.zero => m\n| Nat.succ k => Nat.succ (plus m k)';

const regressions = {
  'data.json': [['both', 'a'], ['both', 'b'], ['option_map', 'Option.none']],
  'inductive.json': [['tree_map', 'Tree.leaf']],
  'records.json': [['run_twice', 'Counter.start c']],
  'functors-monads.json': [
    ['list_bind', 'List.nil'], ['state_bind', staleState],
    ['chain_again', 'option_bind _ _ box (fun x => step x)'],
  ],
  'naturals.json': [['add', leftRecursiveAdd]],
  'lists.json': [['plus', rightRecursivePlus]],
  'cub-fp-2026/numbers.json': [['add', leftRecursiveAdd]],
  'cub-fp-2026/lists.json': [['revAcc', 'acc']],
};

for (const [file, programs] of Object.entries(regressions)) {
  const chapter = load(file);
  for (const [id, solution] of programs) {
    const register = file === 'data.json' && id === 'both' ? test : nightlyTest;
    register(`${chapter.id}/${id} rejects ${solution.split('\n')[0]}`, () => checkProgram(chapter, id, solution));
  }
}

test('a well-typed definition without cases cannot win', () => {
  const chapter = load('naturals.json');
  const two = chapter.levels.find((l) => l.id === 'two');
  chapter.levels = [{ ...two, id: 'uncovered' }];
  assert.equal(checkProgram(chapter, 'uncovered', two.solution), null);
});

nightlyTest('every definition in every campaign has a separate target and reference examples', () => {
  for (const chapter of [...readChapters(), load('implication.json'), ...readChapters('cub-fp-2026/')]) {
    const shift = new Shift(chapter);
    for (const [i, job] of chapter.levels.entries()) {
      if (job.kind !== 'def') continue;
      const target = shift.target(i);
      assert.ok(target.goal && (target.examples.length || job.values), `${chapter.id}/${job.id}`);
    }
  }
});

nightlyTest('feedback shows a small failing example with numerals, lists and functions', () => {
  const example = checkProgram(load('lists.json'), 'append', 'xs');
  assert.deepEqual(example, { input: 'α = Nat, xs = [], ys = [1, 3]', actual: '[]', expected: '[1, 3]', scope: undefined });
  const map = checkProgram(load('lists.json'), 'map', 'List.nil');
  assert.match(map.input, /^α = Nat, β = Nat, f = x ↦ x \+ x, xs = \[2, 0, 1\]$/);
  assert.equal(map.expected, '[4, 0, 2]');
  const add = checkProgram(load('naturals.json'), 'add', 'm');
  assert.deepEqual(add, { input: 'm = 0, n = 3', actual: '0', expected: '3', scope: undefined });
});

test('a closed counterexample goes by position where the board shows no input names', () => {
  assert.match(checkProgram(load('data.json'), 'both', 'a').input, /^\S+, \S+$/);
});

test('feedback can show a failed open equation even when all concrete examples pass', () => {
  const example = checkProgram(load('naturals.json'), 'add', leftRecursiveAdd);
  assert.equal(example.input, 'your build m 0');
  assert.equal(example.scope, 'm : Nat');
  assert.equal(example.actual, 'your build m 0 (does not reduce)');
  assert.equal(example.expected, 'm');
});

nightlyTest('equivalent implementations can win without using the reference construction', () => {
  checkProgram(load('inductive.json'), 'double', 'n + n', true);
  checkProgram(load('functors-monads.json'), 'map_then_bind',
    'option_bind _ _ box (fun x => step (change x))', true);
  checkProgram(load('naturals.json'), 'zero_add',
    'match n with\n  | Nat.zero => Eq.refl _\n  | Nat.succ k => congrArg (fun x => Nat.succ x) (zero_add k)', true);
});

test('the direct Chain proof still wins in both campaigns', () => {
  for (const file of ['implication.json', 'cub-fp-2026/wiring.json']) {
    checkProgram(load(file), 'chain', 'hqr (hpq hp)', true);
  }
});

nightlyTest('scratch in a used Match arm does not block victory, even when it reads a used value', () => {
  const chapter = load('lists.json');
  const shift = new Shift(chapter);
  const i = shift.index.get('reverse'); // The nonempty arm calls an earlier job, append.
  const machine = shift.machine(i, { solution: true });
  const arm = machine.nodes.find((n) => n.kind === 'arm' && n.ctor === 'List.cons');
  const delivery = machine.wires.find((w) => w.to.node === arm.id && w.to.port.kind === 'result');
  const extra = { kind: 'const', name: 'Nat.succ', zone: arm.id };
  machine.nodes.push({ ...extra, id: 'unwired' }, { ...extra, id: 'bad' });
  machine.wires.push({ id: 'scratch', from: delivery.from, to: { node: 'bad', port: { kind: 'arg', index: 0 } } });
  const snapshot = structuredClone(machine);
  const result = shift.check(i, machine);
  assert.ok(shift.solved(i, result));
  const { analysis, verdict, problems } = result.machines.at(-1);
  assert.deepEqual(verdict.errors, []);
  assert.deepEqual(problems, []);
  assert.ok(analysis.sockets.get('unwired')[0].missing);
  assert.deepEqual(machine, snapshot);
  const strict = elaborateWorkspace(shift.workspace(i, machine)).machines.at(-1);
  assert.ok(strict.verdict.errors.some(({ at }) => at.kind === 'wire' && at.wire === 'scratch'));
  assert.equal(strict.verdict.lean, undefined);
  leanAccepts(result.lean);

  // Deliver the mistyped scratch value into the arm and it becomes blocking.
  delivery.from = { node: 'bad', port: { kind: 'out' } };
  assert.equal(shift.solved(i, shift.check(i, machine)), false);
});
