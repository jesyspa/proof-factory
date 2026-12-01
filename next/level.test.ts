import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parseChapter } from './campaign-data.ts';
import { readChapters } from './campaign.ts';
import { addBlock, addWire } from './edit.ts';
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
    assert.deepEqual(ref.machines.at(-1)!.verdict.errors, [], label);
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
    machines: machines.map(({ analysis: { metas, ...analysis }, ...result }) => ({ ...result, analysis })),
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
  const prereq = first.machines.find((m) => m.analysis.name === prefixName)!;
  assert.equal(prereq.analysis.metas.core, first.core);
  // Neither changes to a returned checker nor its reports may taint the prefix.
  first.core.addAxiom({ name: 'extra', type: { tag: 'sort', level: 0 } });
  first.core.declaration(prefixName).type = { tag: 'sort', level: 0 };
  const error = { at: { kind: 'machine' as const }, message: 'not a cached error' };
  prereq.analysis.errors.push(error);
  prereq.verdict.errors.push(error);
  prereq.problems.push(error);

  const [id] = addBlock(board, { kind: 'const', name: 'Nat.succ' }, rootOf(board)!.id);
  const loose = compare(board);
  assert.equal(loose.lean, first.lean);
  assert.ok(loose.machines.at(-1)!.analysis.sockets.get(id)?.[0].missing);
  assert.ok(shift.solved(i, loose));
  assert.equal(first.machines.at(-1)!.analysis.sockets.has(id), false);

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

test('an invalid loose experiment is analyzed but does not spoil a valid proof', () => {
  const shift = all.find((s) => s.chapter.id === 'FunctorsAndMonads')!;
  const i = shift.index.get('all_pairs')!;
  const board = shift.machine(i, { solution: true });
  const before = shift.check(i, board);
  const zone = rootOf(board)!.id;
  const [succ] = addBlock(board, { kind: 'const', name: 'Nat.succ' }, zone);
  const [proof] = addBlock(board, { kind: 'const', name: 'True.intro' }, zone);
  const wire = addWire(board, { node: proof, port: { kind: 'out' } }, { node: succ, port: { kind: 'arg', index: 0 } });
  assert.ok(typeof wire === 'object');
  const fault = { kind: 'wire', wire: wire.id };

  const result = shift.check(i, board);
  const { analysis, verdict, problems } = result.machines.at(-1)!;
  assert.deepEqual(analysis.errors.map((e) => e.at), [fault]);
  assert.ok(analysis.sockets.has(succ));
  assert.deepEqual(verdict.errors, []);
  assert.deepEqual(problems, []);
  assert.equal(result.lean, before.lean);
  assert.ok(shift.solved(i, result));

  board.wires = board.wires.filter((w) => w.to.node !== zone || w.to.port.kind !== 'result');
  const incomplete = shift.check(i, board).machines.at(-1)!;
  assert.ok(incomplete.problems.some((e) => e.at.kind === 'wire' && e.at.wire === fault.wire));
  assert.ok(incomplete.verdict.errors.every((e) => e.at.kind !== 'wire' || e.at.wire !== fault.wire));
  assert.equal(incomplete.verdict.lean, undefined);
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
