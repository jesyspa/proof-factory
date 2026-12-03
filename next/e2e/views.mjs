// Heights in one room, zoom tiers, light and dark, undo; text never under 14 px.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openNext } from './browser.mjs';
import { openJob, ready } from './helpers.mjs';

const { page, errors, close } = await openNext();
await ready(page);
const shots = mkdtempSync(join(tmpdir(), 'next-views-'));
await openJob(page, 'first_delivery');
const statementHeights = () => page.evaluate(() => {
  const { ctx, game, view } = window.__next;
  const root = game.scene.nodes[0];
  const y = world => (world - view.camera.y) * view.camera.scale;
  const top = root.rows.find(r => r.outAt && r.deck === root.deck);
  return { locked: game.scene.nodes.filter(v => v.locked && !v.isZone).map(v => y(v.y + v.h)), input: y(top.outAt.y), height: ctx.svg.clientHeight };
});
const opening = await statementHeights();
assert.ok(opening.input > 0 && opening.input < opening.height, 'the first input starts in view');
assert.ok(opening.locked.some(y => y < 0), 'the first job starts below its statement blocks');
await page.click('#fit');
assert.ok((await statementHeights()).locked.every(y => y >= 0), 'Fit reveals the whole statement');
await openJob(page, 'congruence');
await page.evaluate(() => window.__next.loadReference());

// Text is at least 14 px on screen at every zoom.
const smallest = () => page.evaluate(() => {
  const s = Number(document.querySelector('#board').dataset.scale);
  const sizes = [...document.querySelectorAll('#board text')].map((t) => Number(t.getAttribute('font-size')) * s);
  return { count: sizes.length, min: Math.min(...sizes) };
});
// The digit keys choose palette blocks, so the presets are set directly.
const preset = (scale) => page.evaluate((scale) => { const { view, ctx } = window.__next; view.camera = { ...view.camera, scale }; ctx.draw(); }, scale);
for (const [scale, tier] of [[0.3, 'far'], [1, 'closed'], [2.2, 'open'], [4.4, 'inside']]) {
  await preset(scale);
  assert.equal(await page.getAttribute('#board', 'data-tier'), tier);
  const { count, min } = await smallest();
  assert.ok(count > 0 && min >= 14, `${tier}: ${count} texts, smallest ${min}px`);
  await page.screenshot({ path: join(shots, `${tier}.png`) });
}
// A transition changes the drawing, not the number of interactive targets.
const sockets = () => page.locator('#board [data-socket]').count();
const openCount = await sockets();
for (const scale of [0.51, 1.55, 3.55, 4.4, 8]) {
  await page.evaluate((scale) => { const { view, ctx } = window.__next; view.camera = { ...view.camera, scale }; ctx.draw(); }, scale);
  assert.equal(await sockets(), openCount);
  assert.ok((await smallest()).min >= 14);
}
assert.equal(await page.getAttribute('#board', 'data-tier'), 'inside');

// Zoom with the wheel keeps the point under the pointer.
await preset(1);
const box = await page.locator('#board').boundingBox();
const px = box.x + 400, py = box.y + 300;
const before = await page.evaluate(([x, y]) => { const c = window.__next.view.camera; return { x: x / c.scale + c.x, y: y / c.scale + c.y }; }, [400, 300]);
await page.mouse.move(px, py);
await page.mouse.wheel(0, -300);
const after = await page.evaluate(([x, y]) => { const c = window.__next.view.camera; return { x: x / c.scale + c.x, y: y / c.scale + c.y, scale: c.scale }; }, [400, 300]);
assert.ok(after.scale > 1 && Math.abs(before.x - after.x) < 0.5 && Math.abs(before.y - after.y) < 0.5, 'wheel zooms around the pointer');

// Plugs on different heights stay rendered together.
await page.click('#fit');
assert.equal(await page.locator('#deck-up, #deck-down, #deck-all').count(), 0);
const renderedDecks = await page.evaluate(() => {
  const { game } = window.__next;
  const rendered = new Set([...document.querySelectorAll('#board [data-socket]')].map(e => e.dataset.socket));
  return [...new Set(game.scene.nodes.flatMap(v => [...v.rows, ...v.right]
    .filter(r => rendered.has(`${v.id}|${r.key}`)).map(r => r.deck)))];
});
assert.ok(renderedDecks.includes(0) && renderedDecks.some(d => d > 0), 'plugs from multiple heights are drawn at once');
await page.screenshot({ path: join(shots, 'heights.png') });

// Light and dark.
const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const light = await bg();
await page.click('#menu-btn');
await page.click('#theme');
assert.notEqual(await bg(), light);
assert.equal(await page.getAttribute('html', 'data-theme'), 'dark');
await page.screenshot({ path: join(shots, 'dark.png') });
await page.click('#theme');
assert.equal(await page.getAttribute('html', 'data-theme'), 'light');
await page.getByRole('button', { name: 'Resume level' }).click();

// Undo and redo from the toolbar.
await openJob(page, 'two');
assert.ok(await page.isDisabled('#undo'));
await page.click('#zoom-in');
const scale = Number(await page.getAttribute('#board', 'data-scale'));
assert.equal(await page.textContent('#zoom-percent'), `${Math.round(scale * 100)}%`);
await page.evaluate(() => { const g = window.__next.game; g.place({ kind: 'const', name: 'Nat.zero' }, g.machine.nodes.find((n) => n.kind === 'machine').id); window.__next.ctx.refresh(); });
const count = () => page.evaluate(() => window.__next.game.machine.nodes.length);
const n = await count();
await page.click('#undo');
assert.equal(await count(), n - 1);
await page.click('#redo');
assert.equal(await count(), n);

// At Fit, the ports are small. A real press and release just outside their drawn
// hit areas still make the wire, but a release more than 20px away does not.
await openJob(page, 'origin');
await page.setViewportSize({ width: 590, height: 680 });
const [source, sink, wrong] = await page.evaluate(() => {
  const { game, ctx } = window.__next;
  const root = game.machine.nodes.find(n => n.kind === 'machine').id;
  const add = (kind, name, x, y) => {
    game.place(kind === 'const' ? { kind, name } : { kind, level: 1 }, root, { x, y });
    return game.machine.nodes.at(-1).id;
  };
  const ids = [add('const', 'Nat.zero', 85, 100), add('const', 'Nat.succ', 480, 300), add('sort', '', 715, 130)];
  ctx.refresh();
  return ids;
});
await page.getByRole('button', { name: 'Fit machine' }).click();
const outlet = page.locator(`[data-outlet="${source}|out"]`);
const socket = page.locator(`[data-socket="${sink}|arg:0"]`);
const hitRect = el => el.locator(':scope > rect[fill="transparent"]').first().boundingBox();
const a = await hitRect(outlet), b = await socket.locator(':scope > [data-plug-hit]').nth(1).boundingBox();
assert.ok(b.width < 18, 'Fit gives a small landing');
const start = { x: a.x + a.width / 2, y: a.y + a.height + 12 };
const end = { x: b.x + b.width / 2, y: b.y - 16 };
const notDirect = p => page.evaluate(({ x, y }) => !document.elementFromPoint(x, y)?.closest('[data-socket], [data-outlet]'), p);
assert.ok(await notDirect(start));
assert.ok(await notDirect(end));
const hasWire = () => page.evaluate(([source, sink]) => window.__next.game.machine.wires.some(w =>
  w.from.node === source && w.to.node === sink && w.to.port.kind === 'arg'), [source, sink]);
await page.mouse.move(start.x, start.y);
await page.mouse.down();
await page.mouse.move(end.x, b.y - 23, { steps: 4 });
assert.match(await socket.getAttribute('class'), /\bwire-fit\b/);
await page.mouse.up();
assert.equal(await hasWire(), false);
await page.mouse.move(start.x, start.y);
await page.mouse.down();
await page.mouse.move(end.x, end.y, { steps: 4 });
await page.mouse.up();
assert.ok(await hasWire());
assert.equal(await page.locator('#board .wire-fit, #board .wire-miss').count(), 0);
await page.click('#undo');

// Click-to-wire previews the same route as a drag, without holding the button.
const preview = page.locator('#board path[stroke-dasharray="8 6"]');
await page.mouse.click(start.x, start.y);
const beforeMove = await preview.getAttribute('d');
await page.mouse.move(end.x, end.y);
assert.notEqual(await preview.getAttribute('d'), beforeMove);
await page.mouse.click(end.x, end.y);
assert.ok(await hasWire());
assert.equal(await preview.count(), 0);
await page.click('#undo');

// A block can be selected by keyboard; a socket can start a wire, with
// incompatible outlets marked, and focus and the formula survive a redraw.
const block = page.locator('#board').getByRole('button', { name: 'Nat.succ', exact: true });
await block.focus();
await page.keyboard.press('Space');
assert.ok(await block.evaluate(el => el === document.activeElement));
assert.equal(await page.evaluate(() => window.__next.view.selected.id), sink);
await page.keyboard.press('Tab');
assert.ok(await socket.evaluate(el => el === document.activeElement));
assert.match(await socket.getAttribute('aria-label'), /socket, Nat\.succ$/);
assert.equal(await page.locator('#formula-tooltip').textContent(), 'Nat');
assert.ok(await page.locator('#formula-tooltip').isVisible());
await page.keyboard.press('Enter');
assert.match(await outlet.getAttribute('class'), /\bwire-fit\b/);
assert.match(await page.locator(`[data-outlet="${wrong}|out"]`).getAttribute('class'), /\bwire-miss\b/);
assert.ok(await socket.evaluate(el => el === document.activeElement));
const fitted = Number(await page.getAttribute('#board', 'data-scale'));
await page.keyboard.press('Equal');
assert.ok(Number(await page.getAttribute('#board', 'data-scale')) > fitted);
await page.keyboard.press('Minus');
assert.equal(Number(await page.getAttribute('#board', 'data-scale')), fitted);
await page.keyboard.press('Equal');
await page.keyboard.press('f');
assert.equal(Number(await page.getAttribute('#board', 'data-scale')), fitted);
assert.ok(await socket.evaluate(el => el === document.activeElement));
assert.ok(await page.locator('#formula-tooltip').isVisible());
await outlet.focus();
await page.keyboard.press('Space');
assert.ok(await hasWire());
assert.ok(await outlet.evaluate(el => el === document.activeElement));

assert.deepEqual(errors, []);
await close();
console.log(`views: ok (screenshots in ${shots})`);
