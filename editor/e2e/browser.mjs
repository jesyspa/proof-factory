// Shared setup for the end-to-end scripts: a static server for the
// repository root and headless Chromium through Playwright, from the project
// or the global npm root. CHROMIUM overrides the browser binary.
import { createReadStream, existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchChromium } from '../../test-support/chromium.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));

function smallCampaign(jobs) {
  const load = (file) => JSON.parse(readFileSync(join(root, 'campaign', file), 'utf8'));
  const { title, intro } = load('campaign.json');
  const chapter = load('implication.json');
  chapter.levels = jobs.map((id) => {
    const job = chapter.levels.find((level) => level.id === id);
    if (!job) throw new Error(`Unknown Implication job: ${id}`);
    return job;
  });
  const { id, title: chapterTitle, levels } = chapter;
  const outline = [{ id, title: chapterTitle, levels: levels.map(({ id, title }) => ({ id, title })) }];
  return new Map([
    ['/campaign/campaign.json', JSON.stringify({ title, intro, chapters: ['implication.json'], outline })],
    ['/campaign/implication.json', JSON.stringify(chapter)],
  ]);
}

function serve(campaign) {
  const types = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
  const server = createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const fixture = campaign?.get(pathname);
    if (fixture) { res.writeHead(200, { 'content-type': 'application/json' }).end(fixture); return; }
    const path = normalize(join(root, pathname));
    const file = path.endsWith('/') ? join(path, 'index.html') : path;
    if (!file.startsWith(root) || !existsSync(file)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' });
    createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

// Opens the editor in a fresh page. Page errors collect in `errors`, and
// confirmation dialogs are accepted.
export async function openEditor({ server = null, initScript, path = '/editor/', jobs } = {}) {
  const campaign = jobs && smallCampaign(jobs);
  const ownsServer = !server;
  server ??= await serve(campaign);
  let session;
  const close = async () => {
    try {
      await session?.close();
    } finally {
      if (ownsServer) server.close();
    }
  };
  try {
    session = await launchChromium();
    const page = await session.browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
    page.setDefaultTimeout(1500);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('dialog', (d) => d.accept());
    if (campaign && !ownsServer) {
      for (const [path, body] of campaign) {
        await page.route(`**${path}`, (route) => route.fulfill({ contentType: 'application/json', body }));
      }
    }
    if (initScript) await page.addInitScript(initScript);
    await page.goto(`http://127.0.0.1:${server.address().port}${path}`);
    return { page, errors, close };
  } catch (error) {
    await close();
    throw error;
  }
}

// The board is static between edits. Dispatch a real pointer click without
// waiting for animation frames after each synchronous redraw.
export async function click(locator) {
  const box = await locator.boundingBox();
  if (!box || !box.width || !box.height) throw new Error(`Not visible: ${locator}`);
  await locator.page().mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}
