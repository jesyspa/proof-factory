// Shared setup for the end-to-end scripts: a static server for the
// repository root and headless Chromium through Playwright, from the project
// or the global npm root. CHROMIUM overrides the browser binary.
import { execSync } from 'node:child_process';
import { createReadStream, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

async function playwright() {
  try {
    return await import('playwright');
  } catch {
    const global = execSync('npm root -g', { encoding: 'utf8' }).trim();
    return createRequire(join(global, '/'))('playwright');
  }
}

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

// Opens the new editor in a fresh page. Page errors collect in `errors`, and
// confirmation dialogs are accepted. `colorScheme` sets the emulated
// preference; `beforeGoto` runs on the page before navigation.
export async function openNext({ server = null, initScript, query = "", colorScheme, beforeGoto } = {}) {
  const ownsServer = !server;
  server ??= await serve();
  const { chromium } = await playwright();
  const executablePath = process.env.CHROMIUM ?? ['/usr/bin/chromium', '/usr/bin/chromium-browser'].find(existsSync);
  const browser = await chromium.launch({ executablePath });
  const page = await browser.newPage({ viewport: { width: 1900, height: 1600 }, colorScheme });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  const close = async () => {
    await browser.close();
    if (ownsServer) server.close();
  };
  try {
    if (initScript) await page.addInitScript(initScript);
    if (beforeGoto) await beforeGoto(page);
    await page.goto(`http://127.0.0.1:${server.address().port}/next/app/${query}`);
  } catch (error) {
    await close();
    throw error;
  }
  return { page, errors, close };
}
