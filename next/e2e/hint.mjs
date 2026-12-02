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

  // Show Add input and To blueprint on a starting λ zone, then apply each.
  await openJob(page, 'assume');
  const lambda = () => page.evaluate(() => window.__next.game.machine.nodes.find(n => n.kind === 'lambda' && !n.locked));
  await hint.click();
  assert.equal(await page.locator('#add-dock.job-hint-control').count(), 1);
  assert.equal((await lambda()).ports.length, 1);
  await hint.click();
  assert.equal((await lambda()).ports.length, 2);
  await hint.click();
  assert.equal(await page.locator('#blueprint.job-hint-control').count(), 1);
  await hint.click();
  assert.equal((await lambda()).blueprint.abstract.length, 2);

  // A board change dismisses the pending hint, even on the same job.
  await hint.click();
  assert.equal(await overlay.count(), 1);
  await page.locator('#undo').click();
  assert.equal(await overlay.count(), 0);
  await openJob(page, 'succ_congr');
  await hint.click();
  assert.equal(await page.locator('[data-palette="const:congrArg"].job-hint-control').count(), 1);
  assert.equal(await overlay.locator('text').textContent(), 'congrArg');
  await hint.click();
  assert.equal(await page.evaluate(() => window.__next.game.machine.nodes.some(n => !n.locked && n.name === 'congrArg')), true);

  await page.setViewportSize({ width: 800, height: 650 });
  await openJob(page, 'chain');
  await page.evaluate(() => {
    const { game, ctx } = window.__next;
    const root = game.machine.nodes.find(n => n.kind === 'machine');
    const wrong = game.machine.nodes.find(n => n.kind === 'build' && !n.locked);
    const hp = root.ports.find(p => p.name === 'hp');
    game.wire({ node: root.id, port: { kind: 'port', port: hp.id } }, { node: wrong.id, port: { kind: 'fn' } });
    game.place({ kind: 'build' }, root.id);
    ctx.refresh();
  });
  const offPath = await snapshot();
  await hint.click();
  assert.equal(await overlay.locator('path').count(), 0);
  assert.equal(await overlay.locator('.job-hint-source').count(), 2, 'point out both functions, not the proof');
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
