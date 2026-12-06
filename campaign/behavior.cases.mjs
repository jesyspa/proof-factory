import assert from 'node:assert/strict';
import test from 'node:test';
import { leanAccepts } from '../core/lean-batch.ts';
import { analyzeWorkspace } from '../editor/analyze.mjs';
import { Chapter } from '../editor/level.mjs';
import { addWire, placePaletteNode, upgrade } from '../editor/model.mjs';
import { Shift } from '../next/level.ts';
import { elaborateWorkspace } from '../next/workspace.ts';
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

  const live = new Chapter(prefix);
  const liveResult = analyzeWorkspace(live.workspace(i, { saved: new Chapter(candidate).floor(i, { solution: true }) }));
  const floor = liveResult.floors.at(-1);
  assert.deepEqual(floor.errors, []);
  assert.ok(floor.lean && liveResult.core.convertible(floor.definition.type, live.reference(i).type));
  assert.equal(live.solved(i, liveResult), wins, 'editor');

  const next = new Shift(prefix);
  const nextResult = next.check(i, new Shift(candidate).machine(i, { solution: true }));
  const { verdict } = nextResult.machines.at(-1);
  assert.deepEqual(verdict.errors, []);
  assert.ok(verdict.lean && nextResult.core.convertible(verdict.definition.type, next.reference(i).type));
  assert.equal(next.solved(i, nextResult), wins, 'next');
  return next.counterexample(i, nextResult);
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
    register(`${chapter.id}/${id} rejects ${solution.split('\n')[0]} in both editors`, () => checkProgram(chapter, id, solution));
  }
}

test('a well-typed definition without cases cannot win in either editor', () => {
  const chapter = load('naturals.json');
  const two = chapter.levels.find((l) => l.id === 'two');
  chapter.levels = [{ ...two, id: 'uncovered' }];
  assert.equal(checkProgram(chapter, 'uncovered', two.solution), null);
});

nightlyTest('every definition in both campaigns has a separate target and reference examples', () => {
  for (const chapter of [...readChapters(), ...readChapters('cub-fp-2026/')]) {
    const shift = new Shift(chapter);
    for (const [i, job] of chapter.levels.entries()) {
      if (job.kind !== 'def') continue;
      const target = shift.target(i);
      assert.ok(target.goal && target.examples.length, `${chapter.id}/${job.id}`);
    }
  }
});

nightlyTest('feedback shows a small failing example with numerals, lists and functions', () => {
  const example = checkProgram(load('lists.json'), 'append', 'xs');
  assert.deepEqual(example, { input: 'append Nat [] [1, 3]', actual: '[]', expected: '[1, 3]', scope: undefined });
  const map = checkProgram(load('lists.json'), 'map', 'List.nil');
  assert.equal(map.input, 'map Nat Nat (fun x => x + x) [2, 0, 1]');
  assert.equal(map.expected, '[4, 0, 2]');
  const add = checkProgram(load('naturals.json'), 'add', 'm');
  assert.deepEqual(add, { input: 'add 0 3', actual: '0', expected: '3', scope: undefined });
});

test('feedback can show a failed open equation even when all concrete examples pass', () => {
  const example = checkProgram(load('naturals.json'), 'add', leftRecursiveAdd);
  assert.equal(example.input, 'add m 0');
  assert.equal(example.scope, 'm : Nat');
  assert.equal(example.actual, 'add m 0 (does not reduce)');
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
  const live = new Chapter(chapter), next = new Shift(chapter);
  const i = live.index.get('reverse'); // The nonempty arm calls an earlier job, append.
  const workspace = live.workspace(i, { solution: true });
  const floor = workspace.floors.at(-1);
  const arm = floor.nodes.find((n) => n.kind === 'arm' && n.ctor === 'List.cons');
  const delivery = floor.wires.find((w) => w.to.node === arm.id && w.to.port === 'result');
  const succ = () => placePaletteNode(floor, { kind: 'const', name: 'Nat.succ' }, arm.x, arm.y, 0, arm.id);
  const unwired = succ();
  const bad = succ();
  const scratch = addWire(floor, delivery.from, { node: bad.id, port: 'arg:0' });
  assert.equal(typeof scratch, 'object');
  const snapshot = structuredClone(workspace);
  const liveResult = analyzeWorkspace(workspace);
  assert.ok(live.solved(i, liveResult));
  assert.equal(liveResult.floors.at(-1).status, 'complete');
  assert.deepEqual(liveResult.floors.at(-1).wireErrors, {});
  assert.ok(liveResult.floors.at(-1).sockets[unwired.id]['arg:0'].missing);
  assert.deepEqual(workspace, snapshot);
  const sandbox = analyzeWorkspace(upgrade(structuredClone(workspace))).floors.at(-1);
  assert.match(sandbox.wireErrors[scratch.id], /Expected Nat, got List/);
  assert.equal(sandbox.definition, undefined);
  leanAccepts(liveResult.lean);

  const machine = next.machine(i, { solution: true });
  const nextArm = machine.nodes.find((n) => n.kind === 'arm' && n.ctor === 'List.cons');
  const nextDelivery = machine.wires.find((w) => w.to.node === nextArm.id && w.to.port.kind === 'result');
  const extra = { kind: 'const', name: 'Nat.succ', zone: nextArm.id };
  machine.nodes.push({ ...extra, id: 'unwired' }, { ...extra, id: 'bad' });
  machine.wires.push({ id: 'scratch', from: nextDelivery.from, to: { node: 'bad', port: { kind: 'arg', index: 0 } } });
  const nextSnapshot = structuredClone(machine);
  const nextResult = next.check(i, machine);
  assert.ok(next.solved(i, nextResult));
  const { analysis, verdict, problems } = nextResult.machines.at(-1);
  assert.deepEqual(verdict.errors, []);
  assert.deepEqual(problems, []);
  assert.ok(analysis.sockets.get('unwired')[0].missing);
  assert.deepEqual(machine, nextSnapshot);
  const strict = elaborateWorkspace(next.workspace(i, machine)).machines.at(-1);
  assert.ok(strict.verdict.errors.some(({ at }) => at.kind === 'wire' && at.wire === 'scratch'));
  assert.equal(strict.verdict.lean, undefined);
  leanAccepts(nextResult.lean);

  // Deliver the mistyped scratch value into the arm and it becomes blocking.
  addWire(floor, { node: bad.id, port: 'out' }, delivery.to);
  assert.equal(live.solved(i, analyzeWorkspace(workspace)), false);
  nextDelivery.from = { node: 'bad', port: { kind: 'out' } };
  assert.equal(next.solved(i, next.check(i, machine)), false);
});
