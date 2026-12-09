// @ts-check
// Imports the feedback in a copy of a playtest data directory as authoring
// comments: `node campaign/import-feedback.mjs <events.jsonl>`. The file and its
// screenshots come from the public, so nothing in them is trusted.
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { maxBoardBytes, recordedCampaigns } from '../playtest/playtest-schema.mjs';
import { append, authoringDir, baseFor, expirePlaytest, readEvents, readMoves, retention } from './comments.mjs';
import { manifestFolder, readManifest } from './read.mjs';
import { anchorPlace } from './schema.mjs';

/** @typedef {import('./comments.mjs').Anchor} Anchor */

// Control and bidirectional characters could disguise a comment in a terminal.
/** @param {unknown} value */
const clean = (value) => typeof value === 'string'
  ? value.replace(/[\0-\x08\x0b-\x1f\x7f-\x9f‎‏‪-‮⁦-⁩]/g, '').trim() : '';

/** The record's comment text: what was typed, then the numbered boxes of its screenshot. @param {any} record */
function textOf({ text, rating, annotations }) {
  const boxes = (Array.isArray(annotations) ? annotations : [])
    .flatMap((box, i) => clean(box?.comment) ? [`Box ${i + 1}: ${clean(box.comment)}`] : []);
  const typed = clean(text);
  if (rating === undefined) return [typed, ...boxes].filter(Boolean).join('\n');
  return typed && `Shift rated ${clean(rating)}: ${typed}`;
}

// Where a record's campaign is looked up now. `main` records may be about a shift
// that only the classic campaign still has, and the draft became the main one.
/** @type {Record<string, string[]>} */
const manifestsOf = { main: ['', 'classic.json'], draft: [''], classic: ['classic.json'], 'cub-fp-2026': ['cub-fp-2026/'] };

// A rating is about its shift; other feedback is about the job it was sent from.
// A record names the shift and job as they were when it was sent, so the main
// campaign's shifts that were split or merged since are followed through `moves`.
/** @param {any} record @param {Map<string, ReturnType<typeof readManifest>>} manifests @param {ReturnType<typeof readMoves>} moves @returns {Anchor | null} */
function anchorOf({ campaign = 'main', level, rating }, manifests, moves) {
  if (!recordedCampaigns.includes(campaign)) return null;
  for (const name of manifestsOf[campaign]) {
    let manifest = manifests.get(name);
    if (!manifest) manifests.set(name, manifest = readManifest(name));
    const at = (/** @type {string} */ chapter, /** @type {string} */ job) => {
      const i = manifest.chapters.indexOf(chapter);
      if (i < 0 || !manifest.outline[i].levels.some((entry) => entry.id === job)) return null;
      const shift = anchorPlace(`${manifestFolder(name)}${chapter}`);
      return rating === undefined ? { ...shift, job } : shift;
    };
    const i = manifest.outline.findIndex((shift) => shift.id === level.chapterId);
    if (i >= 0 && manifest.outline[i].levels.some((job) => job.id === level.levelId)) return at(manifest.chapters[i], level.levelId);
    if (name !== '') continue;
    for (const entry of Object.values(moves)) {
      if (entry.shift !== level.chapterId) continue;
      const to = Object.hasOwn(entry.jobs ?? {}, level.levelId) ? entry.jobs?.[level.levelId] : entry.to;
      const anchor = to && at(to, level.levelId);
      if (anchor) return anchor;
    }
  }
  return null;
}

/** @param {string} file */
function plainFile(file) {
  try { return lstatSync(file).isFile() ? readFileSync(file) : null; } catch { return null; }
}

/**
 * Adds a comment for each feedback record not imported before. Records past the
 * playtest's retention period are left out.
 * @param {string} events
 */
export function importFeedback(events, { dir = authoringDir(), now = Date.now() } = {}) {
  expirePlaytest(dir, now);
  const known = new Set(readEvents(dir).map((event) => event.id));
  const manifests = new Map();
  const moves = readMoves();
  /** @type {Record<string, number>} */
  const skipped = {};
  let imported = 0, present = 0, lost = 0, oversized = 0;
  const skip = (/** @type {string} */ why) => { skipped[why] = (skipped[why] ?? 0) + 1; };
  for (const line of readFileSync(events, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    let record;
    try { record = JSON.parse(line); } catch { skip('unreadable'); continue; }
    if (record?.type !== 'feedback') continue;
    const id = `p${createHash('sha256').update(line).digest('hex').slice(0, 11)}`;
    const time = Date.parse(record.timestamp);
    if (known.has(id)) { present++; continue; }
    if (!Number.isFinite(time)) { skip('unreadable'); continue; }
    if (now - time >= retention) { skip('past retention'); continue; }
    if (!record.level) { skip('not sent from a job'); continue; }
    const text = textOf(record);
    if (!text) { skip('no text'); continue; }
    const anchor = anchorOf(record, manifests, moves);
    if (!anchor) { skip('unknown shift or job'); continue; }

    /** @type {string[]} */
    const attachments = [];
    const keep = (/** @type {string} */ name, /** @type {string | Buffer} */ data) => {
      mkdirSync(join(dir, 'playtest'), { recursive: true, mode: 0o700 });
      const path = join(dir, 'playtest', name);
      writeFileSync(path, data, { mode: 0o600 });
      // Retention counts from when the feedback was sent.
      utimesSync(path, time / 1000, time / 1000);
      return `playtest/${name}`;
    };
    const { screenshotFile, floor } = record;
    if (screenshotFile !== undefined) {
      const png = /^[\w-]+\.png$/.test(screenshotFile) ? plainFile(join(dirname(events), screenshotFile)) : null;
      if (png) attachments.push(keep(`${id}.png`, png));
      else lost++;
    }
    if (floor) {
      const board = JSON.stringify(floor);
      if (Buffer.byteLength(board) <= maxBoardBytes) attachments.push(keep(`${id}.board.json`, board));
      else oversized++;
    }
    append({
      type: 'comment', id, at: new Date(time).toISOString(), author: 'playtester', anchor, textFile: keep(`${id}.txt`, text), base: baseFor(anchor),
      ...(attachments.length ? { attachments } : {}),
    }, dir);
    known.add(id);
    imported++;
  }
  return { imported, present, lost, oversized, skipped };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [events, ...extra] = process.argv.slice(2);
  if (!events || extra.length) {
    console.error('usage: node campaign/import-feedback.mjs <events.jsonl>');
    process.exitCode = 1;
  } else {
    const { imported, present, lost, oversized, skipped } = importFeedback(events);
    console.log(`imported ${imported}, already there ${present}`);
    for (const [why, count] of Object.entries(skipped)) console.log(`skipped ${count}: ${why}`);
    if (oversized) console.log(`${oversized} board(s) too large to keep`);
    if (lost) console.log(`${lost} screenshot(s) not found beside ${events}`);
  }
}
