import assert from 'node:assert/strict';
import test from 'node:test';
import { fit, preset, PRESET, tierOf, tierWeights, toScreen, toWorld, zoomAt, keepShown } from './camera.ts';

test('zooming keeps the world point under the pointer fixed', () => {
  const c = { x: 100, y: 50, scale: 1 };
  const before = toWorld(c, 300, 200);
  const z = zoomAt(c, 2, 300, 200);
  const after = toWorld(z, 300, 200);
  assert.ok(Math.abs(before.x - after.x) < 1e-9 && Math.abs(before.y - after.y) < 1e-9);
  assert.equal(z.scale, 2);
  const s = toScreen(z, before.x, before.y);
  assert.ok(Math.abs(s.x - 300) < 1e-9 && Math.abs(s.y - 200) < 1e-9);
});

test('scale is clamped', () => {
  assert.equal(zoomAt({ x: 0, y: 0, scale: 1 }, 100, 0, 0).scale, 16);
  assert.equal(zoomAt({ x: 0, y: 0, scale: 1 }, 0.001, 0, 0).scale, 0.15);
});

test('tiers: far below 0.42, closed from 0.56 to 1.3, open above 1.8', () => {
  assert.equal(tierOf(0.3), 'far');
  assert.equal(tierOf(0.42), 'far');
  assert.equal(tierOf(0.56), 'closed');
  assert.equal(tierOf(1), 'closed');
  assert.equal(tierOf(1.3), 'closed');
  assert.equal(tierOf(1.8), 'open');
  assert.equal(tierOf(2.2), 'open');
  assert.equal(tierOf(4.4), 'inside');
  for (let s = 0.15; s <= 8; s += 0.05) {
    const weights = Object.values(tierWeights(s));
    assert.ok(weights.every(w => w >= 0 && w <= 1));
    assert.ok(Math.abs(weights.reduce((a, b) => a + b) - 1) < 1e-9);
  }
  const mid = tierWeights(0.5);
  assert.ok(mid.far > 0 && mid.closed > 0 && Math.abs(mid.far + mid.closed + mid.open - 1) < 1e-9);
});

test('presets and fit', () => {
  const c = preset({ x: 0, y: 0, scale: 1 }, PRESET.far, 800, 600);
  assert.equal(c.scale, 0.3);
  const f = fit(2000, 1000, 800, 600);
  assert.ok(f.scale <= 0.42);
  // Fit uses the available space even between detail tiers.
  assert.deepEqual(fit(1000, 1000, 800, 500), { x: -300, y: -0, scale: 0.5 });
  // Where the type tags read at 14 px, fit shows the closed tier.
  assert.equal(tierOf(fit(1000, 1000, 650, 650).scale), 'closed');
});

test('growth reframes only when it pushes an edge out of view', () => {
  const camera = { x: 0, y: 0, scale: 1 }, view = { x: 0, y: 0, w: 800, h: 600 };
  const before = { x: 100, y: 100, w: 400, h: 400 };
  const grown = (h: number, c = camera) => keepShown(c, { board: before, view }, { board: { ...before, h }, view });
  assert.equal(grown(450), undefined);
  assert.equal(grown(450, { ...camera, x: 300 }), undefined, 'already out');
  const panned = grown(520)!;
  assert.equal(panned.scale, 1);
  const bottom = toScreen(panned, 0, 620).y;
  assert.ok(bottom <= 600 && toScreen(panned, 0, 100).y >= 0);
  assert.ok(grown(900)!.scale < 1);

  // A bar wrapping over the board's top brings it down under the bar.
  const under = keepShown(camera, { board: before, view }, { board: before, view: { ...view, y: 140, h: 460 } })!;
  assert.ok(toScreen(under, 0, 100).y >= 140);

  // The output pushed out is followed although the board's edge was out already.
  const low = { x: 100, y: 300, w: 400, h: 320 }, tag = { x: 280, y: 560, w: 40, h: 20 };
  assert.ok(keepShown(camera, { board: low, output: tag, view },
    { board: { ...low, h: 370 }, output: { ...tag, y: 610 }, view }));
});
