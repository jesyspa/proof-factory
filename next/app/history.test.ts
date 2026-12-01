import assert from 'node:assert/strict';
import test from 'node:test';
import { History } from './history.ts';

test('one push is one undo step, and a new edit drops the redo branch', () => {
  const h = new History({ n: 0 });
  h.push({ n: 1 });
  h.push({ n: 2 });
  assert.deepEqual(h.undo(), { n: 1 });
  assert.deepEqual(h.undo(), { n: 0 });
  assert.equal(h.undo(), undefined);
  assert.deepEqual(h.redo(), { n: 1 });
  h.push({ n: 5 });
  assert.equal(h.canRedo, false);
  assert.deepEqual(h.undo(), { n: 1 });
});

test('pushing an unchanged snapshot adds no step', () => {
  const h = new History({ n: 0 });
  h.push({ n: 0 });
  assert.equal(h.canUndo, false);
});
