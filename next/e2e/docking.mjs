// Docking: a double click turns a wire into a short tunnel, one undo step each.
import assert from 'node:assert/strict';
import { openNext } from './browser.mjs';
import { openJob, ready, view } from './helpers.mjs';

const { page, errors, close } = await openNext();
await ready(page);
await openJob(page, 'two');
await page.evaluate(() => window.__next.loadReference());
await view(page, 1);
const lean = () => page.textContent('#lean-text');
const before = await lean();
const wire = await page.evaluate(() => {
  const g = window.__next.game;
  const w = g.machine.wires.find((x) => !x.locked && x.from.port.kind === 'out' && x.to.port.kind === 'arg');
  return w.id;
});
await page.locator(`[data-wire="${wire}"]`).first().dispatchEvent('dblclick');
assert.ok(await page.evaluate((id) => window.__next.game.machine.wires.find((w) => w.id === id).docked, wire), 'the wire is docked');
assert.ok(await page.$(`[data-docked="${wire}"]`), 'drawn as a tunnel');
assert.equal(await lean(), before, 'the Lean text is unchanged');
assert.ok(await page.evaluate(() => window.__next.game.solved), 'still solved');
await page.keyboard.press('Control+z');
assert.ok(!(await page.evaluate((id) => window.__next.game.machine.wires.find((w) => w.id === id).docked, wire)), 'one undo undocks');
assert.deepEqual(errors, []);
await close();
console.log('docking: ok');
