// Docking: a double click turns a wire into a short tunnel, one undo step each.
import assert from 'node:assert/strict';
import { openNext } from './browser.mjs';
import { at, drag, openJob, place, ready, view } from './helpers.mjs';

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
const positions = (except = []) => page.evaluate(except => window.__next.game.scene.nodes.filter(v => !except.includes(v.id))
  .map(({ id, x, y }) => [id, x, y]), except);
const pair = await page.evaluate(id => {
  const { from, to } = window.__next.game.machine.wires.find(w => w.id === id);
  return [from.node, to.node];
}, wire);
const unrelated = await positions(pair);
await page.locator(`[data-wire="${wire}"]`).first().dispatchEvent('dblclick');
assert.ok(await page.$(`[data-docked="${wire}"]`), 'drawn as a tunnel');
assert.equal(await lean(), before, 'the Lean text is unchanged');
assert.ok(await page.evaluate(() => window.__next.game.solved), 'still solved');
assert.deepEqual(await positions(pair), unrelated, 'aligning the joint leaves other blocks in place');
const dockedPositions = await positions();
await page.locator(`[data-wire="${wire}"]`).first().dispatchEvent('dblclick');
assert.equal(await page.locator(`[data-docked="${wire}"]`).count(), 0, 'undocked');
assert.deepEqual(await positions(pair), unrelated, 'exposing the free socket does not move other blocks');
await page.keyboard.press('Control+z');
assert.ok(await page.$(`[data-docked="${wire}"]`), 'one undo restores the joint');
assert.deepEqual(await positions(), dockedPositions);
await page.keyboard.press('Control+z');
assert.equal(await page.locator(`[data-docked="${wire}"]`).count(), 0, 'one more undo takes the joint back off');
// Start with an empty socket. Snapping is one edit that both wires and
// positions the pair; pulling the lower block off must not delete that wire.
await openJob(page, 'two');
await view(page, 1);
await place(page, 'const:Nat.zero', [400, 150]);
await place(page, 'const:Nat.succ', [440, 310]);
const [source, sink] = await page.evaluate(() => ['Nat.zero', 'Nat.succ'].map(name => window.__next.game.machine.nodes.findLast(n => n.name === name).id));
const locations = () => page.evaluate(ids => ids.map(id => {
  const { x, y } = window.__next.game.scene.byId.get(id); return [x, y];
}), [source, sink]);
assert.deepEqual(await locations(), [[400, 150], [440, 310]], 'palette drops choose positions');
const move = async (id, dx, dy) => {
  const p = await at(page, id, 'node');
  await drag(page, p, { x: p.x + dx, y: p.y + dy });
};
const output = await at(page, source, 'outlet', 'out'), input = await at(page, sink, 'socket', 'arg:0');
await move(sink, output.x - input.x + 5, output.y + 18 - input.y + 3);
const joint = () => page.evaluate(([a,b]) => window.__next.game.machine.wires.find(w => w.from.node === a && w.to.node === b), [source,sink]);
assert.ok(await page.$(`[data-docked="${(await joint()).id}"]`), 'dropping near an open outlet connects and docks it');
const joined = await locations();
const { from, to } = await page.evaluate(id => window.__next.game.scene.wires.find(w => w.wire.id === id), (await joint()).id);
assert.deepEqual(to, { x: from.x, y: from.y + 18 }, 'tunnel joins the aligned lips');
await page.keyboard.press('Control+z');
assert.equal(await joint(), undefined);
assert.deepEqual(await locations(), [[400,150],[440,310]]);
await page.keyboard.press('Control+y');
await move(source, 270, 70);
const moved = joined.map(([x, y]) => [x + 270, y + 70]);
assert.deepEqual(await locations(), moved, 'the downstream block travels with the producer');
await page.keyboard.press('Control+z');
assert.deepEqual(await locations(), joined);
await page.keyboard.press('Control+y');
await page.reload(); await ready(page); await view(page, 1);
assert.deepEqual(await locations(), moved);
assert.ok(await page.$(`[data-docked="${(await joint()).id}"]`));
await move(sink, 100, 45);
assert.equal(await page.locator(`[data-docked="${(await joint()).id}"]`).count(), 0, 'pulling off leaves an ordinary wire');
await page.keyboard.press('Control+z');
assert.ok(await page.$(`[data-docked="${(await joint()).id}"]`));
assert.deepEqual(await locations(), moved);
assert.deepEqual(errors, []);
await close();
console.log('docking: ok');
