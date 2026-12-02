import assert from 'node:assert/strict';
import { openNext } from './browser.mjs';
import { openJob, ready } from './helpers.mjs';

const { page, errors, close } = await openNext();
try {
  await ready(page);
  const hint = page.locator('#job-hint');
  const overlay = page.locator('.job-hint-overlay');
  const snapshot = () => page.evaluate(() => JSON.stringify(window.__next.game.machine));

  await openJob(page, 'first_delivery');
  const before = await snapshot();
  await hint.click();
  assert.equal(await overlay.locator('path').count(), 1, 'show both plugs and their wire');
  assert.equal(await snapshot(), before, 'a preview does not edit');
  await page.keyboard.press('Escape');
  assert.equal(await overlay.count(), 0);
  await hint.click();
  assert.equal(await snapshot(), before, 'Escape cancelled the pending application');
  await hint.click();
  assert.equal(await page.evaluate(() => window.__next.solved()), true);
  assert.equal(await hint.isDisabled(), true);
  assert.equal(await overlay.count(), 0);
  await page.getByRole('button', { name: 'Stay here' }).click();
  await page.locator('#undo').click();
  assert.equal(await snapshot(), before);

  // Add input to an authored blueprint: the new input is capped too.
  await openJob(page, 'assume');
  const lambda = () => page.evaluate(() => window.__next.game.machine.nodes.find(n => n.kind === 'lambda' && !n.locked));
  await hint.click();
  assert.equal(await page.locator('#add-dock.job-hint-control').count(), 1);
  assert.equal((await lambda()).ports.length, 1);
  await hint.click();
  assert.equal((await lambda()).ports.length, 2);
  assert.equal((await lambda()).blueprint.abstract.length, 2);

  // A board change dismisses the pending hint, even on the same job.
  await hint.click();
  assert.equal(await overlay.count(), 1);
  await page.locator('#undo').click();
  assert.equal(await overlay.count(), 0);
  // Hint completes the authored λ boards, including jobs with no λ in the palette.
  for (const id of ['ready_made_function', 'identity', 'keep', 'plusTwo_congr', 'succ_congr']) {
    await openJob(page, id);
    assert.ok(await page.isDisabled('#copy-lean'), id);
    const before = await snapshot();
    const suppliedZone = id === 'ready_made_function' || id === 'plusTwo_congr';
    if (id === 'plusTwo_congr') assert.equal(await page.locator('[data-palette="lambda"]').count(), 0, id);
    for (let remaining = 20; !(await hint.isDisabled()) && remaining > 0; remaining -= 2) {
      await hint.click();
      await hint.click();
    }
    assert.equal(await page.evaluate(() => window.__next.solved()), true, id);
    assert.ok(await page.isEnabled('#copy-lean'), id);
    if (suppliedZone) {
      const starter = JSON.parse(before).nodes.filter(n => n.kind === 'lambda' && !n.locked);
      assert.ok(starter.length, id);
      assert.deepEqual(JSON.parse(await snapshot()).nodes.filter(n => starter.some(s => s.id === n.id)), starter, id);
    }
    await page.getByRole('button', { name: 'Stay here' }).click();
  }

  const predicate = await page.evaluate(() => {
    const shift = window.__next.game.shifts.find(s => s.chapter.id === 'Predicate');
    return Array.from({ length: shift.length }, (_, i) => shift.level(i).id);
  });
  for (const id of predicate) {
    await openJob(page, id);
    assert.ok(await page.isDisabled('#copy-lean'), `${id}: fresh board must be unfinished`);
    for (let remaining = 120; !(await hint.isDisabled()) && remaining > 0; remaining--) {
      await hint.evaluate(button => button.click());
    }
    assert.equal(await page.evaluate(() => window.__next.solved()), true, `${id}: Hint stalled; ${await page.textContent('#check')}`);
    await page.getByRole('button', { name: 'Stay here' }).click();
  }
  console.log(`Played all ${predicate.length} Predicate jobs from their starting boards.`);

  await page.setViewportSize({ width: 800, height: 650 });
  await openJob(page, 'choose_chain');
  await page.evaluate(() => {
    const { game, ctx } = window.__next;
    const root = game.machine.nodes.find(n => n.kind === 'machine');
    game.place({ kind: 'build' }, root.id);
    const wrong = game.machine.nodes.find(n => n.kind === 'build' && !n.locked);
    const hp = root.ports.find(p => p.name === 'hp');
    game.wire({ node: root.id, port: { kind: 'port', port: hp.id } }, { node: wrong.id, port: { kind: 'fn' } });
    game.place({ kind: 'build' }, root.id);
    ctx.refresh();
  });
  const offPath = await snapshot();
  await hint.click();
  assert.equal(await overlay.locator('path').count(), 0);
  assert.equal(await overlay.locator('.job-hint-source').count(), 3, 'point out the functions, not the proof');
  await hint.click();
  assert.equal(await snapshot(), offPath, 'an off-path hint never applies an edit');
  assert.deepEqual(errors, []);
} finally { await close(); }

const disabled = await openNext({ query: '?campaign=cub-fp-2026' });
try {
  await ready(disabled.page);
  assert.equal(await disabled.page.locator('#job-hint').isHidden(), true);
  assert.deepEqual(disabled.errors, []);
} finally { await disabled.close(); }
console.log('hint: ok');
