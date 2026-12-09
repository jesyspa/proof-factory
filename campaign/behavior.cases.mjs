import assert from 'node:assert/strict';
import { Shift } from '../editor/level.ts';
import { nightlyTest } from '../test-support/nightly.ts';
import { readChapters } from './read.mjs';

nightlyTest('every definition in every campaign has a separate target and reference examples', () => {
  for (const chapter of readChapters()) {
    const shift = new Shift(chapter);
    for (const [i, job] of chapter.levels.entries()) {
      if (job.kind !== 'def') continue;
      const target = shift.target(i);
      assert.ok(target.goal && (target.examples.length || job.values), `${chapter.id}/${job.id}`);
    }
  }
});
