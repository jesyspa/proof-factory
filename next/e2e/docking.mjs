// Docking: a double click turns a wire into a short tunnel, one undo step each.
import assert from 'node:assert/strict';
import { openNext } from './browser.mjs';
import { at, drag, emptyHall, openJob, place, ready, view } from './helpers.mjs';

const DOCK = 26; // layout.ts G.DOCK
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
assert.ok(await page.$(`[data-docked="${wire}"]`), 'drawn as a tunnel');
assert.equal(await lean(), before, 'the Lean text is unchanged');
assert.ok(await page.evaluate(() => window.__next.game.solved), 'still solved');
await page.keyboard.press('Control+z');
assert.equal(await page.locator(`[data-docked="${wire}"]`).count(), 0, 'one undo undocks');
// Start with an empty socket. Snapping is one edit that both wires and
// positions the pair; pulling the lower block off must not delete that wire.
await openJob(page, 'two');
await emptyHall(page);
await view(page, 1);
await place(page, 'const:Nat.zero', [110, 266]);
await place(page, 'const:Nat.succ', [330, 410]);
const [source, sink] = await page.evaluate(() => ['Nat.zero', 'Nat.succ'].map(name => window.__next.game.machine.nodes.findLast(n => n.name === name).id));
const locations = () => page.evaluate(ids => ids.map(id => {
  const { x, y } = window.__next.game.scene.byId.get(id); return [x, y];
}), [source, sink]);
const placed = [[104, 264], [328, 408]];
assert.deepEqual(await locations(), placed, 'palette drops choose positions');
const move = async (id, dx, dy) => {
  const p = await at(page, id, 'node');
  await drag(page, p, { x: p.x + dx, y: p.y + dy });
};
// Neither an obstructed move nor Escape during a move should create an undo step.
await move(sink, placed[0][0] - placed[1][0], placed[0][1] - placed[1][1]);
assert.deepEqual(await locations(), placed, 'a block cannot cover its neighbor');
const handle = await at(page, sink, 'node');
await page.mouse.move(handle.x, handle.y); await page.mouse.down();
await page.mouse.move(handle.x + 80, handle.y + 48, { steps: 4 });
await page.keyboard.press('Escape'); await page.mouse.up();
assert.deepEqual(await locations(), placed, 'Escape discards the drag before pointerup');
const output = await at(page, source, 'outlet', 'out'), input = await at(page, sink, 'socket', 'arg:0');
await move(sink, output.x - input.x + 5, output.y + DOCK - input.y + 3);
const joint = () => page.evaluate(([a,b]) => window.__next.game.machine.wires.find(w => w.from.node === a && w.to.node === b), [source,sink]);
assert.ok(await page.$(`[data-docked="${(await joint()).id}"]`), 'dropping near an open outlet connects and docks it');
const joined = await locations();
const lip = await at(page, sink, 'socket', 'arg:0');
assert.deepEqual(lip, { x: output.x, y: output.y + DOCK }, 'tunnel joins the aligned lips');
await page.keyboard.press('Control+z');
assert.equal(await joint(), undefined);
assert.deepEqual(await locations(), placed);
await page.keyboard.press('Control+y');
await move(source, 270, 70);
// The producer lands on the 16-unit grid; the blocks docked below keep their offset.
const moved = joined.map(([x, y]) => [x + 272, y + 64]);
assert.deepEqual(await locations(), moved, 'the downstream block travels with the producer');
await page.keyboard.press('Control+z');
assert.deepEqual(await locations(), joined);
await page.keyboard.press('Control+y');
await page.reload(); await ready(page); await view(page, 1);
assert.deepEqual(await locations(), moved);
assert.ok(await page.$(`[data-docked="${(await joint()).id}"]`));
await move(sink, -100, 45);
assert.equal(await page.locator(`[data-docked="${(await joint()).id}"]`).count(), 0, 'pulling off leaves an ordinary wire');
await page.keyboard.press('Control+z');
assert.ok(await page.$(`[data-docked="${(await joint()).id}"]`));
assert.deepEqual(await locations(), moved);
// The lips of an unplugged joint at Fit can be only a couple of screen
// pixels apart. Crossing from one hit target to the other still wires them.
await page.evaluate(wid => {
  const { game, ctx } = window.__next;
  game.remove({ kind: 'wire', id: wid });
  game.resize(game.machine.nodes[0].id, 9000, 3600);
  ctx.refresh();
}, (await joint()).id);
await page.getByRole('button', { name: 'Fit machine' }).click();
const lipArea = await page.locator(`[data-outlet="${source}|out"]`).boundingBox();
const tiny = await page.evaluate(([r, source, sink]) => {
  for (let x = Math.floor(r.x); x < r.x + r.width; x++) for (let y = Math.floor(r.y); y < r.y + r.height; y++) {
    if (document.elementFromPoint(x, y)?.closest('[data-outlet]')?.dataset.outlet !== `${source}|out`) continue;
    for (let dy = 1; dy <= 3; dy++) if (document.elementFromPoint(x, y + dy)?.closest('[data-socket]')?.dataset.socket === `${sink}|arg:0`) return { x, y, dy };
  }
}, [lipArea, source, sink]);
assert.ok(tiny, 'the two lips have targets less than a drag threshold apart');
await drag(page, tiny, { x: tiny.x, y: tiny.y + tiny.dy });
assert.ok(await joint(), 'the short drag reconnects them');
assert.deepEqual(errors, []);
await close();
console.log('docking: ok');
