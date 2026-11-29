import assert from 'node:assert/strict';
import test from 'node:test';
import { fuzz } from './fuzz.ts';

test('random edits: the elaborator and Lean agree on accept or reject', () => {
  const { problems, counts } = fuzz({ runs: 60, edits: 3, seed: 7 });
  assert.deepEqual(problems, []);
  assert.ok(counts.accepted > 0 && counts.rejected > 0, JSON.stringify(counts));
});
