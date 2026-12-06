// The saved scheme takes precedence before the editor module starts.
import assert from 'node:assert/strict';
import { openNext } from './browser.mjs';

const { page, errors, close } = await openNext({
  colorScheme: 'dark',
  beforeGoto: page => page.route('**/dist/app/main.js', route => route.abort()),
});
try {
  const check = async expected => assert.deepEqual(await page.evaluate(() => [
    document.body.classList.contains('booting'), document.documentElement.dataset.theme,
    getComputedStyle(document.body).backgroundColor === 'rgb(27, 30, 33)',
  ]), [true, expected, expected === 'dark']);
  await check('dark');
  await page.evaluate(() => localStorage.setItem('proving-with-pipes-next:scheme', 'light'));
  await page.reload();
  await check('light');
  await page.evaluate(() => localStorage.removeItem('proving-with-pipes-next:scheme'));
  await page.emulateMedia({ colorScheme: 'light' });
  await page.reload();
  await check('light');
  await page.evaluate(() => localStorage.setItem('proving-with-pipes-next:scheme', 'dark'));
  await page.reload();
  await check('dark');
  assert.deepEqual(errors, []);
} finally { await close(); }
console.log('theme: ok');
