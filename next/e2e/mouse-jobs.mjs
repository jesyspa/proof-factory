// Solve these jobs from their starting boards using mouse edits only.
import assert from 'node:assert/strict';
import { openNext } from './browser.mjs';
import { at, drag, openJob, place, ready, rootId, view } from './helpers.mjs';

const { page, errors, close } = await openNext();
const parts = (kind) => page.evaluate(kind => window.__next.game.machine.nodes.filter(n => n.kind === kind && !n.locked).map(n => n.id), kind);
const input = (id, name) => page.evaluate(([id, name]) => {
  const node = window.__next.game.machine.nodes.find(n => n.id === id);
  return `port:${(name ? node.ports.find(p => p.name === name) : node.ports[0]).id}`;
}, [id, name]);
async function wire(from, outlet, to, socket) {
  const a = await at(page, from, 'outlet', outlet);
  const b = await at(page, to, 'socket', socket);
  await drag(page, a, b);
  assert.ok(await page.evaluate(([from, outlet, to, socket]) => {
    const key = p => [p.kind, p.port ?? p.index].filter(x => x !== undefined).join(':');
    return window.__next.game.machine.wires.some(w => w.from.node === from && key(w.from.port) === outlet && w.to.node === to && key(w.to.port) === socket);
  }, [from, outlet, to, socket]), `${from}|${outlet} → ${to}|${socket}`);
}
async function won(title) {
  assert.ok(await page.evaluate(() => window.__next.game.solved), `${title} solved by mouse: ${await page.locator('#check').innerText()}`);
  await page.getByRole('button', { name: 'Stay here' }).click();
}
async function resize(id, w, h) {
  const { x, y } = await at(page, id, 'node');
  await page.mouse.click(x, y);
  const r = await page.locator(`[data-resize="${id}|se"]`).boundingBox();
  const { dx, dy } = await page.evaluate(([id, w, h]) => {
    const { game, view } = window.__next;
    const part = game.scene.byId.get(id);
    return { dx: (w - part.w) * view.camera.scale, dy: (h - part.h) * view.camera.scale };
  }, [id, w, h]);
  const a = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  await drag(page, a, { x: a.x + dx, y: a.y + dy });
}

try {
  await ready(page);
  await openJob(page, 'chain');
  await view(page, 0.75);
  let root = await rootId(page);
  assert.equal((await parts('build')).length, 1, 'Chain starts with one Build');
  assert.deepEqual(await parts('lambda'), [], 'Chain does not start with a λ zone');
  await place(page, 'build', [495, 340]);
  let [a, b] = await parts('build');
  await wire(root, await input(root, 'hpq'), a, 'fn');
  await wire(root, await input(root, 'hqr'), b, 'fn');
  await wire(root, await input(root, 'hp'), a, 'arg:0');
  await wire(a, 'out', b, 'arg:0');
  await wire(b, 'out', root, 'result');
  await won('Chain');

  await openJob(page, 'compose');
  await view(page, 0.75);
  root = await rootId(page);
  await place(page, 'lambda', [160, 170]);
  const [lambda] = await parts('lambda');
  await resize(lambda, 580, 400);
  await page.getByRole('button', { name: 'To blueprint' }).click();
  await place(page, 'build', [230, 285]);
  await place(page, 'build', [510, 420]);
  [a, b] = await parts('build');
  await wire(root, await input(root, 'hpq'), a, 'fn');
  await wire(root, await input(root, 'hqr'), b, 'fn');
  await wire(lambda, await input(lambda), a, 'arg:0');
  await wire(a, 'out', b, 'arg:0');
  await wire(b, 'out', lambda, 'result');
  await wire(lambda, 'out', root, 'result');
  await won('Composition');

  await openJob(page, 'specialize');
  await page.getByRole('button', { name: 'Hall', exact: true }).click();
  await view(page, 0.75);
  root = await rootId(page);
  await place(page, 'build', [320, 220]);
  [a] = await parts('build');
  await wire(root, await input(root, 'h'), a, 'fn');
  await page.getByRole('button', { name: 'Type field' }).click();
  await wire(root, await input(root, 'a'), a, 'arg:0');
  await wire(a, 'out', root, 'result');
  await won('For all');
  assert.deepEqual(errors, []);
} finally {
  await close();
}
console.log('mouse jobs: Chain, Composition, For all solved');
