import assert from 'node:assert/strict';
import test from 'node:test';
import { leanAccepts } from '../core/lean-batch.ts';
import { parseChapter, parseManifest } from '../campaign/schema.mjs';
import { readChapter } from '../campaign/read.mjs';
import { runSlow } from '../test-support/nightly.ts';
import { campaignWorkspaces } from './campaign.ts';
import { K, outletPill, topSockets } from './app/canvas/geometry.ts';
import { readParts } from './app/canvas/parts.ts';
import { assignLayers } from './app/layers.ts';
import type { Machine } from './graph.ts';
import { addBlock, addWire, freshName } from './edit.ts';
import { Shift } from './level.ts';
import { elaborateWorkspace } from './workspace.ts';

test('manifest validation identifies the bad entry before fetching chapters', () => {
  assert.throws(() => parseManifest({ title: 'Shifts', intro: 'Start here', chapters: ['../other.json'] }), /campaign\.json\.chapters\[0\].*relative/);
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

test('a type inferred by peeling a sum carries no leftover + 0', () => {
  const shift = new Shift(readChapter('fixtures/boards.json'));
  const i = shift.index.get('even_add')!;
  const machine = shift.machine(i);
  const arm = machine.nodes.find((n) => n.kind === 'arm' && n.ctor === 'Even.step')!.id;
  const [self] = addBlock(machine, { kind: 'self' }, arm), [step] = addBlock(machine, { kind: 'const', name: 'Even.step' }, arm);
  addWire(machine, { node: self, port: { kind: 'out' } }, { node: step, port: { kind: 'arg', index: 1 } });
  addWire(machine, { node: step, port: { kind: 'out' } }, { node: arm, port: { kind: 'result' } });
  const { analysis } = shift.check(i, machine).machines.at(-1)!;
  assert.equal(analysis.metas.show(analysis.sockets.get(self)![3].expected!).replaceAll('\u00a0', ' '), 'Even k');
});

test('a block keeps the types its output tells while a Build feeding it has no function', () => {
  const shift = new Shift(readChapter('fixtures/boards.json'));
  const i = shift.index.get('map')!;
  const machine = shift.machine(i);
  const front = machine.nodes.find((n) => n.kind === 'const' && n.name === 'List.cons' && !n.locked)!;
  assert.ok(front.kind === 'const');
  const [build] = addBlock(machine, { kind: 'build' }, front.zone);
  addWire(machine, { node: build, port: { kind: 'out' } }, { node: front.id, port: { kind: 'arg', index: 1 } });
  const { analysis } = shift.check(i, machine).machines.at(-1)!;
  assert.equal(analysis.metas.show(analysis.outlets.get(front.id)![0].type!).replaceAll('\u00a0', ' '), 'List β');
});

test('+1 on a written number reads as a number', () => {
  const shift = new Shift(readChapter('fixtures/boards.json'));
  const i = shift.index.get('even_four')!;
  const machine = shift.machine(i);
  const root = machine.nodes.find((n) => n.kind === 'machine')!.id;
  const [step] = addBlock(machine, { kind: 'const', name: 'Even.step' }, root);
  addWire(machine, { node: step, port: { kind: 'out' } }, { node: root, port: { kind: 'result' } });
  const { analysis } = shift.check(i, machine).machines.at(-1)!;
  assert.equal(analysis.metas.show(analysis.sockets.get(step)![1].expected!).replaceAll('\u00a0', ' '), 'Even 2');
});

test('a new input does not take the name an ∃ binds', () => {
  const shift = new Shift(readChapter('fixtures/boards.json'));
  assert.equal(freshName(shift.machine(shift.index.get('not_exists')!)), 'y');
  assert.equal(freshName(shift.machine(shift.index.get('forall_trans')!)), 'x');
});

test('a “same” with no value wired reads as the claim it proves', () => {
  const shift = new Shift(readChapter('fixtures/boards.json'));
  const i = shift.index.get('two_plus_two')!;
  const machine = shift.machine(i);
  const same = machine.nodes.find((n) => n.kind === 'const' && n.name === 'Eq.refl')!.id;
  const { analysis } = shift.check(i, machine).machines.at(-1)!;
  assert.equal(analysis.metas.show(analysis.outlets.get(same)![0].type!), '2 + 2 = 4');
});


// A function's type stands on neither end of its pipe: the player reads what a
// blueprint takes and gives on the ports inside it, and types of functions come
// later.
test('no blueprint output and no function input of a Build shows a type', () => {
  let blueprints = 0, builds = 0;
  for (const { chapter } of campaignWorkspaces()) {
    const shift = new Shift(chapter);
    const check = (name: string, machine: Machine, result: ReturnType<Shift['check']>) => {
      const { analysis } = result.machines.at(-1)!;
      const parts = readParts(machine, analysis, result.core, [], assignLayers(machine, analysis));
      for (const part of parts.byId.values()) {
        if (part.blueprint) { blueprints++; assert.equal(outletPill(part, K.BW, K.BH)?.text, '', `${chapter.id}/${name}`); }
        const fn = part.sockets.find((q) => q.socket?.kind === 'fn');
        // A function input is a bare plug on the block's wall, with no tag.
        if (fn) { builds++; assert.ok(!topSockets(part).includes(fn), `${chapter.id}/${name}`); }
      }
    };
    chapter.levels.forEach((job, i) => {
      if (!job.allows?.blueprint) return;
      const machine = shift.machine(i, { solution: true });
      check(job.id, machine, shift.check(i, machine));
    });
    for (const scene of chapter.scenes ?? []) for (const beat of scene.beats) {
      if (!beat.board) continue;
      const { machine, result } = shift.sceneBoard(shift.anchor(scene.before), beat.board);
      check(`${scene.id}/${beat.id}`, machine, result);
    }
  }
  assert.ok(blueprints > 0 && builds > 0, `${blueprints} ${builds}`);
});
