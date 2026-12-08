import assert from 'node:assert/strict';
import test from 'node:test';
import { floorCamera } from '../canvas/framing.ts';
import type { Ctx } from '../view.ts';
import { offscreenCue, setupToolbar } from './toolbar.ts';

function board(clientWidth: number, clientHeight: number) {
  const svg = { clientWidth, clientHeight };
  const scene = { range: { lower: 0, upper: 0 }, nodes: [{ x: 10, y: 20, w: 600, h: 400, plugs: [] }] };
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
  assert.deepEqual(view.camera, floorCamera(scene, 700, 350));
  svg.clientHeight = 550;
  toolbar.resize();
  assert.deepEqual(view.camera, floorCamera(scene, 700, 350));
});

test('a cue points toward a board left out of the open part of the view', () => {
  const scene = { nodes: [{ x: 0, y: 0, w: 660, h: 500 }] } as unknown as Parameters<typeof offscreenCue>[0];
  const clear = { left: 200, right: 300, top: 50, bottom: 60 };
  const cue = (x: number, y: number) => offscreenCue(scene, { x, y, scale: 1 }, 1280, 720, clear);
  assert.equal(cue(-250, -80), null);
  // Only a sliver behind the right-hand panels remains.
  const right = cue(-960, -80)!;
  assert.ok(right.x > 590 && right.x < 980 && Math.abs(right.angle) < .1);
  const above = cue(-250, 900)!;
  assert.ok(above.y < 100 && above.angle < -1.4 && above.angle > -1.7);
});
