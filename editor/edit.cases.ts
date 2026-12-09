import assert from 'node:assert/strict';
import test from 'node:test';
import { readChapter as load } from '../campaign/read.mjs';
import { addBlock, addPort, addWire, freshName, moveNode, removeNode, syncArms, toggleBlueprint } from './edit.ts';
import { rootOf } from './graph.ts';
import { Shift } from './level.ts';

test('a player can build `double` from the empty floor: Match, arms, Self, constants', () => {
  const data = load('naturals.json');
  const i = data.levels.findIndex((l) => l.id === 'double');
  delete data.levels[i].start; // Exercise creating Match and its arms, not importing them.
  const shift = new Shift(data);
  const m = shift.machine(i);
  const root = rootOf(m)!;
  const [match] = addBlock(m, { kind: 'match' }, root.id);
  const [self] = addBlock(m, { kind: 'self' }, root.id);
  const [succ1] = addBlock(m, { kind: 'const', name: 'Nat.succ' }, root.id);
  const [zero] = addBlock(m, { kind: 'const', name: 'Nat.zero' }, root.id);
  assert.equal(typeof addWire(m, { node: root.id, port: { kind: 'port', port: root.ports[0].id } }, { node: match, port: { kind: 'scrutinee' } }), 'object');
  let r = shift.check(i, m);
  assert.ok(syncArms(shift.core, m, r.machines.at(-1)!.analysis));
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
  assert.deepEqual(r.machines.at(-1)!.verdict.errors, []);
  assert.ok(shift.solved(i, r));
  assert.ok(r.lean.includes('double'));
});

test('a zone can use an earlier input in a later type, but cannot wire the reverse path', () => {
  const shift = new Shift(load('implication.json'));
  const m = shift.machine(shift.index.get('identity')!);
  const [id] = addBlock(m, { kind: 'lambda', blueprint: true }, rootOf(m)!.id);
  const lam = m.nodes.find(n => n.kind === 'lambda' && n.id === id)!;
  assert.ok(lam.kind === 'lambda');
  const first = lam.ports[0];
  const second = addPort(m, id);
  assert.ok(typeof second !== 'string');
  assert.equal(typeof addWire(m, { node: id, port: { kind: 'port', port: first.id } }, { node: id, port: { kind: 'type', port: second.id } }), 'object');
  const [b] = addBlock(m, { kind: 'build' }, id);
  assert.equal(typeof addWire(m, { node: id, port: { kind: 'port', port: second.id } }, { node: b, port: { kind: 'fn' } }), 'object');
  const wires = m.wires;
  assert.match(String(addWire(m, { node: b, port: { kind: 'out' } }, { node: id, port: { kind: 'type', port: first.id } })), /wiring cycle/);
  assert.equal(m.wires, wires);
});

test('locked statement blocks cannot be removed or rewired', () => {
  const shift = new Shift(load('naturals.json'));
  const m = shift.machine(1);
  const root = rootOf(m)!;
  assert.equal(removeNode(m, root.id), 'The level cannot be removed');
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

test('removing a Match removes what is inside its arms', () => {
  const shift = new Shift(load('propositional.json'));
  const m = shift.machine(shift.index.get('cases')!);
  const match = m.nodes.find((n) => n.kind === 'match')!;
  assert.equal(removeNode(m, match.id), undefined);
  const ids = new Set(m.nodes.map((n) => n.id));
  assert.ok(m.nodes.every((n) => !('zone' in n) || ids.has(n.zone)));
});

test('blueprinting an unwired block makes a function of its empty input', () => {
  const shift = new Shift(load('inductive.json'));
  const m = shift.machine(0);
  const [id] = addBlock(m, { kind: 'const', name: 'Nat.succ' }, rootOf(m)!.id);
  assert.equal(toggleBlueprint(m, id, shift.check(0, m).machines.at(-1)!.analysis), undefined);
  const { analysis } = shift.check(0, m).machines.at(-1)!;
  assert.equal(analysis.metas.show(analysis.outlets.get(id)![0].type!), 'Nat → Nat');
});

test('blueprinting a fed block takes its input over from the wire', () => {
  const shift = new Shift(load('inductive.json'));
  const m = shift.machine(0);
  const [feed] = addBlock(m, { kind: 'const', name: 'Nat.zero' }, rootOf(m)!.id);
  const [id] = addBlock(m, { kind: 'const', name: 'Nat.succ' }, rootOf(m)!.id);
  addWire(m, { node: feed, port: { kind: 'out' } }, { node: id, port: { kind: 'arg', index: 0 } });
  assert.equal(toggleBlueprint(m, id, shift.check(0, m).machines.at(-1)!.analysis), undefined);
  const { analysis } = shift.check(0, m).machines.at(-1)!;
  assert.equal(analysis.metas.show(analysis.outlets.get(id)![0].type!), 'Nat → Nat');
  assert.equal(m.wires.filter((w) => w.to.node === id).length, 0);
});

test('a taken word is numbered, and a taken letter gives way to another', () => {
  const m = new Shift(load('naturals.json')).machine(0);
  assert.deepEqual([freshName(m, 'left'), freshName(m, 'left', ['left']), freshName(m, 'x', ['x'])], ['left', 'left2', 'y']);
});

test('a new function takes the variable name its goal uses', () => {
  const shift = new Shift(load('draft/shift5.json'));
  const m = shift.machine(shift.index.get('forall_trans')!);
  const [id] = addBlock(m, { kind: 'lambda' }, m.nodes.find((n) => n.kind === 'machine')!.id);
  const zone = m.nodes.find((n) => n.id === id)!;
  assert.equal(zone.kind === 'lambda' && zone.ports[0].name, 'x');
});
