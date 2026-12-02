import assert from 'node:assert/strict';
import { openNext } from './browser.mjs';
import { ready } from './helpers.mjs';

const { page, errors, close } = await openNext({ query: '?campaign=cub-fp-2026' });
try {
  const dialog = page.getByRole('dialog');
  const title = () => dialog.locator('h2').textContent();
  const choose = (name) => dialog.getByRole('button', { name, exact: true }).click();
  const menu = () => page.getByRole('button', { name: 'Menu' }).click();
  await ready(page);
  assert.equal(await title(), 'Welcome to Proving with Pipes');
  await choose('Campaign (recommended)');
  assert.equal(await dialog.getByRole('img', { name: /^The addOne machine/ }).count(), 1);
  await page.keyboard.press('Escape');
  assert.equal(await title(), 'Welcome to Proving with Pipes');
  await page.reload();
  await ready(page);
  assert.equal(await title(), 'Welcome to Proving with Pipes', 'previewing a fresh board does not start the campaign');
  await choose('Campaign (recommended)');
  await choose('Play level');
  assert.equal(await page.textContent('#level-title'), 'Wiring · Job 1: Delivery');
  await page.reload();
  await ready(page);
  assert.equal(await dialog.count(), 0, 'a started campaign resumes without the welcome');

  await page.setViewportSize({ width: 650, height: 650 });
  const help = page.getByRole('button', { name: 'Help' });
  await help.click();
  assert.equal(await title(), 'Help · Wiring');
  assert.equal(await dialog.getByRole('img').count(), 1);
  await page.keyboard.press('Escape');
  assert.equal(await help.evaluate(el => el === document.activeElement), true);

  const solve = () => page.evaluate(() => {
    const { game, ctx } = window.__next;
    game.load(game.shift.machine(game.i, { solution: true }));
    game.save();
    ctx.refresh();
  });
  await solve();
  assert.equal(await title(), 'Solved: Delivery');
  assert.match(await page.textContent('#level-title'), / ✓$/);
  await choose('Stay here');
  assert.equal(await page.isVisible('#next-level'), true);
  await menu();
  await choose('Restart level…');
  await choose('Cancel');
  await choose('Resume level');
  assert.equal(await page.evaluate(() => window.__next.game.solved), true);
  await menu();
  await choose('Restart level…');
  await choose('Restart');
  assert.equal(await page.evaluate(() => window.__next.game.solved), false);
  assert.equal(await page.isDisabled('#undo'), true);
  assert.equal(await page.isVisible('#next-level'), false);

  await menu();
  await choose('Levels');
  assert.equal(await dialog.locator('[aria-current]').textContent(), '✓ Delivery');
  assert.equal(await dialog.locator('.next').textContent(), 'Build');
  assert.equal(await dialog.locator('[data-job="0:2"]').textContent(), 'Chain ★');
  const last = await page.evaluate(() => window.__next.game.shift.length - 1);
  await dialog.locator(`[data-job="0:${last}"]`).click();
  await solve();
  assert.match(await dialog.locator('#dialog-text').textContent(), /Last job of Wiring: \d+ jobs are still unsolved\./);
  await choose('Next level');
  assert.deepEqual(await page.evaluate(() => [window.__next.game.c, window.__next.game.i]), [1, 0]);

  // Leave one earlier job unsolved to complete a shift out of order.
  await page.evaluate(() => {
    const { game, open, loadReference } = window.__next;
    for (let i = 2; i < game.shifts[0].length; i++) {
      open(0, i);
      loadReference();
      game.save();
    }
    open(0, 1);
  });
  await solve();
  assert.match(await dialog.locator('#dialog-text').textContent(), /Shift complete: Wiring\./);
  await choose('Stay here');
  await page.click('#next-level');
  assert.deepEqual(await page.evaluate(() => [window.__next.game.c, window.__next.game.i]), [0, 2]);
  await page.evaluate(() => {
    const { game, open, loadReference } = window.__next;
    const c = game.shifts.length - 1;
    open(c, game.shifts[c].length - 1);
    loadReference();
  });
  assert.equal(await page.isVisible('#next-level'), false);
  assert.deepEqual(errors, []);
  console.log('page: ok');
} finally {
  await close();
}
