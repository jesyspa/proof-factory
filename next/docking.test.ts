import assert from 'node:assert/strict';
import test from 'node:test';
import { readChapter as load } from './campaign.ts';
import type { Docks } from './app/board.ts';
import { canDock, chainBelow, repairDocks, setDocked } from './app/docking.ts';
import { Shift } from './level.ts';

test('docking and undocking leave the elaboration and the Lean text unchanged', () => {
  const shift = new Shift(load('naturals.json'));
  const i = shift.chapter.levels.findIndex((l) => l.id === 'double');
  const m = shift.machine(i, { solution: true });
  const before = shift.check(i, m);
  const docks: Docks = {};
  const eligible = m.wires.filter(w => canDock(m, docks, w));
  assert.ok(eligible.length > 0);
  for (const w of eligible) assert.equal(setDocked(m, docks, w.id, true), undefined);
  const during = shift.check(i, m);
  assert.equal(during.lean, before.lean);
  assert.deepEqual(during.machines.at(-1)!.elaboration.errors, before.machines.at(-1)!.elaboration.errors);
  assert.ok(shift.solved(i, during));
  for (const id of Object.keys(docks)) setDocked(m, docks, id, false);
  assert.equal(shift.check(i, m).lean, before.lean);
});

test('impossible docks are refused and dropped', () => {
  const shift = new Shift(load('naturals.json'));
  const statement = shift.machine(1);
  const locked = statement.wires.find((w) => w.locked)!;
  const docks: Docks = {};
  assert.equal(setDocked(statement, docks, locked.id, true), 'These blocks cannot dock');
  const m = shift.machine(0, { solution: true });
  const free = m.wires.find(w => canDock(m, docks, w));
  assert.ok(free);
  assert.equal(setDocked(m, docks, free.id, true), undefined);
  free.to = { ...free.to, port: { kind: 'result' } };
  repairDocks(m, docks);
  assert.equal(docks[free.id], undefined);
});

test('the chain below a block follows docked wires', () => {
  const shift = new Shift(load('naturals.json'));
  const m = shift.machine(shift.chapter.levels.findIndex((l) => l.id === 'two'), { solution: true });
  const docks: Docks = {};
  const wire = m.wires.find(w => canDock(m, docks, w));
  assert.ok(wire);
  setDocked(m, docks, wire.id, true);
  assert.deepEqual(chainBelow(m, docks, wire.from.node), [wire.from.node, wire.to.node]);
});
