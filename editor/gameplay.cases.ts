import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { leanAccepts } from '../core/lean-batch.ts';
import { parseChapter } from '../campaign/schema.mjs';
import { readChapter } from '../campaign/read.mjs';
import { deferredGame } from './app/game-fixture.ts';
import { loadShifts } from './app/state.ts';
import { campaignWorkspace } from './campaign.ts';
import { checkShift } from './check.ts';
import { addBlock, removeNode, removeWire } from './edit.ts';
import type { Machine } from './graph.ts';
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
test('Lean accepts the export of a shift’s reference solutions', () => {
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

test('a refused edit changes nothing, and an accepted one can be undone', () => {
  const shifts = loadShifts([readChapter(wiringFile)]);
  const game = deferredGame(shifts, memory());
  game.open(0, 1);
  const before = JSON.stringify(game.machine);
  assert.ok(game.edit((m) => removeNode(m, m.nodes.find((n) => n.kind === 'machine')!.id)));
  assert.equal(JSON.stringify(game.machine), before);
  const root = game.machine.nodes.find((n) => n.kind === 'machine')!;
  assert.equal(game.edit((m) => { addBlock(m, { kind: 'build' }, root.id); }), undefined);
  assert.notEqual(JSON.stringify(game.machine), before);
  assert.equal(game.undo(), true);
  assert.equal(JSON.stringify(game.machine), before);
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
