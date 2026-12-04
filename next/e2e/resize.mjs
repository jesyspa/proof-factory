// A room resize changes only presentation and must not move settled parts.
import assert from 'node:assert/strict';
import { openNext } from './browser.mjs';
import { at, drag, openJob, ready } from './helpers.mjs';

const { page, errors, close } = await openNext();
const read = () => page.evaluate(() => {
  const { machine, presentation, scene, message } = window.__next.game;
  const { scale } = window.__next.view.camera;
  return { machine, sizes: presentation.sizes, scale, message, rooms: scene.nodes.map(
    ({ id, kind, blueprint, x, y, w, h, out, minSize }) => ({ id, kind, blueprint, x, y, w, h, out, minSize })) };
});
const geometry = ({ machine, sizes, rooms }) => ({ machine, sizes, rooms });
const grip = id => page.locator(`[data-resize="${id}"]`);
async function gripPoint(id) {
  const { x, y, width, height } = await grip(id).boundingBox();
  return { x: x + width / 2, y: y + height / 2 };
}
async function resize(id, dx, dy) {
  const { scale } = await read();
  const start = await gripPoint(id);
  assert.equal(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-resize]')?.getAttribute('data-resize'), start), id);
  await drag(page, start, { x: start.x + dx * scale, y: start.y + dy * scale });
  const state = await read();
  assert.equal(state.message, '');
  return state;
}
const fit = () => page.locator('#fit').click();

try {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.emulateMedia({ colorScheme: 'light' });
  await ready(page);
  await openJob(page, 'identity');
  await fit();
  const initial = await read();
  const root = initial.rooms[0].id;
  const lambda = initial.rooms.find(n => n.kind === 'lambda' && n.blueprint).id;
  assert.equal(await page.locator('[data-resize]').count(), 2);
  if (process.argv[2]) await page.screenshot({ path: `${process.argv[2]}/light.png` });
  const grown = await resize(lambda, 160, 144);
  assert.deepEqual(grown.machine, initial.machine);
  for (const [i, n] of grown.rooms.entries()) assert.deepEqual([n.x, n.y], [initial.rooms[i].x, initial.rooms[i].y]);
  const zone = grown.rooms.find(n => n.id === lambda);
  const oldZone = initial.rooms.find(n => n.id === lambda);
  assert.deepEqual(grown.sizes[lambda], { w: oldZone.w + 160, h: oldZone.h + 144 });
  assert.ok(grown.rooms[0].w > initial.rooms[0].w || grown.rooms[0].h > initial.rooms[0].h);
  assert.ok(grown.rooms[0].x + grown.rooms[0].w > zone.out.fitting.top.x + zone.out.fitting.top.w);

  await page.locator('#undo').click();
  assert.deepEqual(geometry(await read()), geometry(initial));
  assert.ok(await page.locator('#undo').isDisabled());
  await page.locator('#redo').click();
  assert.deepEqual(geometry(await read()), geometry(grown));
  await page.reload(); await ready(page); await fit();
  assert.deepEqual(geometry(await read()), geometry(grown));

  await page.keyboard.press('t');
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
  if (process.argv[2]) await page.screenshot({ path: `${process.argv[2]}/dark.png` });
  const p = await at(page, lambda, 'outlet', 'out');
  await page.mouse.click(p.x, p.y);
  assert.equal(await page.evaluate(() => window.__next.view.wiring), `${lambda}|out`);
  await page.keyboard.press('Escape');

  const shrunk = await resize(lambda, oldZone.minSize.w - zone.w - 24, oldZone.minSize.h - zone.h - 24);
  assert.deepEqual(shrunk.sizes[lambda], oldZone.minSize);
  await resize(lambda, -80, -80);
  await page.locator('#undo').click();
  assert.deepEqual(geometry(await read()), geometry(grown));
  assert.ok(await page.locator('#undo').isDisabled());
  await page.locator('#redo').click();
  assert.deepEqual(geometry(await read()), geometry(shrunk));

  const floor = await resize(root, 128, 112);
  assert.deepEqual(floor.sizes[root], { w: shrunk.rooms[0].w + 128, h: shrunk.rooms[0].h + 112 });
  assert.deepEqual(floor.rooms.slice(1), shrunk.rooms.slice(1));
  await fit();
  const compact = await resize(root, -400, -400);
  assert.deepEqual(compact.sizes[root], compact.rooms[0].minSize);
  assert.deepEqual(compact.rooms.slice(1), shrunk.rooms.slice(1));
  const corner = await gripPoint(root);
  await page.mouse.move(corner.x, corner.y);
  await page.mouse.down();
  await page.mouse.move(corner.x + 40, corner.y + 32);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.deepEqual(geometry(await read()), geometry(compact));

  await grip(root).focus();
  await page.keyboard.press('ArrowRight');
  assert.equal((await read()).rooms[0].w, compact.rooms[0].w + 16);
  await page.locator('#undo').click();
  assert.deepEqual(geometry(await read()), geometry(compact));
  assert.deepEqual(errors, []);
} finally { await close(); }
console.log('resize: ok');
