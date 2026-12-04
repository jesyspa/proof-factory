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
  const { lambda, arrow } = await page.evaluate(() => {
    const { nodes } = window.__next.game.scene;
    return { lambda: nodes.find(n => n.kind === 'lambda').id, arrow: nodes.find(n => n.locked && n.kind === 'arrow').id };
  });
  const before = await rooms(), beforeWires = await wires();
  await move(lambda, before[arrow].x, before[arrow].y); // Over the locked arrow on the terrace.
  assert.match(await page.evaluate(() => window.__next.game.message), /clear space/);
  assert.deepEqual(await rooms(), before);
  assert.deepEqual(await wires(), beforeWires);
  assert.equal(await histories(), false);

  const x = before[lambda].x + before[arrow].w / 2;
  const y = before[lambda].y + before[lambda].h / 2;
  await move(lambda, x, y);
  const after = await rooms(), afterWires = await wires();
  assert.equal(after[lambda].x, x);
  assert.equal(after[lambda].y, y);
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

  // Job 16: build and wire in the opening view, between the λ's inputs and result.
  await page.setViewportSize({ width: 1366, height: 768 });
  await openJob(page, 'flip');
  const flip = await rooms(), flipRoot = await rootId(page);
  const { zone, h, hp, hq, floor } = await page.evaluate(() => {
    const { machine, scene } = window.__next.game;
    const n = machine.nodes.find(n => n.kind === 'lambda');
    const port = name => `port:${n.ports.find(p => p.name === name).id}`;
    return { zone: n.id, h: port('h'), hp: port('hp'), hq: port('hq'), floor: scene.byId.get(n.id).interior };
  });
  const camera = () => page.evaluate(() => window.__next.view.camera);
  const opening = await camera();
  const stable = async () => {
    const after = await rooms();
    assert.deepEqual(await camera(), opening);
    for (const id of [flipRoot, zone]) {
      assert.deepEqual([after[id].x, after[id].y, after[id].w, after[id].h], [flip[id].x, flip[id].y, flip[id].w, flip[id].h]);
      assert.deepEqual(after[id].rows, flip[id].rows);
      assert.deepEqual(after[id].terraces, flip[id].terraces);
    }
    for (const id of Object.keys(flip)) if (id !== flipRoot && id !== zone) assert.deepEqual(after[id], flip[id]);
  };
  const xClick = floor.x + floor.w / 2, yClick = floor.y + floor.h / 2;
  const point = await page.evaluate(({ x, y, zone }) => {
    const { view: { camera }, ctx: { svg } } = window.__next;
    const board = svg.getBoundingClientRect();
    const p = { x: board.left + (x - camera.x) * camera.scale, y: board.top + (y - camera.y) * camera.scale };
    const hit = document.elementFromPoint(p.x, p.y);
    if (hit?.matches('rect[fill^="url(#tiles"]') && hit.parentElement?.getAttribute('data-node') === zone) return p;
  }, { x: xClick, y: yClick, zone });
  assert.ok(point, 'visible bare λ floor at its midpoint');
  const buildButton = page.locator('#palette button[data-palette="build"]');
  const ghost = page.locator('[data-placement]');
  await buildButton.click();
  await page.mouse.move(point.x, point.y);
  assert.equal(await ghost.getAttribute('data-placement'), 'clear');
  const planned = await ghost.evaluate(el => {
    const [body, ...fittings] = [...el.querySelectorAll('rect')].map(r => r.getBBox());
    const anchor = el.querySelector('[data-placement-anchor]');
    return { x: body.x, y: body.y, w: body.width, h: body.height, left: Math.min(...fittings.map(f => f.x)),
      cx: Number(anchor.getAttribute('cx')), cy: Number(anchor.getAttribute('cy')) };
  });
  assert.ok(planned.left < planned.x, 'the preview includes the side fitting');
  assert.ok(Math.hypot(planned.cx - xClick, planned.cy - yClick) * opening.scale < 45, 'anchor is near the cursor');
  await page.mouse.click(point.x, point.y);
  await stable();
  const build = await page.evaluate(zone => window.__next.game.machine.nodes.find(n => n.kind === 'build' && n.zone === zone)?.id, zone);
  assert.ok(build, 'Build was placed in the λ');
  const placed = await rooms();
  assert.ok(Math.abs(placed[build].x - planned.x) < 1 && Math.abs(placed[build].y - planned.y) < 1, 'drop uses the preview position');
  await page.keyboard.press('Control+z');
  assert.deepEqual(await rooms(), flip);
  await page.keyboard.press('Control+y');
  assert.deepEqual(await rooms(), placed);

  // The same anchor is now occupied. Refusing a drop neither edits the
  // board nor cancels the Build or the socket it was picked to feed.
  const result = await at(page, zone, 'socket', 'result');
  await page.mouse.click(result.x, result.y);
  await buildButton.click();
  await page.mouse.move(point.x, point.y);
  assert.equal(await ghost.getAttribute('data-placement'), 'blocked');
  await page.mouse.click(point.x, point.y);
  assert.ok(await page.getByText('No clear space here', { exact: true }).isVisible());
  assert.deepEqual(await page.evaluate(() => {
    const { placing, feeding } = window.__next.view;
    return { placing, feeding };
  }), { placing: { kind: 'build' }, feeding: { node: zone, port: { kind: 'result' } } });
  assert.deepEqual(await rooms(), placed);
  await stable();
  await page.keyboard.press('Control+z'); // Clear the occupied site; the carried Build is still armed.
  assert.deepEqual(await rooms(), flip);
  assert.equal(await ghost.getAttribute('data-placement'), 'clear');
  await page.mouse.click(point.x, point.y);
  assert.ok(await page.evaluate(([build, zone]) => window.__next.game.machine.wires.some(w =>
    w.from.node === build && w.to.node === zone && w.to.port.kind === 'result'), [build, zone]));
  assert.equal(await ghost.count(), 0);
  const visible = async (id, kind, key) => {
    const p = await at(page, id, kind, key);
    const selector = `[data-${kind}="${id}|${key}"]`;
    assert.ok(await page.evaluate(({ x, y, selector }) => !!document.elementFromPoint(x, y)?.closest(selector), { ...p, selector }), selector);
    return p;
  };
  for (const [from, outlet, to, socket] of [
    [zone, h, build, 'fn'], [zone, hp, build, 'arg:0'], [zone, hq, build, 'arg:1'],
  ]) {
    await drag(page, await visible(from, 'outlet', outlet), await visible(to, 'socket', socket));
    assert.equal(await page.evaluate(() => window.__next.game.message), '');
    await stable();
  }
  assert.ok(await page.evaluate(() => window.__next.game.solved));
  const finished = (await rooms())[build];
  assert.deepEqual([finished.x, finished.y], [placed[build].x, placed[build].y], 'wiring did not move Build');
  assert.deepEqual([finished.w, finished.h], [planned.w, planned.h], 'the two arguments fit the reserved casting');
  await page.getByRole('button', { name: 'Stay here' }).click();

  assert.deepEqual(errors, []);
} finally { await close(); }
console.log('settle: ok');
