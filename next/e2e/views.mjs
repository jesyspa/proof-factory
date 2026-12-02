// Deck focus, zoom tiers, light and dark, undo; text never under 14 px.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openNext } from './browser.mjs';
import { openJob, ready } from './helpers.mjs';

const { page, errors, close } = await openNext();
await ready(page);
const shots = mkdtempSync(join(tmpdir(), 'next-views-'));
await openJob(page, 'forall_em');
assert.ok(await page.locator('#decks').isVisible(), 'a job that needs an upper deck offers it before editing');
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

// Deck focus: the decks below opaque grey, the decks above translucent.
await preset(1);
await page.evaluate(() => { window.__next.view.focus = 0; window.__next.ctx.refresh(); });
await page.click('#deck-up');
assert.equal(await page.evaluate(() => window.__next.view.focus), 1);
const grey = await page.$$eval('#board [data-node] rect[fill], #board [data-node] polygon', (e) => e.length);
assert.ok(grey > 0);
assert.ok(await page.$$eval('#board g[opacity=".5"]', (e) => e.length) > 0, 'deck 2 is translucent');
await page.screenshot({ path: join(shots, 'deck1.png') });
await page.click('#deck-all');
assert.equal(await page.evaluate(() => window.__next.view.focus), null);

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
assert.ok(await page.locator('#decks').isHidden(), 'the locked statement does not need deck controls');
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

assert.deepEqual(errors, []);
await close();
console.log(`views: ok (screenshots in ${shots})`);
