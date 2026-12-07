import assert from 'node:assert/strict';
import test from 'node:test';
import { editBar, emptyBar, readBar, shownSlots } from './hotbar.ts';

const tools = { build: '1', lambda: '2', match: '3' };

test('an unset bar holds the tools at their usual digits', () => {
  const shown = shownSlots(emptyBar(), new Set(['build', 'match', 'const:f']), tools);
  assert.deepEqual(shown.slice(0, 4), ['build', undefined, 'match', undefined]);
});

test('a block put in a slot moves there, and keeps its slot in a job without it', () => {
  const available = new Set(['build', 'const:f']);
  let saved = emptyBar();
  saved = editBar(saved, shownSlots(saved, available, tools), { put: 'const:f', at: 4 });
  saved = editBar(saved, shownSlots(saved, available, tools), { put: 'build', at: 9 });
  const shown = shownSlots(saved, available, tools);
  assert.equal(shown[0], undefined);
  assert.equal(shown[4], 'const:f');
  assert.equal(shown[9], 'build');
  const elsewhere = shownSlots(saved, new Set(['build', 'lambda']), tools);
  assert.equal(elsewhere[4], undefined);
  assert.equal(elsewhere[1], 'lambda');
  assert.equal(editBar(saved, elsewhere, { clear: 9 })[4], 'const:f');
});

test('a cleared slot stays empty and slots swap', () => {
  const available = new Set(['build', 'lambda']);
  let saved = editBar(emptyBar(), shownSlots(emptyBar(), available, tools), { swap: [0, 1] });
  assert.deepEqual(shownSlots(saved, available, tools).slice(0, 2), ['lambda', 'build']);
  saved = editBar(saved, shownSlots(saved, available, tools), { clear: 0 });
  assert.deepEqual(shownSlots(saved, available, tools).slice(0, 2), [undefined, 'build']);
});

test('a damaged saved bar starts afresh', () => {
  assert.deepEqual(readBar('{'), emptyBar());
  assert.deepEqual(readBar('[1]'), emptyBar());
});
