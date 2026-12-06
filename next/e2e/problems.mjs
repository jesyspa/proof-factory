// A problem entry reveals and focuses its socket without starting a wire.
import assert from 'node:assert/strict';
import { openNext } from './browser.mjs';
import { at, openJob, view } from './helpers.mjs';

const { page, errors, close } = await openNext();
try {
  await openJob(page, 'identity');
  const [id, port] = await page.evaluate(() => {
    const n = window.__next.game.machine.nodes.find(n => n.kind === 'lambda');
    return [n.id, n.ports[0].id];
  });
  const result = page.locator(`[data-socket="${id}|result"]`);
  const check = page.locator('#check');
  const problem = check.getByRole('button', { name: /λ zone .*wire result socket/ });
  const status = () => check.locator('[role="status"]').textContent();
  assert.equal(await status(), 'Machine unfinished');
  assert.equal(await page.isDisabled('#copy-lean'), true);
  await view(page, 6);
  assert.ok((await result.boundingBox()).y >= 900);
  await problem.press('Enter');
  assert.equal(await result.evaluate(el => document.activeElement === el), true);
  assert.equal(await page.evaluate(() => window.__next.view.wiring), null);
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => window.__next.view.wiring), `socket:${id}|result`);
  await view(page);
  const from = await at(page, id, 'outlet', `port:${port}`);
  await page.mouse.click(from.x, from.y);
  assert.equal(await status(), '✓ Level solved');
  assert.equal(await page.isEnabled('#copy-lean'), true);
  assert.deepEqual(errors, []);
} finally { await close(); }
console.log('problems: ok');
