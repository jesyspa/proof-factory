// The author server's review of an agent's commit: what it changes, and Accept,
// which lands it from a scratch worktree behind the tests.
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { append, find } from './campaign/comments.mjs';
import { anchorSvg } from './editor/board-svg.ts';

const run = promisify(execFile);
const maxBuffer = 16 * 1024 * 1024;
const git = async (cwd, ...args) => (await run('git', args, { cwd, maxBuffer })).stdout.trimEnd();
const stamp = () => new Date().toISOString();

export class ReviewError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// The comment, its resolving commit's full sha, and where that commit left main.
async function resolved(root, dir, id) {
  let comment;
  try { comment = find(id, dir); } catch (error) { throw new ReviewError(404, error.message); }
  if (comment.state !== 'resolved') throw new ReviewError(409, `${id} is ${comment.state}, not waiting for review`);
  const name = comment.resolution.commit;
  // The name comes from the log: never let it read as an option.
  if (!/^[0-9a-f]{7,64}$/.test(name)) throw new ReviewError(422, `${name} is not a commit`);
  try {
    const sha = await git(root, 'rev-parse', '--verify', `${name}^{commit}`);
    return { comment, sha, base: await git(root, 'merge-base', 'origin/main', sha) };
  } catch {
    throw new ReviewError(422, `this repository has no commit ${name} to compare with origin/main`);
  }
}

// A shift file's texts by where they are, for comparing two versions of it.
function fields(chapter) {
  const found = new Map();
  const add = (at, object, skip = []) => {
    for (const [key, value] of Object.entries(object ?? {})) {
      if (!skip.includes(key)) found.set(`${at}${key}`, typeof value === 'string' ? value : JSON.stringify(value));
    }
  };
  add('', chapter, ['levels', 'scenes']);
  if (chapter) found.set('job order', chapter.levels.map((job) => job.id).join(', '));
  for (const job of chapter?.levels ?? []) add(`${job.id} · `, job, ['id']);
  for (const scene of chapter?.scenes ?? []) {
    add(`scene ${scene.id} · `, scene, ['id', 'beats']);
    found.set(`scene ${scene.id} · beat order`, scene.beats.map((beat) => beat.id).join(', '));
    for (const beat of scene.beats) add(`scene ${scene.id} · beat ${beat.id} · `, beat, ['id']);
  }
  return found;
}

export function changedFields(before, after) {
  const [a, b] = [fields(before), fields(after)];
  return [...new Set([...a.keys(), ...b.keys()])].filter((at) => a.get(at) !== b.get(at))
    .map((at) => ({ at, before: a.get(at) ?? null, after: b.get(at) ?? null }));
}

const shiftFile = /^campaign\/(?:[\w-]+\/)?(?!campaign\.json)[\w-]+\.json$/;

// The anchored board at one version of its shift, drawn by this tree's renderer.
function picture(anchor, chapter, scheme) {
  if (!chapter || (anchor.job === undefined && anchor.scene === undefined)) return null;
  try { return anchorSvg(anchor, chapter, scheme); } catch { return null; }
}

// What Accept would land: the commits, the shift files field by field, the
// rest as a patch, and the anchored board before and after.
export async function review(root, dir, id, scheme) {
  const { comment, sha, base } = await resolved(root, dir, id);
  const show = async (commit, path) => {
    try { return JSON.parse(await git(root, 'show', `${commit}:${path}`)); } catch { return null; }
  };
  const paths = (await git(root, 'diff', '--name-only', '--no-renames', base, sha)).split('\n').filter(Boolean);
  const files = await Promise.all(paths.filter((path) => shiftFile.test(path))
    .map(async (path) => ({ path, changes: changedFields(await show(base, path), await show(sha, path)) })));
  const other = paths.filter((path) => !shiftFile.test(path));
  const { campaign, file } = comment.anchor;
  const anchored = `campaign/${campaign === 'main' ? '' : `${campaign}/`}${file}`;
  const [before, after] = await Promise.all([show(base, anchored), show(sha, anchored)]);
  return {
    sha, files,
    commits: (await git(root, 'log', '--format=%h %s', `${base}..${sha}`)).split('\n').filter(Boolean),
    patch: other.length ? await git(root, 'diff', '--no-ext-diff', base, sha, '--', ...other) : '',
    before: picture(comment.anchor, before, scheme), after: picture(comment.anchor, after, scheme),
  };
}

// Rebases the commit onto origin/main in a scratch worktree, runs the tests
// there and pushes. A conflict or a failure goes back to the agent as a reply.
async function land(root, dir, id, reviewed, testCommand) {
  const { sha } = await resolved(root, dir, id);
  if (sha !== reviewed) throw new ReviewError(409, 'The comment was resolved again since you opened it');
  await git(root, 'fetch', '--quiet', 'origin', 'main');
  const reopen = (text) => {
    append({ type: 'reply', id, at: stamp(), author: 'accept', text }, dir);
    return { accepted: false, reason: text };
  };
  const scratch = await mkdtemp(join(tmpdir(), 'pf-accept-'));
  const tree = join(scratch, 'tree');
  try {
    await git(root, 'worktree', 'add', '--quiet', '--detach', tree, sha);
    try { await git(tree, 'rebase', '--quiet', 'origin/main'); } catch {
      const conflicts = await git(tree, 'diff', '--name-only', '--diff-filter=U');
      return reopen(`Rebasing ${sha.slice(0, 7)} onto origin/main conflicts in ${conflicts.split('\n').join(', ')}.`);
    }
    const [command, ...args] = testCommand;
    const { NODE_TEST_CONTEXT: _, ...env } = process.env;
    try { await run(command, args, { cwd: tree, env, maxBuffer }); } catch (error) {
      const output = `${error.stdout}${error.stderr}`;
      const failed = [...new Set(output.match(/^✖ .*/gm))].slice(0, 5).join('\n');
      return reopen(`The tests fail on ${sha.slice(0, 7)} rebased onto origin/main.\n${failed || output.slice(-800)}`);
    }
    // Refused if origin/main moved during the tests; the comment stays for another try.
    try { await git(tree, 'push', '--quiet', 'origin', 'HEAD:main'); } catch (error) {
      throw new ReviewError(409, `The push was refused; accept again. ${error.stderr}`);
    }
    append({ type: 'accepted', id, at: stamp() }, dir);
    return { accepted: true };
  } finally {
    await git(root, 'worktree', 'remove', '--force', tree).catch(() => {});
    await rm(scratch, { recursive: true, force: true });
  }
}

// One Accept at a time: two would race for origin/main.
export function acceptor(root, dir, testCommand) {
  let busy = false;
  return async (id, reviewed) => {
    if (busy) throw new ReviewError(409, 'Another Accept is still running');
    busy = true;
    try { return await land(root, dir, id, reviewed, testCommand); } finally { busy = false; }
  };
}
