import assert from 'node:assert/strict';
import { once } from 'node:events';
import { cp, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createAuthorServer, listenOnLoopback } from './author-server.mjs';
import { formatChapter } from './campaign/format.mjs';
import { createPlaytestServer } from './playtest-server.mjs';

const source = new URL('campaign/', import.meta.url);

// An author server over a scratch copy of the campaign files.
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'pf-author-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await cp(source, join(root, 'campaign'), { recursive: true, filter: (path) => !path.endsWith('.mjs') });
  await cp(new URL('editor/app/author/', import.meta.url), join(root, 'editor/app/author'), { recursive: true });
  const server = createAuthorServer({ root });
  const origin = await listenOnLoopback(server, 0);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const read = (name) => readFile(join(root, 'campaign', name), 'utf8');
  const put = (name, value, headers) => fetch(`${origin}/author/api/file/campaign/${name}`, {
    method: 'PUT', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(value),
  });
  return { origin, read, put };
}

test('every shift file is in house style', async () => {
  const names = (await readdir(source, { recursive: true })).filter((name) => name.endsWith('.json') && !name.endsWith('campaign.json'));
  assert.ok(names.length > 10);
  for (const name of names) {
    const text = await readFile(new URL(name, source), 'utf8');
    assert.equal(formatChapter(JSON.parse(text)), text, name);
  }
});

test('a save writes the shift and refreshes the outline', async (t) => {
  const { origin, read, put } = await fixture(t);
  const served = await fetch(`${origin}/author/api/file/campaign/implication.json`);
  const shift = await served.json();
  const before = await read('implication.json');
  assert.equal((await put('implication.json', shift)).status, 200);
  assert.equal(await read('implication.json'), before);

  shift.levels[1].title = 'Choose the proof';
  const response = await put('implication.json', shift, { origin });
  assert.equal(response.status, 200, await response.text());
  assert.equal(await read('implication.json'), before.replace('"Pick the proof"', '"Choose the proof"'));
  assert.match(await read('campaign.json'), /\{ "id": "deliver", "title": "Choose the proof" \}/);
  assert.equal((await fetch(`${origin}/author/`)).status, 200);
});

test('an invalid save names the field and changes nothing', async (t) => {
  const { read, put } = await fixture(t);
  const before = await read('implication.json');
  const manifest = await read('campaign.json');
  const rejects = async (change, pattern) => {
    const shift = JSON.parse(before);
    shift.title = 'Changed';
    change(shift);
    const response = await put('implication.json', shift);
    assert.equal(response.status, 422);
    assert.match((await response.json()).error, pattern);
  };
  await rejects((s) => { s.levels[0].kind = 'lemma'; }, /levels\[0\] \(first_delivery\)\.kind/);
  await rejects((s) => { s.levels[0].solution = 'nothing'; }, /Implication\/first_delivery: solution: /);
  await rejects((s) => { s.id = 'Propositional'; }, /implication\.json\.id: propositional\.json/);
  await rejects((s) => { s.scenes = [{ id: 'a', before: 'deliver', title: 'A', beats: [{ text: 'B.', board: { statement: '(p q : Prop) (hq : q) : p', term: 'hq' } }] }]; },
    /scenes\[0\] \(a\)\.beats\[0\]\.board\.term: /);
  assert.equal(await read('implication.json'), before);
  assert.equal(await read('campaign.json'), manifest);
});

test('only loopback requests to listed shifts can save', async (t) => {
  const { origin, put } = await fixture(t);
  await assert.rejects(listenOnLoopback(createAuthorServer(), 0, '0.0.0.0'), /127\.0\.0\.1 only/);
  await assert.rejects(listenOnLoopback(createAuthorServer(), 0, '::'), /127\.0\.0\.1 only/);
  assert.equal((await put('campaign.json', {})).status, 404);
  assert.equal((await put('new.json', {})).status, 404);
  assert.equal((await put('implication.json', {}, { origin: 'http://example.org' })).status, 403);
  assert.equal((await put('implication.json', {}, { 'content-type': 'text/plain' })).status, 415);
  const rebound = request(`${origin}/author/`, { headers: { host: 'example.org' } });
  rebound.end();
  const [response] = await once(rebound, 'response');
  response.resume();
  assert.equal(response.statusCode, 403);
});

test('the playtest server serves nothing of the author tool', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'pf-author-playtest-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const server = createPlaytestServer({ dataDir });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  for (const path of ['/author', '/author/', '/author/api/file/campaign/implication.json', '/editor/author/index.html', '/editor/app/author/index.html']) {
    assert.equal((await fetch(`${origin}${path}`)).status, 404, path);
    assert.equal((await fetch(`${origin}${path}`, { method: 'PUT' })).status, 405, path);
  }
});
