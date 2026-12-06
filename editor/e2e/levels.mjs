// Resume a staged job and check that its controls, wiring guidance, and Hint agree.
import assert from 'node:assert/strict';
import { click, openEditor } from './browser.mjs';

const { page, errors, close } = await openEditor({
  jobs: ['modus_ponens'],
  initScript: () => localStorage.setItem('proving-with-pipes-campaign', JSON.stringify({ solved: {}, current: 'Implication/modus_ponens' })),
});
try {
  await page.getByRole('heading', { name: /Prove q from p$/ }).waitFor();
  const width = await page.locator('.tools').evaluate((bar) => bar.scrollWidth - bar.clientWidth);
  assert.equal(width, 0, 'Toolbar must fit at laptop width');
  assert.match(await page.locator('#problems').textContent(), /Build.*wire input 1 \(p\)/s);
  const hint = page.locator('#job-hint');
  await click(hint);
  await click(hint);
  assert.ok(await page.locator('.wire-fit [data-in$="|arg:0"]').count(), 'Hint must show the open Build input');
  await click(hint);
  assert.equal(await page.locator('#dialog-title').textContent(), 'Solved: Prove q from p');
  assert.deepEqual(errors, []);
} finally {
  await close();
}
console.log('levels: ok');
