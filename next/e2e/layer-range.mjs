// Obscured layers leave the rest of the board in place. Board links reveal
// what they point to, and each rail handle can be grabbed off its glyph.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { openNext } from './browser.mjs';
import { at, drag, openJob, ready } from './helpers.mjs';

const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
const { page, errors, close } = await openNext();
const lower = page.getByRole('slider', { name: 'Lowest visible layer' });
const upper = page.getByRole('slider', { name: 'Highest visible layer' });
const board = page.locator('#board');
const check = async (lo, hi) => {
  assert.equal(await lower.getAttribute('aria-valuenow'), String(lo));
  assert.equal(await upper.getAttribute('aria-valuenow'), String(hi));
  assert.deepEqual(await page.evaluate(() => window.__next.game.range), { lower: lo, upper: hi });
};
const photo = async (name) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }); };
const presentation = () => page.evaluate(() => JSON.stringify(window.__next.game.presentation));
const shown = () => page.evaluate(() => window.__next.game.scene.nodes.map(n => n.id));
const build = () => page.evaluate(() => window.__next.game.scene.nodes.find(n => n.kind === 'build').id);
const corner = (id) => page.evaluate((id) => { const v = window.__next.game.scene.byId.get(id); return { x: v.x, y: v.y }; }, id);
const geometry = () => page.evaluate(() => {
  const { game: { scene }, view: { camera } } = window.__next;
  return {
    camera, bounds: scene.bounds,
    nodes: Object.fromEntries(scene.nodes.map(({ id, x, y, w, h }) => [id, { x, y, w, h }])),
    plugs: Object.fromEntries(scene.nodes.flatMap(v => v.plugs.map(q => [`${v.id}/${q.outlet ? 'out' : 'in'}/${q.key}`, q.at]))),
    wires: Object.fromEntries(scene.wires.map(w => [w.wire.id, w.path])),
  };
});
function staysPut(narrow, wide) {
  assert.deepEqual(narrow.camera, wide.camera);
  assert.deepEqual(narrow.bounds, wide.bounds);
  for (const group of ['nodes', 'plugs', 'wires']) for (const [id, position] of Object.entries(narrow[group])) {
    assert.deepEqual(position, wide[group][id], `${group}: ${id} stays put`);
  }
}
const dragHandle = async (handle, layers) => {
  const box = await handle.boundingBox();
  assert.ok(box.width >= 44 && box.height >= 44);
  const from = { x: box.x + 5, y: box.y + 5 };
  await drag(page, from, { x: from.x, y: from.y - 32 * layers });
};

try {
  await page.setViewportSize({ width: 1440, height: 900 });
  await ready(page);

  // Only layer 0 is work here: the statement's layers start hidden.
  await openJob(page, 'machine_socket');
  await page.click('#fit');
  await check(0, 0);
  const narrow = await shown();
  const saved = await presentation();
  assert.ok(await board.locator('.layer-above [data-wire]').count(), 'wires on hidden upper layers are faded');
  // Type sockets drawn on layer 0's tags stand on layer 1, and so do their wires.
  assert.equal(await board.locator('[data-wire].type:not(.layer-obscured *)').count(), 0, 'type wires into layer 0 tags are faded whole');
  assert.equal(await board.locator('.layer-above [data-board-focus]').count(), 0);
  assert.equal(await board.getByText('LAYER 1', { exact: true }).count(), 1);
  await photo('machine_socket-0');

  const narrowGeometry = await geometry();
  await dragHandle(upper, 3);
  await check(0, 3);
  assert.ok((await shown()).length > narrow.length);
  assert.equal(await board.locator('.layer-obscured').count(), 0);
  staysPut(narrowGeometry, await geometry());
  await dragHandle(lower, 1);
  await check(1, 3);
  await lower.press('End');
  await check(3, 3);
  await upper.press('Home');
  await check(3, 3);
  await lower.press('Home');
  await upper.press('Home');
  await check(0, 0);
  assert.deepEqual(await shown(), narrow);
  assert.equal(await presentation(), saved, 'the range never moves anything');

  // A block dragged while layer 1 is hidden stays where it was dropped.
  const id = await build();
  const before = await corner(id);
  const from = await at(page, id, 'node');
  await drag(page, from, { x: from.x + 60, y: from.y + 30 });
  const scale = await page.evaluate(() => window.__next.view.camera.scale);
  const after = await corner(id);
  assert.ok(Math.abs(after.x - before.x - 60 / scale) < 1 && Math.abs(after.y - before.y - 30 / scale) < 1, 'drawn where dropped');
  await upper.press('End');
  const wide = await corner(id);
  await upper.press('Home');
  assert.deepEqual(await corner(id), after);
  assert.deepEqual(wide, after, 'and under every range');

  // Raising a block onto a hidden layer shows that layer.
  await page.evaluate((id) => { window.__next.game.shiftLayer(id, 1); window.__next.ctx.refresh(); }, id);
  await check(0, 1);
  assert.ok((await shown()).includes(id));

  // The missing socket and the hint's proposed wire both reach layer 0.
  await openJob(page, 'machine_socket');
  await upper.press('ArrowUp');
  await upper.press('ArrowUp');
  await lower.press('ArrowUp');
  await check(1, 2);
  const hiddenBuild = page.locator('#board [data-node].build');
  assert.equal(await hiddenBuild.count(), 1);
  const obscuredBuild = board.locator('.layer-below [data-node].build');
  const buildBounds = await obscuredBuild.boundingBox();
  assert.ok(buildBounds);
  assert.equal(await obscuredBuild.getAttribute('tabindex'), null);
  assert.equal(await obscuredBuild.evaluate(el => getComputedStyle(el).pointerEvents), 'none');
  assert.ok(await board.locator('.layer-below [data-wire]').count(), 'wires on hidden lower layers are darkened');
  const visibleBounds = await geometry();
  await lower.press('Home');
  assert.deepEqual(await hiddenBuild.boundingBox(), buildBounds);
  staysPut(visibleBounds, await geometry());
  await lower.press('ArrowUp');
  await page.getByRole('button', { name: /Build \(layer 0\): wire input 1/ }).click();
  await check(0, 2);
  assert.equal(await page.locator('#board [data-socket]:focus').count(), 1);
  await lower.press('ArrowUp');
  await check(1, 2);
  const beforeHint = await presentation();
  await page.locator('#job-hint').click();
  await check(0, 2);
  assert.equal(await hiddenBuild.count(), 1);
  assert.equal(await board.locator('.job-hint-overlay path').count(), 1);
  assert.equal(await presentation(), beforeHint, 'showing a hint does not edit the layout');

  // A socket, its block and its wire are each obscured by their own layer.
  await openJob(page, 'succ_congr');
  const { socket, wire, block, layers } = await page.evaluate(() => {
    const { game, ctx } = window.__next;
    const root = game.machine.nodes[0];
    const succ = game.machine.nodes.find(n => n.kind === 'const' && n.name === 'Nat.succ' && !n.locked);
    game.place({ kind: 'const', name: 'congrArg' }, root.id);
    const congr = game.machine.nodes.at(-1);
    const refused = game.wire({ node: succ.id, port: { kind: 'out' } }, { node: congr.id, port: { kind: 'arg', index: 4 } });
    if (refused) throw new Error(refused);
    game.refineRoutes();
    ctx.refresh();
    const part = game.fullScene.byId.get(congr.id), id = game.machine.wires.at(-1).id;
    const view = game.fullScene.wires.find(w => w.wire.id === id);
    return { socket: `${congr.id}|arg:4`, wire: id, block: congr.id,
      layers: { block: part.layer, socket: part.plugs.find(q => q.key === 'arg:4').layer, wire: view.info.layer } };
  });
  assert.deepEqual(layers, { block: 0, socket: 1, wire: 1 });
  const fed = board.locator(`[data-socket="${socket}"]`);
  const lit = (el) => !el.closest('.layer-obscured');
  await upper.press('Home');
  await check(0, 0);
  assert.equal(await fed.evaluate(lit), false);
  assert.equal(await board.locator(`[data-wire="${wire}"]:not(.layer-obscured *)`).count(), 0);
  await upper.press('ArrowUp');
  await lower.press('ArrowUp');
  await check(1, 1);
  assert.equal(await board.locator(`[data-node="${block}"]`).evaluate(lit), false, 'the block is obscured');
  assert.equal(await fed.evaluate(lit), true, 'its layer 1 socket is shown');
  assert.equal(await board.locator(`[data-wire="${wire}"].layer-obscured, .layer-obscured [data-wire="${wire}"]`).count(), 0, 'and so is its wire, whole');
  assert.equal(await fed.getAttribute('tabindex'), '0');
  await fed.press('Enter');
  assert.equal(await page.evaluate(() => window.__next.view.wiring), `socket:${socket}`);
  await lower.press('Home');

  // Layer 1 is work here: its inputs are wired down to layer 0. Hiding it
  // leaves even the nested Match arms, tags and complete wire routes in place.
  await openJob(page, 'add_assoc');
  await page.click('#fit');
  await check(0, 1);
  await photo('add_assoc-0-1');
  await upper.press('End');
  const nested = await geometry();
  await upper.press('Home');
  await check(0, 0);
  assert.equal(await board.locator('.layer-above').getByText('LAYER 1', { exact: true }).count(), 2);
  assert.equal(await board.locator('[data-node].arm').count(), 2);
  staysPut(await geometry(), nested);
  await photo('add_assoc-0');
  await upper.press('End');
  assert.deepEqual(await geometry(), nested);
  await openJob(page, 'identity');
  await check(0, 0);
  assert.deepEqual(errors, []);
  console.log(`layer range: ok${shots ? ` (${shots})` : ''}`);
} finally { await close(); }
