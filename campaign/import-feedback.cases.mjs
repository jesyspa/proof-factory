import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { expiredText, expirePlaytest, readComments, readEvents, retention } from './comments.mjs';
import { importFeedback } from './import-feedback.mjs';
import { playtest } from '../author-review.mjs';
import { makeBoard } from '../editor/app/board.ts';
import { Shift } from '../editor/level.ts';
import { readChapter, readChapters } from './read.mjs';

// fixtures/feedback.jsonl is made up.
test('retired draft feedback is anchored in its shift and its board is drawn for review', async (t) => {
  const scratch = mkdtempSync(join(tmpdir(), 'feedback-'));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const events = join(scratch, 'events.jsonl'), dir = join(scratch, 'authoring');
  const chapter = readChapter('draft/numbers.json');
  const { machine, presentation: { layers, ...presentation } } = makeBoard(new Shift(chapter).machine(0, { solution: true }));
  writeFileSync(events, `${JSON.stringify({
    timestamp: new Date().toISOString(), campaign: 'draft', type: 'feedback', text: 'About the draft',
    level: { chapterId: chapter.id, levelId: chapter.levels[0].id }, floor: { machine, presentation: { ...presentation, decks: layers } },
  })}\n`);
  assert.equal(importFeedback(events, { dir }).imported, 1);
  const [comment] = readComments(dir);
  assert.deepEqual(comment.anchor, { campaign: 'draft', file: 'numbers.json', job: chapter.levels[0].id });
  const shown = await playtest(fileURLToPath(new URL('..', import.meta.url)), dir, comment.id, 'light');
  assert.equal(shown.problem, null);
  assert.match(shown.board, /^<svg/);
});

test('feedback from before shifts were split lands on the shift that has the job now', (t) => {
  const scratch = mkdtempSync(join(tmpdir(), 'feedback-'));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const events = join(scratch, 'events.jsonl'), dir = join(scratch, 'authoring');
  const sent = [['Choices', 'pack'], ['Choices', 'negate'], ['Records', 'coord_sum'], ['Choices', 'add_from']];
  writeFileSync(events, sent.map(([chapterId, levelId], i) => `${JSON.stringify({
    timestamp: new Date().toISOString(), campaign: 'draft', type: 'feedback', text: `Note ${i}`, level: { chapterId, levelId },
  })}\n`).join(''));
  assert.equal(importFeedback(events, { dir }).imported, sent.length);
  assert.deepEqual(readComments(dir).map(({ anchor: { file, job } }) => `${file} ${job}`), [
    'products.json pack', 'shift2.json negate', 'products.json coord_sum', 'numbers.json add_from',
  ]);
});
