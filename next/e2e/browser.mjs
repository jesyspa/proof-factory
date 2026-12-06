// Shared setup for the end-to-end scripts: a static server for the
// repository root and headless Chromium through Playwright, from the project
// or the global npm root. CHROMIUM overrides the browser binary.
import { createReadStream, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchChromium } from '../../test-support/chromium.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));

function serve() {
  const types = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
  const server = createServer((req, res) => {
    const path = normalize(join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
    const file = path.endsWith('/') ? join(path, 'index.html') : path;
    if (!file.startsWith(root) || !existsSync(file)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' });
    createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

// Open the editor in one headless browser, collecting any uncaught page errors.
export async function openNext({ server = null, query = '', colorScheme, beforeGoto, viewport } = {}) {
  const ownsServer = !server;
  server ??= await serve();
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
    const { browser } = session;
    const page = await browser.newPage({ viewport: viewport ?? { width: 1440, height: 900 }, colorScheme });
    page.setDefaultTimeout(2000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    if (beforeGoto) await beforeGoto(page);
    await page.goto(`http://127.0.0.1:${server.address().port}/next/app/${query}`);
    return { page, errors, close };
  } catch (error) {
    await close();
    throw error;
  }
}
