import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { Chapter } from '../campaign/elaborate.mjs';
import { Shift } from './level.ts';

const load = (file: string) => JSON.parse(readFileSync(new URL(`../campaign/${file}`, import.meta.url), 'utf8'));
const shifts = (dir: string) => (load(`${dir}campaign.json`).chapters as string[]).map((f) => new Shift(load(`${dir}${f}`) as Chapter));
const all = [...shifts(''), ...shifts('cub-fp-2026/'), new Shift(load('fixtures/zones.json') as Chapter)];

test('every job: the reference solution is solved and the empty floor is not', () => {
  let jobs = 0;
  for (const shift of all) for (let i = 0; i < shift.length; i++) {
    const label = `${shift.chapter.id}/${shift.level(i).id}`;
    const ref = shift.check(i, shift.machine(i, { solution: true }));
    assert.deepEqual(ref.machines.at(-1)!.elaboration.errors, [], label);
    assert.ok(shift.solved(i, ref), `${label} reference`);
    assert.ok(!shift.solved(i, shift.check(i, shift.machine(i))), `${label} empty`);
    jobs++;
  }
  assert.ok(jobs > 150, `${jobs} jobs`);
});

test('the floor locks the statement and nothing else', () => {
  const shift = all[0];
  const floor = shift.machine(0);
  assert.ok(floor.nodes.some((n) => n.kind === 'machine' && n.locked));
  assert.ok(floor.wires.every((w) => w.locked));
});

test('container zone implementations are found for map and bind jobs', () => {
  const functors = all.find((s) => s.chapter.id === 'FunctorsMonads' || s.chapter.zones);
  assert.ok(functors);
  assert.ok(functors.zones.some((z) => z.bind?.length));
});
