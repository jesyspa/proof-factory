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

const leftRecursiveAdd = 'match m with\n| Nat.zero => n\n| Nat.succ k => Nat.succ (add k n)';
const rightRecursivePlus = 'match n with\n| Nat.zero => m\n| Nat.succ k => Nat.succ (plus m k)';

const regressions = {
  'cub-fp-2026/numbers.json': [['add', leftRecursiveAdd]],
  'cub-fp-2026/lists.json': [['revAcc', 'acc']],
};

for (const [file, programs] of Object.entries(regressions)) {
  const chapter = load(file);
  for (const [id, solution] of programs) {
    nightlyTest(`${chapter.id}/${id} rejects ${solution.split('\n')[0]}`, () => checkProgram(chapter, id, solution));
  }
}

nightlyTest('every definition in every campaign has a separate target and reference examples', () => {
  for (const chapter of [...readChapters(), ...readChapters('cub-fp-2026/')]) {
    const shift = new Shift(chapter);
    for (const [i, job] of chapter.levels.entries()) {
      if (job.kind !== 'def') continue;
      const target = shift.target(i);
      assert.ok(target.goal && (target.examples.length || job.values), `${chapter.id}/${job.id}`);
    }
  }
});
