import assert from 'node:assert/strict';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { deferredGame, shiftFixtures } from '../game-fixture.ts';
import { endKey } from '../../graph.ts';
import type { Ctx, View } from '../view.ts';
import { setupBoard } from './drag.ts';

// Like a DOM event, this keeps its fields on the prototype, so a copy loses them.
class Release {
  #x: number; #y: number;
  constructor(x: number, y: number) { this.#x = x; this.#y = y; }
  get clientX() { return this.#x; }
  get clientY() { return this.#y; }
  get shiftKey() { return true; }
}

// The page-wide listeners the board follows the pointer with.
function page(t: TestContext, elementFromPoint: () => object | null) {
  const { document, addEventListener } = globalThis;
  let move: (e: object) => void = () => {};
  globalThis.addEventListener = ((type: string, listener: typeof move) => { if (type === 'pointermove') move = listener; }) as typeof addEventListener;
  globalThis.document = { elementFromPoint, documentElement: { addEventListener() {} }, querySelector: () => null, querySelectorAll: () => [] } as unknown as Document;
  t.after(() => Object.assign(globalThis, { document, addEventListener }));
  return (clientX: number, clientY: number) => move({ clientX, clientY, pointerType: 'mouse' });
}

test('a block dragged from a list is placed where it is let go', t => {
  const game = deferredGame(shiftFixtures('implication.json'));
  game.open(0, 0, true);
  const svg = {
    clientWidth: 1280, clientHeight: 800, addEventListener() {}, contains: () => true,
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
  };
  const view = { camera: { x: 0, y: 0, scale: 1 }, placing: { kind: 'build' }, feeding: null, carry: { raise: 0, at: null } } as unknown as View;
  page(t, () => null);
  const blocks = game.machine.nodes.length;
  const root = game.scene.nodes[0];
  setupBoard({ game, view, svg, draw() {}, refresh() {} } as unknown as Ctx, () => false)
    .drop(new Release(root.x + root.w / 2, root.y + root.h / 2));
  assert.equal(game.machine.nodes.length, blocks + 1);
  // Shift keeps a clicked block chosen, but a dragged one is placed once.
  assert.equal(view.placing, null);
});

test('Enter places the chosen block under the pointer, else in the selected zone', t => {
  const game = deferredGame(shiftFixtures('implication.json'));
  game.open(0, 0, true);
  let keydown!: (e: object) => void;
  const svg = {
    contains: () => true, getBoundingClientRect: () => ({ left: 0, top: 0 }),
    addEventListener(type: string, listener: typeof keydown) { if (type === 'keydown') keydown = listener; },
  };
  const point = page(t, () => svg);
  const view = { camera: { x: 0, y: 0, scale: 1 }, placing: { kind: 'build' }, feeding: null, selected: null, carry: { raise: 0, at: null } } as unknown as View;
  setupBoard({ game, view, svg, draw() {}, refresh() {} } as unknown as Ctx, () => false);
  const target = { getAttribute: () => null, closest: () => null, hasAttribute: () => false };
  const enter = () => keydown({ key: 'Enter', target, preventDefault() {} });
  const root = game.scene.nodes[0].id;
  const count = (zone: string) => game.machine.nodes.filter(n => 'zone' in n && n.zone === zone).length;
  const before = count(root);
  enter();
  assert.equal(count(root), before + 1);
  assert.equal(view.placing, null);
  assert.equal(game.place({ kind: 'lambda' }, root), undefined);
  const zone = game.machine.nodes.findLast(n => n.kind === 'lambda')!.id;
  // The pointer beats the selection.
  const inner = game.scene.byId.get(zone)!;
  view.placing = { kind: 'build' };
  view.selected = { kind: 'node', id: root };
  point(inner.x + inner.w / 2, inner.y + inner.h / 2);
  enter();
  assert.equal(count(zone), 1);
  // Outside the build it does not count.
  const outer = game.scene.byId.get(root)!;
  view.placing = { kind: 'build' };
  view.selected = { kind: 'node', id: zone };
  point(outer.x - 100, outer.y - 100);
  enter();
  assert.equal(count(zone), 2);
});

test('a chosen block clicked onto an empty socket comes wired to it, on its layer', t => {
  const shifts = shiftFixtures('draft/shift9.json');
  const game = deferredGame(shifts);
  game.open(0, shifts[0].chapter.levels.findIndex(l => l.id === 'mirror_mirror'), true);
  const svg = { clientWidth: 1280, clientHeight: 800, addEventListener() {}, contains: () => true, getBoundingClientRect: () => ({ left: 0, top: 0 }) };
  const view = { camera: { x: 0, y: 0, scale: 1 }, placing: { kind: 'self' }, feeding: null, carry: { raise: 0, at: null } } as unknown as View;
  page(t, () => null);
  const board = setupBoard({ game, view, svg, draw() {}, refresh() {} } as unknown as Ctx, () => false);
  const [part, empty] = game.scene.nodes.flatMap(v => v.plugs.map(p => [v, p] as const)).find(([v, p]) => p.socket && p.wireable
    && v.holder !== undefined && p.pill && p.at.x - p.pill.x > 13 && !game.machine.wires.some(w => w.to.node === v.id && endKey(w.to) === `${v.id}/${p.key}`))!;
  const before = new Set(game.machine.nodes.map(n => n.id));
  // The end of the socket's tag, further from its port than the port reaches.
  const x = empty.pill!.x + 1, y = empty.pill!.y + empty.pill!.h / 2;
  board.drop(new Release(x, y));
  const made = game.machine.nodes.find(n => !before.has(n.id))!;
  assert.ok(game.machine.wires.some(w => w.from.node === made.id && w.to.node === part.id));
  assert.equal(game.layers.node.get(made.id), empty.layer);
});

test('a block fed to a layer 1 socket of a wide arm stands over it, without widening the arm', () => {
  const shifts = shiftFixtures('draft/shift9.json');
  const game = deferredGame(shifts);
  game.open(0, shifts[0].chapter.levels.findIndex(l => l.id === 'append_nil'), true);
  const [part, tool] = game.scene.nodes.flatMap(v => v.plugs.map(p => [v, p] as const)).find(([, p]) => p.text?.startsWith('f :'))!;
  const arm = game.scene.byId.get(part.holder!)!, before = new Set(game.machine.nodes.map(n => n.id));
  game.place({ kind: 'const', name: 'List.cons' }, arm.id, tool.at, { feeds: { node: part.id, port: tool.socket! }, centred: true });
  const made = game.scene.nodes.find(v => !before.has(v.id) && v.holder === arm.id)!;
  assert.equal(game.scene.byId.get(arm.id)!.w, arm.w);
  assert.ok(made.x <= tool.at.x && tool.at.x <= made.x + made.w);
});
