// Exercises real upload and persistence with a synthetic tab capture stream.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPlaytestServer } from '../../playtest-server.mjs';
import { Chapter } from '../level.mjs';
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

const dataDir = await mkdtemp(join(tmpdir(), 'proof-factory-playtest-'));
const server = createPlaytestServer({ dataDir });
let close;
try {
  await once(server.listen(0, '127.0.0.1'), 'listening');
  const editor = await openEditor({ server, initScript: fakeTabCapture });
  close = editor.close;
  const { page, errors } = editor;
  const button = (name) => page.locator('#dialog-buttons').getByRole('button', { name, exact: true });
  const openMenu = () => page.click('#player-menu');
  async function openLevel(key) {
    await openMenu();
    await button('Levels').click();
    await page.click(`[data-level="${key}"]`);
  }
  async function leaveLevel() {
    await openMenu();
    await button('Sandbox').click();
  }
  const posted = (type, matches = () => true) => page.waitForResponse((response) => {
    const req = response.request();
    if (req.method() !== 'POST' || new URL(req.url()).pathname !== '/__playtest') return false;
    const event = req.postDataJSON();
    return event.type === type && matches(event);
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
  const welcomeBox = await page.locator('#dialog .dialog').boundingBox();
  assert.ok(noticeBox.y + noticeBox.height <= welcomeBox.y, 'Notice must not cover the welcome dialog');
  if (process.env.PRIVACY_SCREENSHOTS) await page.screenshot({ path: `${process.env.PRIVACY_SCREENSHOTS}/first.png` });
  await page.locator('#privacy-details').click();
  if (process.env.PRIVACY_SCREENSHOTS) await page.screenshot({ path: `${process.env.PRIVACY_SCREENSHOTS}/details.png` });
  await page.locator('#privacy-dialog button').click();
  await page.locator('#privacy-dismiss').click();
  // Reach chapter completion by solving an earlier level last.
  const chapter = JSON.parse(await readFile(new URL('../../campaign/propositional.json', import.meta.url), 'utf8'));
  await page.evaluate((keys) => localStorage.setItem('proof-factory-campaign', JSON.stringify({
    solved: Object.fromEntries(keys.map((key) => [key, true])),
  })), chapter.levels.slice(1).map(({ id }) => `${chapter.id}/${id}`));
  await page.reload();
  await button('Sandbox').click();
  await openMenu();
  await button('About').click();
  await button('Privacy').click();
  await page.locator('#privacy-dialog[open] button').click();
  assert.equal(await page.locator('#dialog-title').textContent(), 'About Proof Factory');
  await button('Back').click();
  await button('Close').click();
  await openLevel('1/0');
  if (process.env.PRIVACY_SCREENSHOTS) await page.screenshot({ path: `${process.env.PRIVACY_SCREENSHOTS}/campaign.png` });
  const floorError = posted('floor-error');
  const palette = page.locator('[data-palette="const:True.intro"]');
  const board = page.locator('#canvas');
  await palette.click();
  await board.click({ position: { x: 450, y: 400 } });
  await palette.click();
  await board.click({ position: { x: 650, y: 450 } });
  const diagnostic = await report(await floorError);
  const currentFloor = await page.evaluate(() => window.proofFactory.workspace.floors.at(-1));
  assert.deepEqual(diagnostic.floor, currentFloor, 'Report the latest floor from an edit burst');
  assert.ok(diagnostic.errors.length > 0);
  assert.equal(diagnostic.lean, undefined);
  assert.equal(diagnostic.floor.wires.filter((wire) => !wire.locked).length, 0);
  await openMenu();
  await button('Levels').click();
  await page.click('#menu-close');
  const { block, result } = await page.evaluate(() => {
    const floor = window.proofFactory.workspace.floors.at(-1);
    const root = floor.nodes.find((node) => node.kind === 'floor');
    return { block: window.proofFactory.selection.node, result: `${root.id}|result` };
  });
  const solved = posted('solved');
  const solvedAttempt = posted('level-attempt');
  await page.locator(`[data-out="${block}|out"]`).click();
  await page.locator(`[data-in="${result}"]`).click();
  const solution = await report(await solved);
  assert.equal(solution.edits, 3);
  assert.equal(solution.lean, await page.locator('#lean code').textContent());
  assert.match(solution.lean, /theorem trivial_truth/);
  assert.equal(solution.campaign, 'main');
  assert.ok(solution.elapsedMs > 0);
  assert.ok(solution.floor.wires.some((wire) => !wire.locked));
  assert.deepEqual(solution.level, { chapterId: 'Propositional', levelId: 'trivial_truth' });
  const solvedSummary = await report(await solvedAttempt);
  assert.equal(solvedSummary.outcome, 'solved');
  assert.equal(solvedSummary.edits, 3);
  assert.deepEqual(solvedSummary.window, { width: 1440, height: 900 });
  assert.deepEqual(solvedSummary.remainingProblems, {});
  assert.ok(solvedSummary.problemAppearances['wire-socket'] > 0);
  assert.equal(solvedSummary.floor, undefined);
  assert.equal(solvedSummary.lean, undefined);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.getByRole('button', { name: 'Stay here' }).click();
  const chapterPrompt = page.locator('#chapter-feedback');
  assert.match(await chapterPrompt.getByRole('heading').textContent(), /^Shift feedback: /);
  await chapterPrompt.getByRole('radio', { name: 'About right' }).check();
  await chapterPrompt.getByRole('textbox').fill('The shift went well.');
  if (process.env.PRIVACY_SCREENSHOTS) await page.screenshot({ path: `${process.env.PRIVACY_SCREENSHOTS}/chapter-feedback-dark.png` });
  const chapterFeedback = posted('feedback');
  await chapterPrompt.getByRole('button', { name: 'Send feedback' }).click();
  const chapterSubmission = await report(await chapterFeedback);
  assert.equal(chapterSubmission.rating, 'about-right');
  assert.deepEqual(chapterSubmission.level, solution.level);
  assert.equal(chapterSubmission.floor, null);
  await chapterPrompt.waitFor({ state: 'hidden' });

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
  const boxComment = page.getByRole('textbox', { name: 'Box 1 comment' });
  assert.ok(await boxComment.evaluate((el) => el === document.activeElement));
  await boxComment.fill('This wire');
  const annotated = await canvas.evaluate((el) => el.toDataURL());
  assert.notEqual(annotated, before, 'The box must alter the captured image');
  const [imageWidth, imageHeight] = await canvas.evaluate((el) => [el.width, el.height]);
  await page.locator('#feedback-text').fill('This wire was easy to find.');
  const feedback = posted('feedback');
  await page.locator('#feedback-send').click();
  const submission = await report(await feedback);
  assert.equal(submission.screenshot, annotated);
  assert.equal(submission.annotations.length, 1);
  const [box] = submission.annotations;
  assert.equal(box.comment, 'This wire');
  for (const [value, expected] of [[box.x, imageWidth / 4], [box.y, imageHeight / 4],
    [box.width, imageWidth / 4], [box.height, imageHeight / 4]]) {
    assert.ok(Math.abs(value - expected) <= 2, `rectangle coordinate ${value} ≈ ${expected}`);
  }
  assert.equal(submission.browserId, solution.browserId);
  assert.deepEqual(submission.level, solution.level);
  assert.deepEqual(submission.floor, solution.floor);
  assert.ok(!submission.contact);
  await page.locator('#feedback-dialog').waitFor({ state: 'hidden' });
  assert.deepEqual(errors, ['playtest runtime fixture']);

  const records = (await readFile(join(dataDir, 'events.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  assert.deepEqual(records.map((record) => record.type), ['floor-error', 'solved', 'level-attempt', 'feedback', 'runtime-error', 'feedback']);
  assert.equal(records[3].rating, 'about-right');
  assert.equal(records[3].text, 'The shift went well.');
  const saved = records.at(-1);
  assert.equal(saved.text, 'This wire was easy to find.');
  assert.deepEqual(saved.annotations, submission.annotations);
  assert.deepEqual(await readFile(join(dataDir, saved.screenshotFile)), Buffer.from(annotated.split(',')[1], 'base64'));
  // A refused tab share falls back to the editor board, with active theme styles.
  await page.evaluate(() => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      throw new DOMException('Refused', 'NotAllowedError');
    };
  });
  await page.locator('#feedback-open').click();
  await canvas.waitFor();
  assert.equal(await page.locator('#feedback-capture-status').textContent(), 'Board screenshot');
  const boardPreview = await canvas.evaluate((el) => {
    const pixels = el.getContext('2d').getImageData(0, 0, el.width, el.height).data;
    // The floor fill comes from a CSS rule, not an SVG attribute.
    let floorPixels = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] === 36 && pixels[i + 1] === 50 && pixels[i + 2] === 42 && pixels[i + 3] === 255) floorPixels++;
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
  assert.equal(await page.locator('#feedback-capture-status').textContent(), 'Screenshot unavailable');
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
  assert.equal(last.annotations, undefined);

  await page.reload();
  await page.locator('#feedback-open').waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('proof-factory-playtest-id')), solution.browserId);
  await page.getByRole('heading', { name: /Prove True$/ }).waitFor();
  await openLevel('1/1');
  const { root, hp } = await page.evaluate(() => {
    const floor = window.proofFactory.workspace.floors.at(-1);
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
  // The fallback needs shared editor CSS as well as the theme's colors.
  await page.evaluate(() => { navigator.mediaDevices.setCaptureHandleConfig = undefined; });
  {
    const theme = 'workshop';
    // Reproduce a tall SVG on a landscape viewport without altering the visible machine.
    const previousHeight = await board.evaluate((svg) => {
      const previous = svg.getAttribute('height');
      svg.setAttribute('height', '2200');
      svg.parentElement.scrollTop = 16;
      return previous;
    });
    const svg = await board.boundingBox();
    const viewport = await page.locator('#board').evaluate((el) => {
      const { x, y } = el.getBoundingClientRect();
      return { x, y, width: el.clientWidth, height: el.clientHeight };
    });
    const shotPath = process.env.PRIVACY_SCREENSHOTS;
    const screen = await page.screenshot({ animations: 'disabled', ...(shotPath && { path: `${shotPath}/${theme}-screen.png` }) });
    await page.locator('#feedback-open').click();
    await canvas.waitFor();
    assert.equal(await page.locator('#feedback-capture-status').textContent(), 'Board screenshot');
    if (shotPath) await page.screenshot({ animations: 'disabled', path: `${shotPath}/feedback-open.png` });
    const display = await canvas.boundingBox();
    assert.ok(display.width > 740 && display.height > 700, `Screenshot preview is only ${display.width}×${display.height}`);
    const scale = Math.min(1, 1280 / Math.max(viewport.width, viewport.height));
    assert.deepEqual(await canvas.evaluate((el) => [el.width, el.height]),
      [Math.round(viewport.width * scale), Math.round(viewport.height * scale)]);
    const result = await canvas.evaluate(async (capture, { source, svg, viewport }) => {
      const screen = new Image();
      screen.src = source;
      await screen.decode();
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.canvas.width = screen.width;
      ctx.canvas.height = screen.height;
      ctx.drawImage(screen, 0, 0);
      const left = Math.ceil(Math.max(svg.x, viewport.x));
      const top = Math.ceil(Math.max(svg.y, viewport.y));
      const width = Math.floor(Math.min(svg.x + svg.width, viewport.x + viewport.width)) - left;
      const height = Math.floor(Math.min(svg.y + svg.height, viewport.y + viewport.height)) - top;
      const visible = ctx.getImageData(left, top, width, height).data;
      const output = capture.getContext('2d').getImageData(0, 0, capture.width, capture.height).data;
      const scale = capture.width / viewport.width;
      const isFault = (pixels, i) => pixels[i] >= 245 && pixels[i + 1] >= 90 && pixels[i + 1] < 164 && pixels[i + 2] < 135;
      let faults = 0, matched = 0;
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        if (!isFault(visible, 4 * (y * width + x))) continue;
        faults++;
        const col = Math.floor((left + x + 0.5 - viewport.x) * scale);
        const row = Math.floor((top + y + 0.5 - viewport.y) * scale);
        if (isFault(output, 4 * (row * capture.width + col))) matched++;
      }
      return { faults, matched, png: capture.toDataURL() };
    }, { source: `data:image/png;base64,${screen.toString('base64')}`, svg, viewport });
    if (shotPath) await writeFile(`${shotPath}/${theme}-capture.png`, Buffer.from(result.png.split(',')[1], 'base64'));
    assert.ok(result.faults > 50 && result.matched / result.faults > 0.65,
      `${theme}: ${result.matched} of ${result.faults} fault-color pixels match the screen`);
    await page.locator('#feedback-cancel').click();
    await board.evaluate((svg, height) => {
      svg.setAttribute('height', height);
      svg.parentElement.scrollTop = 0;
    }, previousHeight);
  }
  await page.locator('#job-hint').click();
  await page.locator('#job-hint').click();
  await page.locator('[data-palette="const:And.intro"]').click();
  await board.click({ position: { x: 400, y: 350 } });
  await page.getByRole('button', { name: 'Delete selection' }).click();
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+Shift+z');
  await page.locator('#fit-floor').click();
  await page.locator('#zoom-out').click();
  await page.keyboard.press(']');
  await page.keyboard.press('[');
  const leftAttempt = posted('level-attempt');
  await leaveLevel();
  const left = await report(await leftAttempt);
  assert.equal(left.outcome, 'left');
  assert.equal(left.edits, 5);
  assert.ok(left.elapsedMs > 0);
  assert.ok(left.finalZoom > 0);
  assert.equal(left.counters.fitFloorPresses, 1);
  assert.ok(left.counters.zoomChanges >= 1);
  assert.equal(left.counters.canvasLevelSwitches, 0);
  assert.equal(left.counters.allLevelsToggles, 0);
  assert.equal(left.counters.openBlockToggles, 0);
  assert.equal(left.counters.deletes, 1);
  assert.equal(left.counters.undos, 1);
  assert.equal(left.counters.hintPresses, 2);
  assert.equal(Object.values(left.hintActions).reduce((a, n) => a + n, 0), 2);
  assert.ok(Object.keys(left.remainingProblems).length);
  const logPath = join(dataDir, 'events.jsonl');
  const savedAttempts = (await readFile(logPath, 'utf8')).trimEnd().split('\n').map(JSON.parse)
    .filter(({ type }) => type === 'level-attempt');
  assert.deepEqual(savedAttempts.map(({ outcome }) => outcome), ['solved', 'left']);
  if (process.env.PLAYTEST_LOG) await copyFile(logPath, process.env.PLAYTEST_LOG);
  if (process.env.PRIVACY_SCREENSHOTS) await page.screenshot({ path: `${process.env.PRIVACY_SCREENSHOTS}/sandbox.png` });

  const predicate = new Chapter(JSON.parse(await readFile(new URL('../../campaign/predicate.json', import.meta.url), 'utf8')));
  const witness = predicate.index.get('witness_both');
  const witnessFloor = predicate.floor(witness);
  const intro = witnessFloor.nodes.find((node) => node.name === 'Exists.intro' && !node.locked);
  witnessFloor.wires = witnessFloor.wires.filter((wire) => wire.to.node !== intro.id || wire.to.port !== 'arg:2');
  await page.evaluate(([key, floor]) => {
    const progress = JSON.parse(localStorage.getItem('proof-factory-campaign'));
    progress.floors[key] = floor;
    progress.current = key;
    progress.mode = 'campaign';
    localStorage.setItem('proof-factory-campaign', JSON.stringify(progress));
  }, [`${predicate.chapter.id}/witness_both`, witnessFloor]);
  await page.reload();
  await page.locator('#level-heading').waitFor({ state: 'visible' });
  const required = page.locator('#problems li', { hasText: 'this job requires a wire' });
  assert.match(await required.textContent(), /Exists\.intro.*this job requires a wire.*from a on floor 1/);
  assert.equal(await required.getByRole('button', { name: 'a', exact: true }).count(), 1);
  if (process.env.PRIVACY_SCREENSHOTS) await page.screenshot({ path: `${process.env.PRIVACY_SCREENSHOTS}/required-wire.png` });
  await page.locator('#level-up').click();
  await page.locator('#level-down').click();
  await page.locator('#expand').click();
  const upperAttempt = posted('level-attempt');
  await leaveLevel();
  const { counters } = await report(await upperAttempt);
  assert.equal(counters.canvasLevelSwitches, 2);
  assert.equal(counters.allLevelsToggles, 1);

  await page.goto(`${page.url()}?campaign=cub-fp-2026`);
  await button('Play level').click();
  const isWorkshopAttempt = ({ level }) => level?.chapterId === 'workshop_wiring';
  const workshopAttempt = posted('level-attempt', isWorkshopAttempt);
  await leaveLevel();
  const student = await report(await workshopAttempt);
  assert.equal(student.campaign, 'cub-fp-2026');
  assert.equal(student.browserId, solution.browserId);
  const savedWorkshop = (await readFile(logPath, 'utf8')).trimEnd().split('\n').map(JSON.parse)
    .find((event) => event.type === 'level-attempt' && isWorkshopAttempt(event));
  assert.equal(savedWorkshop?.campaign, 'cub-fp-2026');
} finally {
  await close?.();
  await new Promise((resolve) => server.close(resolve));
  await rm(dataDir, { recursive: true, force: true });
}

const staticEditor = await openEditor();
try {
  await staticEditor.page.goto(new URL('/?campaign=cub-fp-2026#test', staticEditor.page.url()).href);
  await staticEditor.page.waitForURL('**/editor/?campaign=cub-fp-2026#test');
  assert.equal(new URL(staticEditor.page.url()).pathname, '/editor/');
  await staticEditor.page.goto(new URL('/editor/', staticEditor.page.url()).href);
  await staticEditor.page.waitForLoadState('networkidle');
  assert.deepEqual(await staticEditor.page.evaluate(() => performance.getEntriesByType('resource')
    .map((entry) => new URL(entry.name).pathname).filter((path) => path === '/__playtest')), []);
  assert.equal(await staticEditor.page.locator('#feedback-open').count(), 0);
  assert.equal(await staticEditor.page.locator('#privacy-notice, #privacy-dialog').count(), 0);
  await staticEditor.page.getByRole('button', { name: 'Sandbox', exact: true }).click();
  await staticEditor.page.click('#player-menu');
  await staticEditor.page.getByRole('button', { name: 'About', exact: true }).click();
  assert.equal(await staticEditor.page.getByRole('button', { name: 'Privacy', exact: true }).count(), 0);
  assert.equal(await staticEditor.page.evaluate(() => localStorage.getItem('proof-factory-playtest-id')), null);
} finally {
  await staticEditor.close();
}
console.log('Playtest tab and board capture, text-only feedback, telemetry, and static mode passed');
