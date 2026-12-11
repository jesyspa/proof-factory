import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { nightlyTest } from '../test-support/nightly.ts';
import { readComments } from './comments.mjs';
import { importFeedback } from './import-feedback.mjs';
import { playtest } from '../author-review.mjs';
import { makeBoard } from '../editor/app/board.ts';
import { Shift } from '../editor/level.ts';
import { readChapter, readManifest } from './read.mjs';

// Reviewing a legacy board starts the isolated drawing worker.
nightlyTest('retired draft feedback is anchored in its shift and its board is drawn for review', async (t) => {
  const scratch = mkdtempSync(join(tmpdir(), 'feedback-'));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const events = join(scratch, 'events.jsonl'), dir = join(scratch, 'authoring');
  const [file] = readManifest().chapters, chapter = readChapter(file);
  const { machine, presentation: { layers, ...presentation } } = makeBoard(new Shift(chapter).machine(0, { solution: true }));
  writeFileSync(events, `${JSON.stringify({
    timestamp: new Date().toISOString(), campaign: 'draft', type: 'feedback', text: 'About the draft',
    level: { chapterId: chapter.id, levelId: chapter.levels[0].id }, floor: { machine, presentation: { ...presentation, decks: layers } },
  })}\n`);
  assert.equal(importFeedback(events, { dir }).imported, 1);
  const [comment] = readComments(dir);
  assert.deepEqual(comment.anchor, { campaign: 'main', file, job: chapter.levels[0].id });
  const shown = await playtest(fileURLToPath(new URL('..', import.meta.url)), dir, comment.id, 'light');
  assert.equal(shown.problem, null);
  assert.match(shown.board, /^<svg/);
});
