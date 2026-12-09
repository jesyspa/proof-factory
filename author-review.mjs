// The author server's review screen: what an agent's commit changes, Accept,
// which records the approval for the agent to land, and what a playtester saw.
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { Worker } from 'node:worker_threads';
import { append, expirePlaytest, find, readShift } from './campaign/comments.mjs';
import { anchorSvg } from './editor/board-svg.ts';
import { maxBoardBytes } from './playtest/playtest-schema.mjs';

const run = promisify(execFile);
const maxBuffer = 16 * 1024 * 1024;
const git = async (cwd, ...args) => (await run('git', args, { cwd, maxBuffer })).stdout.trimEnd();

export class ReviewError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function existing(dir, id) {
  try { return find(id, dir); } catch (error) { throw new ReviewError(404, error.message); }
}

// An imported comment's side file, unless it has none or retention has ended.
function attachment(dir, comment, suffix) {
  const name = `playtest/${comment.id}${suffix}`;
  if (!comment.attachments?.includes(name)) return null;
  try { return readFileSync(join(dir, name)); } catch { return null; }
}

const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');

// The playtester's screenshot. The file is from the public, so only a PNG is served.
export function screenshot(dir, id) {
  expirePlaytest(dir);
  const data = attachment(dir, existing(dir, id), '.png');
  if (!data?.subarray(0, 8).equals(pngSignature)) throw new ReviewError(404, 'No screenshot');
  return data;
}

// The recorded board's SVG, or null if it can't be drawn within the limits. The
// record is untrusted, and its size alone does not bound the time it takes.
export function drawRecorded(workerData, milliseconds = 5000) {
  return new Promise((done) => {
    const worker = new Worker(new URL('author-board-worker.mjs', import.meta.url),
      { workerData, resourceLimits: { maxOldGenerationSizeMb: 256 } });
    const timer = setTimeout(() => void worker.terminate(), milliseconds);
    worker.once('message', done);
    worker.once('error', () => done(null));
    worker.once('exit', () => { clearTimeout(timer); done(null); });
  });
}

// The retired editor recorded the machine itself, with no presentation.
function retired(record) {
  try { return Array.isArray(JSON.parse(record)?.nodes); } catch { return false; }
}

// Whether a comment has a screenshot, and its recorded board drawn afresh on the
// shift as it is in this tree.
export async function playtest(root, dir, id, scheme) {
  expirePlaytest(dir);
  const comment = existing(dir, id);
  const record = attachment(dir, comment, '.board.json');
  let board = null, problem = null, code = null;
  if (record?.length > maxBoardBytes) { problem = 'The recorded board is too large to draw.'; code = 'too-large'; }
  else if (record && retired(record)) { problem = 'This board came from the retired editor and can’t be shown.'; code = 'retired'; }
  else if (record) {
    try {
      const shift = readShift(comment.anchor, pathToFileURL(join(root, 'campaign/')));
      board = await drawRecorded({ anchor: comment.anchor, shift, record: record.toString(), scheme });
    } catch { /* A shift that can't be read is reported below. */ }
    if (!board) { problem = 'The recorded board can’t be drawn on this topic.'; code = 'undrawable'; }
  }
  return { screenshot: !!attachment(dir, comment, '.png')?.subarray(0, 8).equals(pngSignature), board, problem, code };
}

// The comment, its resolving commit's full sha, and where that commit left main.
async function resolved(root, dir, id) {
  const comment = existing(dir, id);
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
  if (chapter) found.set('level order', chapter.levels.map((job) => job.id).join(', '));
  for (const job of chapter?.levels ?? []) add(`${job.id} · `, job, ['id']);
  for (const scene of chapter?.scenes ?? []) {
    add(`scene ${scene.id} · `, scene, ['id', 'beats', 'short']);
    found.set(`scene ${scene.id} · beat order`, scene.beats.map((beat) => beat.id).join(', '));
    if (scene.short) found.set(`scene ${scene.id} · short beat order`, scene.short.map((beat) => beat.id).join(', '));
    for (const beat of [...scene.beats, ...scene.short ?? []]) add(`scene ${scene.id} · beat ${beat.id} · `, beat, ['id']);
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

// What Accept approves: the commits, the shift files field by field, the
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

export async function accept(root, dir, id, reviewed) {
  const { sha } = await resolved(root, dir, id);
  if (sha !== reviewed) throw new ReviewError(409, 'The comment was resolved again since you opened it');
  append({ type: 'accepted', id, at: new Date().toISOString(), commit: sha }, dir);
  return { ok: true };
}
