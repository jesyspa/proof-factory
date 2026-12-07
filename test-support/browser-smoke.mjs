import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAuthorServer, listenOnLoopback } from '../author-server.mjs';
import { createPlaytestServer } from '../playtest-server.mjs';
import { launchChromium } from './chromium.mjs';

// Port hit regions sit inside SVG groups; use their screen coordinates so the
// board receives real pointer events, including capture and hit testing.
async function center(locator) {
  const box = await locator.boundingBox();
  assert.ok(box?.width && box.height, `Port not visible: ${locator}`);
  return [box.x + box.width / 2, box.y + box.height / 2];
}

async function play(page, origin) {
  // Headless Chromium has no share picker. Exercise the board capture fallback.
  await page.addInitScript(() => { navigator.mediaDevices.getDisplayMedia = undefined; });
  await page.goto(`${origin}/editor/?campaign=cub-fp-2026`, { waitUntil: 'domcontentloaded' });
  const button = name => page.getByRole('button', { name, exact: true });
  assert.equal(await page.getByRole('dialog').getByRole('heading').textContent(), 'The student campaign has ended');
  await button('Play the main campaign').press('Enter');
  assert.equal(page.url(), `${origin}/editor/`);
  await button('Play').press('Enter');
  await button('Start job').press('Enter');
  // The opening scene plays over the first job; Esc skips to it, and the Jobs list replays it.
  const scene = page.locator('#scene[open]');
  await scene.waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await scene.count(), 0);
  assert.equal(await page.locator('#feedback-open').count(), 0);
  await button('Got it').press('Enter');

  await button('Menu').press('Enter');
  await button('Jobs').press('Enter');
  await button('▸ Opening').press('Enter');
  await scene.waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await scene.count(), 0);
  await button('Back').press('Enter');
  await button('Resume job').press('Enter');

  const upper = page.getByRole('slider', { name: 'Highest visible layer' });
  assert.equal(await upper.getAttribute('aria-valuenow'), '0');
  await upper.press('ArrowUp');
  assert.equal(await upper.getAttribute('aria-valuenow'), '1');
  assert.equal(await page.locator('.layer-readout').textContent(), '0–1');
  await upper.press('Home');

  const board = page.locator('#board');
  const proof = await center(board.getByRole('button', { name: 'Outlet, parameter hp' }).locator('circle'));
  const goal = await center(board.locator('[data-socket$="|result"] circle'));
  await page.mouse.move(...proof);
  await page.mouse.down();
  await page.mouse.move(...goal);
  await page.mouse.up();
  assert.equal(await page.locator('html').getAttribute('data-solved'), 'true');
  await button('Stay here').press('Enter');

  assert.equal(await page.locator('aside pre:visible').count(), 0);
  await button('Lean').press('Enter');
  assert.match(await page.locator('#lean-text:visible').textContent(), /theorem first_delivery/);
  assert.equal(await button('Copy').isEnabled(), true);

  await button('Send feedback').press('Enter');
  await page.getByRole('textbox', { name: 'Overall feedback' }).fill('Browser smoke feedback');
  const [response] = await Promise.all([
    page.waitForResponse(res => new URL(res.url()).pathname === '/__playtest' &&
      res.request().method() === 'POST' && res.request().postDataJSON().type === 'feedback'),
    button('Send').press('Enter'),
  ]);
  assert.ok(response.ok(), `Feedback response: ${response.status()}`);

  await page.evaluate(() => window.__next.open(0, 3));
  await button('Lean').press('Enter');
  assert.match(await page.locator('#lean-note:visible').textContent(), /modus ponens/);
}

// The job screen loads both campaigns, checks the first job and opens its board.
async function author(page, origin) {
  await page.goto(`${origin}/author/`, { waitUntil: 'domcontentloaded' });
  await page.getByText('solution completes the job').waitFor();
  assert.equal(await page.getByRole('textbox', { name: 'title' }).inputValue(), 'Deliver a proof');
  // The starting board is the game's page in a frame.
  await page.getByRole('button', { name: 'Edit starting board' }).click();
  await page.frameLocator('iframe').getByText('Start as an empty board').waitFor();
  // The page and the framed board follow the system's colours.
  for (const root of [page.locator('html'), page.frameLocator('iframe').locator('html')]) {
    assert.equal(await root.getAttribute('data-theme'), 'light');
  }
}

const dataDir = await mkdtemp(join(tmpdir(), 'proving-with-pipes-browser-'));
const server = createPlaytestServer({ dataDir });
// An empty comment log, never the machine's own.
const authorServer = createAuthorServer({ commentsDir: join(dataDir, 'authoring') });
try {
  await once(server.listen(0, '127.0.0.1'), 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const session = await launchChromium();
  try {
    const errors = [];
    const page = await session.browser.newPage({ viewport: { width: 900, height: 650 }, colorScheme: 'dark' });
    page.on('pageerror', error => errors.push(error.message));
    // A second page beside the game keeps the run within the Chromium budget.
    const authorPage = await session.browser.newPage();
    authorPage.on('pageerror', error => errors.push(error.message));
    await Promise.all([play(page, origin), author(authorPage, await listenOnLoopback(authorServer, 0))]);
    assert.deepEqual(errors, []);
  } finally {
    await session.close();
  }
  const records = (await readFile(join(dataDir, 'events.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  const feedback = records.find(record => record.type === 'feedback');
  assert.equal(feedback?.editor, 'next');
  assert.equal(feedback.level.levelId, 'first_delivery');
  assert.equal(feedback.text, 'Browser smoke feedback');
  assert.ok((await readFile(join(dataDir, feedback.screenshotFile))).length > 0);
} finally {
  if (authorServer.listening) await new Promise(resolve => authorServer.close(resolve));
  if (server.listening) await new Promise(resolve => server.close(resolve));
  await rm(dataDir, { recursive: true, force: true });
}
console.log('browser smoke: editor passed');
