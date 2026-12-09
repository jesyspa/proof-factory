import assert from 'node:assert/strict';
import test from 'node:test';
import { readChapter as load } from '../../campaign/read.mjs';
import { deferredGame } from './game-fixture.ts';
import { loadShifts } from './state.ts';

function memory() {
  const data = new Map<string, string>();
  return { data, getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } };
}

function full() {
  const store = memory();
  let room = true;
  return Object.assign(store, {
    fill() { room = false; },
    setItem: (key: string, value: string) => {
      if (!room) throw new DOMException('quota', 'QuotaExceededError');
      store.data.set(key, value);
    },
  });
}

test('broken progress and wrong or incomplete boards do not block opening jobs', () => {
  const wiring = load('cub-fp-2026/wiring.json');
  const shifts = loadShifts([wiring]);
  const store = memory();
  const v2 = 'proving-with-pipes-next:v2:["cub-fp-2026"]:';
  const boardKey = (level: string) => `${v2}m:["workshop_wiring","${level}"]`;
  const saved = (machine: object) => JSON.stringify({ machine, presentation: {}, layoutVersion: 6 });
  const first = saved(shifts[0].machine(0, { solution: true }));

  store.setItem(`${v2}progress`, '{"current":');
  store.setItem(boardKey('deliver'), first);
  store.setItem(boardKey('build'), first);
  store.setItem(boardKey('chain'), saved({ name: 'chain', nodes: [{ kind: 'machine', id: 'n1' }], wires: [] }));
  const reopened = deferredGame(shifts, store, 'cub-fp-2026').resume();
  assert.equal(reopened.solved, true, 'a saved board survives truncated progress');
  reopened.open(0, 1);
  assert.deepEqual([reopened.machine.name, reopened.solved], ['build', false]);
  reopened.open(0, 2);
  assert.deepEqual([reopened.machine.name, reopened.solved], ['chain', false]);
  assert.equal(store.getItem(boardKey('build')), first, 'opening a fallback leaves the unreadable save untouched');
});

