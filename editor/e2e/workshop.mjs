// The workshop link opens its own campaign, with stars and without Hint.
import assert from 'node:assert/strict';
import { click, openEditor } from './browser.mjs';

const { page, errors, close } = await openEditor({ path: '/editor/?campaign=cub-fp-2026' });
const button = (name) => page.getByRole('button', { name, exact: true });
try {
  await button('Play level').waitFor();
  assert.equal(await page.locator('#dialog-title').textContent(), 'Level 1: Delivery');
  await click(button('Play level'));
  await click(button('Menu'));
  await click(button('Levels'));
  assert.equal(await page.locator('#menu-title').textContent(), 'Levels · From wires to lists');
  const chain = page.locator('[data-level="0/2"]');
  assert.match(await chain.textContent(), /Chain ★$/);
  await click(chain);
  assert.match(await page.locator('#level-heading').textContent(), /Chain ★$/);
  assert.ok(await page.locator('#job-hint').isHidden());
  const floor = await page.evaluate(() => window.provingWithPipes.workspace.floors.at(-1));
  assert.deepEqual(floor.nodes.filter((n) => !n.locked).map((n) => n.kind), ['built']);
  assert.match(await page.locator('#lean').textContent(), /\(hp : p\)/);
  assert.deepEqual(errors, []);
} finally {
  await close();
}
console.log('workshop: ok');
