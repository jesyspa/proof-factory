// The Problems panel: status lines, the sockets to wire, and pressing an
// entry to select its block or wire on its deck.
import assert from 'node:assert/strict';
import { openNext } from './browser.mjs';
import { openJob, ready } from './helpers.mjs';

const { page, errors, close } = await openNext();
try {
  await ready(page);
  const check = page.locator('#check');
  const status = () => check.locator('[role="status"]').textContent();
  const entries = () => check.locator('.errors li').allTextContents();
  const state = () => page.evaluate(() => {
    const { view } = window.__next;
    return { selected: view.selected, focus: view.focus, wiring: view.wiring };
  });
  const nodeId = (pick) => page.evaluate((pick) => window.__next.game.machine.nodes.find(new Function('n', `return ${pick}`)).id, pick);

  await openJob(page, 'forall_em');
  assert.equal(await status(), 'Machine unfinished');
  assert.deepEqual(await entries(), [
    'The output (machine): wire result socket ((∀ n, P n) ∨ ¬(∀ n, P n))',
    'Classical.em (deck 1): this job requires a wire to input 1 of type Prop',
  ]);
  await check.getByRole('button', { name: /^Classical\.em/ }).click();
  const em = await nodeId("n.kind === 'const' && n.name === 'Classical.em'");
  assert.deepEqual(await state(), { selected: { kind: 'node', id: em }, focus: null, wiring: null });
  assert.equal(await page.getByRole('button', { name: 'Type field' }).getAttribute('aria-pressed'), 'true');
  await page.getByRole('button', { name: 'Terraces' }).click();
  await check.getByRole('button', { name: /^Classical\.em/ }).click();
  assert.deepEqual(await state(), { selected: { kind: 'node', id: em }, focus: 1, wiring: null });
  assert.equal(await page.textContent('#deck-number'), 'Deck 1');
  await check.getByRole('button', { name: /^The output/ }).click();
  assert.equal((await state()).focus, 0, 'the output sits on deck 0');

  // A λ zone's unwired value socket points to To blueprint on the selection.
  await openJob(page, 'assume');
  await check.locator('.gap').filter({ hasText: 'or use To blueprint' }).getByRole('button').first().click();
  assert.equal(await page.getByRole('button', { name: 'To blueprint', exact: true }).isVisible(), true);
  assert.equal(await page.getAttribute('#blueprint', 'aria-pressed'), 'false');

  // A wire of the wrong type is an error on that wire, and pressing it selects the wire.
  await openJob(page, 'deliver_machine');
  const wire = await page.evaluate(() => {
    const { game, ctx } = window.__next;
    const m = game.shift.machine(game.i, { solution: true });
    const root = m.nodes.find((n) => n.kind === 'machine');
    const out = m.wires.find((w) => w.to.node === root.id && w.to.port.kind === 'result');
    out.from = { node: root.id, port: { kind: 'port', port: root.ports[0].id } };
    game.load(m);
    ctx.refresh();
    return out.id;
  });
  assert.equal(await status(), 'Machine does not check');
  const [error] = await entries();
  assert.match(error, /^Expected /);
  await check.locator('.errors li button').first().click();
  assert.deepEqual((await state()).selected, { kind: 'wire', id: wire });

  await page.evaluate(() => window.__next.loadReference());
  assert.equal(await status(), '✓ Level solved');
  assert.deepEqual(await entries(), []);
  assert.deepEqual(errors, []);
} finally {
  await close();
}
console.log('problems: ok');
