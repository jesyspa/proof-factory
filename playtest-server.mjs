import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { constants, lstatSync, mkdirSync, readdirSync } from 'node:fs';
import { chmod, lstat, open, readFile, realpath, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { createServer } from 'node:http';
import { extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { attemptCounters, chapterRatings, hasBoxComment, hintActions, linkCampaigns, maxBoxCommentLength,
  maxFeedbackBoxes, problemCodes } from './editor/playtest-schema.mjs';
import { prunePlaytest } from './playtest-retention.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const defaultDataDir = join(homedir(), '.proving-with-pipes-playtest');
// Browsers get the editor, core and campaign, but not the Node-only tests and scripts.
// Of next/ they get only the new editor's page, stylesheet and built scripts.
const servedDirs = ['editor', 'core', 'campaign'];
const nodeOnly = /\.test\.mjs$|\/e2e\/|\/fuzz\.mjs$|\/run-lean\.mjs$/;
const nextApp = /^next\/app\/(index\.html|style\.css|dist\/.+\.js)$/;
function servable(asset) {
  const rel = relative(root, join(root, asset));
  if (nextApp.test(rel.split(sep).join('/'))) return true;
  return servedDirs.includes(rel.split(sep)[0]) && Object.hasOwn(media, extname(rel)) && extname(rel) !== '.js'
    && !nodeOnly.test(`/${rel}`);
}
const media = {
  '.html': 'text/html', '.css': 'text/css', '.mjs': 'text/javascript', '.js': 'text/javascript',
  '.json': 'application/json',
};
const MiB = 1024 * 1024;
const maxBody = 4 * MiB;
const maxPng = 2 * 1024 * 1024;
const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');
const pngEnd = Buffer.from('0000000049454e44ae426082', 'hex');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const string = (value, max) => typeof value === 'string' && value.length <= max && value.trim() !== '';

// Every response; pages also get a CSP so markup injected from a stored floor cannot run script.
const securityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), display-capture=(self)',
};
const pagePolicy = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; "
  + "connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
// JSON escapes C0 controls but not C1 controls, line separators or bidi overrides,
// which could mislead someone reading the log in a terminal.
const unsafeLogChars = /[\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;
const escapeLog = (line) => line.replace(unsafeLogChars, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

// Token buckets: `burst` units available at once, refilled at `perSecond`.
export const defaultLimits = {
  clientEvents: { burst: 60, perSecond: 1 / 2 },
  clientBytes: { burst: 16 * MiB, perSecond: 16 * MiB / 3600 },
  totalBytes: { burst: 64 * MiB, perSecond: 256 * MiB / 86400 },
};
function buckets({ burst, perSecond }, now = () => Date.now()) {
  const state = new Map();
  const level = (key) => {
    const entry = state.get(key);
    if (!entry) return burst;
    return Math.min(burst, entry.level + (now() - entry.at) / 1000 * perSecond);
  };
  return {
    has: (key, amount) => level(key) >= amount,
    take(key, amount) {
      state.set(key, { level: level(key) - amount, at: now() });
    },
    // Forget keys whose buckets have refilled; their state equals a fresh bucket.
    prune() {
      for (const key of state.keys()) if (level(key) >= burst) state.delete(key);
    },
  };
}

function storageUsed(dataDir) {
  let used = 0;
  for (const entry of readdirSync(dataDir, { withFileTypes: true })) {
    if (entry.isFile()) used += lstatSync(join(dataDir, entry.name)).size;
  }
  return used;
}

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

const count = (value) => Number.isSafeInteger(value) && value >= 0;
const levelId = (value) => string(value, 128) && /^[A-Za-z0-9_-]+$/.test(value);

function feedbackAnnotations(value, png) {
  requireField(png && Array.isArray(value) && value.length <= maxFeedbackBoxes, 'annotations');
  const imageWidth = png.readUInt32BE(16);
  const imageHeight = png.readUInt32BE(20);
  return value.map((box) => {
    requireField(object(box), 'annotation');
    const { x, y, width, height, comment } = box;
    requireField(count(x) && count(y) && count(width) && count(height)
      && width > 0 && height > 0 && width <= imageWidth - x && height <= imageHeight - y, 'annotation rectangle');
    requireField(typeof comment === 'string' && comment.length <= maxBoxCommentLength, 'annotation comment');
    return { x, y, width, height, comment };
  });
}

function countMap(value, keys, field, complete = false) {
  requireField(object(value) && (!complete || Object.keys(value).length === keys.length)
    && Object.entries(value).every(([key, n]) => keys.includes(key) && count(n)), field);
  return value;
}

function eventFrom(body) {
  requireField(object(body), 'event');
  const { browserId, campaign = 'main', editor, type, level, floor } = body;
  requireField(editor === undefined || editor === 'next' || editor === 'legacy', 'editor');
  requireField(typeof browserId === 'string' && uuid.test(browserId) && browserId.length === 36, 'browserId');
  requireField(campaign === 'main' || linkCampaigns.includes(campaign), 'campaign');
  const nullable = type === 'runtime-error' || type === 'feedback';
  requireField((nullable && level === null) || (object(level)
    && string(level.chapterId, 128) && string(level.levelId, 128)), 'level');
  const attempt = type === 'level-attempt';
  const chapterFeedback = type === 'feedback' && body.rating !== undefined;
  if (attempt || chapterFeedback) {
    requireField(level && levelId(level.chapterId) && levelId(level.levelId), 'level');
    requireField(floor === undefined || floor === null, 'floor');
  } else {
    requireField((nullable && floor === null) || object(floor), 'floor');
  }
  const record = {
    timestamp: new Date().toISOString(), browserId, campaign, type,
    ...(editor === undefined ? {} : { editor }),
    level: level === null ? null : { chapterId: level.chapterId, levelId: level.levelId },
    floor,
  };
  if ((type === 'solved' || type === 'floor-error') && body.lean !== undefined) {
    requireField(string(body.lean, maxBody), 'lean');
    record.lean = body.lean;
  }
  let png;
  switch (type) {
    case 'solved':
      requireField(Number.isFinite(body.elapsedMs) && body.elapsedMs >= 0, 'elapsedMs');
      requireField(count(body.edits), 'edits');
      record.elapsedMs = body.elapsedMs;
      record.edits = body.edits;
      break;
    case 'level-attempt': {
      const { outcome, elapsedMs, edits, finalZoom, window } = body;
      requireField(outcome === 'left' || outcome === 'solved', 'outcome');
      requireField(count(elapsedMs), 'elapsedMs');
      requireField(count(edits), 'edits');
      requireField(Number.isFinite(finalZoom) && finalZoom >= 0, 'finalZoom');
      requireField(object(window) && count(window.width) && count(window.height), 'window');
      const counters = countMap(body.counters, attemptCounters, 'counters', true);
      const problemAppearances = countMap(body.problemAppearances, problemCodes, 'problemAppearances');
      const hintPressActions = countMap(body.hintActions, hintActions, 'hintActions');
      requireField(Object.values(hintPressActions).reduce((a, n) => a + n, 0) === counters.hintPresses, 'hintActions');
      const remainingProblems = countMap(body.remainingProblems, problemCodes, 'remainingProblems');
      requireField(outcome === 'left' || Object.keys(remainingProblems).length === 0, 'remainingProblems');
      delete record.floor;
      Object.assign(record, { outcome, elapsedMs, edits, finalZoom, counters, hintActions: hintPressActions, problemAppearances,
        remainingProblems, window: { width: window.width, height: window.height } });
      break;
    }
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
      if (chapterFeedback) {
        requireField(chapterRatings.includes(body.rating), 'rating');
        requireField(body.text === undefined || string(body.text, 8192), 'text');
        requireField(body.contact === undefined && body.screenshot === undefined && body.annotations === undefined,
          'chapter feedback attachments');
        record.floor = null;
        record.rating = body.rating;
        if (body.text !== undefined) record.text = body.text;
        break;
      }
      if (body.contact !== undefined) {
        requireField(typeof body.contact === 'string' && body.contact.length <= 512, 'contact');
        record.contact = body.contact;
      }
      if (body.screenshot !== undefined) {
        png = screenshot(body.screenshot);
        record.screenshotFile = `${randomUUID()}.png`;
      }
      if (body.annotations !== undefined) record.annotations = feedbackAnnotations(body.annotations, png);
      requireField(body.text === undefined ? hasBoxComment(record.annotations) : string(body.text, 8192), 'text');
      if (body.text !== undefined) record.text = body.text;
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
    return { size, value: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size))) };
  } catch {
    throw new RequestError(400, 'Invalid JSON');
  }
}

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

export function createPlaytestServer({
  dataDir = defaultDataDir, origin, maxStorage = 1024 * MiB, trustProxy = false, limits = defaultLimits, now = Date.now,
  maxActiveSubmissions = 8,
} = {}) {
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
  let used = storageUsed(dataDir);
  const clientEvents = buckets(limits.clientEvents, now);
  const clientBytes = buckets(limits.clientBytes, now);
  const totalBytes = buckets(limits.totalBytes, now);
  // Behind a proxy every connection comes from the proxy, which appends the client's address.
  // Addresses only key the in-memory limits and are never stored.
  const clientOf = (req) => (trustProxy && req.headers['x-forwarded-for']?.split(',').at(-1).trim())
    || req.socket.remoteAddress;
  function admit(client, bytes) {
    if (!clientEvents.has(client, 1) || !clientBytes.has(client, bytes)) {
      throw new RequestError(429, 'Too many submissions; try again later');
    }
    if (!totalBytes.has('all', bytes)) throw new RequestError(503, 'Submissions are paused; try again later');
  }
  // Keep a slot from before the body read until the disk write settles. This
  // bounds both the upload payloads being processed and the write queue.
  let activeSubmissions = 0;
  // Serialize appends and retention so neither can overwrite the other's changes.
  let pending = Promise.resolve();
  function retain() {
    pending = pending.then(async () => {
      try {
        await prunePlaytest(dataDir, events, now());
        used = storageUsed(dataDir);
      } catch (error) {
        console.error(`Playtest retention failed (${error.code ?? error.name})`);
      }
    });
  }
  retain();
  async function append({ record, png }) {
    let line;
    try {
      line = escapeLog(JSON.stringify(record)) + '\n';
    } catch {
      throw new RequestError(400, 'Event is too deeply nested');
    }
    const size = Buffer.byteLength(line) + (png?.length ?? 0);
    if (used + size > maxStorage) throw new RequestError(507, 'Playtest storage is full');
    const output = await open(events,
      constants.O_APPEND | constants.O_CREAT | constants.O_WRONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
    try {
      const info = await output.stat();
      if (!info.isFile() || (info.mode & 0o077) !== 0) throw new Error('events.jsonl must be a private regular file');
      const image = png && join(dataDir, record.screenshotFile);
      if (image) await writeFile(image, png, { flag: 'wx', mode: 0o600 });
      used += png?.length ?? 0;
      try {
        await output.appendFile(line);
        used += Buffer.byteLength(line);
      } catch (error) {
        used -= png?.length ?? 0;
        if (image) await unlink(image).catch(() => {});
        throw error;
      }
    } finally {
      await output.close();
    }
  }
  const server = createServer({
    headersTimeout: 10_000, requestTimeout: 30_000, keepAliveTimeout: 5_000, maxHeaderSize: 16 * 1024,
  }, async (req, res) => {
    const path = req.url.split('?', 1)[0];
    const method = req.method;
    for (const [name, value] of Object.entries(securityHeaders)) res.setHeader(name, value);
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
        const client = clientOf(req);
        admit(client, Number(req.headers['content-length']) || 0);
        if (activeSubmissions >= maxActiveSubmissions) {
          res.setHeader('Retry-After', '1');
          throw new RequestError(503, 'Server is busy; try again later');
        }
        activeSubmissions++;
        try {
          const body = await readBody(req);
          admit(client, body.size);
          clientEvents.take(client, 1);
          clientBytes.take(client, body.size);
          totalBytes.take('all', body.size);
          const event = eventFrom(body.value);
          const saved = pending.then(() => append(event));
          pending = saved.catch(() => {});
          await saved;
          return json(res, 200, { ok: true });
        } finally {
          activeSubmissions--;
        }
      }
      if (method !== 'GET' && method !== 'HEAD') throw new RequestError(405, 'Method not allowed');
      if (path === '/' || path === '/editor') {
        res.writeHead(302, { Location: `/editor/${req.url.slice(path.length)}` });
        return res.end();
      }
      if (path === '/next' || path === '/next/' || path === '/next/app') {
        res.writeHead(302, { Location: `/next/app/${req.url.slice(path.length)}` });
        return res.end();
      }
      const asset = path === '/editor/' ? '/editor/index.html' : path === '/next/app/' ? '/next/app/index.html' : path;
      if (!servable(asset)) throw new RequestError(404, 'Not found');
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
        ...(extname(file) === '.html' ? { 'Content-Security-Policy': pagePolicy } : {}),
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
  server.maxHeadersCount = 64;
  server.maxConnections = 512;
  const sweep = setInterval(() => {
    for (const limit of [clientEvents, clientBytes, totalBytes]) limit.prune();
  }, 60_000).unref();
  const retention = setInterval(retain, 60 * 60 * 1000).unref();
  server.on('close', () => { clearInterval(sweep); clearInterval(retention); });
  return server;
}

// Listens on a Unix socket that the reverse proxy's group can use (mode 0660,
// group inherited from the setgid directory). A socket left by an earlier run
// is replaced; any other file at the path is an error.
export async function listenOnSocket(server, path) {
  const existing = await lstat(path).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (existing) {
    if (!existing.isSocket()) throw new Error(`${path} exists and is not a socket`);
    await unlink(path);
  }
  server.listen(path);
  await once(server, 'listening');
  await chmod(path, 0o660);
}

if (process.argv[1] && await realpath(process.argv[1]).catch(() => null) === fileURLToPath(import.meta.url)) {
  const {
    HOST = '127.0.0.1', PORT = '8000', SOCKET, DATA_DIR = defaultDataDir, ORIGIN, TRUST_PROXY, MAX_STORAGE_MIB = '1024',
  } = process.env;
  if (!/^\d+$/.test(PORT) || Number(PORT) > 65535) throw new Error('PORT must be an integer from 0 to 65535');
  if (!/^\d+$/.test(MAX_STORAGE_MIB)) throw new Error('MAX_STORAGE_MIB must be a whole number of MiB');
  if (![undefined, '0', '1'].includes(TRUST_PROXY)) throw new Error('TRUST_PROXY must be 0 or 1');
  if (SOCKET !== undefined && !SOCKET.startsWith('/')) throw new Error('SOCKET must be an absolute path');
  if (ORIGIN === undefined && (SOCKET !== undefined || !['127.0.0.1', '::1', 'localhost'].includes(HOST))) {
    throw new Error('Set ORIGIN when listening on a socket or beyond localhost; the Host header is not trusted');
  }
  const server = createPlaytestServer({
    dataDir: DATA_DIR, origin: ORIGIN, trustProxy: TRUST_PROXY === '1', maxStorage: Number(MAX_STORAGE_MIB) * MiB,
  });
  if (SOCKET !== undefined) {
    await listenOnSocket(server, SOCKET);
    console.log(`Playtest server: ${ORIGIN}/editor/ on ${SOCKET}`);
  } else {
    server.listen(Number(PORT), HOST, () => {
      const { address, port, family } = server.address();
      console.log(`Playtest server: http://${family === 'IPv6' ? `[${address}]` : address}:${port}/editor/`);
    });
  }
}
