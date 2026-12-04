import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { openNext } from './browser.mjs';
import { at, drag, openJob, ready } from './helpers.mjs';

const shots = process.argv[2];
if (shots) mkdirSync(shots, { recursive: true });
const { page, errors, close } = await openNext();
const lower = page.getByRole('slider', { name: 'Lower deck' });
const upper = page.getByRole('slider', { name: 'Upper deck' });
const rail = page.getByRole('group', { name: 'Deck range' });
const board = page.locator('#board');
const check = async (lo, hi) => {
  assert.equal(await lower.getAttribute('aria-valuenow'), String(lo));
  assert.equal(await upper.getAttribute('aria-valuenow'), String(hi));
  assert.equal(await lower.getAttribute('aria-valuemax'), String(hi));
  assert.equal(await upper.getAttribute('aria-valuemin'), String(lo));
};
const fit = () => page.click('#fit');
const photo = async (name) => { if (shots) await page.screenshot({ path: join(shots, `${name}.png`) }); };
const picks = 'data-node data-socket data-outlet data-wire'.split(' ');
const snapshot = () => page.evaluate((picks) => {
  const { game, view, ctx } = window.__next;
  return {
    camera: view.camera, selection: view.selected, solved: game.solved, lean: game.lean(),
    machine: game.machine, presentation: game.presentation, history: game.history,
    picks: picks.map(a => [...ctx.svg.querySelectorAll(`[${a}]`)].map(el => el.getAttribute(a))),
  };
}, picks);

try {
  await page.setViewportSize({ width: 1366, height: 768 });
  await ready(page);
  await page.getByRole('button', { name: 'Start job' }).click();
  await check(0, 0);
  await photo('fresh-laptop-light-deck-0');
  await page.setViewportSize({ width: 430, height: 820 });
  await page.keyboard.press('t');
  await fit();
  await photo('fresh-narrow-dark-deck-0');
  await page.keyboard.press('t');
  await page.setViewportSize({ width: 1366, height: 768 });
  await openJob(page, 'witness');
  assert.ok(await page.evaluate(() => window.__next.loadReference()));
  await fit();
  await check(0, 0);
  const high = await page.evaluate(() => window.__next.game.scene.nodes.find(n => n.deck >= 2 && !n.isZone).id);
  const point = await at(page, high, 'node');
  await page.mouse.click(point.x, point.y);
  assert.equal(await page.evaluate(() => window.__next.view.selected?.id), high, 'dark machine is pickable');
  await page.keyboard.press('Escape');
  await fit();
  const before = await snapshot();
  await photo('laptop-light-deck-0');
  assert.ok(await board.locator('.deck-above').count());
  assert.ok(await board.locator('filter[id^="deck-face-"]').count(), 'mixed-height faces are not painted as one deck');

  const nudge = async (thumb, decks) => {
    const { x, y, width, height } = await thumb.boundingBox();
    const { height: track } = await rail.locator('.deck-track').boundingBox();
    const from = { x: x + width / 2, y: y + height / 2 };
    await drag(page, from, { x: from.x, y: from.y - decks * track / 3 });
  };
  await nudge(upper, 2);
  await check(0, 2);
  await nudge(lower, 1);
  await check(1, 2);
  assert.ok(await board.locator('.deck-above').count() && await board.locator('.deck-below').count());
  await photo('laptop-light-decks-1-2');
  assert.deepEqual(await snapshot(), before);
  await page.mouse.click(point.x, point.y);
  assert.equal(await page.evaluate(() => window.__next.view.selected?.id), high, 'the same point still picks the same machine');
  await page.keyboard.press('Escape');

  await lower.focus();
  await page.keyboard.press('End');
  await check(2, 2);
  await upper.focus();
  await page.keyboard.press('ArrowDown');
  await check(2, 2);
  await lower.focus();
  await page.keyboard.press('Home');
  await upper.focus();
  await page.keyboard.press('End');
  await check(0, 3);
  assert.equal(await board.locator('.deck-above, .deck-below, filter[id^="deck-face-"]').count(), 0);
  assert.deepEqual(await snapshot(), before);
  await photo('laptop-light-decks-0-3');

  await page.click('#menu-btn');
  await page.click('#theme');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
  await check(0, 3);
  await upper.press('ArrowDown');
  await lower.press('ArrowUp');
  await check(1, 2);
  await photo('laptop-dark-decks-1-2');

  await page.setViewportSize({ width: 430, height: 820 });
  await fit();
  const a = await board.boundingBox(), b = await rail.boundingBox();
  assert.ok(b.x >= a.x + a.width && b.x + b.width <= 430 && b.y >= a.y && b.y + b.height <= a.y + a.height, 'the narrow rail never covers a board target');
  await photo('narrow-dark-decks-1-2');
  await page.click('#menu-btn');
  await page.click('#theme');
  await page.keyboard.press('Escape');
  await upper.press('Home');
  await check(1, 1);
  await photo('narrow-light-deck-1');
  await openJob(page, 'identity');
  await check(0, 0);
  assert.deepEqual(errors, []);
  console.log(`deck range: ok${shots ? ` (${shots})` : ''}`);
} finally { await close(); }
