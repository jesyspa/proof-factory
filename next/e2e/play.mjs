// Drag between the plates on the first job, then undo and redo the wire.
import assert from 'node:assert/strict';
import { openNext } from './browser.mjs';

const { page, errors, close } = await openNext();
try {
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Play' }).press('Enter');
  const start = dialog.getByRole('button', { name: 'Start job' });
  await start.waitFor();
  await start.press('Enter');
  await dialog.waitFor({ state: 'hidden' });
  const board = page.locator('#board');
  assert.equal((await board.boundingBox()).x, 0, 'a job without a palette uses the left column');
  const camera = page.locator('[data-camera]');
  const initialTransform = await camera.getAttribute('transform');
  const scene = page.locator('[data-scene]');
  const initialScene = await scene.innerHTML();
  const viewport = page.viewportSize();
  await page.setViewportSize({ ...viewport, width: viewport.width + 90 });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await camera.getAttribute('transform'), initialTransform);
  assert.equal(await scene.innerHTML(), initialScene);
  const [proof, goal] = await page.evaluate(() => {
    const root = window.__next.game.machine.nodes[0];
    return [`[data-outlet="${root.id}|port:${root.ports[1].id}"]`, `[data-socket="${root.id}|result"]`].map(selector => {
      const { x, y, width, height } = document.querySelector(`${selector} circle`).getBoundingClientRect();
      const p = { x: x + width / 2, y: y + height / 2 };
      if (!document.elementFromPoint(p.x, p.y)?.closest(selector)) throw new Error(`Plate is not hittable: ${selector}`);
      return p;
    });
  });
  await page.mouse.move(proof.x, proof.y);
  await page.mouse.down();
  await page.mouse.move(goal.x, goal.y);
  const preview = await page.evaluate(() => window.__next.view.preview);
  await page.mouse.up();
  const solved = () => page.locator('html').getAttribute('data-solved');
  assert.equal(await solved(), 'true');
  await page.waitForFunction(() => window.__next.game.scene.wires.some(w => w.wire.to.port.kind === 'result'));
  assert.deepEqual(await page.evaluate(() => {
    const w = window.__next.game.scene.wires.find(w => w.wire.to.port.kind === 'result');
    return [w.from, w.to];
  }), [preview.from, preview.to]);
  await page.getByRole('button', { name: 'Stay here' }).click();
  await page.keyboard.press('Control+z');
  assert.equal(await solved(), 'false');
  await page.keyboard.press('Control+y');
  assert.equal(await solved(), 'true');
  assert.deepEqual(errors, []);
} finally { await close(); }
console.log('play: ok');
