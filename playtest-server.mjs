import { randomUUID } from 'node:crypto';
import { constants, lstatSync, mkdirSync } from 'node:fs';
import { open, readFile, realpath, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const defaultDataDir = join(homedir(), '.proving-with-pipes-playtest');
const staticFiles = new Set([
  '/editor/index.html', '/editor/editor.css', '/editor/app.mjs', '/editor/playtest.mjs',
  '/editor/playtest-feedback.mjs', '/editor/playtest-feedback.css',
  '/editor/analyze.mjs', '/editor/import.mjs', '/editor/level.mjs', '/editor/model.mjs',
  '/editor/scene.mjs', '/editor/route.mjs', '/editor/examples/induction.json',
  '/editor/themes/index.mjs', '/editor/themes/svg.mjs', '/editor/themes/pixelfont.mjs',
  '/editor/themes/workshop.mjs', '/editor/themes/workshop.css',
  '/editor/themes/copper.mjs', '/editor/themes/copper.css',
  '/editor/themes/pixel.mjs', '/editor/themes/pixel.css',
  '/core/checker.mjs', '/core/lean.mjs', '/core/notation.mjs', '/core/prelude.mjs',
  '/core/terms.mjs', '/core/unify.mjs',
  '/campaign/elaborate.mjs', '/campaign/solution.mjs', '/campaign/campaign.json',
  '/campaign/propositional.json', '/campaign/predicate.json', '/campaign/naturals.json',
  '/campaign/lists.json',
]);
const media = {
  '.html': 'text/html', '.css': 'text/css', '.mjs': 'text/javascript', '.json': 'application/json',
};
const maxBody = 4 * 1024 * 1024;
const maxPng = 2 * 1024 * 1024;
const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');
const pngEnd = Buffer.from('0000000049454e44ae426082', 'hex');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const string = (value, max) => typeof value === 'string' && value.length <= max && value.trim() !== '';

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function requireField(ok, field) {
  if (!ok) throw new RequestError(400, `Invalid ${field}`);
}

function screenshot(value) {
  const prefix = 'data:image/png;base64,';
  requireField(typeof value === 'string' && value.startsWith(prefix), 'screenshot');
  const encoded = value.slice(prefix.length);
  if (encoded.length > 4 * Math.ceil(maxPng / 3)) throw new RequestError(413, 'Screenshot too large');
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length > maxPng) throw new RequestError(413, 'Screenshot too large');
  requireField(bytes.toString('base64') === encoded && bytes.length >= 45
    && bytes.subarray(0, 8).equals(pngSignature) && bytes.readUInt32BE(8) === 13
    && bytes.toString('ascii', 12, 16) === 'IHDR' && bytes.subarray(-12).equals(pngEnd), 'screenshot');
  return bytes;
}

function eventFrom(body) {
  requireField(object(body), 'event');
  const { browserId, type, level, floor } = body;
  requireField(typeof browserId === 'string' && uuid.test(browserId) && browserId.length === 36, 'browserId');
  const nullable = type === 'runtime-error' || type === 'feedback';
  requireField((nullable && level === null) || (object(level)
    && string(level.chapterId, 128) && string(level.levelId, 128)), 'level');
  requireField((nullable && floor === null) || object(floor), 'floor');
  const record = {
    timestamp: new Date().toISOString(), browserId, type,
    level: level === null ? null : { chapterId: level.chapterId, levelId: level.levelId },
    floor,
  };
  let png;
  switch (type) {
    case 'solved':
      requireField(Number.isFinite(body.elapsedMs) && body.elapsedMs >= 0, 'elapsedMs');
      requireField(Number.isSafeInteger(body.edits) && body.edits >= 0, 'edits');
      record.elapsedMs = body.elapsedMs;
      record.edits = body.edits;
      break;
    case 'floor-error':
      requireField(Array.isArray(body.errors) && body.errors.length <= 100
        && body.errors.every((error) => string(error, 2048)), 'errors');
      record.errors = body.errors;
      break;
    case 'runtime-error':
      requireField(string(body.message, 8192), 'message');
      record.message = body.message;
      break;
    case 'feedback':
      requireField(string(body.text, 8192), 'text');
      record.text = body.text;
      if (body.contact !== undefined) {
        requireField(typeof body.contact === 'string' && body.contact.length <= 512, 'contact');
        record.contact = body.contact;
      }
      if (body.screenshot !== undefined) {
        png = screenshot(body.screenshot);
        record.screenshotFile = `${randomUUID()}.png`;
      }
      break;
    default:
      throw new RequestError(400, 'Invalid type');
  }
  return { record, png };
}

async function readBody(req) {
  if (req.headers['content-type']?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    throw new RequestError(415, 'Expected application/json');
  }
  if (Number(req.headers['content-length']) > maxBody) throw new RequestError(413, 'Body too large');
  let size = 0;
  const chunks = [];
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBody) throw new RequestError(413, 'Body too large');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size)));
  } catch {
    throw new RequestError(400, 'Invalid JSON');
  }
}

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

export function createPlaytestServer({ dataDir = defaultDataDir, origin } = {}) {
  if (origin !== undefined) {
    const url = new URL(origin);
    if (!['http:', 'https:'].includes(url.protocol) || url.href !== `${url.origin}/`) {
      throw new Error('ORIGIN must be an HTTP(S) origin without a path');
    }
    origin = url.origin;
  }
  dataDir = resolve(dataDir);
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const dir = lstatSync(dataDir);
  if (!dir.isDirectory() || (dir.mode & 0o077) !== 0) {
    throw new Error('DATA_DIR must be a private directory (mode 0700)');
  }
  const events = join(dataDir, 'events.jsonl');
  // Append whole records in sequence so concurrent submissions cannot interleave.
  let pending = Promise.resolve();
  async function append({ record, png }) {
    let line;
    try {
      line = JSON.stringify(record) + '\n';
    } catch {
      throw new RequestError(400, 'Event is too deeply nested');
    }
    const output = await open(events,
      constants.O_APPEND | constants.O_CREAT | constants.O_WRONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
    try {
      const info = await output.stat();
      if (!info.isFile() || (info.mode & 0o077) !== 0) throw new Error('events.jsonl must be a private regular file');
      const image = png && join(dataDir, record.screenshotFile);
      if (image) await writeFile(image, png, { flag: 'wx', mode: 0o600 });
      try {
        await output.appendFile(line);
      } catch (error) {
        if (image) await unlink(image).catch(() => {});
        throw error;
      }
    } finally {
      await output.close();
    }
  }
  return createServer(async (req, res) => {
    const path = req.url.split('?', 1)[0];
    const method = req.method;
    res.setHeader('X-Content-Type-Options', 'nosniff');
    try {
      if (path === '/__playtest') {
        if (method === 'GET') return json(res, 200, { enabled: true });
        if (method !== 'POST') {
          res.setHeader('Allow', 'GET, POST');
          throw new RequestError(405, 'Method not allowed');
        }
        // Behind a TLS proxy, use the configured public origin rather than forwarded headers.
        if (req.headers.origin !== undefined && req.headers.origin !== (origin ?? `http://${req.headers.host}`)) {
          throw new RequestError(403, 'Origin not allowed');
        }
        const event = eventFrom(await readBody(req));
        const saved = pending.then(() => append(event));
        pending = saved.catch(() => {});
        await saved;
        return json(res, 200, { ok: true });
      }
      if (method !== 'GET' && method !== 'HEAD') throw new RequestError(405, 'Method not allowed');
      if (path === '/' || path === '/editor') {
        res.writeHead(302, { Location: '/editor/' });
        return res.end();
      }
      const asset = path === '/editor/' ? '/editor/index.html' : path;
      if (!staticFiles.has(asset)) throw new RequestError(404, 'Not found');
      const file = join(root, asset);
      if (await realpath(file) !== file) throw new RequestError(404, 'Not found');
      let data = await readFile(file);
      if (asset === '/editor/index.html') {
        data = Buffer.from(data.toString('utf8').replace('<head>',
          '<head>\n<meta name="proving-with-pipes-playtest" content="enabled">'));
      }
      res.writeHead(200, {
        'Content-Type': `${media[extname(file)]}; charset=utf-8`,
        'Content-Length': data.length,
        'Cache-Control': 'no-cache',
      });
      res.end(method === 'HEAD' ? undefined : data);
    } catch (error) {
      if (res.destroyed) return;
      if (!req.complete) res.setHeader('Connection', 'close');
      if (error instanceof RequestError) return json(res, error.status, { error: error.message });
      if (path !== '/__playtest' && error.code === 'ENOENT') return json(res, 404, { error: 'Not found' });
      json(res, 500, { error: 'Internal server error' });
    }
  });
}

if (process.argv[1] && await realpath(process.argv[1]).catch(() => null) === fileURLToPath(import.meta.url)) {
  const { HOST = '127.0.0.1', PORT = '8000', DATA_DIR = defaultDataDir, ORIGIN } = process.env;
  if (!/^\d+$/.test(PORT) || Number(PORT) > 65535) throw new Error('PORT must be an integer from 0 to 65535');
  const server = createPlaytestServer({ dataDir: DATA_DIR, origin: ORIGIN });
  server.listen(Number(PORT), HOST, () => {
    const { address, port, family } = server.address();
    console.log(`Playtest server: http://${family === 'IPv6' ? `[${address}]` : address}:${port}/editor/`);
  });
}
