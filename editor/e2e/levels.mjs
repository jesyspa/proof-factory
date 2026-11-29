// Screenshots every campaign level with its reference solution on the floor,
// in dark mode at 1440×900, as a player opening it sees it, fitted to the
// board, and at 100%. Fails on a page error.
// Run it with `node editor/e2e/levels.mjs <output-dir> [theme] [level-id...]`.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { openEditor } from './browser.mjs';

const [out, theme = 'workshop', ...only] = process.argv.slice(2);
if (!out) throw new Error('usage: node editor/e2e/levels.mjs <output-dir> [theme] [level-id...]');
mkdirSync(out, { recursive: true });
const { page, errors, close } = await openEditor();
try {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'dark' });
  const levels = await page.evaluate(async () => {
    const { Chapter } = await import('./level.mjs');
    const get = async (file) => (await fetch(`../campaign/${file}`)).json();
    const index = await get('campaign.json');
    const chapters = (await Promise.all(index.chapters.map(get))).map((c) => new Chapter(c));
    return chapters.flatMap((ch, c) => ch.chapter.levels.map((l, i) =>
      ({ c, i, key: `${ch.chapter.id}/${l.id}`, id: l.id, floor: ch.workspace(i, { solution: true }).floors.at(-1) })));
  });
  for (const { c, i, key, id, floor } of levels) {
    if (only.length && !only.includes(id)) continue;
    await page.evaluate(({ key, floor, theme }) => {
      localStorage.setItem('proving-with-pipes-campaign', JSON.stringify({ solved: { [key]: true }, floors: { [key]: floor }, current: key }));
      localStorage.setItem('proving-with-pipes-theme', theme);
    }, { key, floor, theme });
    await page.reload();
    await page.waitForSelector('#dialog:not([hidden]) [data-choice]');
    await page.click('#dialog [data-choice="0"]');
    await page.waitForTimeout(200);
    const name = `${String(c).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}-${id}`;
    await page.screenshot({ path: join(out, `${name}.png`) });
    await page.click('#fit-floor');
    await page.waitForTimeout(200);
    await page.screenshot({ path: join(out, `${name}-fit.png`) });
    for (const scale of [0.8, 1, 1.5]) {
      await page.evaluate((scale) => { window.provingWithPipes.view.scale = scale; dispatchEvent(new Event('resize')); }, scale);
      await page.waitForTimeout(200);
      await page.screenshot({ path: join(out, `${name}-${Math.round(scale * 100)}.png`) });
    }
  }
  if (errors.length) throw new Error(errors.join('\n'));
} finally {
  await close();
}
