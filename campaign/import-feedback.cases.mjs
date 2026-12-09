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
test('a feedback export becomes comments on its jobs, once, with screenshots beside the log', (t) => {
  const scratch = mkdtempSync(join(tmpdir(), 'feedback-'));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const events = join(scratch, 'events.jsonl'), dir = join(scratch, 'authoring');
  copyFileSync(new URL('fixtures/feedback.jsonl', import.meta.url), events);
  writeFileSync(join(scratch, '00000000-0000-4000-8000-00000000000a.png'), 'png bytes');
  const now = Date.parse('2026-01-11T00:00:00Z');

  assert.deepEqual(importFeedback(events, { dir, now }), {
    imported: 2, present: 0, lost: 0, oversized: 0,
    skipped: { 'no text': 1, 'not sent from a job': 1, 'unknown shift or job': 1, 'past retention': 1 },
  });
  const [job, shift] = readComments(dir, now);
  assert.deepEqual(job.anchor, { campaign: 'main', file: 'implication.json', job: 'first_delivery' });
  assert.equal(job.text, 'I was not sure where to start.[2J\nBox 1: What is this socket?');
  assert.deepEqual([job.state, job.author, job.at], ['open', 'playtester', '2026-01-10T10:00:00.000Z']);
  assert.deepEqual(JSON.parse(job.base.text), readChapter('implication.json').levels[0]);
  const [png, board] = job.attachments.map((name) => join(dir, name));
  assert.equal(readFileSync(png, 'utf8'), 'png bytes');
  assert.deepEqual(JSON.parse(readFileSync(board, 'utf8')).machine, { nodes: [], wires: [] });
  assert.doesNotMatch(readFileSync(join(dir, 'comments.jsonl'), 'utf8'), /example\.org|00000000-0000|where to start|socket\?|lost me/);
  assert.deepEqual(shift.anchor, { campaign: 'main', file: 'implication.json' });
  assert.equal(shift.text, 'Shift rated hard: The wording lost me.');

  assert.equal(importFeedback(events, { dir, now }).present, 2);
  assert.equal(readEvents(dir).length, 2);
  const log = readFileSync(join(dir, 'comments.jsonl'), 'utf8');
  expirePlaytest(dir, Date.parse(job.at) + retention);
  assert.ok(!existsSync(png) && !existsSync(board) && !existsSync(join(dir, job.textFile)));
  assert.deepEqual(readComments(dir, now).map((c) => c.text), [expiredText, shift.text]);
  assert.equal(readFileSync(join(dir, 'comments.jsonl'), 'utf8'), log);
});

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
