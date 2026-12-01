import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { analyzeWorkspace } from '../editor/analyze.mjs';
import { Chapter } from '../editor/level.mjs';
import { Shift } from '../next/level.ts';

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
  assert.ok(floor.lean && liveResult.core.convertible(floor.definition.type, live.expectedType(i)));
  assert.equal(live.solved(i, liveResult), wins, 'editor');

  const next = new Shift(chapter);
  const nextResult = next.check(i, new Shift(candidate).machine(i, { solution: true }));
  const { lean, elaboration } = nextResult.machines.at(-1);
  assert.deepEqual(elaboration.errors, []);
  assert.ok(lean && nextResult.core.convertible(elaboration.definition.type, next.expectedType(i)));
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
