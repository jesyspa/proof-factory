import assert from 'node:assert/strict';
import test from 'node:test';
import { clampBound, keyTarget } from './layer-bounds.ts';

test('keys and drags keep a handle on its side of the other handle', () => {
  const range = { lower: 1, upper: 2 };
  const step = (bound: 'lower' | 'upper', key: string) => clampBound(range, 3, bound, keyTarget(range, 3, bound, key)!);
  assert.equal(step('lower', 'ArrowUp'), 2);
  assert.equal(step('lower', 'PageUp'), 2);
  assert.equal(step('lower', 'End'), 2);
  assert.equal(step('lower', 'Home'), 0);
  assert.equal(step('upper', 'ArrowDown'), 1);
  assert.equal(step('upper', 'Home'), 1);
  assert.equal(step('upper', 'End'), 3);
  assert.equal(keyTarget(range, 3, 'upper', 'a'), undefined);
  // A drag past the other handle stops there too.
  assert.equal(clampBound(range, 3, 'lower', 3), 2);
  assert.equal(clampBound(range, 3, 'upper', 0), 1);
  // Arrowing at the rail's top and bottom stays put.
  assert.equal(clampBound({ lower: 0, upper: 3 }, 3, 'upper', 4), 3);
  assert.equal(clampBound({ lower: 0, upper: 3 }, 3, 'lower', -1), 0);
});
