import assert from 'node:assert/strict';
import test from 'node:test';
import { readChapter } from '../../../campaign/read.mjs';
import { Shift } from '../../level.ts';
import type { Ctx } from '../view.ts';
import { setupExamples } from './examples.ts';

test('the board shows a failing example by itself and marks its result', () => {
  const chapter = readChapter('fixtures/values.json');
  const shift = new Shift(chapter);
  const i = chapter.levels.findIndex((l) => l.id === 'add_one');
  const wrong = structuredClone(chapter);
  wrong.levels[i].solution = 'n';
  const shown = (machine: ReturnType<Shift['machine']>) => {
    const result = shift.check(i, machine);
    const game = { shift, i, machine, result, solved: shift.solved(i, result), jobKey: () => 'job' };
    const host = { innerHTML: '', hidden: false, addEventListener() {}, querySelectorAll: () => [] };
    const examples = setupExamples({ game, draw() {} } as unknown as Ctx, host as unknown as HTMLElement);
    return { values: examples.values(), outcome: examples.outcome() };
  };
  const failed = shown(new Shift(wrong).machine(i, { solution: true }));
  assert.equal(failed.outcome?.ok, false);
  assert.ok(failed.values?.size);
  assert.equal(shown(shift.machine(i, { solution: true })).outcome?.ok, true);
  assert.equal(shown(shift.machine(i)).outcome, undefined);
});
