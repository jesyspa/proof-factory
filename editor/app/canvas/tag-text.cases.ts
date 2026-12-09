import assert from 'node:assert/strict';
import test from 'node:test';
import { compactTagText } from './tag-text.ts';

test('a compacted equation keeps the arguments that tell two cases apart', () => {
  for (const [a, b] of [['false', 'false'], ['true', 'true']]) {
    const text = compactTagText(`"both true" ${a} ${b} = ${a}`, 22);
    assert.ok(text.includes(`${a} ${b}`), text);
    assert.ok([...text].length <= 22);
  }
});

test('a compacted application still drops whole arguments when they are not plain', () => {
  assert.match(compactTagText('change (f x) (g y) z w = change (f x) (g y) z w', 30), /… = .?change.*…/);
});
