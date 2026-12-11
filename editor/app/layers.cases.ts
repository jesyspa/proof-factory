import { stepsOf } from './canvas/scene.ts';
import { shapeFaults } from './canvas/shape-faults.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { addWire } from '../edit.ts';
import { samePort } from '../graph.ts';
import type { End, Outlet, Socket } from '../graph.ts';
import { Shift } from '../level.ts';
import { assignLayers, MAX_LAYER, portLayer, wireFault } from './layers.ts';
import { paletteItems } from './interact/palette.ts';
import { deferredGame, layered, shiftFixtures } from './game-fixture.ts';
import { gameProblems } from './problem-list.ts';
import type { Storage } from './state.ts';

const out = (node: string): End<Outlet> => ({ node, port: { kind: 'out' } });
const into = (node: string, index: number): End<Socket> => ({ node, port: { kind: 'arg', index } });

const frameShift = new Shift({ id: 'frames', title: 'Frames', intro: '', levels: [{
  id: 'frame', title: 'Frame', kind: 'theorem', allows: { constants: [] },
  statement: '(α β : Type) (x y : α × β) (n : Nat) (ns : List Nat) : x = y → y = x',
  solution: 'fun h => Eq.symm h',
}] });

test('a Layers lesson isolates one layer of a block on a fresh board, not on resume', () => {
  const saved = new Map<string, string>();
  const storage: Storage = { getItem: k => saved.get(k) ?? null, setItem: (k, v) => { saved.set(k, v); } };
  const shift = new Shift({ id: 'layers', title: 'Layers', intro: '', levels: (['upper', 'lower'] as const).map(layerIntro => ({
    id: layerIntro, title: layerIntro, layerIntro, kind: 'def', allows: { constants: ['Prod.mk', 'Nat'] },
    statement: '(n : Nat) : Nat × Nat', start: 'Prod.mk (α := Nat) n _', solution: 'Prod.mk (α := Nat) n n',
  })) });
  const game = deferredGame([shift], storage);
  const inputs = () => {
    const pair = game.machine.nodes.find(n => n.kind === 'const' && n.name === 'Prod.mk')!;
    return game.scene.byId.get(pair.id)!.plugs.filter(p => p.socket?.kind === 'arg').map(p => p.layer).sort();
  };
  game.open(0, 0, true);
  assert.deepEqual(inputs(), [0, 0]);
  game.setRange({ lower: 0, upper: 1 });
  assert.deepEqual(inputs(), [0, 0, 1, 1]);
  game.open(0, 1, true);
  assert.deepEqual(inputs(), [1, 1]);
  game.open(0, 1);
  assert.deepEqual(inputs(), [0, 0, 1, 1]);
});

test('a value wired into a type socket gives no new layer', () => {
  const shifts = layered(shiftFixtures('fixtures/boards.json'));
  const game = deferredGame(shifts);
  game.open(0, shifts[0].index.get('compose')!, true);
  const root = game.machine.nodes.find(n => n.kind === 'machine')!;
  const h = { node: root.id, port: { kind: 'port', port: root.ports.at(-1)!.id } } as const;
  game.place({ kind: 'const', name: 'Classical.em' }, root.id);
  const claim = into(game.machine.nodes.at(-1)!.id, 0);
  const before = portLayer(game.layers, h.node, h.port);
  assert.equal(game.wire(h, claim), undefined);
  assert.equal(portLayer(game.layers, h.node, h.port), before);
  assert.equal(game.analysis.errors.filter(e => e.at.kind === 'wire').length, 1);
});

test('a block\'s inputs above its own layer stand on steps that rise to the left', () => {
  const shifts = shiftFixtures('fixtures/boards.json');
  const game = deferredGame(shifts);
  game.open(0, shifts[0].index.get('swap')!, true);
  const template = paletteItems(game).flatMap(s => s.items).find(i => i.key === 'const:Prod.mk')!.template!;
  assert.equal(game.place(template, game.machine.nodes[0].id), undefined);
  const pair = game.scene.full!.byId.get(game.machine.nodes.at(-1)!.id)!;
  const tags = pair.plugs.filter(q => q.side === 'top').toSorted((a, b) => a.pill!.x - b.pill!.x);
  assert.deepEqual(tags.map(q => q.layer - pair.layer), [1, 1, 0, 0]);
  assert.deepEqual(tags.map(q => q.socket?.kind === 'arg' && q.socket.index), [0, 1, 2, 3]);
  const [step, ...more] = stepsOf(pair);
  assert.equal(more.length, 0);
  assert.equal(step.box.y + step.box.h, pair.y);
  for (const q of tags) {
    const raised = q.layer > pair.layer;
    assert.equal(q.pill!.y + q.pill!.h, raised ? step.box.y : pair.y);
    assert.equal(q.pill!.x + q.pill!.w <= step.box.x + step.box.w, raised);
  }
});

test("the player's blocks on layer 1 stand between the statement and the floor", () => {
  const under = (shift: string, job: string, edit: (game: ReturnType<typeof deferredGame>, root: string) => string) => {
    const shifts = layered(shiftFixtures(shift));
    const game = deferredGame(shifts);
    game.open(0, shifts[0].index.get(job)!, true);
    const root = game.machine.nodes.find(n => n.kind === 'machine')!.id;
    const id = edit(game, root);
    const scene = game.scene.full!, mine = scene.byId.get(id)!;
    const said = game.machine.nodes.filter(n => 'zone' in n && n.zone === root && n.locked)
      .flatMap(n => scene.byId.get(n.id) ?? []).filter(v => v.layer === 1);
    assert.equal(mine.layer, 1);
    assert.ok(said.length && said.every(v => v.y + v.h < mine.y), `${job}: below the statement`);
    assert.ok(mine.y + mine.h < scene.nodes[0].y + game.presentation.floors[root].y, `${job}: above the floor`);
  };
  // A block the job starts with.
  under('fixtures/boards.json', 'succ_congr', game => game.machine.nodes.find(n => n.kind === 'const' && n.name === 'Nat.succ' && !n.locked)!.id);
  // One that a wire takes up from the floor.
  under('fixtures/boards.json', 'some_number', (game, root) => {
    const items = () => paletteItems(game).flatMap(s => s.items);
    assert.equal(game.place(items().find(i => i.key === 'const:Exists.intro')!.template!, root), undefined);
    const example = game.machine.nodes.at(-1)!.id;
    assert.equal(game.place({ kind: 'const', name: '0' }, root), undefined);
    const zero = game.machine.nodes.at(-1)!.id;
    assert.equal(game.wire({ node: zero, port: { kind: 'out' } }, into(example, 2)), undefined);
    return zero;
  });
});

test('a machine steps up to the left, its inputs on their layer\'s wall', () => {
  const shifts = shiftFixtures('fixtures/boards.json');
  const game = deferredGame(shifts);
  game.open(0, shifts[0].index.get('swap')!, true);
  const root = game.scene.full!.nodes[0], steps = root.steps!;
  assert.ok(steps.length);
  steps.forEach((r, i) => {
    assert.equal(r.x, root.x);
    assert.equal(r.y + r.h, i ? steps[i - 1].y : root.floor!.y);
    assert.ok(r.w <= (i ? steps[i - 1].w : root.w));
  });
  assert.ok(steps.at(-1)!.w < root.w);
  for (const q of root.plugs.filter(q => q.outlet?.kind === 'port')) {
    const own = q.layer ? steps[q.layer - 1] : root.floor!;
    assert.equal(q.pill!.y, own.y);
    assert.ok(q.pill!.x + q.pill!.w <= own.x + own.w);
  }
});

test('terraced frames keep declaration order and leave a wire lane above the next row', () => {
  const game = deferredGame([frameShift]);
  game.open(0, 0, true);
  game.refineRoutes();
  const scene = game.scene.full!, frame = scene.nodes[0];
  const [lower] = frame.steps!;
  assert.ok(frame.steps!.length > 1);
  const tags = frame.plugs.filter(q => q.outlet?.kind === 'port' && q.layer === frame.layer + 1);
  assert.ok(tags.length >= 2 && tags.every((tag, i) => !i || tags[i - 1].pill!.x < tag.pill!.x));
  const rowY = tags[0].pill!.y;
  assert.ok(lower.y < rowY);
  const type = scene.wires.find(w => w.wire.to.node === frame.id && w.wire.to.port.kind === 'type' && w.from.y < lower.y && w.to.y > rowY)!;
  assert.ok(type.path.some((p, i) => i > 0 && p.y === type.path[i - 1].y && p.x !== type.path[i - 1].x && p.y > lower.y && p.y < rowY));
  assert.deepEqual(shapeFaults(scene), []);
});

test('a closed input type has a tag but no visible socket or type-building work', () => {
  const game = deferredGame([frameShift]);
  game.open(0, 0, true);
  const root = game.machine.nodes.find(n => n.kind === 'machine')!;
  const scene = game.scene.full!, frame = scene.byId.get(root.id)!;
  for (const [name, fixed] of [['x', false], ['n', true], ['ns', true]] as const) {
    const port = root.ports.find(p => p.name === name)!.id;
    const wire = game.machine.wires.find(w => w.to.node === root.id && w.to.port.kind === 'type' && w.to.port.port === port)!;
    const input = frame.plugs.find(q => q.outlet?.kind === 'port' && q.outlet.port === port)!;
    assert.ok(input.type && input.pill);
    assert.equal(frame.plugs.some(q => q.socket?.kind === 'type' && q.socket.port === port), !fixed);
    assert.equal(scene.byId.has(wire.from.node), !fixed);
  }
  assert.ok(frameShift.reference(0));
});

test('a board stored before the frame was terraced loads terraced', () => {
  const shifts = [frameShift];
  const saved = new Map<string, string>();
  const storage: Storage = { getItem: k => saved.get(k) ?? null, setItem: (k, v) => { saved.set(k, v); } };
  const job = 0;
  const game = deferredGame(shifts, storage);
  game.open(0, job, true);
  const root = game.machine.nodes[0].id;
  const places = (g: typeof game) => g.scene.full!.nodes[0].plugs.filter(q => q.outlet).map(q => [q.key, q.pill!.x, q.pill!.y]);
  const before = structuredClone({ boxes: game.presentation.boxes, tags: places(game) });
  // The earlier shape: the top step and its blocks further right.
  const p = game.presentation;
  p.islands[root][0].x = 100;
  const top = game.scene.full!.nodes.filter(v => v.holder === root && v.layer === 2);
  assert.ok(top.length);
  for (const v of top) p.boxes[v.id].x += 100;
  game.save();

  const again = deferredGame(shifts, storage);
  again.open(0, job);
  assert.equal(again.presentation.islands[root][0].x, 0);
  const boxes = structuredClone(again.presentation.boxes);
  const dx = boxes[top[0].id].x - before.boxes[top[0].id].x;
  assert.ok(dx <= 0);
  for (const { id } of top) {
    assert.ok(Math.abs(boxes[id].x - before.boxes[id].x - dx) < 0.01);
    boxes[id].x = before.boxes[id].x;
  }
  assert.deepEqual({ boxes, tags: places(again) }, before);
});
