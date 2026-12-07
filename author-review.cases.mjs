import assert from 'node:assert/strict';
import test from 'node:test';
import { changedFields } from './author-review.mjs';

test('a review compares shift files field by field', () => {
  const shift = (title) => ({ id: 's', levels: [{ id: 'a', title }], scenes: [{ id: 'o', beats: [{ id: 'b1', text: 'Hi.' }] }] });
  assert.deepEqual(changedFields(shift('Old'), shift('New')), [{ at: 'a · title', before: 'Old', after: 'New' }]);
});
