// Screenshots the specimen page in dark mode in every theme, and fails on a
// page error. Run it with `node editor/e2e/specimen.mjs <output-dir>`.
import { join } from 'node:path';
import { themes } from '../themes/index.mjs';
import { openEditor } from './browser.mjs';

const out = process.argv[2];
const { page, errors, close } = await openEditor();
try {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'dark' });
  for (const t of themes) {
    await page.goto(new URL(`specimen.html?theme=${t.id}`, page.url()).href);
    await page.waitForSelector('.specimen svg');
    if (out) await page.screenshot({ path: join(out, `specimen-${t.id}.png`), fullPage: true });
  }
  if (errors.length) throw new Error(errors.join('\n'));
} finally {
  await close();
}
