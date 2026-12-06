// Smoke-check a direct specimen-page load.
import assert from 'node:assert/strict';
import { openEditor } from './browser.mjs';

const { page, errors, close } = await openEditor({ path: '/editor/specimen.html' });
try {
  await page.locator('.specimen svg').first().waitFor();
  assert.deepEqual(errors, []);
} finally {
  await close();
}
console.log('specimen: ok');
