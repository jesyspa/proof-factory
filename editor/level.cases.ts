import assert from 'node:assert/strict';
import { paletteUseProblems } from '../campaign/lints.mjs';
import { readManifest } from '../campaign/read.mjs';
import { leanAccepts } from '../core/lean-batch.ts';
import { checkLean } from '../core/run-lean.ts';
import { exportTest, nightlyTest } from '../test-support/nightly.ts';
import { shiftFixtures } from './app/game-fixture.ts';
import { sceneLayout } from './app/scenes/draw.ts';
import { campaignWorkspace } from './campaign.ts';
import { elaborateWorkspace } from './workspace.ts';

nightlyTest('campaign scenes and examples are valid and reference solutions use their palettes', () => {
  const campaign = shiftFixtures(...readManifest().chapters, ...readManifest('sandbox/').chapters.map(file => `sandbox/${file}`));
  for (const shift of campaign) {
    const { chapter } = shift;
    shift.validate(); // Includes authored examples and scene boards, in both versions.
    assert.deepEqual(paletteUseProblems(chapter, shift.zones), [], chapter.id);
    for (const scene of chapter.scenes ?? []) for (const beats of [scene.beats, scene.short ?? []]) {
      const layout = sceneLayout(shift, shift.anchor(scene.before), beats, scene.card);
      let pose: number[] | undefined;
      for (const [b, placed] of layout.beats.entries()) {
        if (!placed) continue;
        const at = `${chapter.id}/${scene.id}/${beats[b].id}`;
        const [x, y, w, h] = placed.viewBox.split(' ').map(Number);
        const { floor, frame } = placed;
        const here = [+(floor.x - x).toFixed(1), +(floor.y - y).toFixed(1), w, h];
        assert.deepEqual(here, pose ?? here, at);
        pose = here;
        // The serialized viewBox rounds to a tenth of a unit.
        assert.ok(x <= frame.x + .1 && y <= frame.y + .1 && x + w >= frame.x + frame.w - .1 && y + h >= frame.y + frame.h - .1, at);
      }
    }
  }
});

// The campaign export sweep covers the playable shifts; the fixtures include
// board constructions that do not occur there.
exportTest('board and container fixtures use their palettes and export to Lean', () => {
  for (const shift of shiftFixtures('fixtures/zones.json', 'fixtures/boards.json')) {
    const { chapter } = shift;
    assert.deepEqual(paletteUseProblems(chapter, shift.zones), [], chapter.id);
    const { workspace } = campaignWorkspace(chapter);
    const result = elaborateWorkspace(workspace);
    for (const { analysis, verdict } of result.machines) {
      assert.deepEqual(verdict.errors, [], `${chapter.id}/${analysis.name}`);
      assert.ok(verdict.lean, `${chapter.id}/${analysis.name}: missing export`);
    }
    if (checkLean) leanAccepts(result.lean, { warnings: true });
  }
});
