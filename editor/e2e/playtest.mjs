// Exercises real upload and persistence with a synthetic tab capture stream.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPlaytestServer } from '../../playtest-server.mjs';
import { openEditor } from './browser.mjs';

function fakeTabCapture() {
  let captureHandle;
  navigator.mediaDevices.setCaptureHandleConfig = (config) => { captureHandle = config.handle; };
  navigator.mediaDevices.getDisplayMedia = async () => {
    const tab = document.createElement('canvas');
    tab.width = 400;
    tab.height = 240;
    const ctx = tab.getContext('2d');
    ctx.fillStyle = '#d7ecff';
    const stream = tab.captureStream(30);
    const track = stream.getVideoTracks()[0];
    track.getSettings = () => ({ displaySurface: 'browser' });
    track.getCaptureHandle = () => ({ handle: captureHandle, origin: location.origin });
    const frame = setInterval(() => {
      if (track.readyState === 'ended') clearInterval(frame);
      else ctx.fillRect(0, 0, tab.width, tab.height);
    }, 30);
    return stream;
  };
}

const dataDir = await mkdtemp(join(tmpdir(), 'proving-with-pipes-playtest-'));
const server = createPlaytestServer({ dataDir });
let close;
try {
  await once(server.listen(0, '127.0.0.1'), 'listening');
  const editor = await openEditor({ server, initScript: fakeTabCapture });
  close = editor.close;
  const { page, errors } = editor;
  const posted = (type) => page.waitForResponse((response) => {
    const req = response.request();
    return req.method() === 'POST' && new URL(req.url()).pathname === '/__playtest'
      && req.postDataJSON().type === type;
  });
  const report = async (response) => {
    assert.ok(response.ok(), `Playtest response: ${response.status()}`);
    return response.request().postDataJSON();
  };

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('#privacy-notice').waitFor();
  await page.evaluate(() => { window.dispatchEvent(new ErrorEvent('error', { message: 'before notice' })); });
  await page.waitForTimeout(200);
  assert.deepEqual(await page.evaluate(() => performance.getEntriesByType('resource')
    .map((entry) => new URL(entry.name).pathname).filter((path) => path === '/__playtest')), []);
  const noticeBox = await page.locator('#privacy-notice').boundingBox();
  const menuBox = await page.locator('#menu .dialog').boundingBox();
  assert.ok(noticeBox.y + noticeBox.height <= menuBox.y, 'Notice must not cover the menu');
  if (process.env.PRIVACY_SCREENSHOTS) await page.screenshot({ path: `${process.env.PRIVACY_SCREENSHOTS}/first.png` });
  await page.locator('#privacy-details').click();
  if (process.env.PRIVACY_SCREENSHOTS) await page.screenshot({ path: `${process.env.PRIVACY_SCREENSHOTS}/details.png` });
  await page.locator('#privacy-dialog button').click();
  await page.locator('#privacy-dismiss').click();
  await page.locator('[data-level="1/0"]').click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  if (process.env.PRIVACY_SCREENSHOTS) await page.screenshot({ path: `${process.env.PRIVACY_SCREENSHOTS}/campaign.png` });
  const floorError = posted('floor-error');
  const palette = page.locator('[data-palette="const:True.intro"]');
  const board = page.locator('#canvas');
  await palette.click();
  await board.click({ position: { x: 450, y: 400 } });
  await palette.click();
  await board.click({ position: { x: 650, y: 450 } });
  const diagnostic = await report(await floorError);
  const currentFloor = await page.evaluate(() => window.provingWithPipes.workspace.floors.at(-1));
  assert.deepEqual(diagnostic.floor, currentFloor, 'Report the latest floor from an edit burst');
  assert.ok(diagnostic.errors.length > 0);
  assert.equal(diagnostic.lean, undefined);
  assert.equal(diagnostic.floor.wires.filter((wire) => !wire.locked).length, 0);
  const { block, result } = await page.evaluate(() => {
    const floor = window.provingWithPipes.workspace.floors.at(-1);
    const root = floor.nodes.find((node) => node.kind === 'floor');
    return { block: window.provingWithPipes.selection.node, result: `${root.id}|result` };
  });
  const solved = posted('solved');
  await page.locator(`[data-out="${block}|out"]`).click();
  await page.locator(`[data-in="${result}"]`).click();
  const solution = await report(await solved);
  assert.equal(solution.edits, 3);
  assert.equal(solution.lean, await page.locator('#lean code').textContent());
  assert.match(solution.lean, /theorem trivial_truth/);
  assert.ok(solution.elapsedMs > 0);
  assert.ok(solution.floor.wires.some((wire) => !wire.locked));
  assert.deepEqual(solution.level, { chapterId: 'Propositional', levelId: 'trivial_truth' });
  await page.getByRole('button', { name: 'Stay here' }).click();

  const runtime = posted('runtime-error');
  await page.evaluate(() => { setTimeout(() => { throw new Error('playtest runtime fixture'); }, 0); });
  assert.match((await report(await runtime)).message, /playtest runtime fixture/);

  await page.locator('#feedback-open').click();
  const canvas = page.locator('#feedback-canvas');
  await canvas.waitFor();
  const before = await canvas.evaluate((el) => el.toDataURL());
  const { x, y, width, height } = await canvas.boundingBox();
  await page.mouse.move(x + width / 4, y + height / 4);
  await page.mouse.down();
  await page.mouse.move(x + width / 2, y + height / 2, { steps: 5 });
  await page.mouse.up();
  const annotated = await canvas.evaluate((el) => el.toDataURL());
  assert.notEqual(annotated, before, 'The stroke must alter the captured image');
  await page.locator('#feedback-text').fill('This wire was easy to find.');
  const feedback = posted('feedback');
  await page.locator('#feedback-send').click();
  const submission = await report(await feedback);
  assert.equal(submission.screenshot, annotated);
  assert.equal(submission.browserId, solution.browserId);
  assert.deepEqual(submission.level, solution.level);
  assert.deepEqual(submission.floor, solution.floor);
  assert.ok(!submission.contact);
  await page.locator('#feedback-dialog').waitFor({ state: 'hidden' });
  assert.deepEqual(errors, ['playtest runtime fixture']);

  const records = (await readFile(join(dataDir, 'events.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  assert.deepEqual(records.map((record) => record.type), ['floor-error', 'solved', 'runtime-error', 'feedback']);
  const saved = records.at(-1);
  assert.equal(saved.text, 'This wire was easy to find.');
  assert.deepEqual(await readFile(join(dataDir, saved.screenshotFile)), Buffer.from(annotated.split(',')[1], 'base64'));
  // A refused tab share falls back to the editor board, with active theme styles.
  await page.selectOption('#theme', 'pixel');
  await page.evaluate(() => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      throw new DOMException('Refused', 'NotAllowedError');
    };
  });
  await page.locator('#feedback-open').click();
  await canvas.waitFor();
  assert.equal(await page.locator('#feedback-status').textContent(), 'Board screenshot');
  const boardPreview = await canvas.evaluate((el) => {
    const pixels = el.getContext('2d').getImageData(0, 0, el.width, el.height).data;
    // The Pixel theme's floor fill comes from a CSS rule, not an SVG attribute.
    let floorPixels = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] === 22 && pixels[i + 1] === 25 && pixels[i + 2] === 37 && pixels[i + 3] === 255) floorPixels++;
    }
    return { floorPixels, png: el.toDataURL() };
  });
  assert.ok(boardPreview.floorPixels > 100, 'The fallback image includes the active theme’s floor');
  await page.locator('#feedback-text').fill('Feedback with board image');
  const boardFeedback = posted('feedback');
  await page.locator('#feedback-send').click();
  assert.equal((await report(await boardFeedback)).screenshot, boardPreview.png);
  await page.locator('#feedback-dialog').waitFor({ state: 'hidden' });

  // A browser that cannot share tabs gets no display picker. Simulate the board
  // also being unavailable and confirm that text-only feedback reaches disk.
  await page.evaluate(() => {
    navigator.mediaDevices.setCaptureHandleConfig = undefined;
    window.capturePrompted = false;
    navigator.mediaDevices.getDisplayMedia = () => { window.capturePrompted = true; };
    document.querySelector('#board > svg').removeAttribute('width');
  });
  await page.locator('#feedback-open').click();
  assert.equal(await page.locator('#feedback-status').textContent(), 'Screenshot unavailable');
  assert.ok(await canvas.isHidden());
  assert.equal(await page.evaluate(() => window.capturePrompted), false);
  await page.locator('#feedback-text').fill('Feedback without an image');
  const textFeedback = posted('feedback');
  await page.locator('#feedback-send').click();
  assert.equal((await report(await textFeedback)).screenshot, undefined);
  await page.locator('#feedback-dialog').waitFor({ state: 'hidden' });
  const last = JSON.parse((await readFile(join(dataDir, 'events.jsonl'), 'utf8')).trim().split('\n').at(-1));
  assert.equal(last.text, 'Feedback without an image');
  assert.equal(last.screenshotFile, undefined);

  await page.reload();
  await page.locator('#feedback-open').waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('proving-with-pipes-playtest-id')), solution.browserId);
  await page.locator('#dialog-buttons button').first().click();
  await page.selectOption('#theme', 'workshop');
  await page.locator('#level-list').click();
  await page.locator('[data-level="1/1"]').click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  const { root, hp } = await page.evaluate(() => {
    const floor = window.provingWithPipes.workspace.floors.at(-1);
    const node = floor.nodes.find((n) => n.kind === 'floor');
    return { root: node.id, hp: node.docks.find((d) => d.name === 'hp').id };
  });
  const rejected = posted('floor-error');
  await page.locator(`[data-out="${root}|dock:${hp}"]`).click();
  await page.locator(`[data-in="${root}|result"]`).click();
  const failed = await report(await rejected);
  assert.equal(failed.lean, await page.locator('#lean code').textContent());
  assert.match(failed.lean, /theorem both .* :=\n  hp/);
  const failedRecord = JSON.parse((await readFile(join(dataDir, 'events.jsonl'), 'utf8')).trim().split('\n').at(-1));
  assert.equal(failedRecord.lean, failed.lean);
  await page.locator('#level-free').click();
  if (process.env.PRIVACY_SCREENSHOTS) await page.screenshot({ path: `${process.env.PRIVACY_SCREENSHOTS}/sandbox.png` });
} finally {
  await close?.();
  await new Promise((resolve) => server.close(resolve));
  await rm(dataDir, { recursive: true, force: true });
}

const staticEditor = await openEditor();
try {
  await staticEditor.page.waitForLoadState('networkidle');
  assert.deepEqual(await staticEditor.page.evaluate(() => performance.getEntriesByType('resource')
    .map((entry) => new URL(entry.name).pathname).filter((path) => path === '/__playtest')), []);
  assert.equal(await staticEditor.page.locator('#feedback-open').count(), 0);
  assert.equal(await staticEditor.page.locator('#privacy-notice, #privacy-dialog, a[href="#privacy"]').count(), 0);
  assert.equal(await staticEditor.page.evaluate(() => localStorage.getItem('proving-with-pipes-playtest-id')), null);
} finally {
  await staticEditor.close();
}
console.log('Playtest tab and board capture, text-only feedback, telemetry, and static mode passed');
