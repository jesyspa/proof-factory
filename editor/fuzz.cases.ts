import assert from 'node:assert/strict';
import { nightlyTest } from '../test-support/nightly.ts';
import { fuzz } from './fuzz.ts';

// One edit leaves enough complete boards for Lean to judge, including both
// type-preserving and type-breaking rewires. Use editor/fuzz.ts for longer runs.
nightlyTest('random edits: the elaborator and Lean agree on accept or reject', () => {
  const { problems, counts } = fuzz({ runs: 9, edits: 1, seed: 1 });
  assert.deepEqual(problems, []);
  assert.ok(counts.accepted > 0 && counts.rejected > 0, JSON.stringify(counts));
});
