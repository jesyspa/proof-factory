import assert from 'node:assert/strict';
import test from 'node:test';
import { deferredGame, shiftFixtures } from '../game-fixture.ts';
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

test('a block dragged from a list is placed where it is let go', t => {
  const game = deferredGame(shiftFixtures('implication.json'));
  game.open(0, 0, true);
  const svg = {
    clientWidth: 1280, clientHeight: 800, addEventListener() {}, contains: () => true,
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
  };
  const view = { camera: { x: 0, y: 0, scale: 1 }, placing: { kind: 'build' }, feeding: null, carry: { raise: 0, at: null } } as unknown as View;
  const before = globalThis.document;
  globalThis.document = { elementFromPoint: () => null, querySelector: () => null, querySelectorAll: () => [] } as unknown as Document;
  t.after(() => { globalThis.document = before; });
  const blocks = game.machine.nodes.length;
  const root = game.scene.nodes[0];
  setupBoard({ game, view, svg, draw() {}, refresh() {} } as unknown as Ctx, () => false)
    .drop(new Release(root.x + root.w / 2, root.y + root.h / 2));
  assert.equal(game.machine.nodes.length, blocks + 1);
  // Shift keeps a clicked block chosen, but a dragged one is placed once.
  assert.equal(view.placing, null);
});
