import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { leanAccepts } from '../core/run-lean.mjs';
import { analyzeWorkspace } from '../editor/analyze.mjs';
import { Chapter } from '../editor/level.mjs';
import { addWire, placePaletteNode, upgrade } from '../editor/model.mjs';
import { Shift } from '../next/level.ts';
import { elaborateWorkspace } from '../next/workspace.ts';

const load = (file) => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));

// Import the candidate separately so victory is still judged against the job's reference.
function checkProgram(chapter, id, solution, wins = false) {
  const candidate = structuredClone(chapter);
  const i = candidate.levels.findIndex((job) => job.id === id);
  assert.notEqual(i, -1, id);
  candidate.levels[i].solution = solution;

  const live = new Chapter(chapter);
  const liveResult = analyzeWorkspace(live.workspace(i, { saved: new Chapter(candidate).floor(i, { solution: true }) }));
  const floor = liveResult.floors.at(-1);
  assert.deepEqual(floor.errors, []);
  assert.ok(floor.lean && liveResult.core.convertible(floor.definition.type, live.reference(i).type));
  assert.equal(live.solved(i, liveResult), wins, 'editor');

  const next = new Shift(chapter);
  const nextResult = next.check(i, new Shift(candidate).machine(i, { solution: true }));
  const { verdict } = nextResult.machines.at(-1);
  assert.deepEqual(verdict.errors, []);
  assert.ok(verdict.lean && nextResult.core.convertible(verdict.definition.type, next.reference(i).type));
  assert.equal(next.solved(i, nextResult), wins, 'next');
}

const staleState = load('functors-monads.json').levels.find((l) => l.id === 'state_bind').solution
  .replace('State.run (f x) next', 'State.run (f x) s');
const leftRecursiveAdd = 'match m with\n| Nat.zero => n\n| Nat.succ k => Nat.succ (add k n)';
const rightRecursivePlus = 'match n with\n| Nat.zero => m\n| Nat.succ k => Nat.succ (plus m k)';

const regressions = {
  'data.json': [
    ['negate', 'b'], ['both', 'a'], ['with_default', 'd'], ['option_map', 'Option.none'], ['both', 'b'],
  ],
  'inductive.json': [['next', 'l'], ['mirror', 't'], ['tree_map', 'Tree.leaf']],
  'records.json': [['swap', 'p'], ['step_right', 'p'], ['run_twice', 'Counter.start c']],
  'functors-monads.json': [
    ['option_bind', 'Option.none'], ['option_map', 'Option.none'], ['chain_again', 'box'],
    ['list_bind', 'List.nil'], ['state_bind', staleState],
    ['chain_again', 'option_bind _ _ box (fun x => step x)'],
    ['all_pairs', 'List.nil'],
    ['tick', 'State.mk (fun n => Prod.mk n n)'],
  ],
  'naturals.json': [['add', leftRecursiveAdd]],
  'lists.json': [['plus', rightRecursivePlus]],
  'cub-fp-2026/numbers.json': [['add', leftRecursiveAdd]],
  'cub-fp-2026/lists.json': [['revAcc', 'acc']],
};

for (const [file, programs] of Object.entries(regressions)) {
  const chapter = load(file);
  for (const [id, solution] of programs) {
    test(`${chapter.id}/${id} rejects ${solution.split('\n')[0]} in both editors`, () => checkProgram(chapter, id, solution));
  }
}

test('a well-typed definition without cases cannot win in either editor', () => {
  const chapter = load('naturals.json');
  const two = chapter.levels.find((l) => l.id === 'two');
  chapter.levels = [{ ...two, id: 'uncovered' }];
  checkProgram(chapter, 'uncovered', two.solution);
});

test('equivalent implementations can win without using the reference construction', () => {
  checkProgram(load('inductive.json'), 'double', 'n + n', true);
  checkProgram(load('functors-monads.json'), 'map_then_bind',
    'option_bind _ _ box (fun x => step (change x))', true);
});

test('the direct Chain proof still wins in both campaigns', () => {
  for (const file of ['implication.json', 'cub-fp-2026/wiring.json']) {
    checkProgram(load(file), 'chain', 'hqr (hpq hp)', true);
  }
});

test('scratch in a used Match arm does not block victory, even when it reads a used value', () => {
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
