// The colour scheme applies before the campaign loads: with campaign.json
// held back, the Loading… screen already shows the saved or preferred scheme.
import assert from 'node:assert/strict';
import { openNext } from './browser.mjs';

const cases = [
  { colorScheme: 'dark', saved: null, expected: 'dark' },
  { colorScheme: 'light', saved: null, expected: 'light' },
  { colorScheme: 'light', saved: 'dark', expected: 'dark' },
  { colorScheme: 'dark', saved: 'light', expected: 'light' },
];

for (const { colorScheme, saved, expected } of cases) {
  const { page, errors, close } = await openNext({
    colorScheme,
    initScript: saved ? `localStorage.setItem('proving-with-pipes-next:scheme', ${JSON.stringify(saved)})` : undefined,
    beforeGoto: (p) => p.route('**/campaign.json', () => {}),
  });
  try {
    await page.waitForSelector('body.booting');
    const theme = await page.evaluate(() => document.documentElement.dataset.theme);
    const background = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    assert.equal(theme, expected, `${colorScheme} preference, saved ${saved}`);
    assert.equal(background === 'rgb(27, 30, 33)', expected === 'dark', `background ${background}`);
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
}
console.log(`theme: ${cases.length} cases ok`);
