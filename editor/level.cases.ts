import assert from 'node:assert/strict';
import test from 'node:test';
import { readChapter as load, readChapters } from '../campaign/read.mjs';
import { floorConstant } from '../core/notation.ts';
import { nightlyTest } from '../test-support/nightly.ts';
import { shiftFixtures } from './app/game-fixture.ts';
import { addBlock, addWire } from './edit.ts';
import { isGapError } from './elaborate.ts';
import { rootOf } from './graph.ts';
import { Shift } from './level.ts';
import { elaborateWorkspace } from './workspace.ts';
import type { WorkspaceResult } from './workspace.ts';



// What the game checks when the player finishes a job: the parser, the floor's
// rules and the comparison with the reference all have to agree on it. About
// 0.7 s of CPU, too much for the fast suite.
nightlyTest('every main campaign job counts its own reference solution as solved', () => {
  for (const chapter of readChapters()) {
    const shift = new Shift(chapter);
    chapter.levels.forEach((level, i) => {
      assert.ok(shift.solved(i, shift.check(i, shift.machine(i, { solution: true }))), `${chapter.id}/${level.id}`);
    });
  }
});

test('curry opens with nothing but sockets to wire', () => {
  const shift = new Shift(load('draft/products.json'));
  const i = shift.index.get('curry')!;
  assert.ok(shift.check(i, shift.machine(i)).machines.at(-1)!.problems.every(isGapError));
});
