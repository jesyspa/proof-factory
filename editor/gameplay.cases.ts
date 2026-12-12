import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { nightlyTest } from '../test-support/nightly.ts';
import { leanAccepts } from '../core/lean-batch.ts';
import { parseChapter } from '../campaign/schema.mjs';
import { readChapter } from '../campaign/read.mjs';
import { deferredGame } from './app/game-fixture.ts';
import { loadShifts } from './app/state.ts';
import { campaignWorkspace } from './campaign.ts';
import { checkShift } from './check.ts';
import { removeNode, removeWire } from './edit.ts';
import { rootOf } from './graph.ts';
import type { End, Machine, MachineZone, Outlet } from './graph.ts';
import { applyJobHint, nextJobHint } from './job-hint.ts';
import { Shift } from './level.ts';
import { elaborateWorkspace } from './workspace.ts';

const wiringFile = 'fixtures/wiring.json';
const fixture = (name: string) => JSON.parse(readFileSync(new URL(`../campaign/fixtures/${name}`, import.meta.url), 'utf8'));

function memory() {
  const data = new Map<string, string>();
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } };
}

// Checking solutions: the reference wins and neither the start nor a wrong
// answer does.
test('only a board that solves the job counts as solved', () => {
  const shift = new Shift(readChapter(wiringFile));
  shift.chapter.levels.slice(0, 3).forEach((_, i) => {
    assert.equal(shift.solved(i, shift.check(i, shift.machine(i, { solution: true }))), true);
    assert.equal(shift.solved(i, shift.check(i, shift.machine(i))), false);
  });
  const other = shift.machine(1, { solution: true });
  assert.equal(shift.solved(0, shift.check(0, { ...other, name: shift.machine(0).name })), false);
});

// Campaign loading and its lints, on the first level of the wiring fixture.
const tiny = () => {
  const raw = JSON.parse(readFileSync(new URL(`../campaign/${wiringFile}`, import.meta.url), 'utf8'));
  return { ...raw, levels: raw.levels.slice(0, 1) };
};

test('a shift that does not load or has a wrong solution is reported with its field', () => {
  assert.deepEqual(checkShift(tiny(), 'x', { vocabulary: false }), []);
  const wrong = tiny();
  wrong.levels[0].solution = 'p';
  assert.deepEqual(checkShift(wrong, 'x', { vocabulary: false }).map((p) => [p.job, p.code]), [['deliver', 'solution']]);
  const broken = tiny();
  broken.levels[0].kind = 'nonsense';
  assert.throws(() => parseChapter(broken, 'x'), /levels\[0\]/);
  const solved = tiny();
  solved.levels[0].start = 'hp';
  assert.throws(() => checkShift(solved, 'x', { vocabulary: false }), /already solves/);
});

test('a lint rejects a palette that cannot express the solution', () => {
  const chapter = tiny();
  chapter.levels[0].allows.build = false;
  chapter.levels[0].solution = 'hp';
  assert.deepEqual(checkShift(chapter, 'x', { vocabulary: false }), []);
  chapter.levels[0].statement = '(p q : Prop) (hp : p) (h : p → q) : q';
  chapter.levels[0].solution = 'h hp';
  assert.ok(checkShift(chapter, 'x', { vocabulary: false }).length > 0);
});

// The Lean export of a shift's reference solutions.
nightlyTest('Lean accepts the export of a shift’s reference solutions', () => {
  const { workspace } = campaignWorkspace(readChapter(wiringFile));
  const result = elaborateWorkspace(workspace);
  for (const { analysis, verdict } of result.machines) assert.deepEqual(verdict.errors, [], analysis.name);
  leanAccepts(result.lean, { warnings: true });
});

test('hints step a wired starter Number in place toward the reference', () => {
  const board = (name: string, id = 'number'): Machine => ({ name: 'setting', nodes: [
    { kind: 'machine', id: 'root', ports: [], locked: true },
    { kind: 'const', id, name, zone: 'root' },
  ], wires: [{ id: 'delivery', from: { node: id, port: { kind: 'out' } }, to: { node: 'root', port: { kind: 'result' } } }] });
  const starter = board('2'), ref = board('4'), live = structuredClone(starter);
  const analysis = { sockets: new Map() };
  const options = { starter, numerals: true };
  assert.equal(nextJobHint(live, ref, analysis, { starter }).kind, 'output');
  assert.equal(nextJobHint(board('2', 'new'), ref, analysis, options).kind, 'output');
  for (const value of ['3', '4']) {
    const step = nextJobHint(live, ref, analysis, options);
    assert.deepEqual(step, { kind: 'number', node: 'number', delta: 1 });
    assert.equal(applyJobHint(live, step).error, undefined);
    assert.deepEqual(live, board(value));
  }
});

// Saves.
test('a solved board is saved, and a returning player resumes on it', () => {
  const shifts = loadShifts([readChapter(wiringFile)]);
  const store = memory();
  const game = deferredGame(shifts, store, 'c');
  game.open(0, 1);
  game.load(shifts[0].machine(1, { solution: true }));
  assert.equal(game.solved, true);
  game.save();
  const again = deferredGame(shifts, store, 'c');
  assert.equal(again.returning, true);
  assert.deepEqual(again.saved, [0, 1]);
  assert.equal(again.resume().solved, true);
  assert.equal(deferredGame(shifts, memory(), 'c').returning, false);
});

test('a failing store warns once and play continues', () => {
  const shifts = loadShifts([readChapter(wiringFile)]);
  const store = { getItem: () => null, setItem: () => { throw new DOMException('quota', 'QuotaExceededError'); } };
  const game = deferredGame(shifts, store);
  let warned = 0;
  game.onSaveFailed(() => { warned++; });
  game.open(0, 0);
  game.save();
  game.save();
  assert.equal(warned, 1);
});

// Board editing.
test('locked statement parts and fixed wires cannot be removed', () => {
  const shift = new Shift(readChapter(wiringFile));
  const m = shift.machine(1);
  const locked = m.nodes.find((n) => 'locked' in n && n.locked);
  if (locked) assert.ok(removeNode(m, locked.id));
  assert.ok(removeNode(m, m.nodes.find((n) => n.kind === 'machine')!.id));
  const fixedWire = m.wires.find((w) => w.locked);
  if (fixedWire) assert.ok(removeWire(m, fixedWire.id));
});

function inputFrom(root: MachineZone, name: string): End<Outlet> {
  const port = root.ports.find((p) => p.name === name);
  assert.ok(port);
  return { node: root.id, port: { kind: 'port', port: port.id } };
}

test('wiring a proof through a Build solves the job; undo and redo recheck it', () => {
  const shift = new Shift(readChapter(wiringFile));
  const game = deferredGame([shift]);
  game.open(0, shift.index.get('build')!);
  const root = rootOf(game.machine)!;
  const build = game.machine.nodes.find((n) => n.kind === 'build')!;
  const start = structuredClone(game.machine);
  assert.ok(game.remove({ kind: 'node', id: root.id }));
  assert.deepEqual(game.machine, start);
  assert.equal(game.history.canUndo, false);
  assert.equal(game.wire(inputFrom(root, 'h'), { node: build.id, port: { kind: 'fn' } }), undefined);
  assert.equal(game.wire(inputFrom(root, 'hp'), { node: build.id, port: { kind: 'arg', index: 0 } }), undefined);
  const undelivered = structuredClone(game.machine);
  assert.equal(game.solved, false);
  assert.equal(game.wire({ node: build.id, port: { kind: 'out' } }, { node: root.id, port: { kind: 'result' } }), undefined);
  assert.equal(game.solved, true);
  const delivered = structuredClone(game.machine);
  assert.equal(game.undo(), true);
  assert.deepEqual(game.machine, undelivered);
  assert.equal(game.solved, false);
  assert.equal(game.redo(), true);
  assert.deepEqual(game.machine, delivered);
  assert.equal(game.solved, true);
});

test('first-present grading rejects defaulting when only the first option is present', () => {
  // Use the grading key without depending on the live job's starter or layout.
  const shift = new Shift(parseChapter({ id: 'TypeOperators', title: 'Options', intro: 'Option grading fixture.', layers: false, levels: [{
    id: 'first_of', title: 'First present', kind: 'def', statement: '(a b : Option Nat) (d : Nat) : Nat',
    allows: { constants: [], match: true, self: false, blueprint: false, build: false, lambda: false },
    start: `match b with
  | Option.none => _
  | Option.some y => match a with
    | Option.none => y
    | Option.some x => x`,
    solution: `match a with
  | Option.none => match b with
    | Option.none => d
    | Option.some y => y
  | Option.some x => x`,
  }] }, 'first-present fixture'));
  const game = deferredGame([shift]);
  game.open(0, 0);
  const root = rootOf(game.machine)!;
  const outer = game.machine.nodes.find((n) => n.kind === 'match' && n.zone === root.id)!;
  const empty = game.machine.nodes.find((n) => n.kind === 'arm' && n.match === outer.id && n.ctor === 'Option.none')!;
  assert.equal(game.wire(inputFrom(root, 'd'), { node: empty.id, port: { kind: 'result' } }), undefined);
  const { verdict } = game.result.machines.at(-1)!;
  assert.ok(verdict.definition);
  assert.deepEqual(verdict.errors, []);
  assert.equal(game.solved, false);

  game.load(shift.machine(0, { solution: true }));
  assert.equal(game.solved, true);
});

test('a blueprint input takes a wire after the blueprint is made', () => {
  const shifts = loadShifts([readChapter('fixtures/boards.json')]);
  const game = deferredGame(shifts);
  game.open(0, shifts[0].index.get('paint_with')!);
  const root = () => game.machine.nodes.find((n) => n.kind === 'machine')!;
  const paint = () => game.machine.nodes.find((n) => n.kind === 'const' && n.name.endsWith('paint'))!;
  assert.equal(game.place({ kind: 'const', name: shifts[0].blockName(game.i, 'Image.paint'), apply: 2 }, root().id), undefined);
  assert.equal(game.blueprint(paint().id), undefined);
  const input = root();
  assert.ok(input.kind === 'machine');
  const colour = { node: input.id, port: { kind: 'port' as const, port: input.ports[0].id } };
  const to = { node: paint().id, port: { kind: 'arg' as const, index: 0 } };
  assert.equal(game.wireFits(colour, to), true);
  assert.equal(game.wire(colour, to), undefined);
  assert.ok(game.machine.wires.some((w) => w.to.node === to.node && w.to.port.kind === 'arg' && w.to.port.index === 0));
});
