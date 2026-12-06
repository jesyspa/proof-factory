// A shortcut arms a block, Shift keeps placing, and undo restores first-use guidance.
import assert from 'node:assert/strict';
import { openNext } from './browser.mjs';
import { openJob, view } from './helpers.mjs';

const { page, errors, close } = await openNext();
try {
  await openJob(page, 'chain');
  await view(page);
  const build = page.locator('#palette [data-palette="build"]');
  assert.equal(await build.getAttribute('aria-keyshortcuts'), '1');
  assert.equal(await build.evaluate(el => el.classList.contains('first-use')), true);
  await page.keyboard.press('p');
  assert.equal(await build.evaluate(el => el === document.activeElement), true);
  await page.keyboard.press('1');
  assert.equal(await build.evaluate(el => el.classList.contains('active')), true);
  assert.match(await page.textContent('#placing-line'), /Shift keeps placing/);
  const { count, points } = await page.evaluate(() => {
    const { game, view, ctx } = window.__next;
    const { floor } = game.scene.nodes[0];
    const r = ctx.svg.getBoundingClientRect();
    const { x, y, scale } = view.camera;
    return {
      count: game.machine.nodes.length,
      points: [.3, .65].map(f => [r.left + (floor.x + floor.w * .7 - x) * scale,
        r.top + (floor.y + floor.h * f - y) * scale]),
    };
  });
  await page.mouse.move(...points[0]);
  const ghost = await page.locator('[data-preview] rect').evaluate(el =>
    ['x', 'y', 'width', 'height'].map(key => Number(el.getAttribute(key))));
  assert.notEqual(ghost[2], 100);
  await page.keyboard.down('Shift');
  await page.mouse.click(...points[0]);
  await page.keyboard.up('Shift');
  const placed = await page.evaluate(() => {
    const { game } = window.__next;
    const { x, y, w, h } = game.scene.byId.get(game.machine.nodes.at(-1).id);
    return [x, y, w, h].map(v => +v.toFixed(1));
  });
  assert.deepEqual(placed, ghost);
  assert.equal(await build.evaluate(el => el.classList.contains('active')), true);
  await page.mouse.click(...points[1]);
  assert.equal(await page.evaluate(() => window.__next.game.machine.nodes.length), count + 2);
  assert.equal(await page.textContent('#placing-line'), '');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  assert.equal(await build.evaluate(el => el.classList.contains('first-use')), true);
  assert.deepEqual(errors, []);
} finally { await close(); }
console.log('palette: ok');
