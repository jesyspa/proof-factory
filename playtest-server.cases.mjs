import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { attemptCounters, maxBoxCommentLength, maxFeedbackBoxes } from './playtest/playtest-schema.mjs';
import { createPlaytestServer, listenOnSocket } from './playtest-server.mjs';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aGl0AAAAASUVORK5CYII=';
const common = {
  browserId: 'f0e3d28a-488c-4037-bacc-7042cf23efe1',
  campaign: 'main',
  level: { chapterId: 'Propositional', levelId: 'deliver' },
  floor: { nodes: [], wires: [] },
};
const solved = { ...common, type: 'solved', elapsedMs: 123.5, edits: 2, lean: 'def idNat (n : Nat) := n\n' };

async function fixture(t, prefix = join(tmpdir(), 'pf-playtest-'), { seed, ...options } = {}) {
  const dataDir = await mkdtemp(prefix);
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  await seed?.(dataDir);
  const server = createPlaytestServer({ dataDir, ...options });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}`;
  const endpoint = `${url}/__playtest`;
  const post = (body, headers) => fetch(endpoint, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
  });
  return { server, dataDir, url, endpoint, post };
}

test('stores only event data and writes the screenshot separately with private permissions', async (t) => {
  const { dataDir, url, endpoint, post } = await fixture(t);
  const probe = await fetch(endpoint);
  assert.equal(probe.status, 200);
  assert.deepEqual(await probe.json(), { enabled: true });
  const events = [
    solved,
    { ...common, type: 'floor-error', errors: ['a wire has the wrong type'], lean: 'def wrong : Nat := true\n' },
    { ...common, type: 'floor-error', errors: ['a wire is missing'] },
    { ...common, campaign: 'cub-fp-2026', type: 'runtime-error', level: null, floor: null, message: 'render failed' },
    { ...common, type: 'feedback', level: null, floor: null, text: 'Hard to see the wire', contact: 'tester@example.net' },
    { ...common, type: 'feedback', text: 'Text only' },
    { ...common, campaign: 'draft', type: 'feedback', text: 'About the draft' },
  ];
  for (const event of events) {
    const response = await post({
      ...event,
      ...(event === solved ? { campaign: undefined } : {}),
      level: event.level && { ...event.level, extra: 'discard' },
      ...(event.text !== 'Text only' && event.campaign !== 'draft' ? { screenshot: `data:image/png;base64,${png}` } : {}),
      ...(event.type === 'feedback' || event.type === 'runtime-error' ? { lean: 'discard' } : {}),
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

test('stores only screenshot box fields and rejects invalid boxes before writing attachments', async (t) => {
  const { dataDir, post } = await fixture(t);
  const feedback = { ...common, type: 'feedback', text: 'Feedback', screenshot: `data:image/png;base64,${png}` };
  const box = { x: 0, y: 0, width: 1, height: 1, comment: 'The pixel' };
  for (const body of [
    { ...feedback, screenshot: undefined, annotations: [box] },
    { ...feedback, screenshot: undefined, floor: null, rating: 'hard', annotations: [box] },
    ...[null, {}, [null], Array(maxFeedbackBoxes + 1).fill(box), [{ ...box, x: -1 }],
      [{ ...box, x: 0.5 }], [{ ...box, width: 0 }], [{ ...box, y: 1 }], [{ ...box, width: 2 }],
      [{ ...box, comment: null }], [{ ...box, comment: 'x'.repeat(maxBoxCommentLength + 1) }]]
      .map((annotations) => ({ ...feedback, annotations })),
  ]) {
    const response = await post(body);
    assert.equal(response.status, 400);
    assert.match((await response.json()).code, /^invalid-(annotation|chapter-feedback-attachments)/);
  }
  for (const annotations of [undefined, [{ ...box, comment: '  ' }]]) {
    const response = await post({ ...feedback, text: undefined, annotations });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, 'invalid-text');
  }
  assert.deepEqual(await readdir(dataDir), []);
  const response = await post({ ...feedback, text: undefined, annotations: [{ ...box, privateField: 'discard' }] });
  assert.equal(response.status, 200, await response.text());
  const record = JSON.parse(await readFile(join(dataDir, 'events.jsonl'), 'utf8'));
  assert.equal(record.text, undefined);
  assert.deepEqual(record.annotations, [box]);
});

test('stores only allowlisted attempt counters, problem codes and dimensions', async (t) => {
  const { dataDir, post } = await fixture(t);
  const { browserId, campaign, level } = common;
  const attempt = { browserId, campaign, level, type: 'level-attempt', outcome: 'left', elapsedMs: 123, edits: 2,
    counters: { ...Object.fromEntries(attemptCounters.map((key) => [key, 0])), hintPresses: 2 }, finalZoom: 0.75,
    window: { width: 1440, height: 900 }, hintActions: { highlight: 1, apply: 1 }, problemAppearances: { 'wire-socket': 2 }, remainingProblems: { 'wire-socket': 1 } };
  for (const body of [{ ...attempt, floor: { secret: 'do not log' } },
    { ...attempt, hintActions: { 'private player name': 2 } },
    { ...attempt, hintActions: { highlight: 1 } },
    { ...attempt, problemAppearances: { 'private player name': 1 } },
    { ...attempt, remainingProblems: { 'wire-socket': 'private player name' } }]) {
    assert.equal((await post(body)).status, 400);
  }
  assert.equal((await post({ ...attempt, text: 'discard', window: { ...attempt.window, extra: 'discard' } })).status, 200);
  const { timestamp, ...saved } = JSON.parse(await readFile(join(dataDir, 'events.jsonl'), 'utf8'));
  assert.deepEqual(saved, attempt);
});

test('startup retention preserves recent rows and reclaims old records and screenshots before appending', async (t) => {
  const clock = Date.now();
  const cutoff = clock - 90 * 86_400_000;
  const [expiredImage, keptImage] = ['11111111-aaaa-aaaa-aaaa-aaaaaaaaaaaa.png', '22222222-aaaa-aaaa-aaaa-aaaaaaaaaaaa.png'];
  const row = (time, screenshotFile) => JSON.stringify({ ...common, type: 'feedback', text: 'Feedback',
    timestamp: new Date(time).toISOString(), screenshotFile });
  const recent = row(cutoff, keptImage);
  const existing = `${row(cutoff - 1, expiredImage)}\n${recent}\n`;
  const { dataDir, post } = await fixture(t, undefined, {
    now: () => clock, maxStorage: Buffer.byteLength(existing) + 2,
    async seed(dir) {
      await writeFile(join(dir, 'events.jsonl'), existing, { mode: 0o600 });
      await writeFile(join(dir, expiredImage), 'x');
      await writeFile(join(dir, keptImage), 'x');
    },
  });
  const vote = { ...common, type: 'feedback', floor: null, rating: 'about-right' };
  const response = await post(vote);
  assert.equal(response.status, 200, await response.text());
  const path = join(dataDir, 'events.jsonl');
  const [preserved, appended] = (await readFile(path, 'utf8')).trimEnd().split('\n');
  assert.equal(preserved, recent);
  assert.deepEqual(JSON.parse(appended), { timestamp: JSON.parse(appended).timestamp, ...vote });
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.deepEqual((await readdir(dataDir)).sort(), [keptImage, 'events.jsonl'].sort());
});

test('repairs malformed log rows and unterminated tails before appending', async (t) => {
  const clock = Date.now();
  const recent = JSON.stringify({ timestamp: new Date(clock).toISOString(), ...solved });
  const expired = JSON.stringify({ timestamp: new Date(clock - 91 * 86_400_000).toISOString(), ...solved });
  for (const [name, existing] of [
    ['truncated row', `${expired}\n${recent}\n{"timestamp":null}\n{"timestamp":`],
    ['missing final newline', recent],
  ]) {
    await t.test(name, async (t) => {
      const { dataDir, post } = await fixture(t, undefined, {
        now: () => clock,
        async seed(dir) {
          await writeFile(join(dir, 'events.jsonl'), existing, { mode: 0o600 });
        },
      });
      const response = await post(solved);
      assert.equal(response.status, 200, await response.text());
      const log = await readFile(join(dataDir, 'events.jsonl'), 'utf8');
      const lines = log.split('\n');
      assert.equal(lines.pop(), '');
      const appended = JSON.parse(lines.pop());
      assert.deepEqual(lines, [recent]);
      assert.deepEqual(appended, { timestamp: appended.timestamp, ...solved });
    });
  }
});

test('rejects an upload while all submission slots are occupied and accepts one after release', async (t) => {
  const { server, endpoint, post } = await fixture(t, undefined, { maxActiveSubmissions: 1 });
  const body = JSON.stringify(solved);
  const started = once(server, 'request');
  const upload = request(endpoint, {
    method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
  });
  t.after(() => upload.destroy());
  const result = once(upload, 'response');
  upload.flushHeaders();
  try {
    await started;
    const busy = await post(solved);
    assert.equal(busy.status, 503);
    assert.equal(busy.headers.get('retry-after'), '1');
    await busy.text();
    upload.end(body);
    const [response] = await result;
    response.resume();
    assert.equal(response.statusCode, 200);
    assert.equal((await post(solved)).status, 200);
  } finally {
    upload.destroy();
  }
});

test('rejects invalid, cross-origin, and oversized requests without writing files', async (t) => {
  const { dataDir, endpoint, post } = await fixture(t);
  for (const body of [null, { ...solved, browserId: 'bad' }, { ...solved, level: null },
    { ...solved, campaign: 'unknown' }, { ...solved, campaign: null },
    { ...solved, floor: [] }, { ...solved, edits: -1 }, { ...solved, lean: {} },
    { ...common, type: 'floor-error', errors: [1] }, { ...common, type: 'floor-error', errors: [], lean: '\n' },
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

test('serves the editor and campaign at their public paths', async (t) => {
  const { url, post } = await fixture(t, undefined, { origin: 'https://playtest.example' });
  assert.equal((await post(solved, { origin: url })).status, 403);
  assert.equal((await post(solved, { origin: 'https://playtest.example' })).status, 200);
  const marker = /<head>\n<meta name="proving-with-pipes-playtest" content="enabled">/;
  for (const path of ['/editor/', '/editor/index.html']) {
    const page = await fetch(`${url}${path}`);
    assert.equal(page.status, 200, path);
    const html = await page.text();
    assert.match(html, marker);
    assert.match(html, /src="dist\/app\/main\.js"/);
  }
  assert.match((await fetch(`${url}/editor/style.css`)).headers.get('content-type'), /^text\/css/);
  assert.equal((await fetch(`${url}/editor/fonts/inter.woff2`)).status, 200);
  const query = '?campaign=cub-fp-2026&example=a%2Bb';
  for (const path of ['/', '/editor', '/next', '/next/', '/next/app', '/next/app/', '/next/app/index.html']) {
    const redirect = await fetch(`${url}${path}${query}`, { redirect: 'manual' });
    assert.equal(redirect.status, 302, path);
    assert.equal(redirect.headers.get('location'), `/editor/${query}`, path);
  }
  for (const dir of ['campaign', 'campaign/cub-fp-2026']) {
    const manifest = await fetch(`${url}/${dir}/campaign.json`);
    assert.equal(manifest.status, 200, dir);
    for (const file of (await manifest.json()).chapters) {
      const shift = await fetch(`${url}/${dir}/${file}`);
      assert.equal(shift.status, 200, shift.url);
      assert.match(shift.headers.get('content-type'), /^application\/json/);
      await shift.json();
    }
  }
  for (const path of ['/editor/events.jsonl', '/editor/.%2e/playtest-server.mjs',
    '/editor/%2e%2e%2fplaytest-server.mjs', '/.git', '/editor/app.mjs', '/editor/specimen.html',
    '/editor/main.ts', '/editor/app/dist/app/main.js', '/editor/app/style.css', '/editor/app/main.ts',
    '/editor/package.json', '/test-support/browser-smoke.mjs', '/playtest/playtest-schema.mjs',
    '/author', '/author/', '/author/api/file/campaign/implication.json', '/editor/author/index.html', '/editor/app/author/index.html']) {
    assert.equal((await fetch(`${url}${path}`)).status, 404, path);
  }
  assert.equal((await fetch(`${url}/author/api/file/campaign/implication.json`, { method: 'PUT' })).status, 405);
});

test('sends security headers and a script-blocking policy for pages', async (t) => {
  const { url, endpoint } = await fixture(t);
  for (const path of ['/editor/', '/editor/style.css', '/nowhere']) {
    const response = await fetch(`${url}${path}`);
    assert.equal(response.headers.get('x-frame-options'), 'DENY', path);
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer', path);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff', path);
  }
  const policy = (await fetch(`${url}/editor/`)).headers.get('content-security-policy');
  assert.match(policy, /script-src 'self';/);
  assert.match(policy, /frame-ancestors 'none'/);
  assert.equal((await fetch(endpoint)).headers.get('content-security-policy'), null);
});

test('limits submissions per client and in total, keying on the proxy address only when trusted', async (t) => {
  let clock = 0;
  const limits = {
    clientEvents: { burst: 2, perSecond: 1 },
    clientBytes: { burst: 1e6, perSecond: 1e6 },
    totalBytes: { burst: 1e6, perSecond: 1e6 },
  };
  const trusted = await fixture(t, undefined, { limits, trustProxy: true, now: () => clock });
  const from = (ip) => ({ 'x-forwarded-for': `203.0.113.9, ${ip}` });
  assert.equal((await trusted.post(solved, from('198.51.100.1'))).status, 200);
  assert.equal((await trusted.post(solved, from('198.51.100.1'))).status, 200);
  assert.equal((await trusted.post(solved, from('198.51.100.1'))).status, 429);
  assert.equal((await trusted.post(solved, from('198.51.100.2'))).status, 200);
  clock += 1000;
  assert.equal((await trusted.post(solved, from('198.51.100.1'))).status, 200);

  const direct = await fixture(t, undefined, { limits, now: () => clock });
  for (const [i, ip] of ['198.51.100.1', '198.51.100.2', '198.51.100.3'].entries()) {
    assert.equal((await direct.post(solved, from(ip))).status, i < 2 ? 200 : 429);
  }

  const size = Buffer.byteLength(JSON.stringify(solved));
  const total = await fixture(t, undefined, {
    trustProxy: true, now: () => clock,
    limits: { ...limits, clientEvents: { burst: 10, perSecond: 1 }, totalBytes: { burst: size * 2, perSecond: 0 } },
  });
  for (const [i, ip] of ['198.51.100.1', '198.51.100.2', '198.51.100.3'].entries()) {
    assert.equal((await total.post(solved, from(ip))).status, i < 2 ? 200 : 503);
  }
  const rows = (await readFile(join(total.dataDir, 'events.jsonl'), 'utf8')).trimEnd().split('\n');
  assert.equal(rows.length, 2);
  assert.doesNotMatch(rows.join('\n'), /198\.51|203\.0/);
});

test('refuses events once the data directory reaches its storage cap', async (t) => {
  const size = Buffer.byteLength(JSON.stringify({ timestamp: new Date().toISOString(), ...solved }));
  const { dataDir, post } = await fixture(t, undefined, { maxStorage: size * 2 + 10 });
  assert.equal((await post(solved)).status, 200);
  assert.equal((await post(solved)).status, 200);
  const before = await readFile(join(dataDir, 'events.jsonl'));
  const full = await post({ ...common, type: 'feedback', text: 'hi', screenshot: `data:image/png;base64,${png}` });
  assert.equal(full.status, 507);
  assert.deepEqual(await readFile(join(dataDir, 'events.jsonl')), before);
  assert.deepEqual(await readdir(dataDir), ['events.jsonl']);
  // The event fits without the source, but the source's encoded bytes count.
  const capped = await fixture(t, undefined, { maxStorage: size - 1 });
  assert.equal((await capped.post(solved)).status, 507);
  assert.equal((await capped.post({ ...solved, lean: undefined })).status, 200);
});

test('escapes terminal and bidi control characters in the log', async (t) => {
  const { dataDir, post } = await fixture(t);
  const text = 'a\u001b[2Jb\u009b31mc\u202ed\u2028e';
  assert.equal((await post({ ...common, type: 'feedback', text, contact: '<script>x</script>' })).status, 200);
  const line = await readFile(join(dataDir, 'events.jsonl'), 'utf8');
  assert.doesNotMatch(line, /[\u001b\u009b\u202e\u2028]/);
  assert.equal(JSON.parse(line).text, text);
});

test('listens on a Unix socket with group access, replacing a stale socket but no other file', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'pf-socket-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const socket = join(dir, 'http.sock');
  const serve = async () => {
    const server = createPlaytestServer({ dataDir: dir, origin: 'https://lean.example.org' });
    await listenOnSocket(server, socket);
    return server;
  };
  const stale = await serve();
  t.after(() => new Promise((resolve) => stale.close(resolve)));
  const server = await serve();
  t.after(() => new Promise((resolve) => server.close(resolve)));
  assert.equal((await stat(socket)).mode & 0o777, 0o660);
  const status = await new Promise((resolve, reject) => {
    request({ socketPath: socket, path: '/__playtest' }, (response) => {
      response.resume();
      resolve(response.statusCode);
    }).on('error', reject).end();
  });
  assert.equal(status, 200);
  const file = join(dir, 'plain');
  await writeFile(file, '');
  await assert.rejects(listenOnSocket(createPlaytestServer({ dataDir: dir }), file), { code: 'ENOTSOCKET' });
});
