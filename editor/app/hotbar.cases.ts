import assert from 'node:assert/strict';
import test from 'node:test';
import { editBar, emptyBar, readBar, shownSlots } from './hotbar.ts';

test('an unset bar fills from the left', () => {
  const shown = shownSlots(emptyBar(), ['build', 'match', 'const:f']);
  assert.deepEqual(shown.slice(0, 4), ['build', 'match', 'const:f', undefined]);
});

test('a block put in a slot moves there, and keeps its slot in a job without it', () => {
  const available = ['build', 'const:f'];
  let saved = emptyBar();
  saved = editBar(saved, shownSlots(saved, available), { put: 'const:f', at: 4 });
  saved = editBar(saved, shownSlots(saved, available), { put: 'build', at: 9 });
  const shown = shownSlots(saved, available);
  assert.equal(shown[0], undefined);
  assert.equal(shown[4], 'const:f');
  assert.equal(shown[9], 'build');
  const elsewhere = shownSlots(saved, ['build', 'lambda']);
  assert.equal(elsewhere[4], undefined);
  assert.ok(elsewhere.includes('lambda'));
  assert.equal(editBar(saved, elsewhere, { clear: 9 })[4], 'const:f');
});

test('a cleared block stays off the bar and slots swap', () => {
  const available = ['build', 'lambda'];
  let saved = editBar(emptyBar(), shownSlots(emptyBar(), available), { swap: [0, 1] });
  assert.deepEqual(shownSlots(saved, available).slice(0, 2), ['lambda', 'build']);
  saved = editBar(saved, shownSlots(saved, available), { clear: 0 });
  assert.deepEqual(shownSlots(saved, available).slice(0, 2), [undefined, 'build']);
});

test('a damaged saved bar starts afresh', () => {
  assert.deepEqual(readBar('{'), emptyBar());
  assert.deepEqual(readBar('[1]'), emptyBar());
});
