import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAuthorServer, listenOnLoopback } from '../author-server.mjs';
import { importFeedback } from '../campaign/import-feedback.mjs';
import { readChapter } from '../campaign/read.mjs';
import { openJob } from '../editor/e2e/helpers.mjs';
import { Shift } from '../editor/level.ts';
import { createPlaytestServer } from '../playtest-server.mjs';
import { launchChromium } from './chromium.mjs';

// Port hit regions sit inside SVG groups; use their screen coordinates so the
// board receives real pointer events, including capture and hit testing.
async function center(locator) {
  const box = await locator.boundingBox();
  assert.ok(box?.width && box.height, `Port not visible: ${locator}`);
  return [box.x + box.width / 2, box.y + box.height / 2];
}

// Set SMOKE_SHOTS to a directory to keep screenshots of the level screen.
async function shot(page, name) {
  if (!process.env.SMOKE_SHOTS) return;
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(process.env.SMOKE_SHOTS, `${name}-${page.viewportSize().width}.png`) });
}

// SMOKE_VIEWPORT=WxH runs the game page in another window size.
function smokeViewport() {
  const [width, height] = (process.env.SMOKE_VIEWPORT ?? '900x650').split('x').map(Number);
  return { width, height };
}

async function play(page, origin) {
  // Headless Chromium has no share picker. Exercise the page image fallback.
  await page.addInitScript(() => { navigator.mediaDevices.getDisplayMedia = undefined; });
  await page.goto(`${origin}/editor/?campaign=cub-fp-2026`, { waitUntil: 'domcontentloaded' });
  const button = name => page.getByRole('button', { name, exact: true });
  assert.equal(await page.getByRole('dialog').getByRole('heading').textContent(), 'The student campaign has ended');
  await button('Play the main campaign').press('Enter');
  assert.equal(page.url(), `${origin}/editor/`);
  await button('Campaign (suggested)').press('Enter');
  await button('Start').press('Enter');
  // The opening scene plays over the first job; Esc skips to it, and the Jobs list replays it.
  const scene = page.locator('#scene[open]');
  await scene.waitFor();
  assert.equal(await page.locator('#feedback-open').count(), 1);
  // The notice and then feedback are reachable over the scene, and pressing them leaves the beat alone.
  const caption = await scene.locator('.scene-caption').textContent();
  await button('Got it').click();
  await button('Send feedback').click();
  await page.getByRole('img', { name: 'Screenshot preview' }).waitFor();
  await button('Cancel').click();
  assert.equal(await scene.locator('.scene-caption').textContent(), caption);
  await page.keyboard.press('Escape');
  assert.equal(await scene.count(), 0);

  await button('Menu').press('Enter');
  await button('Campaign overview').press('Enter');
  await button('▸ Opening').press('Enter');
  await scene.waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await scene.count(), 0);
  // A replayed scene leads into its job.
  await page.locator('#dialog[open]').waitFor({ state: 'detached' });

  // A job that one wire solves.
  await openJob(page, 'same');
  // The title and target stand in the centre when the level opens.
  const intro = page.locator('#level-intro.shown');
  await intro.waitFor();
  assert.ok(await intro.locator('h2').textContent());
  const vw = page.viewportSize();
  const mid = async loc => { const b = await loc.boundingBox(); return Math.abs(b.x + b.width / 2 - vw.width / 2) < 2 && Math.abs(b.y + b.height / 2 - vw.height / 2) < 2; };
  assert.ok(await mid(intro.locator('> div')), 'The level intro is not centred');
  await shot(page, 'level');
  const board = page.locator('#board');
  // Dragging empty board pans it, with the intro up.
  const camera = () => page.evaluate(() => JSON.stringify(window.__next.view.camera));
  const camBefore = await camera();
  await page.mouse.move(vw.width / 2, vw.height - 120);
  await page.mouse.down();
  await page.mouse.move(vw.width / 2 + 40, vw.height - 100, { steps: 4 });
  await page.mouse.up();
  assert.notEqual(await camera(), camBefore, 'Dragging did not pan the board');
  // Dragging the campaign map scrolls it.
  await button('Menu').press('Enter');
  await button('Campaign overview').press('Enter');
  const mapScroll = page.locator('#map-scroll');
  await mapScroll.waitFor();
  const grabbed = await mapScroll.evaluate(el => { el.scrollLeft = 0; return el.scrollWidth > el.clientWidth; });
  if (grabbed) {
    const box = await mapScroll.boundingBox();
    await page.mouse.move(box.x + 200, box.y + box.height - 30);
    await page.mouse.down();
    await page.mouse.move(box.x + 100, box.y + box.height - 30, { steps: 4 });
    await page.mouse.up();
    assert.ok(await mapScroll.evaluate(el => el.scrollLeft) > 0, 'Dragging did not pan the campaign map');
  }
  await button('Back to the level').press('Enter');
  const proof = await center(board.getByRole('button', { name: 'Outlet, parameter x' }).locator('circle'));
  const goal = await center(board.locator('[data-socket$="|result"] circle'));
  await page.mouse.move(...proof);
  await page.mouse.down();
  await page.mouse.move(...goal);
  await page.mouse.up();
  assert.equal(await page.locator('html').getAttribute('data-solved'), 'true');
  const card = page.locator('#dialog.aside[open]');
  assert.ok(await mid(card), 'The solved card is not centred');
  assert.notEqual(await page.evaluate(() => getComputedStyle(document.querySelector('#dialog'), '::backdrop').backgroundColor), 'rgba(0, 0, 0, 0)');
  await shot(page, 'solved');
  // A click outside the card is 'Stay here'.
  await page.mouse.click(4, vw.height / 2);
  assert.equal(await card.count(), 0);

  assert.equal(await page.locator('.side pre:visible').count(), 0);
  await button('Lean').press('Enter');
  assert.match(await page.locator('#lean-text:visible').textContent(), /def same/);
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
  // The panel redraws after it opens, so wait for this job's note.
  await page.locator('#lean-note:visible', { hasText: 'Lean writes' }).waitFor();

  // The first shifts hide layers; a later job has the range.
  await openJob(page, 'symmetric');
  const upper = page.getByRole('slider', { name: 'Highest visible layer' });
  await upper.press('Home');
  assert.equal(await upper.getAttribute('aria-valuenow'), '0');
  await upper.press('ArrowUp');
  assert.equal(await upper.getAttribute('aria-valuenow'), '1');
  assert.equal(await page.locator('.layer-readout').textContent(), '0–1');

  // A quick drag leaves the block list in its first move.
  const parts = board.locator('[data-node]'), before = await parts.count();
  await page.mouse.move(...await center(page.locator('button[data-palette]').first()));
  await page.mouse.down();
  await page.mouse.move(...await center(board.locator('.part.zone.arm').first()));
  await page.mouse.up();
  assert.ok(await parts.count() > before, 'The dragged block was not placed');

  // The Menu leads back to the main menu, and the sandbox opens an empty board with every block.
  await button('Menu').press('Enter');
  await button('Main menu').press('Enter');
  assert.equal(await page.getByRole('dialog').getByRole('heading').textContent(), 'Proving with Pipes');
  await button('Sandbox').press('Enter');
  await page.waitForURL(`${origin}/editor/?sandbox`);
  await page.locator('button[data-palette]').first().waitFor();
  assert.ok(await page.locator('button[data-palette]').count() > 30, 'The sandbox palette is not full');
  assert.equal(await page.locator('#job-title').textContent(), 'Sandbox');
  await button('Menu').press('Enter');
  await button('Main menu').press('Enter');
  await page.waitForURL(`${origin}/editor/?menu`);
  assert.equal(await page.getByRole('dialog').getByRole('heading').textContent(), 'Proving with Pipes');
}

// Review shows a made-up playtest record's screenshot and board under the page's policy.
async function review(page) {
  await page.getByRole('button', { name: /^Review/ }).click();
  await page.getByRole('button', { name: 'implication.json · first_delivery' }).click();
  for (const name of ['playtest screenshot', 'playtest board']) {
    await page.getByRole('img', { name }).evaluate(image => image.decode());
  }
}

// The job screen loads both campaigns, checks the first job and opens its board.
async function author(page, origin) {
  await page.goto(`${origin}/author/`, { waitUntil: 'domcontentloaded' });
  await page.getByText('solution completes the level').waitFor();
  assert.equal(await page.getByRole('textbox', { name: 'title' }).inputValue(), 'Add one');
  // The starting board is the game's page in a frame.
  await page.getByRole('button', { name: 'Edit starting board' }).click();
  await page.frameLocator('iframe').getByText(/^Start as /).waitFor();
  // The page and the framed board follow the system's colours.
  for (const root of [page.locator('html'), page.frameLocator('iframe').locator('html')]) {
    assert.equal(await root.getAttribute('data-theme'), 'light');
  }
  await review(page);
}

const dataDir = await mkdtemp(join(tmpdir(), 'proving-with-pipes-browser-'));
const server = createPlaytestServer({ dataDir });
// A scratch comment log, never the machine's own, holding one made-up record.
const shift = new Shift(readChapter('implication.json'));
await writeFile(join(dataDir, 'made-up.png'), Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
await writeFile(join(dataDir, 'made-up.jsonl'), JSON.stringify({ type: 'feedback', timestamp: new Date().toISOString(),
  level: { chapterId: 'Implication', levelId: 'first_delivery' }, text: 'Made up.', screenshotFile: 'made-up.png',
  floor: { machine: shift.machine(0), presentation: {} } }));
importFeedback(join(dataDir, 'made-up.jsonl'), { dir: join(dataDir, 'authoring') });
const authorServer = createAuthorServer({ commentsDir: join(dataDir, 'authoring'), playtestDir: join(dataDir, 'local-playtest') });
try {
  await once(server.listen(0, '127.0.0.1'), 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const session = await launchChromium();
  try {
    const errors = [];
    const page = await session.browser.newPage({ viewport: smokeViewport() });
    page.on('pageerror', error => errors.push(error.message));
    const authorPage = await session.browser.newPage();
    authorPage.on('pageerror', error => errors.push(error.message));
    // Failed loads, a missing icon included, are only reported to the console.
    authorPage.on('console', message => { if (message.type() === 'error') errors.push(`${message.text()} ${message.location().url}`); });
    await Promise.all([play(page, origin), author(authorPage, await listenOnLoopback(authorServer, 0))]);
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error(error); // The budget check on close would otherwise replace it.
    throw error;
  } finally {
    await session.close();
  }
  const records = (await readFile(join(dataDir, 'events.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  const feedback = records.find(record => record.type === 'feedback');
  assert.equal(feedback?.editor, 'next');
  assert.equal(feedback.level.levelId, 'same');
  assert.equal(feedback.text, 'Browser smoke feedback');
  assert.ok((await readFile(join(dataDir, feedback.screenshotFile))).length > 0);
} finally {
  if (authorServer.listening) await new Promise(resolve => authorServer.close(resolve));
  if (server.listening) await new Promise(resolve => server.close(resolve));
  await rm(dataDir, { recursive: true, force: true });
}
console.log('browser smoke: editor passed');
