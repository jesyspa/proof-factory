import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, appendFileSync, writeFileSync, existsSync, mkdirSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { anchorSvg } from '../editor/board-svg.ts';
import { anchoredText, append, authoringDir, baseFor, claim, claimLifetime, find, fold, main, readEvents, readShift, resolve, show } from './comments.mjs';

const scratch = mkdtempSync(join(tmpdir(), 'comments-'));
after(() => rmSync(scratch, { recursive: true, force: true }));
const dataHome = () => mkdtempSync(join(scratch, 'data-'));
const script = fileURLToPath(new URL('comments.mjs', import.meta.url));

const start = Date.parse('2026-01-01T00:00:00Z');
const at = (ms = 0) => new Date(start + ms).toISOString();
const anchor = { campaign: 'main', file: 'implication.json', job: 'first_delivery', field: 'title' };
const comment = (id = 'c1') => ({ type: 'comment', id, at: at(), author: 'operator', anchor, text: 'Shorter.', base: { commit: 'abc', text: 'Old.' } });
const queued = { type: 'queued', id: 'c1', at: at(1) };
const claimed = (by, ms = 2) => ({ type: 'claimed', id: 'c1', at: at(ms), by, token: by });
const resolved = (by, ms = 3) => ({ type: 'resolved', id: 'c1', at: at(ms), by, commit: 'def', note: 'Cut.' });
const reply = (ms = 4) => ({ type: 'reply', id: 'c1', at: at(ms), author: 'operator', text: 'More.' });
const accepted = (ms = 5) => ({ type: 'accepted', id: 'c1', at: at(ms), commit: 'def' });
const landed = (ms = 6) => ({ type: 'landed', id: 'c1', at: at(ms), commit: 'fed' });
const of = (events, now = start + 10) => fold([comment(), ...events], now)[0];

test('the log folds into the state each comment has reached', () => {
  assert.equal(of([]).state, 'open');
  assert.equal(of([queued]).state, 'queued');
  assert.equal(of([queued, claimed('a')]).claim.by, 'a');
  const done = of([queued, claimed('a'), resolved('a')]);
  assert.deepEqual([done.state, done.resolution.commit, done.claim], ['resolved', 'def', undefined]);
  const approved = [queued, claimed('a'), resolved('a'), accepted()];
  assert.equal(of(approved).state, 'accepted');
  const shipped = of([...approved, landed(), { type: 'discarded', id: 'c1', at: at(7) }]);
  assert.deepEqual([shipped.state, shipped.resolution.landed], ['landed', 'fed']);
  assert.equal(of([queued, claimed('a'), resolved('a'), landed()]).state, 'resolved', 'nothing lands unapproved');
  assert.equal(of([{ type: 'discarded', id: 'c1', at: at(5) }, queued]).state, 'discarded');
  // Out of turn: nothing to claim, resolve or accept yet, and the first claim holds.
  assert.equal(of([claimed('a'), resolved('a'), accepted()]).state, 'open');
  assert.equal(of([queued, claimed('a'), claimed('b', 3), resolved('b', 4)]).claim.by, 'a');
});

test('a claim expires after two hours without a resolve', () => {
  const events = [queued, claimed('a')];
  assert.equal(of(events, start + 2 + claimLifetime - 1).state, 'claimed');
  const expired = of(events, start + 2 + claimLifetime);
  assert.deepEqual([expired.state, expired.claim], ['queued', undefined]);
  assert.equal(of([...events, claimed('b', claimLifetime + 2)], start + claimLifetime + 3).claim.by, 'b');
  assert.equal(of([...events, resolved('a', claimLifetime * 2)]).state, 'resolved');
});

test('a reply sends finished work back to the agent and reopens a closed comment', () => {
  const done = [queued, claimed('a'), resolved('a')];
  const again = of([...done, reply()]);
  assert.deepEqual([again.state, again.resolution.commit, again.replies.map((r) => r.text)], ['queued', 'def', ['More.']]);
  assert.equal(of([...done, accepted(4), reply(5)]).state, 'queued');
  assert.equal(of([...done, accepted(4), landed(5), reply(6)]).state, 'open');
  assert.equal(of([queued, claimed('a'), reply()]).state, 'claimed');
  assert.equal(of([reply()]).state, 'open');
});

test('claim and resolve refuse a comment that is not theirs to take', () => {
  const dir = dataHome();
  append(comment(), dir);
  assert.throws(() => claim('c1', 'a', dir, start), /is open, not queued/);
  assert.throws(() => claim('nope', 'a', dir, start), /no comment nope/);
  append(queued, dir);
  claim('c1', 'a', dir, start + 2);
  assert.throws(() => claim('c1', 'b', dir, start + 3), /claimed by a, not queued/);
  assert.throws(() => resolve('c1', { by: 'b', commit: 'def', note: 'x' }, dir, start + 3), /claimed by a/);
  assert.equal(resolve('c1', { by: 'a', commit: 'def', note: 'x' }, dir, start + 3).state, 'resolved');
  appendFileSync(join(dir, 'comments.jsonl'), '{"type":"rep');
  assert.equal(find('c1', dir).state, 'resolved', 'a line still being written is not read');
  assert.equal(statSync(join(dir, 'comments.jsonl')).mode & 0o077, 0);
});

test('concurrent writers append whole lines', async () => {
  const XDG_DATA_HOME = dataHome(), dir = authoringDir({ XDG_DATA_HOME });
  const write = `const { append } = await import(${JSON.stringify(new URL('comments.mjs', import.meta.url).href)});
    for (let i = 0; i < 200; i++) append({ type: 'reply', id: process.argv[1], at: '${at()}', author: 'x', text: String(i).repeat(500) });`;
  await Promise.all(['a', 'b', 'c'].map((id) => promisify(execFile)(process.execPath, ['--input-type=module', '-e', write, id],
    { env: { ...process.env, XDG_DATA_HOME } })));
  const events = readEvents(dir);
  assert.equal(events.length, 600);
  for (const id of ['a', 'b', 'c'])
    assert.deepEqual(events.filter((e) => e.id === id).map((e) => e.text), Array.from({ length: 200 }, (_, i) => String(i).repeat(500)));
});

// Starting Node costs more than a command, so only the refusal runs the script.
test('the command line lists, claims and resolves under XDG_DATA_HOME', async () => {
  const XDG_DATA_HOME = dataHome(), dir = authoringDir({ XDG_DATA_HOME });
  const now = new Date().toISOString();
  append({ ...comment(), at: now }, dir);
  append({ ...comment('c2'), at: now }, dir);
  append({ type: 'queued', id: 'c1', at: now }, dir);
  const old = join(dir, 'playtest', 'old.txt');
  mkdirSync(join(dir, 'playtest'));
  writeFileSync(old, 'Past retention.');
  utimesSync(old, 0, 0);
  const run = async (...args) => {
    const lines = [];
    await main(args, dir, (line) => lines.push(line));
    return lines.join('\n');
  };
  assert.deepEqual(JSON.parse(await run('list', '--queued', '--json')).map((c) => c.id), ['c1']);
  assert.ok(!existsSync(old), 'any command expires playtest files');
  await run('claim', 'c1');
  await run('resolve', 'c1', '--commit', 'def', '--note', 'Cut.');
  assert.match(await run('list'), /c1 {2}resolved {2}implication\.json · first_delivery · title {2}Shorter\./);
  await assert.rejects(run('landed', 'c1', '--commit', 'fed'), /is resolved, not accepted/);
  append({ type: 'accepted', id: 'c1', at: new Date().toISOString(), commit: 'def' }, dir);
  assert.match(await run('list', '--accepted'), /^c1 {2}accepted/);
  await run('reply', 'c1', '--text', 'Conflicts.');
  assert.equal(find('c1', dir).state, 'queued');
  await run('resolve', 'c1', '--commit', 'def', '--note', 'Rebased.');
  append({ type: 'accepted', id: 'c1', at: new Date().toISOString(), commit: 'def' }, dir);
  await run('landed', 'c1', '--commit', 'fed');
  assert.equal(find('c1', dir).resolution.landed, 'fed');
  assert.throws(() => execFileSync(process.execPath, [script, 'claim', 'c2'], { env: { ...process.env, XDG_DATA_HOME }, stdio: 'pipe' }), /is open, not queued/);
});

test('an anchor reads the value it names and the base records it', () => {
  const shift = JSON.parse(readFileSync(new URL('fixtures/scenes.json', import.meta.url), 'utf8'));
  const scene = { campaign: 'main', file: 'scenes.json', scene: 'workshop' };
  assert.equal(anchoredText({ ...scene, beat: 'b2', field: 'text' }, shift), shift.scenes[1].beats[1].text);
  assert.equal(anchoredText({ ...scene, beat: 'b2', element: { zone: 'x' } }, shift), shift.scenes[1].beats[1].board.term);
  assert.equal(anchoredText({ ...scene, beat: 'gone' }, shift), null);
  assert.equal(anchoredText({ campaign: 'main', file: 'scenes.json', field: 'title' }, shift), shift.title);
  assert.equal(baseFor(anchor).text, readShift(anchor).levels[0].title);
  assert.throws(() => readShift({ campaign: '..', file: 'x.json' }), /bad anchor/);
});

test('job and beat anchors draw their board without a browser', () => {
  assert.match(anchorSvg(anchor, readShift(anchor)), /^<svg .*data-node=.*<\/svg>$/s);
  const shift = JSON.parse(readFileSync(new URL('fixtures/scenes.json', import.meta.url), 'utf8'));
  const scene = { campaign: 'main', file: 'scenes.json', scene: 'workshop' };
  assert.match(anchorSvg({ ...scene, beat: 'b2' }, shift), /class="part zone lambda".*class="part block build"/s);
  assert.equal(anchorSvg({ campaign: 'main', file: 'scenes.json', scene: 'opening', beat: 'b1' }, shift), null);
});

let rasteriser = true;
try { execFileSync('rsvg-convert', ['--version'], { stdio: 'ignore' }); } catch { rasteriser = false; }

test('show gives the current value, the base and a PNG', { skip: !rasteriser && 'rsvg-convert is not installed' }, async () => {
  const dir = dataHome();
  append({ ...comment(), attachments: ['shot.png', 'expired.png'] }, dir);
  writeFileSync(join(dir, 'shot.png'), '');
  const shown = await show('c1', { dir, out: dir });
  assert.equal(shown.current, readShift(anchor).levels[0].title);
  assert.equal(shown.base.text, 'Old.');
  assert.equal(readFileSync(shown.png).subarray(1, 4).toString(), 'PNG');
  assert.deepEqual(shown.attachments, [join(dir, 'shot.png')]);
});
