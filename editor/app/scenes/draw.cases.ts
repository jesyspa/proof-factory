import assert from 'node:assert/strict';
import test from 'node:test';
import { readChapter } from '../../../campaign/read.mjs';
import { Shift } from '../../level.ts';
import { PALETTES } from '../canvas/theme.ts';
import { drawBoard } from './draw.ts';

test('each kind of fixture board draws without a browser, and focus only adds classes', () => {
  const shift = new Shift(readChapter('fixtures/scenes.json'));
  // A detached output in focus, a delivery, a sealed λ zone and an earlier job's block.
  for (const [id, beat] of [['opening', 'b2'], ['opening', 'b3'], ['workshop', 'b3'], ['closing', 'b1']]) {
    const scene = shift.chapter.scenes!.find((s) => s.id === id)!;
    const board = scene.beats.find((b) => b.id === beat)!.board!;
    const i = shift.anchor(scene.before);
    const { viewBox, markup } = drawBoard(shift, i, board, PALETTES.dark);
    assert.match(viewBox, /^-?[\d.]+ -?[\d.]+ [\d.]+ [\d.]+$/);
    assert.match(markup, /data-node=/);
    assert.doesNotMatch(markup, /undefined|NaN/);
    if (!board.focus) continue;
    const plain = drawBoard(shift, i, { ...board, focus: undefined }, PALETTES.dark);
    assert.match(markup, / scene-dim"/);
    assert.equal(markup.replaceAll(' scene-dim"', '"'), plain.markup);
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

const statement = '(p q : Prop) (hp : p) (h : p → q) : q';
const shift = new Shift(readChapter('fixtures/scenes.json'));
const draw = (board: Parameters<typeof drawBoard>[2]) => drawBoard(shift, 0, board, PALETTES.dark);
const points = (d: string) => [...d.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map(([, x, y]) => [+x, +y]);
const crates = (animation: string) => [...animation.matchAll(/class="scene-crate( passing)?" style="offset-path:path\('([^']*)'\);--delay:([\d.]+)s/g)]
  .map(([, passing, d, delay]) => ({ passing: !!passing, d, delay: +delay }));

test('deliver and run send crates along the wires, a block after what feeds it', () => {
  const delivered = draw({ statement, term: 'hp', play: 'deliver' });
  assert.deepEqual(crates(delivered.animation).map((c) => c.passing), [false]);
  assert.ok(delivered.markup.includes(`<path d="${crates(delivered.animation)[0].d}"`), 'the crate follows a drawn wire');
  assert.match(delivered.animation, /class="scene-arrived"/);

  const run = crates(draw({ statement, term: 'h hp', play: 'run' }).animation);
  const into = run.filter((c) => c.passing), [out] = run.filter((c) => !c.passing);
  assert.equal(into.length, 2);
  assert.ok(into.every((c) => c.delay < out.delay));
  // What leaves the Build starts below what entered it.
  assert.ok(into.every((c) => points(c.d).at(-1)![1] < points(out.d)[0][1]));
});

test('seal closes the λ zone into a block at its output and takes the wires inside along', () => {
  const { markup, animation } = draw({ statement: '(p q r : Prop) (hpq : p → q) (h : (p → q) → r) : r', term: 'h (fun hp => hpq hp)', play: 'seal' });
  const [x, y, w, h] = animation.match(/data-sealed="([^"]*)"/)![1].split(' ').map(Number);
  // The λ zone's own wire starts beside the block, level with its middle.
  const starts = [...markup.matchAll(/data-wire="[^"]*" class="([^"]*)">[\s\S]*?<path d="([^"]*)"/g)]
    .map(([, classes, d]) => ({ folded: classes.includes('scene-fold'), from: points(d)[0] }));
  assert.equal(starts.filter((s) => s.folded).length, 3);
  assert.ok(starts.some((s) => !s.folded && s.from[0] >= x + w && Math.abs(s.from[1] - y - h / 2) < 1));
});

test('open draws a function input as its machine, centred, with the wire leaving below', () => {
  const board = { statement: '(p q : Prop) (h : p → q → p) : p → q → p', term: 'h' };
  const closed = draw(board), opened = draw({ ...board, open: ['h'] });
  assert.doesNotMatch(closed.markup, /data-opened/);
  const [x, y, width, height] = opened.markup.match(/<rect x="([^"]*)" y="([^"]*)" width="([^"]*)" height="([^"]*)" data-plug-hit="" data-opened/)!.slice(1).map(Number);
  const starts = [...opened.markup.matchAll(/data-wire="[^"]*"[\s\S]*?<path d="([^"]*)"/g)].map(([, d]) => String(points(d)[0]));
  assert.ok(starts.includes(String([x + width / 2, y + height])), 'the wire leaves the middle of the lower side');
  // Two sockets and an outlet.
  const group = opened.markup.slice(opened.markup.indexOf('data-opened'), opened.markup.indexOf('</g>', opened.markup.indexOf('data-opened')));
  assert.equal(group.match(/<text /g)!.length, 3);
  // Only a function opens.
  assert.doesNotMatch(draw({ ...board, open: ['p'] }).markup, /data-opened/);
});
