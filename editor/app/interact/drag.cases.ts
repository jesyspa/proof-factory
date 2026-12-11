import assert from 'node:assert/strict';
import test from 'node:test';
import type { TestContext } from 'node:test';
import { deferredGame, shiftFixtures } from '../game-fixture.ts';
import { Shift } from '../../level.ts';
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

const controls = new Shift({ id: 'drag', title: 'Drag', intro: '', levels: [{
  id: 'fill', title: 'Fill', kind: 'def', statement: ': Nat', start: 'Nat.succ _', solution: 'Nat.succ 0',
  allows: { constants: ['Nat.succ'], numerals: true, lambda: true },
}] });

function openControls() {
  const game = deferredGame([controls]);
  game.open(0, 0, true);
  return game;
}

test('a chosen block dropped at the far end of an empty socket tag comes wired to it', t => {
  const game = openControls();
  const svg = { clientWidth: 1280, clientHeight: 800, addEventListener() {}, contains: () => true, getBoundingClientRect: () => ({ left: 0, top: 0 }) };
  const view = { camera: { x: 0, y: 0, scale: 1 }, placing: { kind: 'const', name: '0' }, feeding: null, carry: { raise: 0, at: null } } as unknown as View;
  page(t, () => null);
  const board = setupBoard({ game, view, svg, draw() {}, refresh() {} } as unknown as Ctx, () => false);
  const part = game.scene.nodes.find(v => v.node.kind === 'const' && v.node.name === 'Nat.succ')!;
  const empty = part.plugs.find(p => p.socket?.kind === 'arg')!;
  assert.ok(empty.wireable && !empty.wired && empty.pill && empty.at.x - empty.pill.x > 13);
  const before = new Set(game.machine.nodes.map(n => n.id));
  // The end of the socket's tag, further from its port than the port reaches.
  const x = empty.pill!.x + 1, y = empty.pill!.y + empty.pill!.h / 2;
  board.drop(new Release(x, y));
  const made = game.machine.nodes.find(n => !before.has(n.id))!;
  assert.ok(game.machine.wires.some(w => w.from.node === made.id && w.to.node === part.id));
  assert.equal(game.layers.node.get(made.id), empty.layer);
});

test('a block fed to a layer 1 socket of a wide arm stands over it, without widening the arm', () => {
  const shifts = shiftFixtures('fixtures/boards.json');
  const game = deferredGame(shifts);
  game.open(0, shifts[0].chapter.levels.findIndex(l => l.id === 'append_nil'), true);
  const [part, tool] = game.scene.nodes.flatMap(v => v.plugs.map(p => [v, p] as const)).find(([, p]) => p.text?.startsWith('f :'))!;
  const arm = game.scene.byId.get(part.holder!)!, before = new Set(game.machine.nodes.map(n => n.id));
  game.place({ kind: 'const', name: 'List.cons' }, arm.id, tool.at, { feeds: { node: part.id, port: tool.socket! }, centerd: true });
  const made = game.scene.nodes.find(v => !before.has(v.id) && v.holder === arm.id)!;
  assert.equal(game.scene.byId.get(arm.id)!.w, arm.w);
  assert.ok(made.x <= tool.at.x && tool.at.x <= made.x + made.w);
});

test('a click or palette drop places immediately; a board drag sizes both zones and blocks', t => {
  const game = openControls();
  const on = new Map<string, (e: object) => void>();
  const svg = { clientWidth: 1280, clientHeight: 800, addEventListener: (type: string, l: (e: object) => void) => void on.set(type, l),
    contains: () => true, getBoundingClientRect: () => ({ left: 0, top: 0 }), setPointerCapture() {} };
  const view = { camera: { x: 0, y: 0, scale: 1 }, placing: { kind: 'lambda' }, feeding: null, carry: { raise: 0, at: null } } as unknown as View;
  page(t, () => null);
  const { cancelAnimationFrame } = globalThis;
  globalThis.cancelAnimationFrame = () => {};
  t.after(() => Object.assign(globalThis, { cancelAnimationFrame }));
  const board = setupBoard({ game, view, svg, draw() {}, refresh() {} } as unknown as Ctx, () => false);
  const gesture = (clientX: number, clientY: number, dx = 0, dy = 0) => {
    const e = { clientX, clientY, button: 0, pointerId: 1, shiftKey: false, target: {}, preventDefault() {} };
    on.get('pointerdown')!(e);
    on.get('pointerup')!({ ...e, clientX: clientX + dx, clientY: clientY + dy });
  };
  // A layer's floor, left of everything standing on it.
  const root = game.scene.nodes[0], x = root.x + 30, y = root.y + root.h / 2;
  const count = game.machine.nodes.length;
  const made = () => game.scene.byId.get(game.machine.nodes[count].id)!;
  board.drop(new Release(x, y));
  assert.ok(game.machine.nodes.length > count);
  const natural = made();
  assert.equal(natural.kind, 'lambda');
  game.undo();
  view.placing = { kind: 'lambda' };
  gesture(x, y, 1);
  assert.equal(made().w, natural.w);
  assert.equal(made().h, natural.h);
  game.undo();
  for (const tool of [{ kind: 'lambda' }, { kind: 'const', name: 'Nat.succ' }] as const) {
    view.placing = tool;
    gesture(x, y, 500, 300);
    assert.ok(made().w >= 500 && made().h >= 300);
    game.undo();
  }
});
