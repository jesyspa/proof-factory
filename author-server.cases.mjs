import assert from 'node:assert/strict';
import { once } from 'node:events';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fixtureGit } from './test-support/git.mjs';
import { nightlyTest } from './test-support/nightly.ts';
import { drawRecorded } from './author-review.mjs';
import { createAuthorServer, listenOnLoopback } from './author-server.mjs';
import { anchoredText, readComments, retention } from './campaign/comments.mjs';
import { importFeedback } from './campaign/import-feedback.mjs';
import { maxBoardBytes } from './playtest/playtest-schema.mjs';
import { formatChapter } from './campaign/format.mjs';
import { addJob, addScene, deleteJob, deleteScene, identities, move, renameJob, renameScene, rows, setField, setKey, toggled } from './editor/app/author/model.ts';
import { PALETTES } from './editor/app/canvas/theme.ts';
import { drawBoard } from './editor/app/scenes/draw.ts';
import { Shift } from './editor/level.ts';
import { outlineOf, parseChapter } from './campaign/schema.mjs';

const source = new URL('campaign/', import.meta.url);

async function copyCampaign(root) {
  await cp(source, join(root, 'campaign'), { recursive: true, filter: (path) => !path.endsWith('.mjs') });
  const shell = join(root, 'editor/app/author');
  await mkdir(shell, { recursive: true });
  await cp(new URL('editor/app/author/index.html', import.meta.url), join(shell, 'index.html'));
}

// An author server with its own files and comments.
async function fixture(t, options, setup = copyCampaign) {
  const root = await mkdtemp(join(tmpdir(), 'pf-author-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await setup(root);
  const server = createAuthorServer({ root, commentsDir: join(root, 'comments'), playtestDir: join(root, 'playtest'), ...options });
  const origin = await listenOnLoopback(server, 0);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const read = (name) => readFile(join(root, 'campaign', name), 'utf8');
  const put = (name, value, headers) => fetch(`${origin}/author/api/file/campaign/${name}`, {
    method: 'PUT', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(value),
  });
  return { origin, read, put, root };
}

test('every shift file is in house style', async () => {
  const names = (await readdir(source, { recursive: true })).filter((name) => name.endsWith('.json') && !name.endsWith('campaign.json'));
  assert.ok(names.length > 10);
  for (const name of names) {
    const text = await readFile(new URL(name, source), 'utf8');
    assert.equal(formatChapter(JSON.parse(text)), text, name);
  }
});

test('the game it serves offers feedback and records it', async (t) => {
  const { origin, root } = await fixture(t);
  await cp(new URL('editor/app/index.html', import.meta.url), join(root, 'editor/app/index.html'));
  assert.match(await (await fetch(`${origin}/editor/`)).text(), /<meta name="proving-with-pipes-playtest" content="enabled">/);
  assert.deepEqual(await (await fetch(`${origin}/__playtest`)).json(), { enabled: true });
  const sent = await fetch(`${origin}/__playtest`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(sent.status, 400);
  await readdir(join(root, 'playtest')); // created for the submission
});

test('author saves only openable, unsolved wired starts', async (t) => {
  const chapter = {
    id: 'apply', title: 'Apply', intro: 'A function takes an input.',
    levels: [{
      id: 'use', title: 'Use an input', intro: 'A function takes an input.', kind: 'theorem',
      statement: '(P : Prop) (h : P → P) (p : P) (n : Nat) : P', solution: 'h p',
      allows: { constants: [], match: false, self: false, blueprint: false, build: true, lambda: false },
    }],
  };
  const { origin, read, put } = await fixture(t, {}, async (root) => {
    const dir = join(root, 'campaign');
    await mkdir(join(dir, 'sandbox'), { recursive: true });
    const write = (file, value) => writeFile(join(dir, file), JSON.stringify(value));
    const sandbox = { ...chapter, id: 'sandbox' };
    await Promise.all([
      write('apply.json', chapter), write('sandbox/sandbox.json', sandbox),
      write('campaign.json', { title: 'Main', chapters: ['apply.json'], outline: [outlineOf(chapter)] }),
      write('sandbox/campaign.json', { title: 'Sandbox', chapters: ['sandbox.json'], outline: [outlineOf(sandbox)] }),
    ]);
  });
  const partial = { id: 'step', kind: 'built', x: 0, y: 0, inputs: { fn: '@h' }, delivers: true };
  const withStart = (block) => ({ ...chapter, levels: [{ ...chapter.levels[0], startingBlocks: [block] }] });
  const response = await put('apply.json', withStart(partial));
  assert.equal(response.status, 200, await response.text());
  const reloaded = await fetch(`${origin}/author/api/file/campaign/apply.json`);
  assert.equal(reloaded.status, 200);
  assert.equal(reloaded.headers.get('etag'), response.headers.get('etag'));
  const saved = await reloaded.text();
  assert.deepEqual(JSON.parse(saved).levels[0].startingBlocks, [partial]);

  for (const [inputs, code] of [
    [{ fn: 'missing' }, 'unopenable-start'],
    [{ fn: '@h', 'arg:0': '@n' }, 'unopenable-start'],
    [{ fn: '@h', 'arg:0': '@p' }, 'solved-start'],
  ]) {
    const refused = await put('apply.json', withStart({ ...partial, inputs }));
    const result = await refused.json();
    assert.equal(refused.status, 422, code);
    assert.deepEqual({ code: result.code, job: result.job, field: result.field }, { code, job: 'use', field: 'startingBlocks' });
    assert.equal(await read('apply.json'), saved);
  }
});

test('the tree orders jobs with their scenes and moves them', async () => {
  const chapter = JSON.parse(await readFile(new URL('fixtures/scenes.json', source), 'utf8'));
  const ids = () => rows(chapter).map((row) => row.id ?? row.kind);
  const start = ids();
  const [first, second] = rows(chapter).filter((row) => row.kind === 'job');
  const scene = rows(chapter).find((row) => row.kind === 'scene');
  assert.equal(start.indexOf(scene.id) + 1, start.indexOf(first.id));
  assert.equal(move(chapter, second, first), null);
  assert.deepEqual(chapter.levels.slice(0, 2).map((l) => l.id), [second.id, first.id]);
  assert.equal(ids().indexOf(scene.id) + 1, ids().indexOf(first.id));
  assert.equal(move(chapter, scene, rows(chapter).findLast((row) => row.kind !== 'job')).code, 'scene-taken');
  chapter.scenes = chapter.scenes.filter((s) => s.before !== 'end');
  assert.equal(move(chapter, scene, rows(chapter).at(-1)), null);
  assert.equal(chapter.scenes.find((s) => s.id === scene.id).before, 'end');
});
