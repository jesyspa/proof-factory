// Exercise a wrong delivery, Undo and Redo on three definition jobs.
// Run with: node editor/e2e/behavior.mjs [screenshot-dir]
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { readChapter } from '../../campaign/read.mjs';
import { Chapter } from '../level.mjs';
import { rootOf } from '../model.mjs';
import { openEditor } from './browser.mjs';

const [out] = process.argv.slice(2);
if (out) mkdirSync(out, { recursive: true });
const { page, errors, close } = await openEditor();
const url = page.url();
const shot = (name) => out && page.screenshot({ path: join(out, `${name}.png`) });
const feedback = page.locator('#behavior-feedback');
async function open(key, floor) {
  await page.evaluate(({ key, floor }) => localStorage.setItem('proof-factory-campaign',
    JSON.stringify({ current: key, solved: {}, floors: floor ? { [key]: floor } : {} })), { key, floor });
  await page.goto(url);
  await page.locator('#level-target').waitFor({ state: 'visible' });
  assert.equal(await page.evaluate(() => window.proofFactory.level.id), key.split('/')[1]);
}

try {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: 'dark' });
  for (const [file, id, wrong, input, actual, expected] of [
    ['naturals.json', 'add', 'm', 'add 0 3', '0', '3'],
    ['lists.json', 'append', 'xs', 'append Nat [] [1, 3]', '[]', '[1, 3]'],
    ['lists.json', 'map', 'List.nil', 'map Nat Nat (fun x => x + x) [2, 0, 1]', '[]', '[4, 0, 2]'],
  ]) {
    const chapter = readChapter(file);
    const key = `${chapter.id}/${id}`;
    await open(key);
    assert.equal(await page.locator('#level-target li').count(), 3);
    assert.equal(await feedback.textContent(), '');
    await shot(`${id}-start`);

    const i = chapter.levels.findIndex((job) => job.id === id);
    chapter.levels[i].solution = wrong;
    const floor = new Chapter(chapter).floor(i, { solution: true, locked: true });
    const delivery = floor.wires.find((w) => w.to.node === rootOf(floor).id && w.to.port === 'result');
    floor.wires = floor.wires.filter((w) => w !== delivery);
    await open(key, floor);
    assert.equal(await feedback.textContent(), '');
    const port = ({ node, port }) => `${node}|${port}`;
    await page.locator(`[data-out="${port(delivery.from)}"]`).first().click();
    await page.locator(`[data-in="${port(delivery.to)}"]`).first().click();
    assert.equal(await feedback.locator('p').textContent(), 'Your machine type-checks, but computes something else.');
    assert.deepEqual(await feedback.locator('dd').allTextContents(), [input, actual, expected]);
    assert.ok(await page.locator('#dialog').isHidden());
    await shot(`${id}-wrong`);
    await page.click('#undo');
    assert.equal(await feedback.textContent(), '');
    await page.click('#redo');
    assert.deepEqual(await feedback.locator('dd').allTextContents(), [input, actual, expected]);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'light' });
  await feedback.scrollIntoViewIfNeeded();
  assert.equal(await page.evaluate(() => document.body.scrollWidth), 390);
  await shot('map-wrong-narrow');
  assert.deepEqual(errors, []);
} finally {
  await close();
}
