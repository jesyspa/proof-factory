import assert from 'node:assert/strict';
import test from 'node:test';
import { readChapter } from '../../../campaign/read.mjs';
import { Shift } from '../../level.ts';
import { PALETTES } from '../canvas/theme.ts';
import { drawBoard } from './draw.ts';

test('every beat of the fixture scenes draws without a browser, and focus only adds classes', () => {
  const shift = new Shift(readChapter('fixtures/scenes.json'));
  // Dimming only rewrites the markup, so one board shows what focus changes.
  let compared = false;
  for (const scene of shift.chapter.scenes!) {
    for (const { board } of scene.beats) {
      if (!board) continue;
      const i = shift.anchor(scene.before);
      const { viewBox, markup } = drawBoard(shift, i, board, PALETTES.dark);
      assert.match(viewBox, /^-?[\d.]+ -?[\d.]+ [\d.]+ [\d.]+$/);
      assert.match(markup, /data-node=/);
      assert.doesNotMatch(markup, /undefined|NaN/);
      if (!board.focus || compared) continue;
      compared = true;
      const plain = drawBoard(shift, i, { ...board, focus: undefined }, PALETTES.dark);
      assert.match(markup, / scene-dim"/);
      assert.equal(markup.replaceAll(' scene-dim"', '"'), plain.markup);
    }
  }
});

test('focus spotlights an input with what it feeds, or the output', () => {
  const shift = new Shift(readChapter('fixtures/scenes.json'));
  const statement = '(p q : Prop) (hp : p) (h : p → q) : q';
  const lit = (focus: string[]) => {
    const { markup } = drawBoard(shift, 0, { statement, term: 'h hp', focus }, PALETTES.dark);
    return [...markup.matchAll(/data-(node|outlet|socket|wire)="[^"]*" class="([^"]*)"/g)]
      .filter(([, , classes]) => !classes.includes('scene-dim')).map(([, kind]) => kind).sort();
  };
  assert.deepEqual(lit(['output']), ['node', 'socket', 'wire']);
  assert.ok(lit(['h']).includes('outlet'));
  assert.equal(lit(['h']).filter((kind) => kind === 'node').length, 2);
});
