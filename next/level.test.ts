import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parseChapter } from './campaign-data.ts';
import { readChapters } from './campaign.ts';
import { addBlock } from './edit.ts';
import { rootOf } from './graph.ts';
import { Shift } from './level.ts';
import { elaborateWorkspace } from './workspace.ts';
import type { WorkspaceResult } from './workspace.ts';

const fixture = 'fixtures/zones.json';
const zones = JSON.parse(readFileSync(new URL(`../campaign/${fixture}`, import.meta.url), 'utf8'));
// The zone fixture describes proofs only; it is not shown as a campaign.
const zoneChapter = parseChapter({ ...zones, title: 'Zones', intro: 'Zones',
  levels: zones.levels.map((l: object) => ({ ...l, title: 'Zone', intro: 'Zone', outro: 'Zone' })),
}, fixture);
const all = [...readChapters(), ...readChapters('cub-fp-2026/'), zoneChapter].map((c) => new Shift(c));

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

test('cached prerequisites give fresh results for successive edits, including loose blocks', () => {
  const shift = all.find((s) => s.chapter.id === 'FunctorsAndMonads')!;
  const i = shift.index.get('all_pairs')!;
  const board = shift.machine(i, { solution: true });
  const prefixName = 'list_bind';
  const report = ({ machines, lean, rejectedLean }: WorkspaceResult) => ({
    machines: machines.map(({ elaboration: { metas, ...elaboration }, ...result }) => ({ ...result, elaboration })),
    lean, rejectedLean,
  });
  const compare = (own: typeof board) => {
    const fresh = elaborateWorkspace(shift.workspace(i, own), { resultOnly: true });
    const cached = shift.check(i, own);
    assert.deepEqual(report(cached), report(fresh));
    assert.deepEqual(cached.core.names(), fresh.core.names());
    assert.equal(shift.solved(i, cached), shift.solved(i, fresh));
    return cached;
  };

  const first = compare(board);
  assert.ok(shift.solved(i, first));
  const prereq = first.machines.find((m) => m.elaboration.name === prefixName)!;
  assert.equal(prereq.elaboration.metas.core, first.core);
  // Neither changes to a returned checker nor its reports may taint the prefix.
  first.core.addAxiom({ name: 'extra', type: { tag: 'sort', level: 0 } });
  first.core.declaration(prefixName).type = { tag: 'sort', level: 0 };
  prereq.elaboration.errors.push({ at: { kind: 'machine' }, message: 'not a cached error' });

  const [id] = addBlock(board, { kind: 'const', name: 'Nat.succ' }, rootOf(board)!.id);
  const loose = compare(board);
  assert.equal(loose.lean, first.lean);
  assert.ok(loose.machines.at(-1)!.elaboration.sockets.get(id)?.[0].missing);
  assert.ok(shift.solved(i, loose));
  assert.equal(first.machines.at(-1)!.elaboration.sockets.has(id), false);

  board.name = prefixName;
  const rejected = compare(board);
  assert.ok(rejected.rejectedLean);
  assert.equal(shift.solved(i, rejected), false);
  assert.throws(() => rejected.core.declaration('all_pairs'), /Unknown constant/);
  assert.ok(loose.core.declaration('all_pairs'));
  assert.throws(() => loose.core.declaration('extra'), /Unknown constant/);

  assert.equal(shift.solved(i, compare(shift.machine(i))), false);
  board.name = 'all_pairs';
  assert.ok(shift.solved(i, compare(board)));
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
