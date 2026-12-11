import assert from 'node:assert/strict';
import { proofReading } from '../campaign/behavior-goals.mjs';
import { paletteUseProblems } from '../campaign/lints.mjs';
import { readManifest } from '../campaign/read.mjs';
import { leanAccepts } from '../core/lean-batch.ts';
import { nightlyTest } from '../test-support/nightly.ts';
import { shiftFixtures } from './app/game-fixture.ts';
import { assignLayers, layerOf } from './app/layers.ts';
import { startMachine } from './app/state.ts';
import { campaignWorkspace } from './campaign.ts';
import { rootOf } from './graph.ts';
import { elaborateWorkspace } from './workspace.ts';

nightlyTest('campaign jobs open unsolved and their allowed reference solutions win', () => {
  const campaign = shiftFixtures(...readManifest().chapters);
  for (const shift of campaign) {
    const { chapter } = shift;
    shift.validate(); // Includes authored examples and scene boards, in both versions.
    assert.deepEqual(paletteUseProblems(chapter, shift.zones), [], chapter.id);
    for (const [i, level] of chapter.levels.entries()) {
      const at = `${chapter.id}/${level.id}`;
      // A fresh start includes loose starters and authored wiring as well as `start`.
      const opening = shift.check(i, startMachine(shift, i));
      assert.deepEqual(opening.machines.at(-1)!.verdict.errors.filter(e => !e.gap), [], `${at}: fresh start has a type error`);
      assert.ok(!shift.solved(i, opening), `${at}: fresh start wins`);
      const ref = shift.machine(i, { solution: true, locked: true });
      const result = shift.check(i, ref);
      assert.ok(shift.solved(i, result), `${at}: reference does not win`);
      const { analysis } = result.machines.at(-1)!;
      if (level.kind === 'theorem') {
        const claim = analysis.sockets.get(rootOf(ref)!.id)?.find(s => s.socket.kind === 'result')?.expected;
        assert.ok(claim, `${at}: missing proof goal formula`);
        const formula = analysis.metas.show(claim);
        if (/[∧∨→¬∀∃↔]/u.test(formula)) assert.ok(proofReading(chapter.id, level.id)?.trim(), `${at}: missing reading for ${formula}`);
      }
      if (!level.startingBlocks?.length) continue;
      const layers = assignLayers(ref, analysis);
      for (const block of level.startingBlocks) {
        const kind = block.kind === 'built' ? 'build' : block.kind;
        const used = ref.nodes.filter(n => !n.locked && n.kind === kind && (block.name === undefined || ('name' in n && n.name === block.name)))
          .map(n => layerOf(layers, n.id));
        const layer = block.level ?? 0;
        if (used.length) assert.ok(used.includes(layer), `${at}: ${block.name ?? block.kind} starts on layer ${layer}, reference uses ${[...new Set(used)]}`);
      }
    }
  }
});

// The campaign export sweep covers the playable shifts; the fixtures include
// board constructions that do not occur there.
nightlyTest('board and container fixtures use their palettes and export to Lean', () => {
  for (const shift of shiftFixtures('fixtures/zones.json', 'fixtures/boards.json')) {
    const { chapter } = shift;
    assert.deepEqual(paletteUseProblems(chapter, shift.zones), [], chapter.id);
    const { workspace } = campaignWorkspace(chapter);
    const result = elaborateWorkspace(workspace);
    for (const { analysis, verdict } of result.machines) {
      assert.deepEqual(verdict.errors, [], `${chapter.id}/${analysis.name}`);
      assert.ok(verdict.lean, `${chapter.id}/${analysis.name}: missing export`);
    }
    leanAccepts(result.lean, { warnings: true });
  }
});
