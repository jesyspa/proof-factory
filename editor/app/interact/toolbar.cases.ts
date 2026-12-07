import assert from 'node:assert/strict';
import test from 'node:test';
import { wholeCamera } from '../canvas/framing.ts';
import type { Ctx } from '../view.ts';
import { setupToolbar } from './toolbar.ts';

function board(clientWidth: number, clientHeight: number) {
  const svg = { clientWidth, clientHeight };
  const scene = { bounds: { x: 10, y: 20, w: 600, h: 400 } };
  const view = { camera: { x: 0, y: 0, scale: 1 } };
  const ctx = { game: { scene }, svg, view, draw() {} } as unknown as Ctx;
  const el = { querySelector: () => ({}) } as unknown as HTMLElement;
  return { toolbar: setupToolbar(ctx, el, () => {}, () => ({ left: 0, right: 0, top: 0, bottom: 0 })), svg, view, scene: ctx.game.scene };
}

test('changing the viewport does not reframe a fitted board', () => {
  const { toolbar, svg, view } = board(820, 600);
  toolbar.frame();
  const camera = view.camera;
  svg.clientWidth = 350;
  svg.clientHeight = 250;
  toolbar.resize();
  assert.deepEqual(view.camera, camera);
});

test('a fit made without a measurable SVG completes once when it is visible', () => {
  const { toolbar, svg, view, scene } = board(820, 0);
  toolbar.frame();
  const hidden = view.camera;
  svg.clientWidth = 700;
  toolbar.resize();
  assert.deepEqual(view.camera, hidden);
  svg.clientHeight = 350;
  toolbar.resize();
  assert.deepEqual(view.camera, wholeCamera(scene, 700, 350));
  svg.clientHeight = 550;
  toolbar.resize();
  assert.deepEqual(view.camera, wholeCamera(scene, 700, 350));
});
