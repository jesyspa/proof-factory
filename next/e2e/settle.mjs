// Existing room geometry is not available for a dropped or newly grown part to take.
import assert from 'node:assert/strict';
import { openNext } from './browser.mjs';
import { at, drag, openJob, ready, rootId, view } from './helpers.mjs';

const { page, errors, close } = await openNext();
const rooms = () => page.evaluate(() => {
  const { scene } = window.__next.game;
  return Object.fromEntries(scene.nodes.map(({ id, x, y, w, h, lift, rows, right, out, terraces, workBay }) =>
    [id, { x, y, w, h, lift, rows, right, out, terraces, workBay }]));
});
const wires = () => page.evaluate(() => window.__next.game.scene.wires.map(w => w.path));
const histories = () => page.evaluate(() => window.__next.game.history.canUndo);
const move = async (id, x, y) => {
  const { x: beforeX, y: beforeY } = (await rooms())[id];
  const s = await page.evaluate(() => window.__next.view.camera.scale);
  const p = await at(page, id, 'node');
  await drag(page, p, { x: p.x + (x - beforeX) * s, y: p.y + (y - beforeY) * s });
};

try {
  await ready(page);
  await openJob(page, 'identity');
  await view(page, 1);
  const root = await rootId(page);
  const lambda = await page.evaluate(() => window.__next.game.scene.nodes.find(n => n.kind === 'lambda').id);
  const before = await rooms(), beforeWires = await wires();
  await move(lambda, 225, 160); // On the upper-left terrace, over the locked arrow.
  assert.match(await page.evaluate(() => window.__next.game.message), /clear space/);
  assert.deepEqual(await rooms(), before);
  assert.deepEqual(await wires(), beforeWires);
  assert.equal(await histories(), false);

  await move(lambda, 550, 374);
  const after = await rooms(), afterWires = await wires();
  assert.equal(after[lambda].x, 550);
  assert.equal(after[lambda].y, 374);
  assert.ok(after[root].w > before[root].w, 'the room grew instead of shifting its established contents');
  assert.deepEqual(after[root].rows, before[root].rows);
  assert.deepEqual(after[root].terraces, before[root].terraces);
  for (const id of Object.keys(before)) if (id !== lambda && id !== root) assert.deepEqual(after[id], before[id]);
  assert.notDeepEqual(afterWires, beforeWires, 'the moved outlet has a new route');
  await page.keyboard.press('Control+z');
  assert.deepEqual(await rooms(), before);
  assert.deepEqual(await wires(), beforeWires);
  await page.keyboard.press('Control+y');
  assert.deepEqual(await rooms(), after);
  assert.deepEqual(await wires(), afterWires);
  await page.reload(); await ready(page);
  assert.deepEqual(await rooms(), after);
  assert.deepEqual(await wires(), afterWires);

  // A denser statement, with three fixed type blocks and a Match that grows
  // when its scrutinee is connected. No established part changes place.
  await openJob(page, 'replace_zero');
  await view(page, 1);
  const { hall, match, input } = await page.evaluate(() => {
    const { nodes } = window.__next.game.machine;
    return { hall: nodes[0].id, match: nodes.find(n => n.kind === 'match').id, input: nodes[0].ports[1].id };
  });
  const starter = await rooms();
  await drag(page, await at(page, hall, 'outlet', `port:${input}`), await at(page, match, 'socket', 'scrutinee'));
  const expanded = await rooms();
  assert.equal(Object.keys(expanded).length, Object.keys(starter).length + 2);
  assert.ok(expanded[match].h > starter[match].h);
  assert.deepEqual([expanded[match].x, expanded[match].y], [starter[match].x, starter[match].y]);
  for (const id of Object.keys(starter)) if (id !== match && id !== hall) assert.deepEqual(expanded[id], starter[id]);
  assert.deepEqual(errors, []);
} finally { await close(); }
console.log('settle: ok');
