import assert from 'node:assert/strict';
import test from 'node:test';
import { SaveStore } from './persistence.ts';

test('the note on ? stays with the job that first showed it', () => {
  const saved = new Map<string, string>();
  const storage = { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => void saved.set(key, value) };
  const store = new SaveStore(storage, 'c');
  assert.ok(store.unknownNoteFits(['t', 'first']));
  store.markUnknownNote(['t', 'first']);
  store.markUnknownNote(['t', 'second']);
  for (const opened of [store, new SaveStore(storage, 'c')]) {
    assert.ok(opened.unknownNoteFits(['t', 'first']));
    assert.ok(!opened.unknownNoteFits(['t', 'second']));
  }
});
