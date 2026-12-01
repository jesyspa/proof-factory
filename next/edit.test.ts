import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { Chapter } from '../campaign/elaborate.mjs';
import { addBlock, addWire, moveNode, removeNode, syncArms } from './edit.ts';
import { rootOf } from './graph.ts';
import { Shift } from './level.ts';

const load = (f: string) => JSON.parse(readFileSync(new URL(`../campaign/${f}`, import.meta.url), 'utf8')) as Chapter;

test('a player can build `double` from the empty floor: Match, arms, Self, constants', () => {
  const shift = new Shift(load('naturals.json'));
  const i = shift.chapter.levels.findIndex((l) => l.id === 'double');
  const m = shift.machine(i);
  const root = rootOf(m)!;
  const [match] = addBlock(m, { kind: 'match' }, root.id);
  const [self] = addBlock(m, { kind: 'self' }, root.id);
  const [succ1] = addBlock(m, { kind: 'const', name: 'Nat.succ' }, root.id);
  const [zero] = addBlock(m, { kind: 'const', name: 'Nat.zero' }, root.id);
  assert.equal(typeof addWire(m, { node: root.id, port: { kind: 'port', port: root.ports[0].id } }, { node: match, port: { kind: 'scrutinee' } }), 'object');
  let r = shift.check(i, m);
  assert.ok(syncArms(shift.core, m, r.machines.at(-1)!.elaboration));
  const arms = m.nodes.filter((n) => n.kind === 'arm');
  assert.deepEqual(arms.map((a) => a.kind === 'arm' && a.ctor).sort(), ['Nat.succ', 'Nat.zero']);
  const succArm = arms.find((a) => a.kind === 'arm' && a.ctor === 'Nat.succ')!, zeroArm = arms.find((a) => a.kind === 'arm' && a.ctor === 'Nat.zero')!;
  // arm results: zero arm <- zero; succ arm <- succ (succ (self k))
  const move = (id: string, zone: string) => { (m.nodes.find((n) => n.id === id) as { zone: string }).zone = zone; };
  move(zero, zeroArm.id); move(succ1, succArm.id); move(self, succArm.id);
  const [succ2] = addBlock(m, { kind: 'const', name: 'Nat.succ' }, succArm.id);
  const k = succArm.kind === 'arm' ? succArm.ports[0].id : '';
  addWire(m, { node: zero, port: { kind: 'out' } }, { node: zeroArm.id, port: { kind: 'result' } });
  addWire(m, { node: succArm.id, port: { kind: 'port', port: k } }, { node: self, port: { kind: 'arg', index: 0 } });
  addWire(m, { node: self, port: { kind: 'out' } }, { node: succ1, port: { kind: 'arg', index: 0 } });
  addWire(m, { node: succ1, port: { kind: 'out' } }, { node: succ2, port: { kind: 'arg', index: 0 } });
  addWire(m, { node: succ2, port: { kind: 'out' } }, { node: succArm.id, port: { kind: 'result' } });
  addWire(m, { node: match, port: { kind: 'out' } }, { node: root.id, port: { kind: 'result' } });
  r = shift.check(i, m);
  assert.deepEqual(r.machines.at(-1)!.elaboration.errors, []);
  assert.ok(shift.solved(i, r));
  assert.ok(r.lean.includes('double'));
});

test('locked statement blocks cannot be removed or rewired', () => {
  const shift = new Shift(load('naturals.json'));
  const m = shift.machine(1);
  const root = rootOf(m)!;
  assert.equal(removeNode(m, root.id), 'The machine cannot be removed');
  const locked = m.nodes.find((n) => n.locked && n.kind !== 'machine');
  if (locked) assert.match(removeNode(m, locked.id) ?? '', /fixed/);
  const w = m.wires.find((x) => x.locked);
  if (w) assert.equal(typeof addWire(m, w.from, w.to), 'string');
});

test('a map or bind zone carries a function: its λ is blueprinted over its input, as in the reference', () => {
  const shift = new Shift(load('functors-monads.json'));
  const i = shift.chapter.levels.findIndex((l) => l.id === 'chain_option');
  for (const lam of shift.machine(i, { solution: true }).nodes.filter((n) => n.kind === 'lambda')) {
    assert.ok(lam.kind === 'lambda' && lam.blueprint?.abstract.length === 1);
  }
  const impl = shift.zones[i].bind![0];
  for (const kind of ['map', 'bind'] as const) {
    const m = shift.machine(i);
    const [, id] = addBlock(m, { kind, impl }, rootOf(m)!.id);
    const lam = m.nodes.find((n) => n.id === id)!;
    assert.ok(lam.kind === 'lambda');
    assert.deepEqual(lam.blueprint?.abstract.map((a) => a.socket), [{ kind: 'gap', port: lam.ports[0].id }]);
  }
});

test('a block moves into another zone with its wires, but not into itself', () => {
  const shift = new Shift(load('naturals.json'));
  const i = shift.chapter.levels.findIndex((l) => l.id === 'double');
  const m = shift.machine(i);
  const root = rootOf(m)!;
  const [lam] = addBlock(m, { kind: 'lambda' }, root.id);
  const [succ] = addBlock(m, { kind: 'const', name: 'Nat.succ' }, root.id);
  addWire(m, { node: root.id, port: { kind: 'port', port: root.ports[0].id } }, { node: succ, port: { kind: 'arg', index: 0 } });
  assert.equal(moveNode(m, succ, lam), undefined);
  assert.equal((m.nodes.find((n) => n.id === succ) as { zone: string }).zone, lam);
  assert.equal(m.wires.filter((w) => w.to.node === succ).length, 1);
  assert.equal(typeof moveNode(m, lam, lam), 'string');
  assert.equal(typeof moveNode(m, root.id, lam), 'string');
});
