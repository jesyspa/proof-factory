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
async function assertWire(from, outlet, to, socket) {
  assert.ok(await page.evaluate(([from, outlet, to, socket]) => {
    const key = p => [p.kind, p.port ?? p.index].filter(x => x !== undefined).join(':');
    return window.__next.game.machine.wires.some(w => w.from.node === from && key(w.from.port) === outlet && w.to.node === to && key(w.to.port) === socket);
  }, [from, outlet, to, socket]), `${from}|${outlet} → ${to}|${socket}`);
}
async function wire(from, outlet, to, socket) {
  await drag(page, await at(page, from, 'outlet', outlet), await at(page, to, 'socket', socket));
  await assertWire(from, outlet, to, socket);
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
  await page.getByRole('button', { name: 'Hall', exact: true }).click();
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
  await view(page, 0.75);
  root = await rootId(page);
  const specializeBuilds = await parts('build');
  assert.equal(specializeBuilds.length, 1, 'For all starts with an application');
  [a] = specializeBuilds;
  const argument = await at(page, a, 'socket', 'arg:0');
  await page.mouse.click(argument.x, argument.y);
  await page.getByRole('button', { name: 'Type field' }).click();
  const valuePort = await input(root, 'a');
  const value = await at(page, root, 'outlet', valuePort);
  await page.mouse.click(value.x, value.y);
  await assertWire(root, valuePort, a, 'arg:0');
  await won('For all');

  await openJob(page, 'de_morgan');
  await view(page, .75);
  root = await rootId(page);
  const [caseLambda] = await parts('lambda');
  const [leftArm] = await parts('arm');
  assert.ok(caseLambda && leftArm, 'De Morgan starts with cases and a λ zone');
  await resize(caseLambda, 520, 560);
  await place(page, 'const:And.intro', [150, 792]);
  const andIntro = await page.evaluate(() => window.__next.game.machine.nodes.find(n => n.kind === 'const' && n.name === 'And.intro')?.id);
  assert.ok(andIntro, 'And.intro placed in the λ zone');
  await place(page, 'build', [250, 985]);
  [a] = await parts('build');
  const actions = page.locator('#selection-actions');
  const actionsAt = await actions.boundingBox();
  assert.ok(actionsAt, 'resized λ actions are available');
  const board = await page.locator('#board').boundingBox();
  assert.ok(actionsAt.x >= board.x && actionsAt.y >= board.y &&
    actionsAt.x + actionsAt.width <= board.x + board.width && actionsAt.y + actionsAt.height <= board.y + board.height,
    'λ actions fit on the board');
  const covered = await actions.evaluate(el => {
    const r = el.getBoundingClientRect();
    const ports = document.querySelectorAll('#board :is([data-outlet], [data-socket], [data-addport])');
    return [...ports].filter(port => {
      const p = port.getBoundingClientRect();
      return r.left < p.right && r.right > p.left && r.top < p.bottom && r.bottom > p.top;
    }).map(port => port.dataset.outlet ?? port.dataset.socket ?? port.dataset.addport);
  });
  assert.deepEqual(covered, [], 'λ actions leave every port exposed');
  await page.mouse.move(actionsAt.x + actionsAt.width / 2, actionsAt.y + actionsAt.height / 2);
  await page.keyboard.press('=');
  assert.equal(await page.locator('#zoom-percent').textContent(), '90%');
  assert.deepEqual(await actions.boundingBox(), actionsAt, 'zooming does not move the hovered actions');
  await page.mouse.move(board.x + 1, board.y + 1);
  await view(page, .75);
  // Grab hp without dismissing the resized λ's selection actions.
  assert.ok(await actions.isVisible());
  await wire(leftArm, await input(leftArm, 'hp'), andIntro, 'arg:2');
  await wire(caseLambda, await input(caseLambda, 'hq'), andIntro, 'arg:3');
  await wire(root, await input(root, 'h'), a, 'fn');
  await wire(andIntro, 'out', a, 'arg:0');
  await wire(a, 'out', caseLambda, 'result');
  await won('De Morgan');

  await openJob(page, 'forall_chain');
  await view(page, .75);
  root = await rootId(page);
  assert.deepEqual(await parts('build'), [], 'Pipeline starts without applications');
  await place(page, 'build', [320, 220]);
  await place(page, 'build', [510, 450]);
  [a, b] = await parts('build');
  await wire(root, await input(root, 'hpq'), a, 'fn');
  await wire(root, await input(root, 'hqr'), b, 'fn');
  // The proof arguments determine the value in each application.
  await wire(root, await input(root, 'hp'), a, 'arg:1');
  await wire(a, 'out', b, 'arg:1');
  await wire(b, 'out', root, 'result');
  await won('Pipeline');

  // Splitter: moving the receiving end preserves the branch producer. Undo
  // must put back the original wire, rather than undoing only half the edit.
  await openJob(page, 'twice');
  await view(page, .75);
  root = await rootId(page);
  await place(page, 'const:And.intro', [360, 280]);
  const [pair] = await parts('const');
  const hp = await input(root, 'hp');
  const [left, right] = await page.evaluate(id => window.__next.game.scene.byId.get(id).rows.filter(r => r.deck === 0 && r.socket?.kind === 'arg').map(r => r.key), pair);
  await wire(root, hp, pair, left);
  const wireId = await page.evaluate(id => window.__next.game.machine.wires.find(w => w.to.node === id).id, pair);
  const path = page.locator(`path[data-wire="${wireId}"]`).first();
  const grab = await path.evaluate(el => {
    for (let d = el.getTotalLength() - 1; d >= el.getTotalLength() / 2; d -= 2) {
      const p = el.getPointAtLength(d).matrixTransform(el.getScreenCTM());
      if (document.elementFromPoint(p.x, p.y) === el) return { x: p.x, y: p.y };
    }
    throw Error('No exposed pipe at the receiving end');
  });
  await drag(page, grab, await at(page, pair, 'socket', right));
  const connections = () => page.evaluate(id => window.__next.game.machine.wires.filter(w => w.to.node === id).map(w => `arg:${w.to.port.index}`), pair);
  assert.deepEqual(await connections(), [right]);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  assert.deepEqual(await connections(), [left]);
  await wire(root, hp, pair, right);
  await wire(pair, 'out', root, 'result');
  await won('Splitter');
  assert.deepEqual(errors, []);
} finally {
  await close();
}
console.log('mouse jobs: Chain, Composition, For all, De Morgan, Pipeline, Splitter solved');
