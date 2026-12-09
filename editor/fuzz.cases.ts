import assert from 'node:assert/strict';
import test from 'node:test';
import { readChapter } from '../campaign/read.mjs';
import { nightlyTest } from '../test-support/nightly.ts';
import { campaignWorkspace } from './campaign.ts';
import { comparable, fuzz } from './fuzz.ts';
import { elaborateWorkspace } from './workspace.ts';

// Few random edits leave a machine accepted, so a small sample can hold none.
nightlyTest('random edits: the elaborator and Lean agree on accept or reject', () => {
  const { problems, counts } = fuzz({ runs: 100, edits: 3, seed: 1 });
  assert.deepEqual(problems, []);
  assert.ok(counts.accepted > 0 && counts.rejected > 0, JSON.stringify(counts));
});
