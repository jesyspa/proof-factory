import assert from 'node:assert/strict';
import { openNext } from './browser.mjs';
import { openJob } from './helpers.mjs';

const { page, errors, close } = await openNext();
try {
  await openJob(page, 'first_delivery');
  const hint = page.locator('#job-hint');
  const overlay = page.locator('.job-hint-overlay');
  const snapshot = () => page.evaluate(() => JSON.stringify(window.__next.game.machine));
  const before = await snapshot();
  await hint.click();
  assert.equal(await overlay.locator('path').count(), 1);
  assert.equal(await snapshot(), before, 'a preview does not edit');
  await page.keyboard.press('Escape');
  assert.equal(await overlay.count(), 0);
  await hint.click();
  assert.equal(await snapshot(), before, 'Escape cancelled the pending application');
  await hint.click();
  assert.equal(await hint.isDisabled(), true);
  assert.equal(await overlay.count(), 0);
  await page.getByRole('button', { name: 'Stay here' }).click();
  await page.keyboard.press('Control+z');
  assert.equal(await snapshot(), before);
  assert.deepEqual(errors, []);
} finally { await close(); }
console.log('hint: ok');
