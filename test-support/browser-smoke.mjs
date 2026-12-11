import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAuthorServer, listenOnLoopback } from '../author-server.mjs';
import { importFeedback } from '../campaign/import-feedback.mjs';
import { readChapter, readManifest } from '../campaign/read.mjs';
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
  await page.goto(`${origin}/editor/`, { waitUntil: 'domcontentloaded' });
  const button = name => page.getByRole('button', { name, exact: true });
  await page.getByRole('dialog').getByRole('heading').waitFor();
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

  await button('Help').click();
  const controlRows = page.locator('.controls tr:has(th[scope="row"]):visible');
  const initialRows = await controlRows.count();
  assert.ok(initialRows > 0);
  // The campaign's opening level marks no control as new: there every control is.
  assert.equal(await page.locator('.control-new:visible').count(), 0);
  await button('Show all').click();
  assert.ok(await controlRows.count() > initialRows);
  const list = await page.locator('.controls-scroll').evaluate(el => {
    el.scrollTop = el.scrollHeight;
    return { top: el.scrollTop, max: el.scrollHeight - el.clientHeight, bottom: el.getBoundingClientRect().bottom };
  });
  assert.ok(Math.abs(list.top - list.max) <= 1);
  const closeBox = await button('Close').boundingBox();
  assert.ok(closeBox && closeBox.y >= list.bottom && closeBox.y + closeBox.height <= page.viewportSize().height);
  await button('Show all').click();
  assert.equal(await controlRows.count(), initialRows);
  await button('Close').click();

  await button('Menu').press('Enter');
  await button('Campaign overview').press('Enter');
  await button('▸ Opening').press('Enter');
  await scene.waitFor();
  for (let beat = 0; beat < 3; beat++) await scene.locator('[data-step="next"]').click();
  const sceneFloor = await scene.locator('.scene-board [data-node]').first().boundingBox();
  await scene.locator('[data-step="next"]').click();
  assert.equal(await scene.count(), 0);
  // Leave room for the incoming controls while still in the scene, so the
  // shared floor does not jump down when the example picker appears.
  const levelFloor = await page.locator('#board [data-node]').first().boundingBox();
  for (const edge of ['x', 'y', 'width', 'height'])
    assert.ok(Math.abs(levelFloor[edge] - sceneFloor[edge]) < 1, JSON.stringify({ sceneFloor, levelFloor }));

  // A job that one wire on layer 1 solves.
  await openJob(page, 'batch');
  // The title and target stand in the center when the level opens.
  const intro = page.locator('#level-intro.shown');
  await intro.waitFor();
  const vw = page.viewportSize();
  // Board notes wait for the card, and the feedback button is no taller than the others.
  assert.equal(await page.locator('#board .open-label').isVisible(), false);
  const height = async locator => (await locator.boundingBox()).height;
  assert.ok(await height(page.locator('#feedback-open')) <= await height(button('Help')) + 4);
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
  const count = await center(board.getByRole('button', { name: 'Output, parameter n' }).locator('circle'));
  const goal = await center(board.locator('[data-socket$="|arg:0"]:not(.context *) circle'));
  await page.mouse.move(...count);
  await page.mouse.down();
  await page.mouse.move(...goal);
  await page.mouse.up();
  assert.equal(await page.locator('html').getAttribute('data-solved'), 'true');
  const card = page.locator('#dialog.aside[open]');
  await shot(page, 'solved');
  // A click outside the card is 'Stay here'.
  await page.mouse.click(4, vw.height / 2);
  assert.equal(await card.count(), 0);

  assert.equal(await page.locator('.side pre:visible').count(), 0);
  await button('Lean').press('Enter');
  await page.locator('#lean-text:visible').waitFor();
  await page.locator('#lean-note:visible').waitFor();
  assert.equal(await button('Copy').isEnabled(), true);

  await button('Send feedback').press('Enter');
  await page.getByRole('textbox', { name: 'Overall feedback' }).fill('Browser smoke feedback');
  const [response] = await Promise.all([
    page.waitForResponse(res => new URL(res.url()).pathname === '/__playtest' &&
      res.request().method() === 'POST' && res.request().postDataJSON().type === 'feedback'),
    button('Send').press('Enter'),
  ]);
  assert.ok(response.ok(), `Feedback response: ${response.status()}`);
  // The form closes, and takes the focus, only once the page has read the response.
  await page.locator('#feedback-dialog[open]').waitFor({ state: 'detached' });

  const unnoted = first.levels.findIndex(level => !level.leanNote);
  await page.evaluate(i => window.__next.open(0, i), unnoted);
  await button('Lean').press('Enter');
  await page.locator('#lean-text:visible').waitFor();
  // The panel redraws after it opens, dropping the last job's note.
  await page.locator('#lean-note').waitFor({ state: 'hidden' });

  // Opening the upper layer makes the raised inputs on a block interactive.
  await openJob(page, 'pair_types');
  const upper = page.getByRole('slider', { name: 'Highest visible layer' });
  const activeInputs = board.locator('[data-socket][role="button"]');
  const below = await activeInputs.count();
  assert.equal(await upper.getAttribute('aria-valuenow'), '0');
  await upper.press('ArrowUp');
  assert.equal(await upper.getAttribute('aria-valuenow'), '1');
  assert.ok(await activeInputs.count() > below);
  await upper.press('Home');
  assert.equal(await activeInputs.count(), below);

  // The example picker stands just above the board's inputs.
  await openJob(page, 'two_colors');
  const picker = await page.locator('#examples').boundingBox();
  const input = await page.locator('#board [data-outlet*="|port:"] circle').first().boundingBox();
  assert.ok(picker.y + picker.height <= input.y && input.y - picker.y < 120, 'The example picker is far from the inputs');

  // A click on a block opens its actions at once.
  await openJob(page, 'symmetric');
  await page.mouse.click(...await center(page.locator('button[data-palette]').first()));
  await page.mouse.click(...await center(board.locator('.part.zone.arm').first()));
  await page.keyboard.press('Escape');
  await page.mouse.click(...await center(board.locator('.part.block[data-node]').last()));
  await page.locator('#hover-actions:visible').waitFor({ timeout: 300 });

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
  await page.getByRole('dialog').getByRole('heading').waitFor();
  await button('Sandbox').press('Enter');
  await page.waitForURL(`${origin}/editor/?sandbox`);
  await page.locator('button[data-palette]').first().waitFor();
  assert.ok(await page.locator('button[data-palette]').count() > 30, 'The sandbox palette is not full');
  await button('Menu').press('Enter');
  await button('Main menu').press('Enter');
  await page.waitForURL(`${origin}/editor/`);
  // A returning player starts on the main menu and continues from it.
  await button('Continue').waitFor();
}

// Review shows a made-up playtest record's screenshot and board under the page's policy.
async function review(page) {
  await page.getByRole('button', { name: /^Review/ }).click();
  await page.getByRole('button', { name: `${firstChapter} · ${first.levels[0].id}` }).click();
  for (const name of ['playtest screenshot', 'playtest board']) {
    await page.getByRole('img', { name }).evaluate(image => image.decode());
  }
}

// The job screen loads both campaigns, checks the first job and opens its board.
async function author(page, origin) {
  await page.goto(`${origin}/author/`, { waitUntil: 'domcontentloaded' });
  await page.locator('#checks [data-check="solution"].ok').waitFor();
  await page.getByRole('textbox', { name: 'title' }).waitFor();
  // The starting board is the game's page in a frame.
  await page.getByRole('button', { name: 'Edit starting board' }).click();
  await page.frameLocator('iframe').locator('#start-as:not(:empty)').waitFor();
  // The page and the framed board follow the system's colors.
  for (const root of [page.locator('html'), page.frameLocator('iframe').locator('html')]) {
    assert.equal(await root.getAttribute('data-theme'), 'light');
  }
  await review(page);
}

const dataDir = await mkdtemp(join(tmpdir(), 'proving-with-pipes-browser-'));
const server = createPlaytestServer({ dataDir });
// A scratch comment log, never the board's own, holding one made-up record.
const [firstChapter] = readManifest().chapters, first = readChapter(firstChapter);
const shift = new Shift(first);
await writeFile(join(dataDir, 'made-up.png'), Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
await writeFile(join(dataDir, 'made-up.jsonl'), JSON.stringify({ type: 'feedback', timestamp: new Date().toISOString(),
  level: { chapterId: first.id, levelId: first.levels[0].id }, text: 'Made up.', screenshotFile: 'made-up.png',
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
  assert.equal(feedback.level.levelId, 'batch');
  assert.equal(feedback.text, 'Browser smoke feedback');
  assert.ok((await readFile(join(dataDir, feedback.screenshotFile))).length > 0);
} finally {
  if (authorServer.listening) await new Promise(resolve => authorServer.close(resolve));
  if (server.listening) await new Promise(resolve => server.close(resolve));
  await rm(dataDir, { recursive: true, force: true });
}
console.log('browser smoke: editor passed');
