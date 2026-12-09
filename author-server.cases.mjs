import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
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
import { parseChapter } from './campaign/schema.mjs';

const source = new URL('campaign/', import.meta.url);

// An author server over a scratch copy of the campaign files.
async function fixture(t, options) {
  const root = await mkdtemp(join(tmpdir(), 'pf-author-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await cp(source, join(root, 'campaign'), { recursive: true, filter: (path) => !path.endsWith('.mjs') });
  await cp(new URL('editor/app/author/', import.meta.url), join(root, 'editor/app/author'), { recursive: true });
  const server = createAuthorServer({ root, playtestDir: join(root, 'playtest'), ...options });
  const origin = await listenOnLoopback(server, 0);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const read = (name) => readFile(join(root, 'campaign', name), 'utf8');
  const put = (name, value, headers) => fetch(`${origin}/author/api/file/campaign/${name}`, {
    method: 'PUT', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(value),
  });
  return { origin, read, put, root };
}

test('every shift file is in house style', async () => {
  const names = (await readdir(source, { recursive: true })).filter((name) => name.endsWith('.json') && !name.endsWith('campaign.json') && name !== 'classic.json');
  assert.ok(names.length > 10);
  for (const name of names) {
    const text = await readFile(new URL(name, source), 'utf8');
    assert.equal(formatChapter(JSON.parse(text)), text, name);
  }
});

// Cuts the shift down to its first two jobs and their scenes, so saves stay cheap.
async function cutImplication({ read, root }) {
  const shift = JSON.parse(await read('implication.json'));
  shift.levels = shift.levels.slice(0, 2);
  shift.scenes = shift.scenes.filter((scene) => shift.levels.some((job) => job.id === scene.before));
  await writeFile(join(root, 'campaign/implication.json'), formatChapter(shift));
}

test('the game it serves offers feedback and records it', async (t) => {
  const { origin, root } = await fixture(t);
  await cp(new URL('editor/app/index.html', import.meta.url), join(root, 'editor/app/index.html'));
  assert.match(await (await fetch(`${origin}/editor/`)).text(), /<meta name="proving-with-pipes-playtest" content="enabled">/);
  assert.deepEqual(await (await fetch(`${origin}/__playtest`)).json(), { enabled: true });
  const sent = await fetch(`${origin}/__playtest`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(sent.status, 400);
  await readdir(join(root, 'playtest')); // created for the submission
});

test('a save writes the shift and refreshes the outline', async (t) => {
  const files = await fixture(t);
  const { origin, read, put } = files;
  await cutImplication(files);
  const served = await fetch(`${origin}/author/api/file/campaign/implication.json`);
  const shift = await served.json();
  const before = await read('implication.json');
  assert.equal((await put('implication.json', shift)).status, 200);
  assert.equal(await read('implication.json'), before);

  shift.levels[1].title = 'Choose the proof';
  const response = await put('implication.json', shift, { origin });
  assert.equal(response.status, 200, await response.text());
  assert.equal(await read('implication.json'), before.replace('"Pick the proof"', '"Choose the proof"'));
  assert.match(await read('classic.json'), /\{ "id": "deliver", "title": "Choose the proof" \}/);
  assert.equal((await fetch(`${origin}/author/`)).status, 200);
});

test('an invalid save names the field and changes nothing', async (t) => {
  const files = await fixture(t);
  const { read, put } = files;
  await cutImplication(files);
  const before = await read('implication.json');
  const manifest = await read('classic.json');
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
  // The names elaborate, but the proof is of the wrong proposition.
  await rejects((s) => { s.levels[1].solution = 'hq'; }, /Implication\/deliver: solution: /);
  await rejects((s) => { s.levels[1].outro = 'Lean calls this modus ponens.'; }, /Implication\/deliver: outro: “Lean”/);
  await rejects((s) => { delete s.levels[0].intro; delete s.scenes; }, /Implication\/first_delivery: intro: the welcome dialog needs/);
  await rejects((s) => { s.id = 'Propositional'; }, /implication\.json\.id: propositional\.json/);
  await rejects((s) => { s.scenes = [{ id: 'a', before: 'deliver', title: 'A', beats: [{ id: 'b', text: 'B.', board: { statement: '(p q : Prop) (hq : q) : p', term: 'hq' } }] }]; },
    /scenes\[0\] \(a\)\.beats\[0\]\.board\.term: /);
  assert.equal(await read('implication.json'), before);
  assert.equal(await read('classic.json'), manifest);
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

test('one edited field round-trips through the server', async (t) => {
  const { origin, read, put } = await fixture(t);
  const url = `${origin}/author/api/file/campaign/implication.json`;
  const loaded = await fetch(url);
  const version = loaded.headers.get('etag');
  const chapter = await loaded.json();
  const before = await read('implication.json');
  setField(chapter.levels[1], 'leanNote', 'A note.');
  const saved = await put('implication.json', chapter, { 'if-match': version });
  assert.equal(saved.status, 200, await saved.text());
  const reloaded = await fetch(url);
  assert.equal(reloaded.headers.get('etag'), saved.headers.get('etag'));
  assert.equal((await reloaded.json()).levels[1].leanNote, 'A note.');
  // The note's own line, and at most the comma before it.
  const lines = new Set(before.split('\n'));
  assert.ok((await read('implication.json')).split('\n').filter((line) => !lines.has(line)).length <= 2);

  const stale = await put('implication.json', chapter, { 'if-match': version });
  assert.equal(stale.status, 412);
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
  assert.match(move(chapter, scene, rows(chapter).findLast((row) => row.kind !== 'job')), /already has a scene/);
  chapter.scenes = chapter.scenes.filter((s) => s.before !== 'end');
  assert.equal(move(chapter, scene, rows(chapter).at(-1)), null);
  assert.equal(chapter.scenes.find((s) => s.id === scene.id).before, 'end');
});

test('jobs and scenes are added, deleted and renamed in place', async () => {
  const chapter = JSON.parse(await readFile(new URL('implication.json', source), 'utf8'));
  const [first, second] = chapter.levels;
  const added = addJob(chapter, first.id);
  assert.deepEqual([chapter.levels[1], added.id, addJob(chapter).id], [added, 'new_job', 'new_job_2']);
  assert.equal(addScene(chapter, added.id).id, 'new_scene');
  assert.match(addScene(chapter, added.id), /already has a scene/);
  assert.equal(deleteJob(chapter, added.id), null);
  assert.equal(chapter.scenes.find((s) => s.id === 'new_scene').before, second.id);
  assert.match(renameJob(chapter, first.id, second.id), /already a job/);
  assert.match(renameJob(chapter, first.id, 'hp'), /already use the name/);
  const lists = JSON.parse(await readFile(new URL('lists.json', source), 'utf8'));
  assert.match(renameJob(lists, 'append', 'joined'), /behavior\.mjs/);
  assert.match(deleteJob(lists, 'append'), /behavior\.mjs/);
});

test('a comment is recorded and sent, and follows what it is about through edits', async (t) => {
  const commentsDir = await mkdtemp(join(tmpdir(), 'pf-comments-'));
  t.after(() => rm(commentsDir, { recursive: true, force: true }));
  const { origin, read, put, root } = await fixture(t, { commentsDir });
  const git = (...args) => execFileSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.org', ...args]);
  git('init', '-q');
  git('commit', '-q', '--allow-empty', '-m', 'fixture');
  const post = (path, body) => fetch(`${origin}/author/api/${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const list = async () => (await fetch(`${origin}/author/api/comments`)).json();
  const anchor = { campaign: 'main', file: 'implication.json', job: 'deliver', field: 'title' };
  assert.equal((await post('comments', { anchor: { ...anchor, job: 'nowhere' }, text: 'x' })).status, 422);
  assert.equal((await post('comments', { anchor: { ...anchor, file: '../x.json' }, text: 'x' })).status, 422);
  assert.equal((await post('comments', { anchor: { ...anchor, element: { wire: 'w1' } }, text: 'x' })).status, 400);
  assert.equal((await post('comments', { anchor, text: ' ' })).status, 400);

  const { id } = await (await post('comments', { anchor, text: 'Say which proof.' })).json();
  const [comment] = await list();
  assert.deepEqual([comment.id, comment.author, comment.state, comment.anchor, comment.base.text],
    [id, 'operator', 'open', anchor, 'Pick the proof']);
  assert.equal((await post('comments/queue', { ids: [id] })).status, 200);
  assert.equal((await list())[0].state, 'queued');

  const chapter = JSON.parse(await read('implication.json'));
  const scene = chapter.scenes.find((s) => !s.card && s.beats.length > 1);
  const { id: beat, text } = scene.beats[0];
  const beatAnchor = { campaign: 'main', file: 'implication.json', scene: scene.id, beat, field: 'text' };
  const added = await post('comments', { anchor: beatAnchor, text: 'Shorter.' });
  assert.equal(added.status, 201, await added.text());

  scene.beats.push(scene.beats.shift());
  const reordered = await put('implication.json', chapter);
  assert.equal(reordered.status, 200, await reordered.text());
  const [, onBeat] = await list();
  const saved = JSON.parse(await read('implication.json'));
  assert.equal(saved.scenes.find((s) => s.id === scene.id).beats.at(-1).id, beat);
  assert.equal(anchoredText(onBeat.anchor, saved), text);

  // Renaming takes references and comments along; deleting asks about comments.
  // Cut down to a job, one that uses it and its scene, so the saves stay cheap.
  const shift = JSON.parse(await read('propositional.json'));
  shift.levels = shift.levels.filter((job) => ['match_and', 'and_comm_iff'].includes(job.id));
  shift.scenes = shift.scenes.filter((scene) => scene.id === 'unpacking');
  await writeFile(join(root, 'campaign/propositional.json'), formatChapter(shift));
  const on = { campaign: 'main', file: 'propositional.json' };
  await post('comments', { anchor: { ...on, job: 'match_and', field: 'title' }, text: 'On the job.' });
  await post('comments', { anchor: { ...on, scene: 'unpacking' }, text: 'On the scene.' });
  let was = identities(shift);
  assert.equal(renameJob(shift, 'match_and', 'unpack_pair'), null);
  assert.equal(renameScene(shift, 'unpacking', 'unpack'), null);
  const renamed = await put('propositional.json', { chapter: shift, was: was() });
  assert.equal(renamed.status, 200, await renamed.text());
  assert.doesNotMatch(await read('propositional.json'), /match_and\b/);
  assert.match(await read('classic.json'), /\{ "id": "unpack", "before": "unpack_pair",/);
  const anchors = async () => (await list()).filter((c) => c.anchor.file === on.file).map((c) => [c.anchor.job ?? c.anchor.scene, c.state]);
  assert.deepEqual(await anchors(), [['unpack_pair', 'open'], ['unpack', 'open']]);

  was = identities(shift);
  deleteScene(shift, 'unpack');
  const asked = await put('propositional.json', { chapter: shift, was: was() });
  const { orphans } = await asked.json();
  assert.deepEqual([asked.status, orphans.length], [409, 1]);
  assert.match(await read('propositional.json'), /"id": "unpack",/);
  assert.equal((await put('propositional.json', { chapter: shift, was: was(), discard: orphans })).status, 200);
  assert.deepEqual(await anchors(), [['unpack_pair', 'open'], ['unpack', 'discarded']]);
});

test('a beat edited from its preview is saved elaborated and in house style', async (t) => {
  const { read, put } = await fixture(t);
  const chapter = JSON.parse(await read('implication.json'));
  const scene = chapter.scenes.find((s) => s.beats.some((b) => b.board));
  const { board } = scene.beats.find((b) => b.board);
  const shift = new Shift(parseChapter(chapter, 'implication.json'));
  const { names } = drawBoard(shift, shift.anchor(scene.before), board, PALETTES.dark);
  assert.ok([...names.values()].includes('output'));
  const input = [...names].find(([key]) => key.startsWith('outlet:'))[1];
  setKey(board, 'focus', toggled(undefined, input), ['statement', 'term', 'focus']);
  scene.beats.push({ id: 'another', text: 'Another look.', board: structuredClone(board) });
  const response = await put('implication.json', chapter);
  assert.equal(response.status, 200, await response.text());
  const saved = await read('implication.json');
  assert.equal(saved, formatChapter(JSON.parse(saved)));
  assert.match(saved, /"Another look\."/);
  assert.deepEqual(toggled([input], input), undefined);
});

nightlyTest('review is given a playtest record as a PNG and a freshly drawn board, until it expires', async (t) => {
  const scratch = await mkdtemp(join(tmpdir(), 'pf-playtest-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));
  const commentsDir = join(scratch, 'authoring');
  const { origin } = await fixture(t, { commentsDir });
  // Made up: a good record, and one whose files are markup under the expected names.
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  const machine = new Shift(parseChapter(JSON.parse(await readFile(new URL('implication.json', source))), 'implication.json')).machine(0);
  const record = (screenshotFile, floor) => JSON.stringify({ type: 'feedback', timestamp: new Date().toISOString(),
    level: { chapterId: 'Implication', levelId: 'first_delivery' }, text: 'Made up.', screenshotFile, floor });
  await writeFile(join(scratch, 'good.png'), png);
  await writeFile(join(scratch, 'bad.png'), '<svg onload="alert(1)"/>');
  await writeFile(join(scratch, 'events.jsonl'), [record('good.png', { machine, presentation: { decks: {} } }),
    record('bad.png', { svg: '<script>alert(1)</script>' }),
    record('good.png', { padding: 'x'.repeat(maxBoardBytes) }),
    record('good.png', { name: 'first_delivery', nextId: 1, nodes: [], wires: [] })].join('\n'));
  assert.equal(importFeedback(join(scratch, 'events.jsonl'), { dir: commentsDir }).oversized, 1);
  const [good, bad, large, retired] = readComments(commentsDir).map((c) => c.id);
  const get = (id, what, options) => fetch(`${origin}/author/api/comments/${id}/${what}`, options);

  const served = await get(good, 'screenshot');
  assert.deepEqual([served.status, served.headers.get('content-type'), served.headers.get('x-content-type-options')], [200, 'image/png', 'nosniff']);
  assert.deepEqual(Buffer.from(await served.arrayBuffer()), png);
  const shown = await (await get(good, 'playtest')).json();
  assert.deepEqual([shown.screenshot, shown.problem], [true, null]);
  assert.match(shown.board, /^<svg [^]*data-node=/);

  assert.equal((await get(bad, 'screenshot')).status, 404);
  const refused = await (await get(bad, 'playtest')).json();
  assert.deepEqual([refused.screenshot, refused.board], [false, null]);
  assert.ok(refused.problem);
  assert.match((await (await get(retired, 'playtest')).json()).problem, /retired editor/);
  // An oversized board is dropped at import, and refused if one is on disk anyway.
  assert.deepEqual(await (await get(large, 'playtest')).json(), { screenshot: true, board: null, problem: null });
  await writeFile(join(commentsDir, 'playtest', `${bad}.board.json`), ' '.repeat(maxBoardBytes + 1));
  assert.match((await (await get(bad, 'playtest')).json()).problem, /too large/);
  // Drawing is abandoned at its time limit.
  assert.equal(await drawRecorded({}, 1), null);
  // Reading routes are not ways to write.
  assert.equal((await get(good, 'playtest', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"text":"x"}' })).status, 405);

  const old = new Date(Date.now() - retention);
  for (const name of await readdir(join(commentsDir, 'playtest'))) await utimes(join(commentsDir, 'playtest', name), old, old);
  assert.deepEqual(await (await get(good, 'playtest')).json(), { screenshot: false, board: null, problem: null });
  assert.equal((await get(good, 'screenshot')).status, 404);
});
