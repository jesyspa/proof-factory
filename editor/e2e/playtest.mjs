// Acknowledge the notice, annotate the board, and solve one job against the real playtest server.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPlaytestServer } from '../../playtest-server.mjs';
import { click, openEditor } from './browser.mjs';

const dataDir = await mkdtemp(join(tmpdir(), 'proving-with-pipes-playtest-'));
const server = createPlaytestServer({ dataDir });
try {
  await once(server.listen(0, '127.0.0.1'), 'listening');
  const { page, errors, close } = await openEditor({
    server,
    jobs: ['first_delivery'],
    initScript: () => {
      localStorage.setItem('proving-with-pipes-campaign', JSON.stringify({ solved: {}, current: 'Implication/first_delivery' }));
      // Headless Chromium cannot show a share picker; exercise actual board capture.
      navigator.mediaDevices.getDisplayMedia = undefined;
    },
  });
  let submission;
  const posted = (type) => page.waitForResponse((res) => {
    const req = res.request();
    return new URL(req.url()).pathname === '/__playtest' && req.method() === 'POST' && req.postDataJSON().type === type;
  });
  try {
    await page.getByRole('heading', { name: /Deliver a proof$/ }).waitFor();
    assert.ok(await page.locator('#privacy-notice').isVisible());
    await page.evaluate(() => dispatchEvent(new ErrorEvent('error', { message: 'before notice' })));
    await click(page.locator('#privacy-dismiss'));
    assert.ok(await page.locator('#privacy-notice').isHidden());
    await click(page.locator('#feedback-open'));
    const canvas = page.locator('#feedback-canvas');
    await canvas.waitFor();
    const before = await canvas.evaluate((el) => el.toDataURL());
    const { x, y, width, height } = await canvas.boundingBox();
    await page.mouse.move(x + width / 4, y + height / 4);
    await page.mouse.down();
    await page.mouse.move(x + width / 2, y + height / 2);
    await page.mouse.up();
    await page.getByRole('textbox', { name: 'Box 1 comment' }).fill('This wire');
    const annotated = await canvas.evaluate((el) => el.toDataURL());
    assert.notEqual(annotated, before);
    const feedback = posted('feedback');
    await click(page.locator('#feedback-send'));
    const saved = await feedback;
    assert.ok(saved.ok(), `Playtest response: ${saved.status()}`);
    await page.locator('#feedback-dialog').waitFor({ state: 'hidden' });
    submission = saved.request().postDataJSON();
    assert.equal(submission.screenshot, annotated);
    assert.deepEqual(submission.level, { chapterId: 'Implication', levelId: 'first_delivery' });
    assert.deepEqual(submission.annotations.map((box) => box.comment), ['This wire']);
    const root = submission.floor.nodes.find((node) => node.kind === 'floor');
    const hp = root.docks.find((dock) => dock.name === 'hp');
    const solved = posted('solved');
    await click(page.locator(`#canvas [data-out="${root.id}|dock:${hp.id}"]`));
    await click(page.locator(`#canvas [data-in="${root.id}|result"]`));
    const report = await solved;
    assert.ok(report.ok());
    const solution = report.request().postDataJSON();
    assert.equal(solution.browserId, submission.browserId);
    assert.equal(solution.lean, await page.locator('#lean code').textContent());
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
  const records = (await readFile(join(dataDir, 'events.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  assert.ok(!records.some((record) => record.type === 'runtime-error'), 'Do not record an error before consent');
  const saved = records.find((record) => record.type === 'feedback');
  assert.deepEqual(saved.annotations, submission.annotations);
  assert.deepEqual(await readFile(join(dataDir, saved.screenshotFile)), Buffer.from(submission.screenshot.split(',')[1], 'base64'));
} finally {
  await new Promise((resolve) => server.close(resolve));
  await rm(dataDir, { recursive: true, force: true });
}
console.log('playtest: ok');
