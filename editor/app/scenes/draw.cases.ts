import assert from 'node:assert/strict';
import test from 'node:test';
import { readChapter } from '../../../campaign/read.mjs';
import { anchorSvg } from '../../board-svg.ts';
import { Shift } from '../../level.ts';
import { PALETTES } from '../canvas/theme.ts';
import { shiftFixtures } from '../game-fixture.ts';
import { bubbleRoom } from './bubble.ts';
import { drawBoard, sceneLayout, stageBoard } from './draw.ts';

const shift = new Shift(readChapter('fixtures/scenes.json'));
const flat = new Shift({ ...shift.chapter, layers: false });
const statement = '(n : Nat) : Nat';
const apply = 'Nat.succ n';
const blueprint = 'let f := fun x => Nat.succ x; f n';
const draw = (board: Parameters<typeof drawBoard>[2]) => drawBoard(flat, 0, board, PALETTES.light);

test('focus spotlights an input with what it feeds, or the output', () => {
  const lit = (focus: string[]) => {
    const { markup } = draw({ statement, term: apply, focus });
    return [...markup.matchAll(/data-(node|outlet|socket|wire)="[^"]*" class="([^"]*)"/g)]
      .filter(([, , classes]) => classes.includes('scene-halo')).map(([, kind]) => kind).sort();
  };
  assert.deepEqual(lit(['output']), ['socket', 'wire']);
  assert.ok(lit(['n']).includes('outlet'));
  assert.equal(lit(['n']).filter(kind => kind === 'node').length, 1);
});

test('a spotlight on what feeds a Match leaves the Match and its arms without a halo', () => {
  const board = { statement, term: 'match n with\n  | Nat.zero => Nat.zero\n  | Nat.succ k => Nat.succ k' };
  const { markup } = draw({ ...board, focus: ['n'] });
  assert.match(markup, /data-wire="[^"]*" class="[^"]*scene-halo/);
  assert.doesNotMatch(markup, /class="part (match|zone)[^"]*scene-halo/);
});

const points = (d: string) => [...d.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map(([, x, y]) => [+x, +y]);
const steps = (animation: string) => [...animation.matchAll(/class="scene-lit" d="([^"]*)"[^>]*style="--delay:([\d.]+)s/g)]
  .map(([, d, delay]) => ({ d, delay: +delay }));
// The step that ends lowest is the one that reaches the output.
const delivery = (run: ReturnType<typeof steps>) => run.reduce((a, b) => points(b.d).at(-1)![1] > points(a.d).at(-1)![1] ? b : a);

test('changing input captions leaves their wire columns in place', () => {
  const start = (type: string) => {
    const drawing = draw({ statement: `(x : ${type}) (f : ${type} → ${type}) : ${type}`, term: 'f x', play: 'run' });
    const run = steps(drawing.animation), out = delivery(run);
    const [, , w] = drawing.viewBox.split(' ').map(Number);
    return { w, columns: run.filter(c => c !== out).map(c => points(c.d)[0][0]).sort((a, b) => a - b) };
  };
  const short = start('Nat');
  assert.equal(short.columns.length, 2);
  assert.deepEqual(start('List Nat'), short);
});

test('deliver lights its wire and run lights a block’s output after what feeds it', () => {
  const delivered = draw({ statement, term: 'n', play: 'deliver' });
  assert.equal(steps(delivered.animation).length, 1);
  assert.ok(delivered.markup.includes(`<path d="${steps(delivered.animation)[0].d}"`), 'the step follows a drawn wire');
  // A scene points with its spotlight and bubbles and draws no frame around a
  // port or block, because a frame tells the player nothing they can read.
  assert.doesNotMatch(delivered.markup.slice(delivered.markup.indexOf('data-outlet=')) + delivered.animation, /<rect[^>]*fill="none"/);

  const run = steps(draw({ statement, term: apply, play: 'run' }).animation);
  const out = delivery(run), input = run.find(c => c !== out)!;
  assert.equal(run.length, 2);
  assert.ok(input.delay < out.delay);
  assert.ok(points(input.d).at(-1)![1] < points(out.d)[0][1]);
});

test('a run goes past a blueprint, not through it', () => {
  // Into the Build from the blueprint and from n, and from the Build out.
  assert.equal(steps(draw({ statement, term: blueprint, play: 'run' }).animation).length, 3);
});

test('a run through a Match goes by the arm the example takes, Self before the output', () => {
  const nats = { statement: '(n : Nat) : Nat', term: 'match n with\n  | Nat.zero => Nat.zero\n  | Nat.succ k => Nat.succ k' };
  const run = steps(draw({ ...nats, play: 'run', values: { n: '3' } }).animation);
  // Into the Match, into +1, out of it, out of the Match: nothing in the 0 arm.
  assert.equal(run.length, 4);
  assert.equal(steps(draw({ ...nats, play: 'run' }).animation).length, 5);
  const delays = run.map((c) => c.delay).sort((a, b) => a - b);
  assert.equal(new Set(delays).size, 4);
  assert.equal(delivery(run).delay, delays[3]);
});

test('seal closes the λ zone into a block at its output and takes the wires inside along', () => {
  const { markup, animation } = draw({ statement, term: blueprint, play: 'seal' });
  const [x, y, w, h] = animation.match(/data-sealed="([^"]*)"/)![1].split(' ').map(Number);
  // The λ zone's own wire starts beside the block, level with its middle.
  const starts = [...markup.matchAll(/data-wire="[^"]*" class="([^"]*)">[\s\S]*?<path d="([^"]*)"/g)]
    .map(([, classes, d]) => ({ folded: classes.includes('scene-fold'), from: points(d)[0] }));
  assert.equal(starts.filter((s) => s.folded).length, 2);
  assert.ok(starts.some((s) => !s.folded && s.from[0] >= x + w && Math.abs(s.from[1] - y - h / 2) < 1));
});

test('a sealed zone takes the values inside it along', () => {
  const [pictures] = shiftFixtures('fixtures/pictures.json');
  const { animation } = drawBoard(pictures, 0, { statement: '(s : Shape) : Image', term: 'let f := fun x => Image.paint Color.blue x; f s', play: 'seal', values: { s: 'Shape.arrow' } }, PALETTES.light);
  const box = /<rect x="([^"]*)" y="([^"]*)" width="([^"]*)" height="([^"]*)"/;
  const [zx, zy, zw, zh] = animation.slice(animation.indexOf('data-sealed')).match(box)!.slice(1).map(Number);
  const values = animation.split('data-value=').slice(1).map((v) => v.match(box)!.slice(1).map(Number));
  assert.ok(values.length > 0);
  for (const [x, y, w, h] of values) assert.ok(x + w < zx || x > zx + zw || y + h < zy || y > zy + zh);
});

// A board that holds a blueprint is never run, but its results stand on the
// pipes outside the blueprint from the start, so that they can be compared.
test('a still board shows its values at once, none of them in a blueprint', () => {
  const [pictures] = shiftFixtures('fixtures/pictures.json');
  const { markup, animation } = drawBoard(pictures, 0, { statement: '(s : Shape) : Image', term: 'let f := fun x => Image.paint Color.blue x; f s', values: { s: 'Shape.arrow' } }, PALETTES.light);
  assert.equal(animation, '');
  assert.doesNotMatch(markup, /scene-value/);
  const values = [...markup.matchAll(/data-value="([^"]*)"/g)].map(([, wire]) => wire);
  // The shape into the Build and the image out of it.
  assert.equal(values.length, 2);
  const shift = pictures, { machine } = shift.sceneBoard(0, { statement: '(s : Shape) : Image', term: 'let f := fun x => Image.paint Color.blue x; f s' });
  const zone = machine.nodes.find((n) => n.kind === 'lambda')!.id;
  const inside = new Set(machine.nodes.filter((n) => 'zone' in n && n.zone === zone).map((n) => n.id));
  assert.ok(machine.wires.filter((w) => values.includes(w.id)).every((w) => !inside.has(w.to.node) && w.to.node !== zone));
});

test('a beat without a board keeps the one before it on the stage, standing still', () => {
  const beats = [{}, { board: { statement: '(n : Nat) : Nat', term: 'n', play: 'run' as const } }, {}];
  assert.equal(stageBoard(beats, 0), undefined);
  assert.ok(stageBoard(beats, 0, true));
  assert.equal(stageBoard(beats, 1), beats[1].board);
  assert.deepEqual(stageBoard(beats, 2), { statement: '(n : Nat) : Nat', term: 'n' });
});

test('a bubble points at each named port from outside it, and the board stays put', () => {
  const board = { statement, term: 'n' };
  const bubble = { text: 'Ports', ports: ['n', 'output'] };
  const room = bubbleRoom([{ bubble }]);
  const said = drawBoard(flat, 0, board, PALETTES.light, { bubble, room });
  const quiet = drawBoard(flat, 0, board, PALETTES.light, { room });
  assert.equal(quiet.bubble, '');
  assert.equal(said.viewBox, quiet.viewBox);
  assert.deepEqual(said.floor, quiet.floor);

  const [vx, vy, vw, vh] = said.viewBox.split(' ').map(Number);
  const tips = new Map([...said.bubble.matchAll(/data-points="([^"]*)">.*?<\/?path [^>]*\/><path d="M([\d.-]+) ([\d.-]+)/g)]
    .map(([, name, x, y]) => [name, [+x, +y]]));
  assert.deepEqual([...tips.keys()], bubble.ports);
  // Each tip ends beside the drawn element of that name.
  for (const [name, [x, y]] of tips) {
    const [key] = [...said.names].find(([key, called]) => called === name && /^(outlet|socket):/.test(key))!;
    const [kind, id] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
    const element = said.markup.slice(said.markup.indexOf(`data-${kind}="${id}"`));
    const xs = points(element.match(/<path[^>]* d="([^"]*)"/)![1]);
    assert.ok(x >= Math.min(...xs.map((p) => p[0])) && x <= Math.max(...xs.map((p) => p[0])), name);
    assert.ok(Math.min(...xs.map((p) => Math.abs(p[1] - y))) < 4, name);
  }
  const [bx, by, bw, bh] = said.bubble.match(/<rect x="([^"]*)" y="([^"]*)" width="([^"]*)" height="([^"]*)"/)!.slice(1).map(Number);
  assert.ok(bx >= vx && by >= vy && bx + bw <= vx + vw && by + bh <= vy + vh);
});

test('pointers on an upper board stay clear of its blocks', () => {
  const shift = new Shift(readChapter('fixtures/scenes.json'));
  const board = { statement: '(n : Nat) (b : Bool) : Nat × Bool', term: 'Prod.mk n b', upper: true };
  const bubble = { text: 'Ports', ports: ['n', 'b', 'output'] };
  const drawing = drawBoard(shift, 0, board, PALETTES.light, { bubble });
  const boxes = [...drawing.markup.matchAll(/class="part block [^>]+>(?:<title>[^<]*<\/title>)?<rect x="([^"]*)" y="([^"]*)" width="([^"]*)" height="([^"]*)"/g)]
    .map(m => m.slice(1).map(Number));
  assert.ok(boxes.length);
  const pointers = [...drawing.bubble.matchAll(/data-points="([^"]*)"><path d="([^"]*)"[^>]*\/><path d="([^"]*)"/g)];
  assert.deepEqual(pointers.map(([, name]) => name), bubble.ports);
  for (const [, name, stem, head] of pointers) {
    const path = [...points(stem), points(head)[0]];
    for (const [i, [x, y]] of path.slice(1).entries()) {
      const [a, b] = path[i];
      assert.ok(a === x || b === y, name);
      assert.ok(!boxes.some(([left, top, w, h]) =>
        Math.max(a, x) > left && Math.min(a, x) < left + w && Math.max(b, y) > top && Math.min(b, y) < top + h), name);
    }
  }
});

test('standalone scene pictures show the bubble and layers without playing the beat', () => {
  const bubble = { text: 'Ports', ports: ['n', 'output'] };
  const board = { statement: '(n : Nat) : Nat', term: 'n' };
  const pictureScene = { id: 'picture', title: 'Picture', before: 'end', introduces: 'picture',
    beats: [{ id: 'full', text: 'Board.', board: { ...board, play: 'deliver' as const }, bubble }],
    short: [{ id: 'setup', text: 'Board.', board: { ...board, upper: true } }, { id: 'kept', text: 'Same board.', bubble }] };
  const file = 'fixtures/scenes.json';
  const chapter = { ...readChapter(file), scenes: [pictureScene] };
  const picture = (beat: string) => anchorSvg({ campaign: 'main', file, scene: pictureScene.id, beat }, chapter)!;
  const floor = picture('full'), upper = picture('kept');
  const blocks = (svg: string) => [...svg.matchAll(/data-node=/g)].length;
  assert.ok(blocks(floor) > 0 && blocks(upper) > blocks(floor));
  assert.doesNotMatch(upper, /class="context"/);
  for (const svg of [floor, upper]) {
    assert.equal([...svg.matchAll(/data-points=/g)].length, bubble.ports.length);
    const callout = svg.slice(svg.indexOf('class="scene-bubble"'));
    const [x, y, w, h] = callout.match(/<rect x="([^"]*)" y="([^"]*)" width="([^"]*)" height="([^"]*)"/)!.slice(1).map(Number);
    assert.ok(fits({ x, y, w, h }, svg.match(/viewBox="([^"]*)"/)![1]));
    assert.doesNotMatch(svg, /scene-halo|scene-fold|class="scene-lit"/);
  }
});

// The formatted SVG rounds coordinates to a tenth of a unit.
const fits = ({ x, y, w, h }: { x: number; y: number; w: number; h: number }, viewBox: string) => {
  const [vx, vy, vw, vh] = viewBox.split(' ').map(Number);
  return vx <= x + .1 && vy <= y + .1 && vx + vw >= x + w - .1 && vy + vh >= y + h - .1;
};

test('a matching level has room for its extra layers and controls before the cut', () => {
  const shift = new Shift(readChapter('fixtures/scenes.json'));
  const scene = shift.chapter.scenes!.find(s => s.id === 'workshop')!;
  const i = shift.anchor(scene.before);
  const plain = sceneLayout(shift, i, scene.beats);
  const last = plain.beats.at(-1)!;
  // Changing the parts must not jump the floor or zoom the camera between beats.
  const pose = ({ floor, viewBox }: typeof last) => {
    const [x, y, w, h] = viewBox.split(' ').map(Number);
    return [+(floor.x - x).toFixed(1), +(floor.y - y).toFixed(1), w, h];
  };
  for (const beat of plain.beats) {
    assert.ok(beat && fits(beat.frame, beat.viewBox));
    assert.deepEqual(pose(beat), pose(last));
  }
  const floor = { ...last.floor, y: last.floor.y + 200 };
  const bounds = { ...floor, y: floor.y - 400, h: floor.h + 400 };
  const insets = { left: 80, top: 90, right: 40, bottom: 60 };
  const landingBounds = { ...bounds, y: bounds.y - (floor.y - last.floor.y) };
  assert.ok(!fits(landingBounds, last.viewBox));
  const matched = sceneLayout(shift, i, scene.beats, false, { floor, bounds, insets });
  assert.ok(fits(landingBounds, matched.beats.at(-1)!.viewBox));
  assert.deepEqual(matched.insets, insets);
  const different = sceneLayout(shift, i, scene.beats, false, { floor: { ...floor, h: floor.h + 20 }, bounds, insets });
  assert.deepEqual(different, plain);
});
