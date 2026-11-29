import assert from 'node:assert/strict';
import test from 'node:test';
import { leanAccepts } from '../core/run-lean.mjs';
import { campaignWorkspaces } from './campaign.ts';
import { elaborateWorkspace } from './workspace.ts';

for (const { chapter, workspace } of campaignWorkspaces()) {
  test(`${chapter.id}: every reference solution elaborates and Lean accepts it`, () => {
    const result = elaborateWorkspace(workspace);
    for (const { elaboration, lean } of result.machines) {
      assert.deepEqual(elaboration.errors, [], elaboration.name);
      assert.ok(elaboration.definition && lean, elaboration.name);
    }
    leanAccepts(result.lean, { warnings: true });
  });
}
