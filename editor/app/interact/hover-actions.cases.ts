import assert from 'node:assert/strict';
import test from 'node:test';
import { headingFor } from './hover-actions.ts';

test('a pointer crossing toward the actions keeps them, one leaving another way does not', () => {
  const box = { left: 200, right: 300, top: 100, bottom: 160 }, from = { x: 100, y: 180 };
  assert.ok(headingFor(from, { x: 150, y: 150 }, box));
  assert.ok(!headingFor(from, { x: 150, y: 240 }, box));
  assert.ok(!headingFor(from, { x: 80, y: 180 }, box));
  assert.ok(headingFor({ x: 400, y: 130 }, { x: 350, y: 130 }, box), 'actions to the left');
});
