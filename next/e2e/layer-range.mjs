// Drag the rail outside its glyph, then reveal a hidden socket from Problems.
import assert from 'node:assert/strict';
import { openNext } from './browser.mjs';
import { drag, openJob } from './helpers.mjs';

const { page, errors, close } = await openNext();
try {
  await openJob(page, 'machine_socket');
  const upper = page.getByRole('slider', { name: 'Highest visible layer' });
  const lower = page.getByRole('slider', { name: 'Lowest visible layer' });
  const build = page.locator('#board [data-node].build');
  const range = () => page.evaluate(() => window.__next.game.range);
  assert.deepEqual(await range(), { lower: 0, upper: 0 });
  const { x, y, width, height } = await upper.boundingBox();
  assert.ok(width >= 44 && height >= 44);
  assert.deepEqual(await page.locator('.layer-ticks span').allTextContents(), ['0', '1', '2']);
  const track = await page.locator('.layer-track').boundingBox();
  await drag(page, { x: x + 5, y: y + 5 }, { x: x + 5, y: y + 5 - track.height });
  assert.equal(await upper.getAttribute('aria-valuenow'), '2');
  const before = await build.boundingBox();
  assert.ok(before);
  await lower.press('ArrowUp');
  assert.deepEqual(await range(), { lower: 1, upper: 2 });
  assert.equal(await build.evaluate(el => !!el.closest('.layer-below')), true);
  assert.equal(await build.getAttribute('tabindex'), null);
  assert.deepEqual(await build.boundingBox(), before);
  await page.getByRole('button', { name: /Build \(layer 0\): wire input 1/ }).click();
  assert.deepEqual(await range(), { lower: 0, upper: 2 });
  assert.equal(await page.locator('#board [data-socket]:focus').count(), 1);
  assert.deepEqual(errors, []);
} finally { await close(); }
console.log('layer range: ok');
