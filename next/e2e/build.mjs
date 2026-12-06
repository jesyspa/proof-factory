// Place a block from the palette and finish the board through its plugs.
import assert from 'node:assert/strict';
import { openNext } from './browser.mjs';
import { at, drag, floorPoint, openJob, place, view } from './helpers.mjs';

const { page, errors, close } = await openNext();
try {
  await openJob(page, 'two');
  await view(page);
  await place(page, 'const:Nat.zero', await floorPoint(page, 300, 60));
  const { zero, inner } = await page.evaluate(() => {
    const { nodes, wires } = window.__next.game.machine;
    return { zero: nodes.find(n => n.name === 'Nat.zero').id,
      inner: nodes.find(n => n.name === 'Nat.succ' && !wires.some(w => w.to.node === n.id)).id };
  });
  await drag(page, await at(page, zero, 'outlet', 'out'), await at(page, inner, 'socket', 'arg:0'));
  assert.match(await page.locator('#dialog h2').textContent(), /^Solved:/);
  assert.match(await page.textContent('#lean-text'), /Nat\.succ/);
  assert.ok(await page.isEnabled('#copy-lean'));
  assert.deepEqual(errors, []);
} finally { await close(); }
console.log('build: ok');
