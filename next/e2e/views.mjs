// Deck focus, zoom tiers, light and dark, undo; text never under 14 px.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openNext } from './browser.mjs';
import { drag, openJob, ready, view } from './helpers.mjs';

const { page, errors, close } = await openNext();
await ready(page);
const shots = mkdtempSync(join(tmpdir(), 'next-views-'));
await openJob(page, 'congruence');
await page.evaluate(() => window.__next.loadReference());
await page.setViewportSize({ width: 1440, height: 900 });
assert.ok(await page.locator('#blueprint').isVisible());
const controls = await page.locator('.bar button:visible').evaluateAll((buttons) => buttons.map((b) => b.getBoundingClientRect().toJSON()));
assert.ok(controls.every((b) => b.y === controls[0].y && b.right <= 1440), 'all controls fit on one row');
await page.screenshot({ path: join(shots, 'toolbar-1440.png') });
await page.setViewportSize({ width: 1900, height: 1600 });

// Text is at least 14 px on screen at every zoom.
const smallest = () => page.evaluate(() => {
  const s = Number(document.querySelector('#board').dataset.scale);
  const sizes = [...document.querySelectorAll('#board text')].map((t) => Number(t.getAttribute('font-size')) * s);
  return { count: sizes.length, min: Math.min(...sizes) };
});
for (const [key, tier, label] of [['1', 'far', 'Overview'], ['2', 'closed', 'Types'], ['3', 'open', 'Values'], ['4', 'inside', 'Interior']]) {
  await page.keyboard.press(key);
  assert.equal(await page.getAttribute('#board', 'data-tier'), tier);
  await page.keyboard.press(key === '1' ? '2' : '1');
  await page.getByRole('button', { name: label, exact: true }).click();
  assert.equal(await page.getAttribute('#board', 'data-tier'), tier);
  const { count, min } = await smallest();
  assert.ok(count > 0 && min >= 14, `${tier}: ${count} texts, smallest ${min}px`);
  await page.screenshot({ path: join(shots, `${tier}.png`) });
}
// A transition changes the drawing, not the number of interactive targets.
const sockets = () => page.locator('#board [data-socket]').count();
const openCount = await sockets();
const portTextSize = () => page.locator('#board [data-outlet$="|out"] .type-tag text').first().getAttribute('font-size');
const worldFont = await portTextSize();
for (const scale of [0.51, 1.55, 3.55, 4.4, 8]) {
  await page.evaluate((scale) => { const { view, ctx } = window.__next; view.camera = { ...view.camera, scale }; ctx.draw(); }, scale);
  assert.equal(await sockets(), openCount);
  assert.ok((await smallest()).min >= 14);
  if (scale >= 1.55) assert.equal(await portTextSize(), worldFont, 'the port text scales with its plate');
}
assert.equal(await page.getAttribute('#board', 'data-tier'), 'inside');

// Zoom with the wheel keeps the point under the pointer.
await page.keyboard.press('2');
const box = await page.locator('#board').boundingBox();
const px = box.x + 400, py = box.y + 300;
const before = await page.evaluate(([x, y]) => { const c = window.__next.view.camera; return { x: x / c.scale + c.x, y: y / c.scale + c.y }; }, [400, 300]);
await page.mouse.move(px, py);
await page.mouse.wheel(0, -300);
const after = await page.evaluate(([x, y]) => { const c = window.__next.view.camera; return { x: x / c.scale + c.x, y: y / c.scale + c.y, scale: c.scale }; }, [400, 300]);
assert.ok(after.scale > 1 && Math.abs(before.x - after.x) < 0.5 && Math.abs(before.y - after.y) < 0.5, 'wheel zooms around the pointer');

// Focus hides higher contents, but leaves plain terraces to support lower ports.
for (const [job, title] of [['first_delivery', 'delivery'], ['compose', 'composition'], ['transitive', 'relay']]) {
  await openJob(page, job);
  assert.equal(await page.evaluate(() => window.__next.view.focus), 0);
  const max = await page.evaluate(() => window.__next.game.scene.decks.max);
  for (const deck of [...Array.from({ length: max + 1 }, (_, i) => i), null]) {
    if (deck !== 0) await page.click(`#decks [data-deck="${deck ?? -1}"]`);
    const failures = await page.evaluate((deck) => {
      const { game: { scene }, view } = window.__next;
      const board = document.querySelector('#board');
      const visible = (d) => deck === null || d <= deck;
      const failures = [];
      if (view.focus !== deck) failures.push('wrong focus');
      for (const v of scene.nodes) {
        if (!!board.querySelector(`[data-node="${v.id}"]`) !== visible(v.deck)) failures.push(`node ${v.id}`);
        if (v.deck > 0 && visible(v.deck)) {
          const tiles = [...board.querySelectorAll(`[data-floor-deck="${v.deck}"] rect[fill^="url(#tiles"]`)];
          if (!tiles.some((tile) => {
            const { x, y, width, height } = tile.getBBox();
            return v.x >= x && v.y >= y && v.x + v.w <= x + width && v.y + v.h <= y + height;
          })) failures.push(`floor under ${v.id}`);
        }
        for (const r of v.rows.filter((r) => r.outlet?.kind === 'port')) {
          if (!!board.querySelector(`[data-outlet="${v.id}|port:${r.outlet.port}"]`) !== visible(r.deck)) failures.push(`port ${v.id}|${r.key}`);
        }
        for (const t of v.terraces) {
          const slab = board.querySelector(`[data-floor-deck="${t.deck}"] > rect`);
          const box = slab?.getBBox();
          if (!box || box.x !== t.x || box.y !== t.y || box.y + box.height !== t.y + t.h || box.width < t.w) {
            failures.push(`terrace ${t.deck} must keep its input step`);
          } else if (slab.getAttribute('fill').startsWith('url(#tiles') !== visible(t.deck)) {
            failures.push(`terrace ${t.deck} has the wrong surface`);
          }
        }
      }
      for (const w of scene.wires) {
        if (!!board.querySelector(`[data-wire="${w.wire.id}"]`) !== visible(w.deck)) failures.push(`wire ${w.wire.id}`);
      }
      return failures;
    }, deck);
    assert.deepEqual(failures, [], `${title}, deck ${deck ?? 'all'}`);
    if (deck !== null) await page.screenshot({ path: join(shots, `${title}-deck${deck}.png`) });
  }
}

// Light and dark.
const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const light = await bg();
await page.click('#theme');
assert.notEqual(await bg(), light);
assert.equal(await page.getAttribute('html', 'data-theme'), 'dark');
await page.screenshot({ path: join(shots, 'dark.png') });
await page.click('#theme');
assert.equal(await page.getAttribute('html', 'data-theme'), 'light');

// Undo and redo from the toolbar.
await openJob(page, 'two');
assert.ok(await page.isDisabled('#undo'));
await view(page, 1);
const floor = await page.evaluate(() => {
  const { ctx, game, view } = window.__next;
  const root = game.scene.nodes[0];
  const r = ctx.svg.getBoundingClientRect();
  const p = { x: r.left + root.interior.x + 8 - view.camera.x, y: r.top + root.interior.y + 8 - view.camera.y };
  return { ...p, target: document.elementFromPoint(p.x, p.y)?.closest('[data-node]')?.getAttribute('data-node'), root: root.id, x0: view.camera.x, y0: view.camera.y };
});
assert.ok(!floor.target || floor.target === floor.root, 'drag starts on empty machine floor');
await page.screenshot({ path: join(shots, 'floor-before-pan.png') });
await drag(page, floor, { x: floor.x + 72, y: floor.y + 51 });
assert.deepEqual(await page.evaluate(() => window.__next.view.camera), { x: floor.x0 - 72, y: floor.y0 - 51, scale: 1 });
await page.screenshot({ path: join(shots, 'floor-after-pan.png') });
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
