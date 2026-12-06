// Play Deliver a proof and Pick the proof to check progression and wire replacement.
import assert from 'node:assert/strict';
import { click, openEditor } from './browser.mjs';

const { page, errors, close } = await openEditor({ jobs: ['first_delivery', 'deliver'] });
const button = (name) => page.getByRole('button', { name, exact: true });
const press = (name) => click(button(name));
const title = () => page.locator('#dialog-title').textContent();
const floor = () => page.evaluate(() => window.provingWithPipes.workspace.floors.at(-1));

async function wire(name) {
  const root = (await floor()).nodes.find((n) => n.kind === 'floor');
  const dock = root.docks.find((d) => d.name === name);
  await click(page.locator(`#canvas [data-out="${root.id}|dock:${dock.id}"]`));
  await click(page.locator(`#canvas [data-in="${root.id}|result"]`));
}

try {
  assert.equal(await title(), 'Welcome to Proving with Pipes');
  await press('Campaign (recommended)');
  await button('Play level').waitFor();
  await press('Play level');
  const start = await floor();
  await wire('hp');
  assert.equal(await title(), 'Solved: Deliver a proof');
  assert.deepEqual((await floor()).wires.filter((w) => w.locked), start.wires);
  assert.match(await page.locator('#lean').textContent(), /:=\n  hp\n/);
  await press('Next level');
  assert.match(await page.locator('#level-heading').textContent(), /Pick the proof$/);
  const progress = await page.evaluate(() => JSON.parse(localStorage.getItem('proving-with-pipes-campaign')));
  assert.equal(progress.current, 'Implication/deliver');
  assert.equal(progress.solved['Implication/first_delivery'], true);
  await press('Menu');
  await press('Levels');
  assert.match(await page.locator('#chapters [data-level="0/0"].solved').textContent(), /Deliver a proof/);
  await click(page.locator('#menu-close'));
  await wire('hq');
  assert.ok(await page.locator('#dialog').isHidden(), 'A proof of q does not deliver p');
  await wire('hp');
  assert.equal(await title(), 'Solved: Pick the proof');
  assert.deepEqual(errors, []);
} finally {
  await close();
}
console.log('campaign: ok');
