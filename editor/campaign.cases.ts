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

test('a proof leaves the goal written as the job states it', () => {
  for (const [file, id] of [['records.json', 'swap_x'], ['inductive.json', 'even_four']]) {
    const shift = new Shift(readChapter(file));
    const i = shift.chapter.levels.findIndex((l) => l.id === id);
    const solved = shift.machine(i, { solution: true });
    const { analysis } = shift.check(i, solved).machines.at(-1)!;
    const output = analysis.sockets.get(solved.nodes.find((n) => n.kind === 'machine')!.id)!.find((s) => s.socket.kind === 'result')!;
    const start = shift.machine(i);
    const before = shift.check(i, start).machines.at(-1)!.analysis;
    const stated = before.sockets.get(start.nodes.find((n) => n.kind === 'machine')!.id)!.find((s) => s.socket.kind === 'result')!;
    assert.equal(analysis.metas.show(output.expected!), before.metas.show(stated.expected!));
    assert.equal(analysis.metas.show(output.expected!), shift.target(i).claim);
  }
});

test('a proof wired where a claim goes leaves the claim unknown', () => {
  const shift = new Shift(readChapter('propositional.json'));
  const i = shift.chapter.levels.findIndex((l) => l.id === 'de_morgan');
  const m = shift.machine(i, { solution: true });
  const left = m.nodes.find((n) => n.kind === 'const' && n.name === 'Or.inl')!;
  const arm = m.nodes.find((n) => n.id === (left as { zone: string }).zone)!;
  assert.ok(arm.kind === 'arm');
  m.wires = m.wires.filter((w) => !(w.to.node === left.id && w.to.port.kind === 'arg'));
  m.wires.push({ id: 'wrong', from: { node: arm.id, port: { kind: 'port', port: arm.ports[0].id } }, to: { node: left.id, port: { kind: 'arg', index: 0 } } });
  const { analysis } = shift.check(i, m).machines.at(-1)!;
  const types = analysis.sockets.get(left.id)!.flatMap((s) => (s.expected ? [analysis.metas.show(s.expected)] : []));
  assert.ok(types.every((t) => !t.includes('hnp')), types.join(', '));
});

test('a type inferred by peeling a sum carries no leftover + 0', () => {
  const shift = new Shift(readChapter('draft/shift9.json'));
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
  const shift = new Shift(readChapter('draft/shift8.json'));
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
  const shift = new Shift(readChapter('draft/shift9.json'));
  const i = shift.index.get('even_four')!;
  const machine = shift.machine(i);
  const root = machine.nodes.find((n) => n.kind === 'machine')!.id;
  const [step] = addBlock(machine, { kind: 'const', name: 'Even.step' }, root);
  addWire(machine, { node: step, port: { kind: 'out' } }, { node: root, port: { kind: 'result' } });
  const { analysis } = shift.check(i, machine).machines.at(-1)!;
  assert.equal(analysis.metas.show(analysis.sockets.get(step)![1].expected!).replaceAll('\u00a0', ' '), 'Even 2');
});

test('a new input does not take the name an ∃ binds', () => {
  const shift = new Shift(readChapter('draft/shift5.json'));
  assert.equal(freshName(shift.machine(shift.index.get('not_exists')!)), 'y');
  assert.equal(freshName(shift.machine(shift.index.get('forall_trans')!)), 'x');
});

test('a “same” with no value wired reads as the claim it proves', () => {
  const shift = new Shift(readChapter('draft/shift6.json'));
  const i = shift.index.get('two_plus_two')!;
  const machine = shift.machine(i);
  const same = machine.nodes.find((n) => n.kind === 'const' && n.name === 'Eq.refl')!.id;
  const { analysis } = shift.check(i, machine).machines.at(-1)!;
  assert.equal(analysis.metas.show(analysis.outlets.get(same)![0].type!), '2 + 2 = 4');
});

