import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createPlaytestServer } from './playtest-server.mjs';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aGl0AAAAASUVORK5CYII=';
const common = {
  browserId: 'f0e3d28a-488c-4037-bacc-7042cf23efe1',
  level: { chapterId: 'Propositional', levelId: 'deliver' },
  floor: { nodes: [], wires: [] },
};
const solved = { ...common, type: 'solved', elapsedMs: 123.5, edits: 2 };

async function fixture(t, prefix = join(tmpdir(), 'pf-playtest-'), options = {}) {
  const dataDir = await mkdtemp(prefix);
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const server = createPlaytestServer({ dataDir, ...options });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}`;
  const endpoint = `${url}/__playtest`;
  const post = (body, headers) => fetch(endpoint, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  return { dataDir, url, endpoint, post };
}

test('stores only event data and writes the screenshot separately with private permissions', async (t) => {
  const { dataDir, url, endpoint, post } = await fixture(t);
  const probe = await fetch(endpoint);
  assert.equal(probe.status, 200);
  assert.deepEqual(await probe.json(), { enabled: true });
  const events = [
    solved,
    { ...common, type: 'floor-error', errors: ['a wire has the wrong type'] },
    { ...common, type: 'runtime-error', level: null, floor: null, message: 'render failed' },
    { ...common, type: 'feedback', level: null, floor: null, text: 'Hard to see the wire', contact: 'tester@example.net' },
    { ...common, type: 'feedback', text: 'Text only' },
  ];
  for (const event of events) {
    const response = await post({
      ...event,
      level: event.level && { ...event.level, extra: 'discard' },
      ...(event.text !== 'Text only' ? { screenshot: `data:image/png;base64,${png}` } : {}),
      ua: 'untrusted', timestamp: 'untrusted', screenshotFile: '../untrusted.png',
    }, { origin: url, 'user-agent': 'secret', cookie: 'secret', referer: `${url}/secret` });
    assert.equal(response.status, 200, await response.text());
  }
  const log = join(dataDir, 'events.jsonl');
  const rows = (await readFile(log, 'utf8')).trimEnd().split('\n').map(JSON.parse);
  assert.equal(rows.length, events.length);
  let screenshotFile;
  for (const [i, { timestamp, ...record }] of rows.entries()) {
    assert.equal(new Date(timestamp).toISOString(), timestamp);
    if (record.text === 'Hard to see the wire') {
      ({ screenshotFile } = record);
      assert.match(screenshotFile, /^[a-f0-9-]{36}\.png$/);
      delete record.screenshotFile;
    }
    assert.deepEqual(record, events[i]);
  }
  const image = join(dataDir, screenshotFile);
  assert.deepEqual((await readdir(dataDir)).sort(), [screenshotFile, 'events.jsonl'].sort());
  assert.deepEqual(await readFile(image), Buffer.from(png, 'base64'));
  assert.equal((await stat(dataDir)).mode & 0o777, 0o700);
  for (const path of [image, log]) assert.equal((await stat(path)).mode & 0o777, 0o600);
});

test('rejects invalid, cross-origin, and oversized requests without writing files', async (t) => {
  const { dataDir, endpoint, post } = await fixture(t);
  for (const body of [null, { ...solved, browserId: 'bad' }, { ...solved, level: null },
    { ...solved, floor: [] }, { ...solved, edits: -1 }, { ...common, type: 'floor-error', errors: [1] },
    { ...common, type: 'feedback', text: 'hello', screenshot: 'data:image/png;base64,ZGF0YQ==' }]) {
    assert.equal((await post(body)).status, 400);
  }
  assert.equal((await post(solved, { origin: 'https://elsewhere.example' })).status, 403);
  assert.equal((await post(solved, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await fetch(endpoint, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{',
  })).status, 400);
  assert.equal((await post({ ...solved, padding: 'x'.repeat(4 * 1024 * 1024) })).status, 413);
  const chunkedStatus = await new Promise((resolve, reject) => {
    const req = request(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' } }, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on('error', reject);
    req.write(Buffer.alloc(4 * 1024 * 1024));
    req.end('!');
  });
  assert.equal(chunkedStatus, 413);
  assert.deepEqual(await readdir(dataDir), []);
});

test('serves editor assets but not storage even under the editor directory', async (t) => {
  const { dataDir, url, post } = await fixture(t, fileURLToPath(new URL('./editor/.playtest-test-', import.meta.url)), {
    origin: 'https://playtest.example',
  });
  assert.equal((await post(solved, { origin: url })).status, 403);
  assert.equal((await post(solved, { origin: 'https://playtest.example' })).status, 200);
  const marker = /<head>\n<meta name="proving-with-pipes-playtest" content="enabled">/;
  for (const path of ['/', '/editor', '/editor/', '/editor/index.html']) {
    const page = await fetch(`${url}${path}`);
    assert.equal(page.status, 200, path);
    if (path !== '/editor/index.html') assert.equal(page.url, `${url}/editor/`);
    assert.match(await page.text(), marker);
  }
  const onDisk = await readFile(new URL('./editor/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(onDisk, /proving-with-pipes-playtest/);
  assert.match((await fetch(`${url}/editor/app.mjs`)).headers.get('content-type'), /^text\/javascript/);
  assert.equal((await fetch(`${url}/campaign/campaign.json`)).status, 200);
  for (const path of [`/editor/${basename(dataDir)}/events.jsonl`, '/editor/.%2e/playtest-server.mjs',
    '/editor/%2e%2e%2fplaytest-server.mjs', '/.git', '/editor/editor.test.mjs']) {
    assert.equal((await fetch(`${url}${path}`)).status, 404, path);
  }
});
