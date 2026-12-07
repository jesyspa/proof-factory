import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createAuthorServer, listenOnLoopback } from './author-server.mjs';
import { PALETTES } from './editor/app/canvas/theme.ts';
import { append, find } from './campaign/comments.mjs';
import { formatChapter } from './campaign/format.mjs';

const identity = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.org', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.org' };

// A bare remote, the operator's checkout of it, and a comment log. The stand-in
// tests fail when a file named FAIL is in the tree.
test('accept lands a commit, and a conflict or a failing test reopens the comment', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'pf-review-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const saved = { ...process.env };
  Object.assign(process.env, identity, { GIT_CONFIG_GLOBAL: '/dev/null' });
  t.after(() => { process.env = saved; });
  const [remote, root, commentsDir] = ['remote.git', 'checkout', 'log'].map((name) => join(home, name));
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();
  const chapter = JSON.parse(await readFile(new URL('campaign/implication.json', import.meta.url), 'utf8'));
  const write = async (change) => {
    const edited = structuredClone(chapter);
    change(edited);
    await writeFile(join(root, 'campaign/implication.json'), formatChapter(edited));
  };
  const commit = (message) => { git('add', '-A'); git('commit', '-qm', message); return git('rev-parse', 'HEAD'); };

  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote]);
  execFileSync('git', ['clone', '-q', remote, root], { stdio: 'ignore' });
  await mkdir(join(root, 'campaign'));
  await write(() => {});
  commit('start');
  git('push', '-q', 'origin', 'HEAD:main');

  // An agent's commit on its own branch, handed over for review.
  const resolved = async (id, change) => {
    git('switch', '-q', '-C', `authoring/${id}`, 'origin/main');
    await change();
    const sha = commit(`Answer ${id}`);
    git('switch', '-q', 'main');
    const at = new Date().toISOString();
    const anchor = { campaign: 'main', file: 'implication.json', job: 'deliver', field: 'title' };
    append({ type: 'comment', id, at, author: 'operator', anchor, text: 'Retitle.', base: { commit: sha, text: null } }, commentsDir);
    append({ type: 'queued', id, at }, commentsDir);
    append({ type: 'resolved', id, at, by: 'agent', commit: sha.slice(0, 12), note: 'Done.' }, commentsDir);
    return sha;
  };
  const retitle = (title) => write((c) => { c.levels[1].title = title; });
  const first = await resolved('first', () => retitle('First title'));
  const rival = await resolved('rival', () => retitle('Rival title'));
  const broken = await resolved('broken', () => writeFile(join(root, 'FAIL'), ''));

  const testCommand = ['sh', '-c', 'if [ -e FAIL ]; then echo "✖ the marker"; exit 1; fi'];
  const server = createAuthorServer({ root, commentsDir, testCommand });
  const origin = await listenOnLoopback(server, 0);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const post = (path, body) => fetch(`${origin}/author/api/comments/${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const accept = async (id, sha) => (await post(`${id}/accept`, { sha })).json();
  const main = () => execFileSync('git', ['-C', remote, 'rev-parse', 'main'], { encoding: 'utf8' }).trim();

  const shown = await (await fetch(`${origin}/author/api/comments/first/review`)).json();
  assert.equal(shown.sha, first);
  assert.deepEqual(shown.files, [{ path: 'campaign/implication.json',
    changes: [{ at: 'deliver · title', before: 'Pick the proof', after: 'First title' }] }]);
  assert.match(shown.after, /^<svg /);
  const dark = await (await fetch(`${origin}/author/api/comments/first/review?scheme=dark`)).json();
  assert.ok(dark.after.includes(`fill="${PALETTES.dark.page}"`));

  assert.equal((await post('first/accept', { sha: rival })).status, 409);
  assert.deepEqual(await accept('first', first), { accepted: true });
  assert.equal(main(), first);
  assert.equal(find('first', commentsDir).state, 'accepted');

  assert.match((await accept('rival', rival)).reason, /conflicts in campaign\/implication\.json/);
  assert.match((await accept('broken', broken)).reason, /tests fail[\s\S]*✖ the marker/);
  assert.deepEqual(['rival', 'broken'].map((id) => find(id, commentsDir).state), ['queued', 'queued']);
  assert.equal(main(), first);
  // The operator's checkout is left alone, and no scratch worktree remains.
  assert.equal(git('status', '--porcelain'), '');
  assert.equal(git('worktree', 'list').split('\n').length, 1);
  assert.equal(existsSync(join(root, 'FAIL')), false);

  assert.equal((await post('rival/discard', {})).status, 200);
  assert.equal((await post('broken/reply', { text: 'Try again.' })).status, 200);
  assert.deepEqual(find('broken', commentsDir).replies.at(-1).text, 'Try again.');
  assert.equal(find('rival', commentsDir).state, 'discarded');
});
