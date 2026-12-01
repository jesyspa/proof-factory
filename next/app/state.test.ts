import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { Chapter } from '../../campaign/elaborate.mjs';
import { addPort } from '../edit.ts';
import { Game, loadShifts } from './state.ts';

const load = (f: string) => JSON.parse(readFileSync(new URL(`../../campaign/${f}`, import.meta.url), 'utf8')) as Chapter;

test('a starting bind zone takes the family the job works on', () => {
  const chapter = load('functors-monads.json');
  const game = new Game(loadShifts([chapter]), null, 'test');
  const i = chapter.levels.findIndex((l) => l.id === 'all_pairs');
  game.open(0, i, true);
  const zones = game.machine.nodes.filter((n) => n.kind === 'const' && !n.locked);
  assert.deepEqual(zones.map((n) => n.kind === 'const' && n.name), ['list_bind']);
});

test('a λ zone takes another input, and the statement does not', () => {
  const chapter = load('implication.json');
  const game = new Game(loadShifts([chapter]), null, 'test');
  game.open(0, chapter.levels.findIndex((l) => l.id === 'assume'), true);
  const lam = game.machine.nodes.find((n) => n.kind === 'lambda')!;
  assert.equal(game.addPort(lam.id), undefined);
  assert.equal((game.machine.nodes.find((n) => n.id === lam.id) as { ports: unknown[] }).ports.length, 2);
  assert.equal(typeof addPort(structuredClone(game.machine), game.machine.nodes.find((n) => n.kind === 'machine')!.id), 'string');
});

function memory() {
  const data = new Map<string, string>();
  return { data, getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } };
}

const firstJobs = () => ['implication.json', 'propositional.json'].map(f => {
  const chapter = load(f);
  return { ...chapter, levels: chapter.levels.slice(0, 2) };
});

test('resume, wins and boards follow authored IDs across reordered topics and jobs', () => {
  const [a, otherTopic] = firstJobs();
  const b = { ...otherTopic, levels: [a.levels[0]] }; // Level IDs are only unique within a topic.
  const store = memory();
  const game = new Game(loadShifts([a, b]), store);
  const board = game.shift.machine(0, { solution: true });
  game.load(board);
  game.save();
  game.open(0, 1);
  const root = game.machine.nodes[0];
  assert.equal(game.edit(m => { m.pins = { [root.id]: { x: 150, y: 200 } }; }), undefined);

  const reordered = [b, { ...a, levels: [...a.levels].reverse() }];
  const resumed = new Game(loadShifts(reordered), store);
  assert.deepEqual([resumed.c, resumed.i, resumed.job.id], [1, 0, 'deliver']);
  assert.deepEqual(resumed.machine.pins, { [root.id]: { x: 150, y: 200 } });
  assert.equal(resumed.isSolved(1, 1), true);
  assert.equal(resumed.isSolved(0, 0), false);
  resumed.open(0, 0);
  assert.equal(resumed.solved, false, 'a topic cannot load the board of a same-ID job in another topic');
  resumed.open(1, 1);
  assert.equal(resumed.solved, true);
  resumed.restart();
  assert.equal(new Game(loadShifts([a, b]), store).solved, false);
  assert.equal(resumed.isSolved(1, 1), true, 'restart resets the board, not the win');

  const other = new Game(loadShifts([a, b]), store, 'other');
  assert.equal(other.isSolved(0, 0), false);
  assert.equal(other.solved, false);
});

test('positional saves migrate by the frozen order, including boards not yet opened', () => {
  const [a, b] = firstJobs();
  const store = memory();
  const [shift] = loadShifts([a]);
  const board = shift.machine(1, { solution: true });
  const first = shift.machine(0, { solution: true });
  const old = 'proving-with-pipes-next:main:';
  store.setItem(`${old}progress`, JSON.stringify({ current: [0, 1], solved: { '0:0': true, '0:2': true, '1:0': 'true', '99:0': true } }));
  store.setItem(`${old}m:0:1`, JSON.stringify(board));
  store.setItem(`${old}m:0:0`, JSON.stringify(first));

  const reordered = loadShifts([b, { ...a, levels: [...a.levels].reverse() }]);
  const resumed = new Game(reordered, store);
  assert.deepEqual([resumed.c, resumed.i, resumed.job.id, resumed.solved], [1, 0, 'deliver', true]);
  assert.equal(resumed.isSolved(1, 1), true);
  assert.equal(resumed.isSolved(0, 0), false);
  resumed.open(1, 1);
  assert.equal(resumed.solved, true);
  assert.equal(store.getItem(`${old}m:0:0`), JSON.stringify(first));
  store.data.delete(`${old}progress`);
  store.data.delete(`${old}m:0:0`);
  store.data.delete(`${old}m:0:1`);
  const migrated = new Game(reordered, store);
  assert.deepEqual([migrated.job.id, migrated.solved, migrated.isSolved(1, 0)], ['first_delivery', true, true]);
  migrated.open(1, 0);
  assert.equal(migrated.solved, true);
});

test('broken progress and wrong or incomplete boards do not block opening jobs', () => {
  const wiring = load('cub-fp-2026/wiring.json');
  const shifts = loadShifts([wiring]);
  const store = memory();
  const old = 'proving-with-pipes-next:cub-fp-2026:';
  const v2 = 'proving-with-pipes-next:v2:["cub-fp-2026"]:';
  const boardKey = (level: string) => `${v2}m:["workshop_wiring","${level}"]`;
  const first = shifts[0].machine(0, { solution: true });
  store.setItem(`${old}progress`, JSON.stringify({ solved: { '0:1': true }, current: [0] }));
  store.setItem(`${old}m:0:0`, JSON.stringify(first));
  const game = new Game(shifts, store, 'cub-fp-2026');
  assert.deepEqual([game.job.id, game.solved, game.isSolved(0, 1)], ['deliver', true, true]);

  store.setItem(`${v2}progress`, '{"current":');
  store.setItem(boardKey('build'), JSON.stringify(first));
  store.setItem(boardKey('chain'), JSON.stringify({ name: 'chain', nodes: [{ kind: 'machine', id: 'n1' }], wires: [] }));
  const reopened = new Game(shifts, store, 'cub-fp-2026');
  assert.equal(reopened.solved, true, 'a migrated board survives truncated progress');
  reopened.open(0, 1);
  assert.deepEqual([reopened.machine.name, reopened.solved], ['build', false]);
  reopened.open(0, 2);
  assert.deepEqual([reopened.machine.name, reopened.solved], ['chain', false]);
  assert.equal(store.getItem(boardKey('build')), JSON.stringify(first), 'opening a fallback leaves the unreadable save untouched');
});
