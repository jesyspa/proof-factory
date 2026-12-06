import assert from 'node:assert/strict';
import { openNext } from './browser.mjs';

const { page, errors, close } = await openNext({ query: '?campaign=cub-fp-2026' });
try {
  const dialog = page.getByRole('dialog');
  const title = () => dialog.locator('h2').textContent();
  const choose = name => dialog.getByRole('button', { name, exact: true }).press('Enter');
  assert.equal(await title(), 'Welcome to Proving with Pipes');
  await choose('Campaign (recommended)');
  await dialog.getByRole('button', { name: 'Play level' }).waitFor();
  assert.equal(await dialog.getByRole('img', { name: /^The addOne machine/ }).count(), 1);
  await choose('Play level');
  assert.equal(await page.textContent('#level-title'), 'Wiring · Job 1: Delivery');
  assert.equal(await page.locator('#job-hint').isHidden(), true);

  await page.getByRole('button', { name: 'Menu' }).press('Enter');
  await choose('Levels');
  await dialog.locator('[data-job="0:1"]').press('Enter');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await page.textContent('#level-title'), 'Wiring · Job 2: Build');

  // A full storage warns once, quietly, and the warning can be dismissed.
  const warning = page.locator('#save-warning');
  assert.equal(await warning.isHidden(), true);
  await page.evaluate(() => { Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); }; });
  await page.getByRole('button', { name: 'Menu' }).press('Enter');
  await choose('Levels');
  await dialog.locator('[data-job="0:0"]').press('Enter');
  await dialog.waitFor({ state: 'hidden' });
  await warning.waitFor();
  await page.getByRole('button', { name: 'Dismiss' }).click();
  assert.equal(await warning.isHidden(), true);

  assert.deepEqual(errors, []);
} finally { await close(); }
console.log('page: ok');
