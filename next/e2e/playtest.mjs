import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPlaytestServer } from '../../playtest-server.mjs';
import { openNext } from './browser.mjs';
import { openJob, ready } from './helpers.mjs';

const dataDir = await mkdtemp(join(tmpdir(), 'proving-with-pipes-next-playtest-'));
const server = createPlaytestServer({ dataDir });
let close;
try {
  await once(server.listen(0, '127.0.0.1'), 'listening');
  const { page, errors, close: closeBrowser } = await openNext({ server });
  close = closeBrowser;
  const hint = page.locator('#job-hint');
  const button = (name) => page.getByRole('button', { name, exact: true });
  const playtestRequest = (req) => new URL(req.url()).pathname === '/__playtest';
  const posted = [];
  page.on('request', (req) => { if (playtestRequest(req)) posted.push(req.postDataJSON()); });
  const runtimeError = (message) => page.evaluate((message) => {
    window.dispatchEvent(new ErrorEvent('error', { message }));
  }, message);
  async function submit(type, act, match = () => true) {
    const response = page.waitForResponse((res) => playtestRequest(res.request())
      && res.request().postDataJSON().type === type && match(res.request().postDataJSON()));
    const [result] = await Promise.all([response, act()]);
    assert.ok(result.ok(), `Playtest response: ${result.status()}`);
    return result.request().postDataJSON();
  }
  async function records() {
    return (await readFile(join(dataDir, 'events.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  }

  // The server enables the page; strip the switch to check the page without it.
  const served = '**/next/app/';
  await page.route(served, async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace('<meta name="proving-with-pipes-playtest" content="enabled">', '');
    await route.fulfill({ response, body });
  });
  await page.reload();
  await ready(page);
  await openJob(page, 'first_delivery');
  await hint.click();
  await hint.click();
  await button('Stay here').click();
  await runtimeError('switch off');
  assert.equal(await page.locator('#privacy-notice, #feedback-open').count(), 0);
  await button('Menu').click();
  await button('About').click();
  assert.equal(await button('Privacy').count(), 0);
  await page.evaluate(() => localStorage.clear());

  await page.unroute(served);
  await page.reload();
  await ready(page);
  await page.setViewportSize({ width: 1300, height: 900 });
  await button('Privacy details').click();
  assert.ok(await page.locator('#privacy-dialog').isVisible());
  await page.locator('#privacy-dialog').getByRole('button', { name: 'Close' }).click();
  await openJob(page, 'assume');
  await hint.click();
  await hint.click();
  await runtimeError('notice not acknowledged');
  assert.deepEqual(posted, []);
  assert.deepEqual(await readdir(dataDir), []);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await ready(page);
  assert.equal(await page.locator('#feedback-open').count(), 0);
  await button('Got it').click();
  assert.equal(await page.locator('#privacy-notice').count(), 0);
  const chapter = JSON.parse(await readFile(new URL('../../campaign/implication.json', import.meta.url), 'utf8'));
  await page.evaluate((solved) => localStorage.setItem('proving-with-pipes-next:v2:["main"]:progress', JSON.stringify({ solved })),
    chapter.levels.slice(1).map(({ id }) => [chapter.id, id]));
  await page.reload();
  await ready(page);
  assert.equal(await page.locator('#privacy-notice').count(), 0);
  await openJob(page, 'assume');
  await button('Menu').click();
  await button('About').click();
  await button('Privacy').click();
  assert.ok(await page.locator('#privacy-dialog').isVisible());
  await page.locator('#privacy-dialog').getByRole('button', { name: 'Close' }).click();
  await button('Back').click();
  await button('Resume level').click();

  await hint.click();
  const diagnostic = await submit('floor-error', () => hint.click());
  assert.equal(diagnostic.floor.machine.name, 'assume');
  assert.ok(diagnostic.errors.length);
  await page.locator('#fit').click();
  await page.locator('#zoom-in').click();
  await page.keyboard.press('Control+z');
  const left = await submit('level-attempt', () => openJob(page, 'chain'));
  assert.equal(left.level.levelId, 'assume');
  assert.equal(left.outcome, 'left');
  assert.equal(left.edits, 2);
  assert.deepEqual(left.hintActions, { highlight: 1, apply: 1 });
  assert.equal(left.counters.hintPresses, 2);
  assert.equal(left.counters.undos, 1);
  assert.equal(left.counters.fitFloorPresses, 1);
  assert.ok(left.counters.zoomChanges > 0);
  assert.ok(left.remainingProblems['floor-unfinished'] > 0);
  assert.deepEqual(left.window, { width: 1300, height: 900 });
  assert.equal(left.floor, undefined);

  // A deliberately off-path machine can only get a fallback hint.
  await page.evaluate(() => {
    const { game, ctx } = window.__next;
    const root = game.machine.nodes.find(n => n.kind === 'machine');
    const build = game.machine.nodes.find(n => n.kind === 'build' && !n.locked);
    const hp = root.ports.find(p => p.name === 'hp');
    game.wire({ node: root.id, port: { kind: 'port', port: hp.id } }, { node: build.id, port: { kind: 'fn' } });
    game.place({ kind: 'build' }, root.id);
    ctx.refresh();
  });
  await hint.click();
  const fallback = await submit('level-attempt', () => openJob(page, 'first_delivery'));
  assert.deepEqual(fallback.hintActions, { output: 1 });
  assert.equal(fallback.counters.hintPresses, 1);

  await hint.click();
  const solvedAttempt = submit('level-attempt', () => {}, (e) => e.outcome === 'solved');
  const solved = await submit('solved', () => hint.click());
  assert.equal(solved.level.levelId, 'first_delivery');
  assert.equal(solved.floor.machine.wires.filter((w) => !w.locked).length, 1);
  assert.equal(solved.edits, 1);
  assert.match(solved.lean, /first_delivery/);
  assert.deepEqual((await solvedAttempt).remainingProblems, {});
  await button('Stay here').click();
  const shift = page.locator('#chapter-feedback');
  assert.equal(await shift.getByRole('heading').textContent(), `Shift feedback: ${chapter.title}`);
  await shift.getByRole('radio', { name: 'About right' }).check();
  await shift.getByRole('textbox').fill('The shift went well.');
  const rating = await submit('feedback', () => shift.getByRole('button', { name: 'Send feedback' }).click());
  await shift.waitFor({ state: 'hidden' });
  assert.deepEqual(rating.level, solved.level);
  assert.equal(rating.rating, 'about-right');
  assert.equal(rating.floor, null);
  assert.equal(rating.screenshot, undefined);

  await submit('runtime-error', () => runtimeError('playtest fixture'));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.keyboard.press('t');
  await page.evaluate(() => { navigator.mediaDevices.getDisplayMedia = async () => { throw new Error('Declined'); }; });
  const boardViewport = await page.locator('#board').evaluate((el) => [el.clientWidth, el.clientHeight]);
  await page.locator('#feedback-open').click();
  const canvas = page.locator('#feedback-canvas');
  await canvas.waitFor();
  assert.equal(await page.locator('#feedback-capture-status').textContent(), 'Board screenshot');
  assert.deepEqual(await canvas.evaluate((el) => [el.width, el.height]), boardViewport);
  const before = await canvas.evaluate((el) => {
    const { data } = el.getContext('2d').getImageData(0, 0, el.width, el.height);
    const pixels = new Uint32Array(data.buffer);
    return { hasShapes: pixels.some((pixel) => pixel !== pixels[0]), png: el.toDataURL() };
  });
  assert.ok(before.hasShapes, 'Board capture should not be blank');
  async function box(fromX, fromY, toX, toY) {
    await canvas.scrollIntoViewIfNeeded();
    const { x, y, width, height } = await canvas.boundingBox();
    await page.mouse.move(x + width * fromX, y + height * fromY);
    await page.mouse.down();
    await page.mouse.move(x + width * toX, y + height * toY, { steps: 4 });
    await page.mouse.up();
  }
  const firstComment = page.getByRole('textbox', { name: 'Box 1 comment' });
  const secondComment = page.getByRole('textbox', { name: 'Box 2 comment' });
  await canvas.click();
  assert.equal(await canvas.evaluate((el) => el.toDataURL()), before.png);
  await box(0.5, 0.6, 0.2, 0.3);
  const sendFeedback = page.locator('#feedback-send');
  assert.ok(await sendFeedback.isDisabled(), 'A drawn box without a comment is not enough');
  await firstComment.fill('Clear this comment');
  assert.ok(await sendFeedback.isEnabled());
  await page.locator('#feedback-clear').click();
  assert.ok(await sendFeedback.isDisabled());
  assert.equal(await firstComment.count(), 0);
  assert.equal(await canvas.evaluate((el) => el.toDataURL()), before.png);
  await box(0.5, 0.6, 0.2, 0.3);
  await firstComment.fill('The first region');
  const firstImage = await canvas.evaluate((el) => el.toDataURL());
  assert.notEqual(firstImage, before.png);
  await box(0.7, 0.5, 1.1, 0.75);
  await secondComment.fill('Undo this comment');
  await page.locator('#feedback-undo').click();
  assert.equal(await secondComment.count(), 0);
  assert.equal(await firstComment.inputValue(), 'The first region');
  assert.equal(await canvas.evaluate((el) => el.toDataURL()), firstImage);
  await box(0.7, 0.5, 1.1, 0.75);
  await secondComment.fill('At the edge');
  if (process.env.PRIVACY_SCREENSHOTS) await page.screenshot({ path: `${process.env.PRIVACY_SCREENSHOTS}/next-feedback-open.png` });
  const annotated = await canvas.evaluate((el) => el.toDataURL());
  const imageWidth = await canvas.evaluate((el) => el.width);
  await page.locator('#feedback-contact').fill('fixture@example.invalid');
  const feedback = await submit('feedback', () => sendFeedback.click());
  assert.equal(feedback.text, undefined);
  assert.deepEqual(feedback.floor, solved.floor);
  assert.equal(feedback.screenshot, annotated);
  assert.deepEqual(feedback.annotations.map(({ comment }) => comment), ['The first region', 'At the edge']);
  const [, edge] = feedback.annotations;
  assert.equal(edge.x + edge.width, imageWidth, 'Pointer capture clamps the box to the screenshot');
  await page.locator('#feedback-dialog').waitFor({ state: 'hidden' });

  await page.evaluate(() => { Image.prototype.decode = async () => { throw new Error('Unavailable'); }; });
  await page.locator('#feedback-open').click();
  await page.locator('#feedback-dialog').waitFor();
  assert.equal(await canvas.isHidden(), true);
  await page.locator('#feedback-text').fill('Text only.');
  await submit('feedback', () => page.keyboard.press('Control+Enter'));

  const log = await records();
  assert.deepEqual(log.map(({ type }) => type).sort(), posted.map(({ type }) => type).sort());
  for (const { timestamp, screenshotFile, ...record } of log) {
    assert.ok(Number.isFinite(Date.parse(timestamp)));
    assert.equal(record.editor, 'next');
    assert.equal(record.browserId, solved.browserId);
    assert.equal(record.campaign, 'main');
    const { screenshot, ...sent } = posted.find((sent) => sent.type === record.type
      && sent.level.levelId === record.level.levelId && sent.text === record.text);
    assert.deepEqual(record, sent);
    if (screenshot) {
      assert.match(screenshotFile, /^[a-f0-9-]+\.png$/);
      assert.equal((await readFile(join(dataDir, screenshotFile))).toString('base64'), screenshot.split(',')[1]);
    } else assert.equal(screenshotFile, undefined);
  }
  assert.equal(log.find(({ type }) => type === 'runtime-error').floor, null);
  assert.deepEqual(errors, []);
} finally {
  await close?.();
  if (server.listening) await new Promise((resolve) => server.close(resolve));
  await rm(dataDir, { recursive: true, force: true });
}
console.log('next playtest: ok');
