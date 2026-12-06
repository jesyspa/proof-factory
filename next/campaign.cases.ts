import assert from 'node:assert/strict';
import test from 'node:test';
import { leanAccepts } from '../core/lean-batch.ts';
import { parseChapter, parseManifest } from '../campaign/schema.mjs';
import { readChapter } from '../campaign/read.mjs';
import { runSlow } from '../test-support/nightly.ts';
import { campaignWorkspaces } from './campaign.ts';
import { Shift } from './level.ts';
import { elaborateWorkspace } from './workspace.ts';

test('manifest validation identifies the bad entry before fetching chapters', () => {
  assert.throws(() => parseManifest({ title: 'Shifts', intro: 'Start here', chapters: ['../other.json'] }), /campaign\.json\.chapters\[0\].*relative/);
});

test('invalid starters report the topic, level and field', () => {
  const chapter = readChapter('implication.json');
  const i = chapter.levels.findIndex((l) => l.id === 'modus_ponens');
  const at = /implication\.json \(Implication\).*\(modus_ponens\)\.startingBlocks\[0\]/;
  for (const [block, field] of [
    [{ kind: 'const', x: 0, y: 0 }, 'name'],
    [{ kind: 'built', x: '0', y: 0 }, 'x'],
    [{ kind: 'built', x: 0, y: 0, level: -1 }, 'level'],
    [{ kind: 'build', x: 0, y: 0 }, 'kind'],
  ] as const) {
    const levels = chapter.levels.map((l, j) => j === i ? { ...l, startingBlocks: [block] } : l);
    assert.throws(() => parseChapter({ ...chapter, levels }, 'implication.json'), new RegExp(`${at.source}\\.${field}:`));
  }
});

test('a detached start must contain a term', () => {
  const chapter = readChapter('implication.json');
  const levels = chapter.levels.map((l, i) => i === 0 ? { ...l, start: { detached: 0 } } : l);
  assert.throws(() => parseChapter({ ...chapter, levels }, 'implication.json'), /first_delivery\)\.start\.detached:/);
});

test('a starter cannot silently disappear when its zone has no implementation', () => {
  const chapter = readChapter('implication.json');
  const level = chapter.levels[0];
  level.allows.bind = true;
  level.startingBlocks = [{ kind: 'bind', x: 0, y: 0 }];
  assert.throws(() => new Shift(chapter).validate(), /Implication\/first_delivery.*startingBlocks\[0\].*no available bind/);
});

for (const { chapter, workspace } of runSlow ? campaignWorkspaces() : []) {
  test(`${chapter.id}: every reference solution elaborates and Lean accepts it`, () => {
    const result = elaborateWorkspace(workspace);
    for (const { analysis, verdict } of result.machines) {
      assert.deepEqual(verdict.errors, [], analysis.name);
      assert.ok(verdict.definition && verdict.lean, analysis.name);
    }
    leanAccepts(result.lean, { warnings: true });
  });
}
