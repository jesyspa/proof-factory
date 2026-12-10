import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { readChapter } from '../../../campaign/read.mjs';
import { Shift } from '../../level.ts';
import { exampleInputs, wireValues } from '../../values.ts';
import { drawPicture, inlinePictures, INKS, parsePicture, pictureWords, pieces, RESERVED_TYPES, sameDrawing } from './picture.ts';
import { portValueTags, valueRoom, valueTag } from './render.ts';
import { PALETTES } from './theme.ts';
import type { Ink } from './picture.ts';

const ink: Ink = { ...INKS.dark, outline: '#fff' };
const draw = (text: string) => drawPicture(parsePicture(text)!, ink);

test('board text reads back as a picture, and as the words of the board', () => {
  const words = (text: string) => pictureWords(parsePicture(text)!);
  assert.equal(words('Shape.arrow'), 'arrow');
  assert.equal(words('Color.blue'), 'blue');
  assert.equal(words('Image.paint Color.blue (Shape.turn Shape.arrow)'), 'paint blue (turn arrow)');
  assert.equal(words('Image.stack (Image.paint Color.red Shape.square) (Image.stack (Image.paint Color.blue Shape.arrow) (Image.paint Color.yellow Shape.triangle))'),
    'stack (paint red square) (stack (paint blue arrow) (paint yellow triangle))');
});

test('only whole values of the three types are pictures', () => {
  for (const text of ['3', 'x ↦ Image.paint Color.red x', '(Color.red, 3)', 'Image.paint Color.red', 'Image.paint Shape.arrow Color.red',
    'Image.stack Shape.arrow Shape.arrow', 'Shape.turn Color.red', 'Shape.arrow Shape.arrow', 'Shape.cube', 'Shape.turn (Shape.arrow']) {
    assert.equal(parsePicture(text), undefined, text);
  }
  // A function keeps its constants as words.
  assert.equal(inlinePictures('x ↦ Image.paint Color.red x'), 'x ↦ Image.paint Color.red x');
  assert.equal(pieces('x ↦ paint red x'), undefined);
  assert.equal(pieces('(3, 4)'), undefined);
});

test('pictures inside a pair, an order and a sum are drawn in place', () => {
  const shape = (value: string) => (pieces(value) ?? []).map((o) => 'picture' in o ? pictureWords(o.picture) : `"${o.text}"`);
  assert.deepEqual(shape('(red, arrow)'), ['"("', 'red', '", "', 'arrow', '")"']);
  assert.deepEqual(shape('left arrow'), ['"left "', 'arrow']);
  assert.deepEqual(shape('right (paint red (turn arrow))'), ['"right ("', 'paint red (turn arrow)', '")"']);
  assert.deepEqual(shape('order red arrow 3'), ['"order "', 'red', '" "', 'arrow', '" 3"']);
  assert.deepEqual(shape('(paint red arrow, 3)'), ['"("', 'paint red arrow', '", 3)"']);
});

test('values that look alike are told apart, and values that differ draw differently', () => {
  const same = (a: string, b: string) => sameDrawing(parsePicture(a)!, parsePicture(b)!, ink);
  const turns = (n: number) => Array.from({ length: n }, () => 'Shape.turn (').join('') + 'Shape.arrow' + ')'.repeat(n);
  assert.ok(same(turns(4), turns(0)));
  assert.ok(same('Shape.turn Shape.square', 'Shape.square'));
  for (const n of [1, 2, 3]) assert.ok(!same(turns(n), turns(0)));
  assert.ok(!same('Image.paint Color.red Shape.arrow', 'Image.paint Color.blue Shape.arrow'));
  assert.ok(!same('Image.paint Color.red Shape.arrow', 'Shape.arrow'));
  assert.ok(!same('Color.red', 'Image.paint Color.red Shape.square'));
  const [a, b, c] = ['Image.paint Color.red Shape.arrow', 'Image.paint Color.blue Shape.arrow', 'Image.paint Color.yellow Shape.arrow'];
  const stack = (x: string, y: string) => `Image.stack (${x}) (${y})`;
  assert.ok(!same(stack(stack(a, b), c), stack(a, stack(b, c))));
  assert.ok(!same(stack(a, b), stack(b, a)));
});

test('a stack is one glyph row per part, and a lone glyph is one row', () => {
  const one = draw('Image.paint Color.red Shape.arrow'), two = draw('Image.stack (Image.paint Color.red Shape.arrow) (Image.paint Color.red Shape.arrow)');
  assert.equal(one.h, 18);
  assert.equal(two.h, 2 * 18 + 2);
  assert.ok(draw('Color.blue').svg.includes(ink.blue) && !draw('Color.blue').svg.includes(ink.red));
});

test('a value tag holds the picture, titled with its words, and grows with a stack', () => {
  const wire = { wire: { id: 'w', from: { node: 'n', port: { kind: 'out' } } }, path: [{ x: 0, y: 50 }, { x: 400, y: 50 }], info: { carries: 'data' } };
  const scene = { range: { lower: 0, upper: 0 }, nodes: [], wires: [wire] } as unknown as Parameters<typeof valueTag>[1];
  const tag = (value: string) => {
    const room = valueRoom(scene);
    const markup = valueTag(wire as never, scene, value, PALETTES.dark, room);
    return { markup, box: room.tags[0] };
  };
  const one = tag('Image.paint Color.red (Shape.turn Shape.arrow)'), plain = tag('8');
  assert.match(one.markup, /<title>paint red \(turn arrow\)<\/title>/);
  assert.match(one.markup, /rotate\(90 8 8\)/);
  assert.equal(one.box.h, 20);
  const parts = tag('Image.stack (Image.paint Color.red Shape.arrow) (Image.paint Color.blue Shape.arrow)');
  assert.ok(parts.box.h > one.box.h);
  assert.equal(plain.box.h, 20);
  assert.ok(!plain.markup.includes('<title>'));
  // The row of a function's output: pictures joined by text.
  const row = tag('Color.blue, Shape.arrow → Image.paint Color.blue Shape.arrow');
  assert.match(row.markup, /<title>blue, arrow → paint blue arrow<\/title>/);
  assert.ok(row.box.w > one.box.w);
  // An input's tag takes the same picture.
  const plug = { key: 'x', outlet: { kind: 'port' }, at: { x: 100, y: 20 }, layer: 0 };
  const inputs = { range: { lower: 0, upper: 0 }, nodes: [{ id: 'n', kind: 'machine', plugs: [plug] }], wires: [] } as unknown as Parameters<typeof portValueTags>[0];
  assert.match(portValueTags(inputs, new Map([['n|x', 'Shape.arrow']]), PALETTES.light, valueRoom(inputs)), /<title>arrow<\/title>/);
});

test('a tall value stays inside the floor edge without disappearing', () => {
  const wire = { wire: { id: 'output', from: { node: 'stack', port: { kind: 'out' } } },
    path: [{ x: 30, y: 94 }, { x: 370, y: 94 }], info: { carries: 'data' } } as unknown as Parameters<typeof valueTag>[0];
  const floor = { x: 0, y: 0, w: 400, h: 100 };
  const scene = { range: { lower: 0, upper: 0 }, nodes: [{ ...floor, kind: 'machine', plugs: [] }], wires: [wire] } as unknown as Parameters<typeof valueTag>[1];
  const room = valueRoom(scene);
  assert.ok(valueTag(wire, scene, 'Image.stack (Image.paint Color.red Shape.arrow) (Image.paint Color.blue Shape.arrow)', PALETTES.light, room));
  assert.ok(room.tags[0].y + room.tags[0].h < floor.h);
});

const shift = new Shift(readChapter('fixtures/pictures.json'));

test('a level of painted parts carries pictures on its wires and in its examples', () => {
  shift.validate();
  const statement = shift.level(0).statement;
  const { machine, result } = shift.sceneBoard(0, { statement, term: 'Image.paint c (Shape.turn s)' });
  const [example] = shift.level(0).values!;
  const values = [...wireValues(machine, result.machines.at(-1)!, result.core, exampleInputs(shift, 0, statement, example)).values()];
  assert.deepEqual(values.sort(), ['arrow', 'blue', 'paint blue (turn arrow)', 'turn arrow']);
  assert.ok(values.every((v) => parsePicture(v)));
  const scene = shift.sceneBoard(0, { statement, term: 'Image.paint c (Shape.turn s)', values: { c: 'Color.red', s: 'Shape.arrow' } });
  assert.ok(scene.machine);
  const html = inlinePictures(`c = ${values[0]}, s = ${values[1]}`);
  assert.equal(html.match(/<svg /g)!.length, 2);
  assert.ok(html.includes('<title>'));
});

test('only the pictures\' own shift declares the types they are keyed by', () => {
  const dirs = ['campaign'];
  for (const dir of dirs) for (const file of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    const chapter = JSON.parse(readFileSync(`${dir}/${file}`, 'utf8'));
    for (const type of chapter.types ?? []) {
      if (!(type.name in RESERVED_TYPES)) continue;
      assert.deepEqual(Object.keys(type.constructors ?? {}), RESERVED_TYPES[type.name], `${dir}/${file}: ${type.name}`);
    }
  }
  assert.deepEqual(Object.keys(RESERVED_TYPES), ['Shape', 'Color', 'Image']);
});
