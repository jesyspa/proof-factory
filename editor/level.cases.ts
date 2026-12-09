import assert from 'node:assert/strict';
import test from 'node:test';
import { readChapter as load, readChapters } from '../campaign/read.mjs';
import { floorConstant } from '../core/notation.ts';
import { nightlyTest } from '../test-support/nightly.ts';
import { shiftFixtures } from './app/game-fixture.ts';
import { addBlock, addWire } from './edit.ts';
import { isGapError } from './elaborate.ts';
import { rootOf } from './graph.ts';
import { Shift } from './level.ts';
import { elaborateWorkspace } from './workspace.ts';
import type { WorkspaceResult } from './workspace.ts';

const [functors] = shiftFixtures('functors-monads.json');

nightlyTest('a job in each shift accepts its reference solution but not its starting board', () => {
  const all = [...readChapters(), ...readChapters('cub-fp-2026/'), load('implication.json'), load('fixtures/zones.json')].map((c) => new Shift(c));
  // The campaign suite elaborates all reference machines together. Here the
  // per-job path also applies prerequisites and the job's victory rule.
  for (const shift of all) {
    const i = shift.chapter.levels.findIndex(level => level.kind === 'def' && level.start);
    const job = i < 0 ? 0 : i;
    const label = `${shift.chapter.id}/${shift.level(job).id}`;
    const ref = shift.check(job, shift.machine(job, { solution: true }));
    assert.deepEqual(ref.machines.at(-1)!.verdict.errors, [], label);
    assert.ok(shift.solved(job, ref), `${label} reference`);
    assert.ok(!shift.solved(job, shift.check(job, shift.machine(job))), `${label}: start already solves the job`);
  }
});

// What the game checks when the player finishes a job: the parser, the floor's
// rules and the comparison with the reference all have to agree on it. About
// 0.7 s of CPU, too much for the fast suite.
nightlyTest('every main campaign job counts its own reference solution as solved', () => {
  for (const chapter of readChapters()) {
    const shift = new Shift(chapter);
    chapter.levels.forEach((level, i) => {
      assert.ok(shift.solved(i, shift.check(i, shift.machine(i, { solution: true }))), `${chapter.id}/${level.id}`);
    });
  }
});

nightlyTest('cached prerequisites give fresh results for successive edits, including loose blocks', () => {
  const shift = functors;
  const i = shift.index.get('all_pairs')!;
  const board = shift.machine(i, { solution: true });
  const prefixName = 'list_bind';
  // `born` numbers variables in the order made, so two elaborations differ in it.
  const unborn = <T>(value: T, seen = new Set<unknown>()): T => {
    if (value && typeof value === 'object' && !seen.has(value)) {
      seen.add(value);
      delete (value as { born?: number }).born;
      for (const part of value instanceof Map ? [...value].flat() : value instanceof Set ? value : Object.values(value)) unborn(part, seen);
    }
    return value;
  };
  const report = ({ machines, lean, rejectedLean }: WorkspaceResult) => unborn(structuredClone({
    machines: machines.map(({ analysis: { metas, ...analysis }, ...result }) => ({ ...result, analysis })),
    lean, rejectedLean,
  }));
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
  first.core.declaration(floorConstant(prefixName)).type = { tag: 'sort', level: 0 };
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
  assert.throws(() => rejected.core.declaration(floorConstant('all_pairs')), /Unknown constant/);
  assert.ok(loose.core.declaration(floorConstant('all_pairs')));
  assert.throws(() => loose.core.declaration('extra'), /Unknown constant/);

  assert.equal(shift.solved(i, compare(shift.machine(i))), false);
  board.name = 'all_pairs';
  assert.ok(shift.solved(i, compare(board)));
});

test('an invalid loose experiment is analyzed but does not spoil a valid proof', () => {
  const shift = functors;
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
  const [shift] = shiftFixtures('implication.json');
  const floor = shift.machine(0);
  assert.ok(floor.nodes.some((n) => n.kind === 'machine' && n.locked));
  assert.ok(floor.wires.every((w) => w.locked));
});

test('container zone implementations are found for map and bind jobs', () => {
  assert.ok(functors.chapter.zones);
  assert.ok(functors.zones.some((z) => z.bind?.length));
});

test('a shift builds only the jobs it opens and what they use', () => {
  const data = load('implication.json');
  const last = data.levels.length - 1;
  data.levels[last] = { ...data.levels[last], solution: 'not_a_name' };
  const shift = new Shift(data);
  assert.ok(shift.solved(0, shift.check(0, shift.machine(0, { solution: true }))));
  assert.throws(() => shift.machine(last), /not_a_name|Unknown name/);
  assert.throws(() => new Shift(data).validate(), /Unknown name/);
});

test('an unnamed parameter does not repeat an input name', () => {
  const shift = new Shift(load('implication.json'));
  const m = shift.machine(shift.index.get('feed')!);
  const names = m.nodes.flatMap((n) => ('ports' in n ? n.ports.map((p) => p.name) : []));
  assert.equal(new Set(names).size, names.length);
});

test('a mismatch names an unknown type without what it may depend on', () => {
  const shift = new Shift(load('draft/products.json'));
  const { statement } = shift.level(shift.index.get('curry')!);
  const { result } = shift.sceneBoard(shift.index.get('curry')!, { statement, term: 'fun a => f (Prod.mk a _)' });
  assert.ok(result.machines.at(-1)!.problems.some((p) => p.message.endsWith('the wire carries ? → Nat')));
});

test('curry opens with nothing but sockets to wire', () => {
  const shift = new Shift(load('draft/products.json'));
  const i = shift.index.get('curry')!;
  assert.ok(shift.check(i, shift.machine(i)).machines.at(-1)!.problems.every(isGapError));
});

test('a match inside an arm leaves the outdented arms to the outer match', () => {
  const chapter = load('implication.json');
  chapter.levels = [{ ...chapter.levels[0], id: 'regroup', kind: 'theorem', start: undefined,
    statement: '(p q r : Prop) (h : (p ∨ q) ∨ r) : p ∨ (q ∨ r)',
    solution: `match h with
  | Or.inl a =>
    match a with
    | Or.inl x => Or.inl x
    | Or.inr y => Or.inr (Or.inl y)
  | Or.inr c => Or.inr (Or.inr c)` }];
  const shift = new Shift(chapter);
  assert.ok(shift.solved(0, shift.check(0, shift.machine(0, { solution: true }))));
});
