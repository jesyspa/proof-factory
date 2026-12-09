// @ts-check
// Authoring comments: an append-only event log outside every repository, its
// fold into current state, and the agent's command line. campaign/README.md
// describes the loop.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { anchorPlace } from './schema.mjs';

/** @typedef {{ port: string } | { block: string } | { zone: string }} Element */
/**
 * What a comment is about. `file` is a shift file in the `campaign` folder (`main`
 * for the top one, see `anchorPlace`); without `job`
 * or `scene` the comment is about the shift.
 * @typedef {{ campaign: string, file: string, job?: string, scene?: string, beat?: string, field?: string, element?: Element }} Anchor
 */
/** @typedef {{ commit: string, text: string | null }} Base */
/**
 * @typedef {{ id: string, at: string } & (
 *   | ({ type: 'comment', author: string, anchor: Anchor, base: Base, attachments?: string[] }
 *     & ({ text: string, textFile?: never } | { textFile: string, text?: never }))
 *   | { type: 'queued' | 'discarded' }
 *   | { type: 'accepted' | 'landed', commit: string }
 *   | { type: 'claimed', by: string, token: string }
 *   | { type: 'resolved', by: string, commit: string, note: string }
 *   | { type: 'reply', author: string, text: string }
 *   | { type: 'moved', anchor: Anchor })} Event
 */
/** @typedef {'open' | 'queued' | 'claimed' | 'resolved' | 'accepted' | 'landed' | 'discarded'} State */
/**
 * @typedef {{
 *   id: string, at: string, author: string, anchor: Anchor, text: string, textFile?: string, base: Base, attachments?: string[],
 *   state: State, claim?: { by: string, at: string, token: string },
 *   resolution?: { by: string, at: string, commit: string, note: string, landed?: string },
 *   replies: { author: string, at: string, text: string }[],
 * }} Comment
 */

export const claimLifetime = 2 * 60 * 60 * 1000;
// How long playtest records are kept, as the privacy notice promises.
export const retention = 90 * 24 * 60 * 60 * 1000;
// Stands for imported text whose side file is gone.
export const expiredText = '(playtest text expired)';

export function authoringDir(env = process.env) {
  return join(env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'proving-with-pipes', 'authoring');
}
/** Where the local author server records Send feedback, beside the authoring directory. */
export function localPlaytestDir(env = process.env) {
  return join(dirname(authoringDir(env)), 'local-playtest');
}
const logFile = (dir = authoringDir()) => join(dir, 'comments.jsonl');

/** One write on an append-mode file, so concurrent writers never interleave. @param {Event} event */
export function append(event, dir = authoringDir()) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const line = Buffer.from(`${JSON.stringify(event)}\n`);
  const file = openSync(logFile(dir), 'a', 0o600);
  try {
    if (writeSync(file, line) !== line.length) throw new Error(`${logFile(dir)}: short write`);
  } finally { closeSync(file); }
}

/** The log's complete lines; one still being written is left for later. @returns {Event[]} */
export function readEvents(dir = authoringDir()) {
  let text;
  try { text = readFileSync(logFile(dir), 'utf8'); } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') return [];
    throw error;
  }
  return text.split('\n').slice(0, -1).flatMap((line, i) => {
    try { return [JSON.parse(line)]; } catch {
      console.error(`${logFile(dir)}:${i + 1}: skipped an unreadable line`);
      return [];
    }
  });
}

/** @param {Comment['claim']} claim @param {number} time */
const live = (claim, time) => !!claim && time - Date.parse(claim.at) < claimLifetime;

// Events that don't apply to the state they meet are ignored, so the first of
// two racing claims wins.
/** @param {Comment} c @param {Event} event */
function apply(c, event) {
  const time = Date.parse(event.at);
  const held = c.state === 'claimed' && live(c.claim, time);
  switch (event.type) {
    case 'queued':
      if (c.state === 'open') c.state = 'queued';
      break;
    case 'claimed':
      if (c.state !== 'queued' && (c.state !== 'claimed' || held)) break;
      c.state = 'claimed';
      c.claim = { by: event.by, at: event.at, token: event.token };
      break;
    case 'resolved':
      if (c.state !== 'queued' && c.state !== 'claimed') break;
      if (held && c.claim?.by !== event.by) break;
      c.state = 'resolved';
      delete c.claim;
      c.resolution = { by: event.by, at: event.at, commit: event.commit, note: event.note };
      break;
    case 'reply':
      c.replies.push({ author: event.author, at: event.at, text: event.text });
      // A reply to unlanded work goes back to the agent; to a closed comment, reopens it.
      if (c.state === 'resolved' || c.state === 'accepted') c.state = 'queued';
      else if (c.state === 'landed' || c.state === 'discarded') c.state = 'open';
      break;
    // The job or scene it is about was renamed.
    case 'moved':
      c.anchor = event.anchor;
      break;
    case 'accepted':
      if (c.state === 'resolved') c.state = 'accepted';
      break;
    case 'landed':
      if (c.state !== 'accepted' || !c.resolution) break;
      c.state = 'landed';
      c.resolution.landed = event.commit;
      break;
    case 'discarded':
      if (c.state !== 'landed') c.state = 'discarded';
      break;
  }
}

/** The comments in the order they were made. An expired claim reads as queued. @param {Event[]} events */
export function fold(events, now = Date.now()) {
  /** @type {Map<string, Comment>} */
  const comments = new Map();
  for (const event of events) {
    if (event.type === 'comment') {
      const { type: _, ...record } = event;
      if (!comments.has(event.id)) comments.set(event.id, { ...record, text: record.text ?? expiredText, state: 'open', replies: [] });
    } else {
      const comment = comments.get(event.id);
      if (comment) apply(comment, event);
    }
  }
  for (const c of comments.values()) {
    if (c.state === 'claimed' && !live(c.claim, now)) {
      c.state = 'queued';
      delete c.claim;
    }
  }
  return [...comments.values()];
}

/**
 * Where the jobs and scenes of shift files that were split or merged went, keyed by the old file's
 * path under `campaign/`. `shift` is the old shift's id, as playtest records name it. A job or scene
 * listed under `jobs` or `scenes` went to that file, or was cut when it is null; the others went to `to`,
 * or stayed when there is none.
 * @typedef {Record<string, { shift: string, to?: string, jobs?: Record<string, string | null>, scenes?: Record<string, string | null> }>} Moves
 */
/** @returns {Moves} */
export const readMoves = (root = campaignRoot) => JSON.parse(readFileSync(new URL('moves.json', root), 'utf8'));

/**
 * The anchor of a comment made before its job or scene moved, followed to where it is now. An anchor that
 * still names something in its own file stays.
 * @param {Anchor} anchor @param {Moves} moves @param {(anchor: Anchor) => boolean} present Whether the anchored file still has the job or scene.
 */
export function relocate(anchor, moves, present) {
  const entry = moves[`${anchor.campaign === 'main' ? '' : `${anchor.campaign}/`}${anchor.file}`];
  if (!entry) return anchor;
  const kind = anchor.scene !== undefined ? 'scenes' : anchor.job !== undefined ? 'jobs' : undefined;
  const id = anchor.scene ?? anchor.job;
  if (kind && present(anchor)) return anchor;
  const to = kind && id !== undefined && Object.hasOwn(entry[kind] ?? {}, id) ? entry[kind]?.[id] : entry.to;
  return to ? { ...anchor, ...anchorPlace(to) } : anchor;
}

/** The log's comments, with the text of imported ones read from their side files. Anchors follow moves of their jobs. */
export function readComments(dir = authoringDir(), now = Date.now(), root = campaignRoot) {
  const comments = fold(readEvents(dir), now);
  const moves = readMoves(root);
  /** @type {Map<string, any>} */
  const shifts = new Map();
  const present = (/** @type {Anchor} */ anchor) => {
    const key = `${anchor.campaign}/${anchor.file}`;
    if (!shifts.has(key)) {
      try { shifts.set(key, readShift(anchor, root)); } catch { shifts.set(key, null); }
    }
    const shift = shifts.get(key);
    const list = anchor.scene !== undefined ? shift?.scenes : shift?.levels;
    return !!list?.some((/** @type {{ id: string }} */ item) => item.id === (anchor.scene ?? anchor.job));
  };
  for (const c of comments) {
    c.anchor = relocate(c.anchor, moves, present);
    if (c.textFile && existsSync(join(dir, c.textFile))) c.text = readFileSync(join(dir, c.textFile), 'utf8');
  }
  return comments;
}

/** @param {string} id @returns {Comment} */
export function find(id, dir = authoringDir(), now = Date.now()) {
  const comment = readComments(dir, now).find((c) => c.id === id);
  if (!comment) throw new Error(`no comment ${id}`);
  return comment;
}

export const newId = () => randomUUID().slice(0, 8);

/** @param {string} id @param {string} by */
export function claim(id, by, dir = authoringDir(), now = Date.now()) {
  const before = find(id, dir, now);
  if (before.state !== 'queued') throw new Error(`${id} is ${before.state}${before.claim ? ` by ${before.claim.by}` : ''}, not queued`);
  const token = randomUUID();
  append({ type: 'claimed', id, at: new Date(now).toISOString(), by, token }, dir);
  // Another claim may have reached the log first.
  const after = find(id, dir, now);
  if (after.claim?.token !== token) throw new Error(`${id} was claimed by ${after.claim?.by ?? 'someone else'} first`);
  return after;
}

/** @param {string} id @param {{ by: string, commit: string, note: string }} resolution */
export function resolve(id, resolution, dir = authoringDir(), now = Date.now()) {
  const before = find(id, dir, now);
  if (before.state !== 'queued' && before.state !== 'claimed') throw new Error(`${id} is ${before.state}; nothing to resolve`);
  if (before.claim && before.claim.by !== resolution.by) throw new Error(`${id} is claimed by ${before.claim.by}`);
  append({ type: 'resolved', id, at: new Date(now).toISOString(), ...resolution }, dir);
  return find(id, dir, now);
}

/** @param {string} id @param {string} commit */
export function land(id, commit, dir = authoringDir()) {
  const before = find(id, dir);
  if (before.state !== 'accepted') throw new Error(`${id} is ${before.state}, not accepted`);
  append({ type: 'landed', id, at: new Date().toISOString(), commit }, dir);
}

/** Deletes the imported text, screenshots and boards that are past retention. */
export function expirePlaytest(dir = authoringDir(), now = Date.now()) {
  const folder = join(dir, 'playtest');
  if (!existsSync(folder)) return;
  for (const name of readdirSync(folder)) {
    if (now - statSync(join(folder, name)).mtimeMs >= retention) rmSync(join(folder, name), { force: true });
  }
}

const campaignRoot = new URL('./', import.meta.url);

/** The anchored shift file as it is under `root`, unvalidated. @param {Anchor} anchor */
export function readShift({ campaign, file }, root = campaignRoot) {
  if (!/^[\w-]+$/.test(campaign) || !/^[\w-]+\.json$/.test(file)) throw new Error(`bad anchor file ${campaign}/${file}`);
  return JSON.parse(readFileSync(new URL(`${campaign === 'main' ? '' : `${campaign}/`}${file}`, root), 'utf8'));
}

// The text of what an anchor names, or null when it is no longer there. A board
// element stands for the term it is part of.
/** @param {Anchor} anchor @param {any} shift @returns {string | null} */
export function anchoredText({ job, scene, beat, field, element }, shift) {
  let value = shift;
  if (job !== undefined) value = shift.levels.find((/** @type {any} */ l) => l.id === job);
  if (scene !== undefined) value = shift.scenes?.find((/** @type {any} */ s) => s.id === scene);
  if (beat !== undefined) value = [...value?.beats ?? [], ...value?.short ?? []].find((/** @type {any} */ b) => b.id === beat);
  const path = element ? (scene === undefined ? ['start'] : ['board', 'term']) : field?.split('.') ?? [];
  for (const key of path) value = value?.[key];
  return value === undefined ? null : typeof value === 'string' ? value : JSON.stringify(value, null, 2);
}

/**
 * Old id to new, or to null when deleted, for the jobs and scenes of a shift.
 * @typedef {{ job?: Record<string, string | null>, scene?: Record<string, string | null> }} Was
 */
// What saving `after` over `before` does to the comments on that shift: those to
// move to a new id, and those whose job, scene or beat is gone.
/** @param {any} before @param {any} after @param {Was} was @param {Comment[]} comments */
export function anchorChanges(before, after, was, comments) {
  /** @type {{ id: string, anchor: Anchor }[]} */
  const moved = [];
  /** @type {Comment[]} */
  const orphaned = [];
  const has = (/** @type {any[] | undefined} */ list, /** @type {unknown} */ id) => !!list?.some((item) => item.id === id);
  const beats = (/** @type {any} */ shift, /** @type {unknown} */ id) => shift.scenes?.find((/** @type {any} */ s) => s.id === id)?.beats.concat(shift.scenes.find((/** @type {any} */ s) => s.id === id).short ?? []);
  for (const c of comments) {
    const anchor = { ...c.anchor };
    let gone = false;
    for (const [kind, key] of /** @type {const} */ ([['job', 'levels'], ['scene', 'scenes']])) {
      const id = c.anchor[kind];
      if (id === undefined || !has(before[key], id)) continue;
      const to = Object.hasOwn(was[kind] ?? {}, id) ? was[kind]?.[id] : id;
      if (to && has(after[key], to)) anchor[kind] = to;
      else gone = true;
    }
    const { beat, scene } = c.anchor;
    if (!gone && beat !== undefined) gone = has(beats(before, scene), beat) && !has(beats(after, anchor.scene), beat);
    if (gone) orphaned.push(c);
    else if (anchor.job !== c.anchor.job || anchor.scene !== c.anchor.scene) moved.push({ id: c.id, anchor });
  }
  return { moved, orphaned };
}

/** @param {Anchor} anchor */
export function anchorName({ campaign, file, job, scene, beat, field, element }) {
  return [
    `${campaign === 'main' ? '' : `${campaign}/`}${file}`, job ?? (scene === undefined ? '' : `scene ${scene}`),
    beat === undefined ? '' : `beat ${beat}`, field ?? '',
    element ? Object.entries(element).map(([kind, name]) => `${kind} ${name}`).join() : '',
  ].filter(Boolean).join(' · ');
}

/** The commit and anchored text a new comment records. @param {Anchor} anchor @returns {Base} */
export function baseFor(anchor, root = campaignRoot) {
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: fileURLToPath(root), encoding: 'utf8' }).trim();
  return { commit, text: anchoredText(anchor, readShift(anchor, root)) };
}

// A PNG of the anchored board or beat, or null when the anchor has no board.
/** @param {Anchor} anchor @param {string} out */
async function picture(anchor, out) {
  if (anchor.job === undefined && anchor.scene === undefined) return null;
  const { anchorSvg } = await import('../editor/board-svg.ts');
  const svg = anchorSvg(anchor, readShift(anchor));
  if (!svg) return null;
  const png = join(out, 'board.png');
  writeFileSync(join(out, 'board.svg'), svg);
  execFileSync('rsvg-convert', ['--output', png, join(out, 'board.svg')]);
  return png;
}

/** @param {string} id @param {{ out?: string, dir?: string }} options */
export async function show(id, { out, dir = authoringDir() } = {}) {
  const comment = find(id, dir);
  let current = null, png = null, problem;
  try {
    current = anchoredText(comment.anchor, readShift(comment.anchor));
    png = await picture(comment.anchor, out ?? mkdtempSync(join(tmpdir(), `comment-${id}-`)));
  } catch (error) { problem = error instanceof Error ? error.message : String(error); }
  return {
    ...comment, ...(comment.attachments ? { attachments: comment.attachments.map((name) => join(dir, name)).filter((path) => existsSync(path)) } : {}),
    current, png, ...(problem ? { problem } : {}),
  };
}

const usage = `usage: node campaign/comments.mjs
  list [--queued | --accepted] [--json]
  show <id> [--out <dir>] [--json]
  claim <id> [--by <name>]
  resolve <id> --commit <sha> --note <text> [--by <name>]
  landed <id> --commit <sha>
  reply <id> --text <text> [--by <name>]`;

/** @param {Awaited<ReturnType<typeof show>>} c */
const described = (c) => [
  `${c.id}  ${c.state}${c.claim ? ` by ${c.claim.by}` : ''}  ${anchorName(c.anchor)}`,
  `${c.author} ${c.at}: ${c.text}`,
  ...c.replies.map((r) => `${r.author} ${r.at}: ${r.text}`),
  ...(c.resolution ? [`resolved by ${c.resolution.by} in ${c.resolution.commit}: ${c.resolution.note}`] : []),
  ...(c.resolution?.landed ? [`landed in ${c.resolution.landed}`] : []),
  `--- base (${c.base.commit})`, c.base.text ?? '(nothing)',
  '--- current', c.current ?? '(nothing)',
  ...(c.png ? [`picture: ${c.png}`] : []),
  ...(c.attachments ?? []).map((path) => `attachment: ${path}`),
  ...(c.problem ? [`problem: ${c.problem}`] : []),
].join('\n');

/** @param {string[]} argv */
export async function main(argv, dir = authoringDir(), print = console.log) {
  const { values, positionals: [command, id, ...extra] } = parseArgs({
    args: argv, allowPositionals: true,
    options: { queued: { type: 'boolean' }, accepted: { type: 'boolean' }, text: { type: 'string' }, json: { type: 'boolean' }, out: { type: 'string' }, by: { type: 'string', default: 'agent' }, commit: { type: 'string' }, note: { type: 'string' } },
  });
  if (extra.length) throw new Error(usage);
  expirePlaytest(dir);
  if (command === 'list' && id === undefined) {
    const comments = readComments(dir).filter((c) => values.queued ? c.state === 'queued' : !values.accepted || c.state === 'accepted');
    if (values.json) print(JSON.stringify(comments, null, 2));
    else for (const c of comments) print(`${c.id}  ${c.state.padEnd(9)} ${anchorName(c.anchor)}  ${c.text.split('\n', 1)[0]}`);
  } else if (command === 'show' && id) {
    const shown = await show(id, { out: values.out, dir });
    print(values.json ? JSON.stringify(shown, null, 2) : described(shown));
  } else if (command === 'claim' && id) {
    claim(id, values.by, dir);
    print(`claimed ${id} for 2 h`);
  } else if (command === 'resolve' && id && values.commit && values.note) {
    resolve(id, { by: values.by, commit: values.commit, note: values.note }, dir);
    print(`resolved ${id}`);
  } else if (command === 'landed' && id && values.commit) {
    land(id, values.commit, dir);
    print(`landed ${id}`);
  } else if (command === 'reply' && id && values.text) {
    find(id, dir);
    append({ type: 'reply', id, at: new Date().toISOString(), author: values.by, text: values.text }, dir);
    print(`replied to ${id}`);
  } else throw new Error(usage);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
