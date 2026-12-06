// The consent notice gates recording; one solved board and its feedback reach disk.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPlaytestServer } from '../../playtest-server.mjs';
import { openNext } from './browser.mjs';
import { drag, openJob } from './helpers.mjs';

const dataDir = await mkdtemp(join(tmpdir(), 'proving-with-pipes-next-playtest-'));
const server = createPlaytestServer({ dataDir });
let close;
try {
  await once(server.listen(0, '127.0.0.1'), 'listening');
  const { page, errors, close: closeBrowser } = await openNext({ server, viewport: { width: 900, height: 650 } });
  close = closeBrowser;
  const posted = [];
  const isPost = req => new URL(req.url()).pathname === '/__playtest';
  page.on('request', req => { if (isPost(req)) posted.push(req.postDataJSON()); });
  const button = name => page.getByRole('button', { name, exact: true });
  async function submit(type, act) {
    const response = page.waitForResponse(res => isPost(res.request()) && res.request().postDataJSON().type === type);
    const [result] = await Promise.all([response, act()]);
    assert.ok(result.ok(), `Playtest response: ${result.status()}`);
    return result.request().postDataJSON();
  }
  await openJob(page, 'first_delivery');
  await page.evaluate(() => window.dispatchEvent(new ErrorEvent('error', { message: 'before consent' })));
  assert.deepEqual(posted, []);
  assert.deepEqual(await readdir(dataDir), []);
  assert.equal(await page.locator('#feedback-open').count(), 0);
  await button('Got it').press('Enter');

  const hint = page.locator('#job-hint');
  await hint.press('Enter');
  const solved = await submit('solved', () => hint.press('Enter'));
  assert.equal(solved.level.levelId, 'first_delivery');
  assert.equal(solved.floor.machine.wires.filter(w => !w.locked).length, 1);
  await button('Stay here').press('Enter');
  await page.evaluate(() => { navigator.mediaDevices.getDisplayMedia = async () => { throw new Error('Declined'); }; });
  await page.locator('#feedback-open').press('Enter');
  const canvas = page.locator('#feedback-canvas');
  await canvas.waitFor();
  assert.equal(await page.textContent('#feedback-capture-status'), 'Board screenshot');
  const { x, y, width, height } = await canvas.boundingBox();
  const point = f => ({ x: x + width * f, y: y + height * f });
  await drag(page, point(.25), point(.5));
  await page.getByRole('textbox', { name: 'Box 1 comment' }).fill('This wire');
  const feedback = await submit('feedback', () => page.locator('#feedback-send').press('Enter'));
  assert.deepEqual(feedback.floor, solved.floor);
  assert.deepEqual(feedback.annotations.map(({ comment }) => comment), ['This wire']);
  assert.deepEqual(errors, []);
  await close();
  close = undefined;

  const records = (await readFile(join(dataDir, 'events.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  assert.deepEqual(records.map(r => r.type).sort(), ['feedback', 'level-attempt', 'solved']);
  const attempt = records.find(r => r.type === 'level-attempt');
  assert.equal(attempt.outcome, 'solved');
  assert.deepEqual(attempt.hintActions, { highlight: 1, apply: 1 });
  const saved = records.find(r => r.type === 'feedback');
  assert.equal(saved.editor, 'next');
  assert.equal(saved.browserId, solved.browserId);
  assert.deepEqual(saved.annotations, feedback.annotations);
  assert.equal((await readFile(join(dataDir, saved.screenshotFile))).toString('base64'), feedback.screenshot.split(',')[1]);
} finally {
  await close?.();
  if (server.listening) await new Promise(resolve => server.close(resolve));
  await rm(dataDir, { recursive: true, force: true });
}
console.log('next playtest: ok');
