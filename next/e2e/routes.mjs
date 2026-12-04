// Result services stay visible and selectable at both camera scales.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openNext } from './browser.mjs';
import { at, openJob, ready, view } from './helpers.mjs';

const shots = process.env.ROUTE_SHOTS ?? mkdtempSync(join(tmpdir(), 'next-routes-'));
const { page, errors, close } = await openNext();
const board = page.locator('#board');
const snap = name => board.screenshot({ path: join(shots, `${name}.png`) });
const preview = board.locator('path[stroke-dasharray="8 6"]');
const point = (id, index, fraction = .5) => page.evaluate(([id, index, fraction]) => {
  const path = document.querySelector(`[data-wire="${id}"]`);
  const p = window.__next.game.scene.wires.find(w => w.wire.id === id).path;
  const a = p[index], b = p[index + 1];
  const screen = new DOMPoint(a.x + (b.x - a.x) * fraction, a.y + (b.y - a.y) * fraction).matrixTransform(path.getScreenCTM());
  return { x: screen.x, y: screen.y };
}, [id, index, fraction]);
const hit = p => page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-wire]')?.getAttribute('data-wire'), p);
const select = async (id, index, fraction, atLanding = false) => {
  const p = await point(id, index, fraction);
  if (!atLanding) assert.equal(await hit(p), id, `visible hit target for ${id} on segment ${index}`);
  await page.mouse.click(p.x, p.y);
  assert.deepEqual(await page.evaluate(() => window.__next.view.selected), { kind: 'wire', id });
};

try {
  await ready(page);
  for (const scheme of ['light', 'dark']) for (const scale of ['normal', 'fit']) {
    await page.setViewportSize(scale === 'normal' ? { width: 2240, height: 1250 } : { width: 1366, height: 768 });
    const camera = async () => { if (scale === 'normal') await view(page, 1); else await page.click('#fit'); };
    await page.evaluate(scheme => { window.__next.view.scheme = scheme; window.__next.ctx.refresh(); }, scheme);
    await openJob(page, 'identity');
    await camera();
    const { type, delivery, room, port } = await page.evaluate(() => {
      const { nodes, wires } = window.__next.game.scene;
      const room = nodes.find(n => n.kind === 'lambda');
      return { type: wires.find(w => w.wire.to.port.kind === 'resultType').wire.id,
        delivery: wires.find(w => w.wire.to.port.kind === 'result').wire.id,
        room: room.id, port: `port:${room.rows[0].outlet.port}` };
    });
    await select(type, 2);
    await select(type, 3);
    await select(delivery, 0);
    const output = await at(page, room, 'outlet', port), input = await at(page, room, 'socket', 'result');
    // Start from different ends at the two scales.
    const [a, b] = scale === 'normal' ? [output, input] : [input, output];
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 4 });
    const d = await preview.getAttribute('d');
    assert.match(d, /^M[\d.,]+ L/);
    await snap(`job9-${scheme}-${scale}-preview`);
    await page.mouse.up();
    assert.ok(await page.evaluate(() => window.__next.solved()));
    await page.getByRole('button', { name: 'Stay here' }).click();
    const proof = await page.evaluate(room => window.__next.game.scene.wires.find(w => w.wire.to.node === room && w.wire.to.port.kind === 'result').wire.id, room);
    assert.equal(await board.locator(`[data-wire="${proof}"]`).getAttribute('d'), d);
    assert.equal(await preview.count(), 0);
    await select(proof, 2);
    await snap(`job9-${scheme}-${scale}`);

    for (const [job, name] of [['replace_zero', 'match'], ['flip', 'job16']]) {
      await openJob(page, job);
      if (job === 'replace_zero') await page.evaluate(() => window.__next.loadReference());
      await camera();
      const [type, result] = await page.evaluate(() => {
        const { nodes, wires } = window.__next.game.scene;
        return ['resultType', 'result'].map(kind => wires.find(w =>
          w.wire.to.node === nodes[0].id && w.wire.to.port.kind === kind).wire.id);
      });
      await snap(`${name}-${scheme}-${scale}`);
      await select(type, name === 'match' ? 2 : 1);
      await select(result, 0, name === 'match' ? .8 : .5, name === 'match');
    }
  }
  assert.deepEqual(errors, []);
  console.log(`routes: ok (screenshots in ${shots})`);
} finally { await close(); }
