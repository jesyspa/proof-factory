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
