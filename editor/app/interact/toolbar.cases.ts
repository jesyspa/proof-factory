import assert from 'node:assert/strict';
import test from 'node:test';
import { toScreen } from '../camera.ts';
import { floorCamera } from '../canvas/framing.ts';
import type { Ctx } from '../view.ts';
import { offscreenCue, setupToolbar } from './toolbar.ts';

function board(clientWidth: number, clientHeight: number, clear = { left: 0, right: 0, top: 0, bottom: 0 }) {
  const svg = { clientWidth, clientHeight, getBoundingClientRect: () => ({ left: 20, top: 40 }) };
  const scene = { range: { lower: 0, upper: 0 }, nodes: [{ x: 10, y: 20, w: 600, h: 400, plugs: [] }] };
  const view = { camera: { x: 0, y: 0, scale: 1 } };
  const ctx = { game: { scene }, svg, view, draw() {} } as unknown as Ctx;
  const el = { querySelector: () => ({}) } as unknown as HTMLElement;
  return { toolbar: setupToolbar(ctx, el, () => {}, () => clear), svg, view, scene: ctx.game.scene };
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

test('a scene handoff keeps the floor in place, moving or shrinking it only to clear the panels', () => {
  const { toolbar, svg, view } = board(1000, 800, { left: 60, right: 80, top: 50, bottom: 20 });
  const pose = { floor: { x: 0, y: 0, w: 600, h: 400 }, center: { x: 550, y: 440 }, scale: 1.25 };
  const center = () => toScreen(view.camera, 310, 220);
  toolbar.frame(pose);
  assert.equal(view.camera.scale, pose.scale);
  assert.deepEqual(center(), { x: 530, y: 400 }); // SVG has a screen offset.

  toolbar.frame({ ...pose, center: { ...pose.center, x: 650 } });
  assert.equal(view.camera.scale, pose.scale);
  assert.equal(center().y, 400);
  assert.equal(toScreen(view.camera, 610, 220).x, 912); // Right panel's clearance.

  svg.clientWidth = 740;
  toolbar.frame(pose);
  assert.ok(view.camera.scale < pose.scale);
  assert.ok(Math.abs(toScreen(view.camera, 10, 20).x - 68) < 1e-8);
  assert.ok(Math.abs(toScreen(view.camera, 610, 420).x - 652) < 1e-8);
  assert.ok(Math.abs(center().y - 400) < 1e-8);
});

test('a scene with a different floor opens the level at its normal Fit scale and position', () => {
  const { toolbar, view } = board(1000, 800, { left: 60, right: 80, top: 50, bottom: 20 });
  toolbar.frame();
  const direct = view.camera;
  toolbar.frame({ floor: { x: 0, y: 0, w: 1200, h: 820 }, center: { x: 550, y: 330 }, scale: 0.6 });
  assert.deepEqual(view.camera, direct);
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
