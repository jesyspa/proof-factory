// A delivery wire can be undone by toolbar and redone by shortcut without editing the statement.
import assert from 'node:assert/strict';
import { click, openEditor } from './browser.mjs';

const { page, errors, close } = await openEditor({ jobs: ['first_delivery'] });
const button = (name) => page.getByRole('button', { name, exact: true });
const floor = () => page.evaluate(() => window.provingWithPipes.workspace.floors.at(-1));
const undo = page.locator('#undo');
const redo = page.locator('#redo');
const enabled = (control) => control.evaluate((el) => !el.disabled && el.getAttribute('aria-disabled') !== 'true');

try {
  await click(button('Campaign (recommended)'));
  await button('Play level').waitFor();
  await click(button('Play level'));
  const before = await floor();
  assert.equal(await enabled(undo), false);
  const root = before.nodes.find((n) => n.kind === 'floor');
  const hp = root.docks.find((d) => d.name === 'hp');
  const start = await page.locator(`#canvas [data-out="${root.id}|dock:${hp.id}"]`).boundingBox();
  const end = await page.locator(`#canvas [data-in="${root.id}|result"]`).boundingBox();
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2);
  await page.mouse.up();
  assert.equal(await page.locator('#dialog-title').textContent(), 'Solved: Deliver a proof');
  await click(button('Stay here'));
  const after = await floor();
  assert.equal(after.wires.length, before.wires.length + 1);
  assert.equal(await enabled(undo), true);
  assert.equal(await enabled(redo), false);
  await click(undo);
  assert.deepEqual(await floor(), before);
  assert.equal(await enabled(redo), true);
  await page.keyboard.press('Control+Shift+z');
  assert.deepEqual(await floor(), after);
  assert.equal(await enabled(redo), false);
  assert.deepEqual(errors, []);
} finally {
  await close();
}
console.log('history: ok');
