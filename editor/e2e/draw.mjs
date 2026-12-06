// Draw a machine returning zero: palette placement, upper-floor type wiring, and Lean output.
import assert from 'node:assert/strict';
import { click, openEditor } from './browser.mjs';

const { page, errors, close } = await openEditor();
const floor = () => page.evaluate(() => window.provingWithPipes.workspace.floors.at(-1));
const wire = async (id, root, port) => {
  await click(page.locator(`#canvas [data-out="${id}|out"]`));
  await click(page.locator(`#canvas [data-in="${root}|${port}"]`));
};
async function place(key, x, y) {
  const item = page.locator(`[data-palette="const:${key}"]`);
  const summary = page.locator('details:not([open])').filter({ has: item }).locator('summary');
  if (await summary.count()) await click(summary);
  await click(item);
  const box = await page.locator('#canvas').boundingBox();
  await page.mouse.click(box.x + x, box.y + y);
  return page.evaluate(() => window.provingWithPipes.selection.node);
}

try {
  await click(page.getByRole('button', { name: 'Sandbox', exact: true }));
  await click(page.locator('#new-floor'));
  const root = (await floor()).nodes.find((n) => n.kind === 'floor').id;
  await click(page.locator('#level-up'));
  await wire(await place('Nat', 100, 160), root, 'resultType');
  await click(page.locator('#level-down'));
  await wire(await place('0', 100, 180), root, 'result');
  assert.equal((await floor()).wires.length, 2);
  assert.match(await page.locator('#lean').textContent(), /def machine1\s*:\s*Nat\s*:=\s*0\b/);
  assert.deepEqual(errors, []);
} finally {
  await close();
}
console.log('draw: ok');
