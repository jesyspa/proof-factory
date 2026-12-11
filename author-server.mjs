// The local campaign editor's server: the game and /author/ from this checkout,
// and the routes that read and save campaign files in the working tree. It
// listens on loopback only and is not part of the deployed site.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { readFile, realpath } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { accept, playtest, review, ReviewError, screenshot } from './author-review.mjs';
import { anchorChanges, anchoredText, anchorName, append, authoringDir, baseFor, expirePlaytest, find, localPlaytestDir, newId, readComments, readShift } from './campaign/comments.mjs';
import { namedInCode } from './campaign/behavior.mjs';
import { formatChapter } from './campaign/format.mjs';
import { format as formatManifest, manifests, outlined } from './campaign/outline.mjs';
import { highlightProblems } from './campaign/lints.mjs';
import { needsProblems } from './campaign/needs.mjs';
import { manifestFile, manifestFolder } from './campaign/read.mjs';
import { anchorPlace, parseManifest } from './campaign/schema.mjs';
import { checkShift } from './editor/check.ts';
import { assetFor, createPlaytestServer, editorAliases, media, pagePolicy, playtestTag, securityHeaders } from './playtest-server.mjs';

const checkout = fileURLToPath(new URL('.', import.meta.url));
const HOST = '127.0.0.1';
const maxBody = 1024 * 1024;
// Tells the game that every shift may be opened; only this local server sends it.
const freePlayTag = '<meta name="proving-with-pipes-free-play" content="enabled">';
const fileRoute = /^\/author\/api\/file\/campaign\/((?:[\w-]+\/)?[\w-]+\.json)$/;

class RequestError extends Error {
  constructor(status, message, details = {}) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

function send(res, status, type, body) {
  res.writeHead(status, {
    'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store',
    ...(type === 'text/html' ? { 'Content-Security-Policy': pagePolicy } : {}),
  });
  res.end(body);
}
const json = (res, status, body) => send(res, status, 'application/json', JSON.stringify(body));

async function readJson(req) {
  // Requiring the JSON type makes a cross-origin page preflight, which is never answered.
  if (req.headers['content-type']?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    throw new RequestError(415, 'Expected application/json');
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBody) throw new RequestError(413, 'Body too large');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new RequestError(400, 'Invalid JSON'); }
}

// A rename keeps a reader from ever seeing half a file.
function replace(file, text) {
  writeFileSync(`${file}.tmp`, text);
  renameSync(`${file}.tmp`, file);
}

// Names a file's content, so a save from a stale page is refused.
const versionOf = (text) => `"${createHash('sha1').update(text).digest('hex')}"`;

// What the save does to the shift's comments. Refused when it would leave behind
// one that is not in `discard`, or change an id the code depends on.
function commentChanges(before, after, anchor, { was = {}, discard = [] }, dir) {
  for (const { id } of before.levels) {
    const to = Object.hasOwn(was.job ?? {}, id) ? was.job[id] : id;
    if ((to !== id || !after.levels.some((job) => job.id === id)) && namedInCode(before.id, id)) {
      throw new RequestError(422, `${before.id}/${id}: campaign/behavior.mjs or campaign/behavior-goals.mjs names this level`, { code: 'named-in-code' });
    }
  }
  const mine = readComments(dir).filter((c) => c.anchor.campaign === anchor.campaign && c.anchor.file === anchor.file);
  const { moved, orphaned } = anchorChanges(before, after, was, mine);
  const waiting = orphaned.filter((c) => c.state !== 'landed' && c.state !== 'discarded');
  const kept = waiting.filter((c) => !discard.includes(c.id));
  if (kept.length) {
    throw new RequestError(409, `Comments are attached to what this removes: ${kept.map((c) => anchorName(c.anchor)).join('; ')}`,
      { orphans: kept.map((c) => c.id) });
  }
  const at = new Date().toISOString();
  return [...moved.map((m) => ({ type: 'moved', at, ...m })), ...waiting.map(({ id }) => ({ type: 'discarded', id, at }))];
}

// Checks a shift as the tests do, writes it, and refreshes the outlines that
// name its ids, titles and scene anchors. Nothing is written if a check fails.
// `body` is the shift, or `{ chapter, was, discard }` with the ids it renames.
function saveShift(root, name, body, version, commentsDir) {
  const wrapped = body?.chapter !== undefined;
  const value = wrapped ? body.chapter : body;
  const campaign = pathToFileURL(join(root, 'campaign/'));
  const load = (file) => JSON.parse(readFileSync(new URL(file, campaign), 'utf8'));
  const listed = manifests.flatMap((manifest) => parseManifest(load(manifestFile(manifest))).chapters
    .map((file) => ({ manifest, dir: manifestFolder(manifest), file: `${manifestFolder(manifest)}${file}` })));
  const entry = listed.find(({ file }) => file === name);
  if (!entry) throw new RequestError(404, `No campaign lists ${name}`);
  const target = fileURLToPath(new URL(name, campaign));
  if (version !== undefined && version !== versionOf(readFileSync(target))) {
    throw new RequestError(412, `${name} changed on disk since it was loaded; reload it`);
  }
  try {
    // Only the main campaign follows the vocabulary rule.
    const problems = checkShift(value, name, { vocabulary: entry.dir === '' });
    const twin = listed.find(({ file }) => file !== name && load(file).id === value.id);
    if (twin) throw new Error(`${name}.id: ${twin.file} already has the id ${value.id}`);
    const siblings = listed.filter(({ manifest }) => manifest === entry.manifest).map(({ file }) => file === name ? value : load(file));
    if (entry.dir === '') problems.push(...highlightProblems(siblings).filter((p) => p.chapter === value.id));
    problems.push(...needsProblems(siblings).filter((p) => p.shift === value.id).map(({ code, message }) => ({ field: 'needs', code, message })));
    const first = value.levels[0];
    if (siblings[0] === value && !first.intro && !value.scenes?.some((scene) => scene.before === first.id)) {
      problems.push({ job: first.id, field: 'intro', code: 'welcome', message: 'the welcome dialog needs it, or an opening scene' });
    }
    if (problems.length) {
      const [{ job, scene, field, message, code }] = problems;
      throw Object.assign(new Error(`${value.id}/${job ?? (scene === undefined ? '' : `scene ${scene}`)}: ${field}: ${message}`), { at: { code: code ?? field, job, scene, field } });
    }
  } catch (error) {
    throw new RequestError(422, error.message, error.at ?? { code: 'invalid' });
  }
  const anchor = anchorPlace(name);
  const events = commentChanges(load(name), value, anchor, wrapped ? body : {}, commentsDir);
  const text = formatChapter(value);
  replace(target, text);
  for (const event of events) append(event, commentsDir);
  for (const dir of manifests) {
    const { file, manifest } = outlined(dir, campaign);
    const outline = formatManifest(manifest);
    if (readFileSync(file, 'utf8') !== outline) replace(fileURLToPath(file), outline);
  }
  return versionOf(text);
}

const run = promisify(execFile);

// The working tree against origin/main, as of the last fetch.
async function treeState(root) {
  const git = async (...args) => (await run('git', ['--no-optional-locks', '-C', root, ...args])).stdout.trim();
  try {
    const [branch, counts, status] = await Promise.all([
      git('rev-parse', '--abbrev-ref', 'HEAD'), git('rev-list', '--left-right', '--count', 'origin/main...HEAD'),
      git('status', '--porcelain'),
    ]);
    const [behind, ahead] = counts.split(/\s+/).map(Number);
    return { branch, ahead, behind, changed: status ? status.split('\n').length : 0 };
  } catch { return null; }
}

// A port, block or zone on a job's board.
function boardElement(element, job) {
  if (element === undefined) return true;
  const entries = Object.entries(element ?? {});
  return job !== undefined && entries.length === 1 && ['port', 'block', 'zone'].includes(entries[0][0]) && typeof entries[0][1] === 'string';
}

// Appends the operator's comment on a shift, job or scene of this tree.
function addComment(root, dir, { anchor, text }) {
  const { campaign, file, job, scene, beat, field, element } = anchor ?? {};
  const named = (value) => value === undefined || (typeof value === 'string' && value !== '');
  if (typeof text !== 'string' || !text.trim() || ![job, scene, beat, field].every(named) || !boardElement(element, job)) throw new RequestError(400, 'Invalid comment');
  const clean = JSON.parse(JSON.stringify({ campaign, file, job, scene, beat, field, element }));
  const files = pathToFileURL(join(root, 'campaign/'));
  let base;
  try {
    const target = { campaign, file, job, scene, beat };
    if (anchoredText(target, readShift(target, files)) === null) throw new Error('nothing at that anchor; save the topic first');
    base = baseFor(clean, files);
  } catch (error) {
    throw new RequestError(422, error.message);
  }
  const id = newId();
  append({ type: 'comment', id, at: new Date().toISOString(), author: 'operator', anchor: clean, text: text.trim(), base }, dir);
  return { id };
}

// Sends the open ones among `ids` to an agent.
function queueComments(dir, { ids }) {
  if (!Array.isArray(ids)) throw new RequestError(400, 'Invalid ids');
  for (const { id, state } of readComments(dir)) {
    if (state === 'open' && ids.includes(id)) append({ type: 'queued', id, at: new Date().toISOString() }, dir);
  }
  return { ok: true };
}

// Reply (which reopens finished work) or discard.
function answerComment(dir, id, action, { text }) {
  try { find(id, dir); } catch (error) { throw new RequestError(404, error.message); }
  const at = new Date().toISOString();
  if (action === 'discard') append({ type: 'discarded', id, at }, dir);
  else if (typeof text === 'string' && text.trim()) append({ type: 'reply', id, at, author: 'operator', text: text.trim() }, dir);
  else throw new RequestError(400, 'Invalid reply');
  return { ok: true };
}

// The game it serves always offers Send feedback; feedback is recorded in
// `playtestDir` as the playtest server records it, which is created on the
// first submission.
export function createAuthorServer({ root = checkout, commentsDir = authoringDir(), playtestDir = localPlaytestDir() } = {}) {
  root = resolve(root);
  let feedback;
  const server = createServer(async (req, res) => {
    for (const [name, value] of Object.entries(securityHeaders)) res.setHeader(name, value);
    try {
      const path = req.url.split('?', 1)[0];
      // A name that resolves to loopback must not reach the write routes (DNS rebinding).
      const { port } = req.socket.address();
      const hosts = [`${HOST}:${port}`, `localhost:${port}`];
      if (!hosts.includes(req.headers.host)) throw new RequestError(403, 'Host not allowed');
      if (req.headers.origin !== undefined && !hosts.some((host) => req.headers.origin === `http://${host}`)) {
        throw new RequestError(403, 'Origin not allowed');
      }
      if (path === '/__playtest') {
        feedback ??= createPlaytestServer({ dataDir: playtestDir });
        return feedback.emit('request', req, res);
      }
      const file = fileRoute.exec(path)?.[1];
      if (file && req.method === 'PUT') {
        const value = await readJson(req);
        res.setHeader('ETag', saveShift(root, file, value, req.headers['if-match'], commentsDir));
        return json(res, 200, { ok: true });
      }
      if (path === '/author/api/comments' && req.method === 'POST') return json(res, 201, addComment(root, commentsDir, await readJson(req)));
      if (path === '/author/api/comments/queue' && req.method === 'POST') return json(res, 200, queueComments(commentsDir, await readJson(req)));
      const [, id, action] = /^\/author\/api\/comments\/([\w-]+)\/(review|playtest|screenshot|accept|reply|discard)$/.exec(path) ?? [];
      if (['accept', 'reply', 'discard'].includes(action) && req.method === 'POST') {
        const body = await readJson(req);
        return json(res, 200, action === 'accept' ? await accept(root, commentsDir, id, body.sha) : answerComment(commentsDir, id, action, body));
      }
      if (req.method !== 'GET') throw new RequestError(405, 'Method not allowed');
      const scheme = new URLSearchParams(req.url.slice(path.length)).get('scheme') === 'dark' ? 'dark' : 'light';
      if (action === 'review') return json(res, 200, await review(root, commentsDir, id, scheme));
      if (action === 'playtest') return json(res, 200, await playtest(root, commentsDir, id, scheme));
      if (action === 'screenshot') {
        const png = screenshot(commentsDir, id);
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
        return res.end(png);
      }
      if (editorAliases.has(path) || path === '/author') {
        res.writeHead(302, { Location: `${path === '/author' ? '/author/' : '/editor/'}${req.url.slice(path.length)}` });
        return res.end();
      }
      if (path === '/author/api/comments') return json(res, 200, readComments(commentsDir));
      if (path === '/author/api/status') return json(res, 200, { tree: await treeState(root) });
      if (path === '/author/board.html') {
        // The game's page with the board script ahead of the game's, framed by the editor.
        const page = (await readFile(join(root, 'editor/app/index.html'), 'utf8'))
          .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '<base href="/editor/">')
          .replace('<script type="module"', '<link rel="stylesheet" href="/author/board.css">\n<script type="module" src="/author/dist/app/author/board.js"></script>\n<script type="module"');
        res.setHeader('X-Frame-Options', 'SAMEORIGIN');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
          'Content-Security-Policy': pagePolicy.replace("base-uri 'none'", "base-uri 'self'").replace("frame-ancestors 'none'", "frame-ancestors 'self'") });
        return res.end(page);
      }
      const own = /^\/author\/(style\.css|board\.css|play\.html|dist\/(?:[\w-]+\/)*[\w.-]+\.js)$/.exec(path)?.[1];
      const asset = file ? `/campaign/${file}` : own ? `/editor/app/author/${own}`
        : path === '/author/' ? '/editor/app/author/index.html' : assetFor(path);
      if (!asset) throw new RequestError(404, 'Not found');
      let body = await readFile(join(root, asset));
      if (asset === assetFor('/editor/')) body = body.toString('utf8').replace('<head>', `<head>\n${playtestTag}\n${freePlayTag}`);
      if (file) res.setHeader('ETag', versionOf(body));
      return send(res, 200, media[extname(asset)], body);
    } catch (error) {
      if (res.destroyed) return;
      if (!req.complete) res.setHeader('Connection', 'close');
      if (error instanceof RequestError || error instanceof ReviewError) return json(res, error.status, { error: error.message, ...error.details });
      if (error.code === 'ENOENT') return json(res, 404, { error: 'Not found' });
      console.error(error);
      json(res, 500, { error: error.message });
    }
  });
  server.on('close', () => feedback?.close());
  return server;
}

export async function listenOnLoopback(server, port, host = HOST) {
  if (host !== HOST) throw new Error(`The author server listens on ${HOST} only, not ${host}`);
  server.listen(port, host);
  await once(server, 'listening');
  return `http://${host}:${server.address().port}`;
}

if (process.argv[1] && await realpath(process.argv[1]).catch(() => null) === fileURLToPath(import.meta.url)) {
  const { values: { port, 'data-dir': playtestDir = localPlaytestDir() } } = parseArgs({ options: {
    port: { type: 'string', default: '8010' }, 'data-dir': { type: 'string' },
  } });
  expirePlaytest();
  const origin = await listenOnLoopback(createAuthorServer({ playtestDir }), Number(port));
  console.log(`Game: ${origin}/editor/\nCampaign editor: ${origin}/author/`);
}
