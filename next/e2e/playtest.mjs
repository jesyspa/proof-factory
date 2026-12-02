import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPlaytestServer } from '../../playtest-server.mjs';
import { openNext } from './browser.mjs';
import { openJob, ready } from './helpers.mjs';

const dataDir = await mkdtemp(join(tmpdir(), 'proving-with-pipes-next-playtest-'));
const server = createPlaytestServer({ dataDir });
let close;
try {
  await once(server.listen(0, '127.0.0.1'), 'listening');
  const { page, errors, close: closeBrowser } = await openNext({ server });
  close = closeBrowser;
  const hint = page.locator('#job-hint');
  const button = (name) => page.getByRole('button', { name, exact: true });
  const playtestRequest = (req) => new URL(req.url()).pathname === '/__playtest';
  const posted = [];
  page.on('request', (req) => { if (playtestRequest(req)) posted.push(req.postDataJSON()); });
  const runtimeError = (message) => page.evaluate((message) => {
    window.dispatchEvent(new ErrorEvent('error', { message }));
  }, message);
  async function submit(type, act, match = () => true) {
    const response = page.waitForResponse((res) => playtestRequest(res.request())
      && res.request().postDataJSON().type === type && match(res.request().postDataJSON()));
    const [result] = await Promise.all([response, act()]);
    assert.ok(result.ok(), `Playtest response: ${result.status()}`);
    return result.request().postDataJSON();
  }
  async function records() {
    return (await readFile(join(dataDir, 'events.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  }

  await ready(page);
  await openJob(page, 'first_delivery');
  await hint.click();
  await hint.click();
  await button('Stay here').click();
  await runtimeError('switch off');
  assert.equal(await page.locator('#privacy-notice, #feedback-open').count(), 0);
  await button('Menu').click();
  await button('About').click();
  assert.equal(await button('Privacy').count(), 0);
  await page.evaluate(() => localStorage.clear());

  // Enable only the response for this browser, not the page or server switch.
  await page.route('**/next/app/', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace('</head>',
      '<meta name="proving-with-pipes-playtest" content="enabled"></head>');
    await route.fulfill({ response, body });
  });
  await page.reload();
  await ready(page);
  await page.setViewportSize({ width: 1300, height: 900 });
  await button('Privacy details').click();
  assert.ok(await page.locator('#privacy-dialog').isVisible());
  await page.locator('#privacy-dialog').getByRole('button', { name: 'Close' }).click();
  await openJob(page, 'assume');
  await hint.click();
  await hint.click();
  await runtimeError('notice not acknowledged');
  assert.deepEqual(posted, []);
  assert.deepEqual(await readdir(dataDir), []);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await ready(page);
  await button('Got it').click();
  assert.equal(await page.locator('#privacy-notice').count(), 0);
  await page.reload();
  await ready(page);
  assert.equal(await page.locator('#privacy-notice').count(), 0);
  await openJob(page, 'assume');
  await button('Menu').click();
  await button('About').click();
  await button('Privacy').click();
  assert.ok(await page.locator('#privacy-dialog').isVisible());
  await page.locator('#privacy-dialog').getByRole('button', { name: 'Close' }).click();
  await button('Back').click();
  await button('Resume level').click();

  await hint.click();
  const diagnostic = await submit('floor-error', () => hint.click());
  assert.equal(diagnostic.floor.machine.name, 'assume');
  assert.ok(diagnostic.errors.length);
  await page.locator('#fit').click();
  await page.locator('#zoom-in').click();
  await page.keyboard.press('Control+z');
  const left = await submit('level-attempt', () => openJob(page, 'first_delivery'));
  assert.equal(left.level.levelId, 'assume');
  assert.equal(left.outcome, 'left');
  assert.equal(left.edits, 2);
  assert.deepEqual(left.hintActions, { highlight: 1, apply: 1 });
  assert.equal(left.counters.hintPresses, 2);
  assert.equal(left.counters.undos, 1);
  assert.equal(left.counters.fitFloorPresses, 1);
  assert.ok(left.counters.zoomChanges > 0);
  assert.ok(left.remainingProblems['floor-unfinished'] > 0);
  assert.deepEqual(left.window, { width: 1300, height: 900 });
  assert.equal(left.floor, undefined);

  await hint.click();
  const solvedAttempt = submit('level-attempt', () => {}, (e) => e.outcome === 'solved');
  const solved = await submit('solved', () => hint.click());
  assert.equal(solved.level.levelId, 'first_delivery');
  assert.equal(solved.floor.machine.wires.filter((w) => !w.locked).length, 1);
  assert.equal(solved.edits, 1);
  assert.match(solved.lean, /first_delivery/);
  assert.deepEqual((await solvedAttempt).remainingProblems, {});
  await button('Stay here').click();
  await submit('runtime-error', () => runtimeError('playtest fixture'));

  const log = await records();
  assert.deepEqual(log.map(({ type }) => type).sort(), posted.map(({ type }) => type).sort());
  for (const { timestamp, ...record } of log) {
    assert.ok(Number.isFinite(Date.parse(timestamp)));
    assert.equal(record.editor, 'next');
    assert.equal(record.browserId, solved.browserId);
    assert.equal(record.campaign, 'main');
    assert.deepEqual(record, posted.find((sent) => sent.type === record.type
      && sent.level.levelId === record.level.levelId));
  }
  assert.equal(log.find(({ type }) => type === 'runtime-error').floor, null);
  assert.deepEqual(errors, []);
} finally {
  await close?.();
  if (server.listening) await new Promise((resolve) => server.close(resolve));
  await rm(dataDir, { recursive: true, force: true });
}
console.log('next playtest: ok');
