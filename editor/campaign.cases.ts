import assert from 'node:assert/strict';
import test from 'node:test';
import { leanAccepts } from '../core/lean-batch.ts';
import { parseChapter, parseManifest } from '../campaign/schema.mjs';
import { readChapter } from '../campaign/read.mjs';
import { runSlow } from '../test-support/nightly.ts';
import { campaignWorkspaces } from './campaign.ts';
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
  const shift = new Shift(readChapter('inductive_predicates.json'));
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
  const shift = new Shift(readChapter('lists_and_trees.json'));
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
  const shift = new Shift(readChapter('inductive_predicates.json'));
  const i = shift.index.get('even_four')!;
  const machine = shift.machine(i);
  const root = machine.nodes.find((n) => n.kind === 'machine')!.id;
  const [step] = addBlock(machine, { kind: 'const', name: 'Even.step' }, root);
  addWire(machine, { node: step, port: { kind: 'out' } }, { node: root, port: { kind: 'result' } });
  const { analysis } = shift.check(i, machine).machines.at(-1)!;
  assert.equal(analysis.metas.show(analysis.sockets.get(step)![1].expected!).replaceAll('\u00a0', ' '), 'Even 2');
});

test('a new input does not take the name an ∃ binds', () => {
  const shift = new Shift(readChapter('predicate_logic.json'));
  assert.equal(freshName(shift.machine(shift.index.get('not_exists')!)), 'y');
  assert.equal(freshName(shift.machine(shift.index.get('forall_trans')!)), 'x');
});

test('a “same” with no value wired reads as the claim it proves', () => {
  const shift = new Shift(readChapter('computation_and_cases.json'));
  const i = shift.index.get('two_plus_two')!;
  const machine = shift.machine(i);
  const same = machine.nodes.find((n) => n.kind === 'const' && n.name === 'Eq.refl')!.id;
  const { analysis } = shift.check(i, machine).machines.at(-1)!;
  assert.equal(analysis.metas.show(analysis.outlets.get(same)![0].type!), '2 + 2 = 4');
});

