import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { Chapter } from '../campaign/elaborate.mjs';
import { canDock, chainBelow, repairDocks, setDocked } from './app/docking.ts';
import { Shift } from './level.ts';

const load = (f: string) => JSON.parse(readFileSync(new URL(`../campaign/${f}`, import.meta.url), 'utf8')) as Chapter;

test('docking and undocking leave the elaboration and the Lean text unchanged', () => {
  const shift = new Shift(load('naturals.json'));
  const i = shift.chapter.levels.findIndex((l) => l.id === 'double');
  const m = shift.machine(i, { solution: true });
  const before = shift.check(i, m);
  const docks = m.wires.filter((w) => canDock(m, w));
  assert.ok(docks.length > 0);
  for (const w of docks) assert.equal(setDocked(m, w.id, true), undefined);
  const during = shift.check(i, m);
  assert.equal(during.lean, before.lean);
  assert.deepEqual(during.machines.at(-1)!.elaboration.errors, before.machines.at(-1)!.elaboration.errors);
  assert.ok(shift.solved(i, during));
  for (const w of docks) setDocked(m, w.id, false);
  assert.equal(shift.check(i, m).lean, before.lean);
  assert.ok(m.wires.every((w) => !w.docked));
});

test('impossible docks are refused and dropped', () => {
  const shift = new Shift(load('naturals.json'));
  const statement = shift.machine(1);
  const locked = statement.wires.find((w) => w.locked)!;
  assert.equal(setDocked(statement, locked.id, true), 'These blocks cannot dock');
  const m = shift.machine(1, { solution: true });
  const free = m.wires.find((w) => canDock(m, w));
  if (free) { setDocked(m, free.id, true); free.to = { ...free.to, port: { kind: 'result' } }; assert.ok(repairDocks(m)); assert.equal(free.docked, undefined); }
});

test('the chain below a block follows docked wires', () => {
  const shift = new Shift(load('naturals.json'));
  const m = shift.machine(shift.chapter.levels.findIndex((l) => l.id === 'two'), { solution: true });
  for (const w of m.wires) if (canDock(m, w)) w.docked = true;
  const consts = m.nodes.filter((n) => n.kind === 'const' && !n.locked);
  assert.ok(chainBelow(m, consts[0].id).length >= 1);
});
