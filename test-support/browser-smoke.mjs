import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAuthorServer, listenOnLoopback } from '../author-server.mjs';
import { outlineOf } from '../campaign/schema.mjs';
import { launchChromium } from './chromium.mjs';

// One empty board with a single input and output: only a wire is needed.
const level = { id: 'connect', title: 'Connect', kind: 'theorem', statement: '(p : True) : True',
  intro: 'One pipe joins the ports.', solution: 'p',
  allows: { constants: [], match: false, self: false, blueprint: false, build: false, lambda: false } };
const chapter = { id: 'smoke', title: 'Smoke', intro: 'A test board.', levels: [level] };
const feedbackText = 'Browser smoke feedback';

async function center(locator) {
  const box = await locator.boundingBox();
  assert.ok(box, `Port not visible: ${locator}`);
  return [box.x + box.width / 2, box.y + box.height / 2];
}

async function play(page, origin) {
  // Headless Chromium has no share picker. Exercise the page image fallback.
  await page.addInitScript(() => { if (navigator.mediaDevices) navigator.mediaDevices.getDisplayMedia = undefined; });
  await page.goto(`${origin}/editor/`, { waitUntil: 'domcontentloaded' });
  const button = name => page.getByRole('button', { name, exact: true });
  await page.locator('#privacy-dismiss').press('Enter');
  await button('Campaign (suggested)').press('Enter');
  await button('Start').press('Enter');
  await page.locator('html[data-solved="false"]').waitFor({ state: 'attached' });
  const [from, to] = await Promise.all([
    center(page.locator('#board [data-outlet*="|port:"] circle')),
    center(page.locator('#board [data-socket$="|result"] circle')),
  ]);
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(...to);
  await page.mouse.up();
  await page.locator('html[data-solved="true"]').waitFor({ state: 'attached' });

  await page.locator('#feedback-open').press('Enter');
  await page.locator('#feedback-canvas').waitFor();
  await page.locator('#feedback-text').fill(feedbackText);
  await page.locator('#feedback-send').press('Enter');
  await page.locator('#feedback-dialog').waitFor({ state: 'hidden' });
}

async function author(page, origin) {
  await page.goto(`${origin}/author/`, { waitUntil: 'domcontentloaded' });
  await page.locator('#checks [data-check="solution"].ok').waitFor();
}

const root = await mkdtemp(join(tmpdir(), 'proving-with-pipes-browser-'));
try {
  // Swap only campaign data; the real server serves the checkout's built assets.
  const campaign = join(root, 'campaign');
  await mkdir(campaign);
  await Promise.all([
    symlink(new URL('../editor', import.meta.url), join(root, 'editor')),
    writeFile(join(campaign, 'campaign.json'), JSON.stringify({
      title: chapter.title, chapters: ['smoke.json'], outline: [outlineOf(chapter)],
    })),
    writeFile(join(campaign, 'smoke.json'), JSON.stringify(chapter)),
  ]);
  const playtestDir = join(root, 'playtest');
  const server = createAuthorServer({ root, commentsDir: join(root, 'comments'), playtestDir });
  const origin = await listenOnLoopback(server, 0);
  try {
    const session = await launchChromium();
    try {
      const errors = [];
      const context = await session.browser.newContext({ viewport: { width: 800, height: 600 }, colorScheme: 'light' });
      context.setDefaultTimeout(5000);
      context.on('weberror', error => errors.push(error.error().message));
      context.on('console', message => {
        if (message.type() === 'error') errors.push(`${message.text()} ${message.location().url}`);
      });
      const page = await context.newPage();
      await play(page, origin);
      await author(page, origin);
      assert.deepEqual(errors, []);
    } catch (error) {
      console.error(error); // Keep the failure if Chromium also exceeds its CPU limit.
      throw error;
    } finally {
      await session.close();
    }
    const records = (await readFile(join(playtestDir, 'events.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
    const feedback = records.find(record => record.type === 'feedback');
    assert.equal(feedback?.text, feedbackText);
    assert.equal(feedback.editor, 'next');
    assert.deepEqual(feedback.level, { chapterId: chapter.id, levelId: level.id });
    assert.ok((await readFile(join(playtestDir, feedback.screenshotFile))).length > 0);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
} finally {
  await rm(root, { recursive: true, force: true });
}
console.log('browser smoke: editor, feedback and author passed');
