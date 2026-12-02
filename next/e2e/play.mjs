// Every campaign job loads its reference solution into the new editor and is
// solved; a sample of jobs is played with the mouse.
import assert from 'node:assert/strict';
import { openNext } from './browser.mjs';
import { at, drag, grow, openJob, place, ready, rootId, view } from './helpers.mjs';

for (const campaign of ['main', 'cub-fp-2026']) {
  const { page, errors, close } = await openNext({ query: `?campaign=${campaign}` });
  await ready(page);
  const result = await page.evaluate(() => {
    const g = window.__next.game, bad = [];
    let n = 0;
    for (let c = 0; c < g.shifts.length; c++) for (let i = 0; i < g.shifts[c].length; i++) {
      window.__next.open(c, i);
      if (g.solved) bad.push(`${g.job.id}: empty floor solved`);
      const { view, ctx } = window.__next;
      view.focus = null;
      ctx.draw();
      for (const tag of ctx.svg.querySelectorAll('.type-tag:not([data-side-port] *)')) {
        const type = tag.querySelector('title')?.textContent;
        if (type !== undefined && tag.textContent.slice(type.length) !== type) bad.push(`${g.job.id}: clipped plate ${type}`);
      }
      if (!window.__next.loadReference()) bad.push(`${g.job.id}: reference not solved`);
      n++;
    }
    return { n, bad };
  });
  assert.deepEqual(result.bad, [], campaign);
  assert.ok(result.n > 20, `${campaign}: ${result.n} jobs`);
  await openJob(page, 'identity');
  await page.getByRole('button', { name: 'Terraces', exact: true }).click();
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await view(page);
  const [lambda, input] = await page.evaluate(() => {
    const n = window.__next.game.machine.nodes.find((n) => n.kind === 'lambda' && !n.locked);
    return [n.id, n.ports[0].id];
  });
  await page.click('#blueprint');
  await page.locator(`[data-bp="${lambda}|gap:${input}"]`).click();
  assert.equal(await page.locator(`[data-socket="${lambda}|gap:${input}"]`).count(), 0, 'a capped inlet is not a wire target');
  await drag(page, await at(page, lambda, 'outlet', `port:${input}`), await at(page, lambda, 'socket', 'result'));
  const plate = await page.locator(`[data-outlet="${lambda}|out"][data-side-port] .type-tag rect`).first().boundingBox();
  assert.ok(plate, 'the right-side outlet has a type plate');
  await drag(page, { x: plate.x + plate.width / 2, y: plate.y + plate.height / 2 }, await at(page, await rootId(page), 'socket', 'result'));
  assert.ok(await page.evaluate(() => window.__next.game.solved), `${campaign}: Blueprint solved from its starter by mouse`);
  assert.deepEqual(errors, []);
  console.log(`${campaign}: ${result.n} jobs solved from their reference`);
  await close();
}

const { page, errors, close } = await openNext();
await ready(page);
const solved = () => page.evaluate(() => window.__next.game.solved);

// Job 1: wire the proof straight through.
await openJob(page, 'modus_ponens').catch(() => {});
await openJob(page, (await page.evaluate(() => window.__next.game.shifts[0].level(0).id)));
let root = await rootId(page);
const ports = await page.evaluate(() => window.__next.game.machine.nodes.find((n) => n.kind === 'machine').ports.map((p) => p.id));
const input = `[data-outlet="${root}|port:${ports[1]}"]`, result = `[data-socket="${root}|result"]`;
const plateAt = async (selector) => {
  const { x, y, width, height } = await page.locator(`${selector} .type-tag rect`).first().boundingBox();
  return { x: x + width / 2, y: y + height / 2 };
};
assert.equal(await page.locator(`${input} .type-tag text`).textContent(), 'p');
const from = await plateAt(input), to = await plateAt(result);
await page.mouse.move(from.x, from.y);
assert.equal(await page.locator(`${input} .port-cue`).evaluate((e) => getComputedStyle(e).opacity), '1');
await page.mouse.down();
await page.mouse.move(to.x, to.y, { steps: 8 });
assert.equal(await page.locator(`${result}[data-wire-over]`).count(), 1, 'result highlights under the drag');
await page.mouse.up();
assert.ok(await solved(), 'drag from the input plate to the result plate');
await page.keyboard.press('Control+z');
assert.ok(!(await solved()), 'undo takes the wire back');
await drag(page, to, from);
assert.ok(await solved(), 'drag from the result plate to the input plate');
await page.keyboard.press('Control+z');
await page.mouse.click(to.x, to.y);
await page.mouse.click(from.x, from.y);
assert.ok(await solved(), 'click the result plate, then the input plate');
await page.keyboard.press('Control+z');
await page.keyboard.press('Control+y');
assert.ok(await solved(), 'redo puts it back');

// A number from constants: succ (succ zero).
await openJob(page, 'two');
await grow(page);
await view(page);
root = await rootId(page);
await place(page, 'const:Nat.succ', [400, 120]);
await place(page, 'const:Nat.succ', [400, 280]);
await place(page, 'const:Nat.zero', [400, 440]);
const ids = await page.evaluate(() => window.__next.game.machine.nodes.filter((n) => n.kind === 'const').map((n) => [n.id, n.name]));
const [s1, s2] = ids.filter(([, name]) => name === 'Nat.succ').map(([id]) => id);
const [z] = ids.filter(([, name]) => name === 'Nat.zero').map(([id]) => id);
await drag(page, await at(page, z, 'outlet', 'out'), await at(page, s2, 'socket', 'arg:0'));
await drag(page, await at(page, s2, 'outlet', 'out'), await at(page, s1, 'socket', 'arg:0'));
await drag(page, await at(page, s1, 'outlet', 'out'), await at(page, root, 'socket', 'result'));
assert.ok(await solved(), 'two = succ (succ zero) by hand');
assert.match(await page.textContent('#lean-text'), /Nat\.succ/);

// Match, arms and Self: double.
await openJob(page, 'double');
await view(page, 0.5);
root = await rootId(page);
await place(page, 'match', [420, 120]);
const match = await page.evaluate(() => window.__next.game.machine.nodes.find((n) => n.kind === 'match').id);
const nPort = await page.evaluate(() => window.__next.game.machine.nodes.find((n) => n.kind === 'machine').ports[0].id);
await drag(page, await at(page, root, 'outlet', `port:${nPort}`), await at(page, match, 'socket', 'scrutinee'));
const arms = await page.evaluate(() => window.__next.game.machine.nodes.filter((n) => n.kind === 'arm').map((n) => n.ctor));
assert.deepEqual(arms.sort(), ['Nat.succ', 'Nat.zero'], 'arms appear for the scrutinee’s constructors');
await drag(page, await at(page, match, 'outlet', 'out'), await at(page, root, 'socket', 'result'));
// The rest through the game's own edit functions, which the pointer calls.
await page.evaluate(() => {
  const g = window.__next.game;
  const arm = (c) => g.machine.nodes.find((n) => n.kind === 'arm' && n.ctor === c);
  const zero = arm('Nat.zero'), succ = arm('Nat.succ');
  const ids = [];
  const add = (t, zone) => { g.place(t, zone); ids.push(g.machine.nodes.at(-1).id); return ids.at(-1); };
  const z0 = add({ kind: 'const', name: 'Nat.zero' }, zero.id);
  const s1 = add({ kind: 'const', name: 'Nat.succ' }, succ.id);
  const s2 = add({ kind: 'const', name: 'Nat.succ' }, succ.id);
  const me = add({ kind: 'self' }, succ.id);
  g.wire({ node: z0, port: { kind: 'out' } }, { node: zero.id, port: { kind: 'result' } });
  g.wire({ node: succ.id, port: { kind: 'port', port: succ.ports[0].id } }, { node: me, port: { kind: 'arg', index: 0 } });
  g.wire({ node: me, port: { kind: 'out' } }, { node: s2, port: { kind: 'arg', index: 0 } });
  g.wire({ node: s2, port: { kind: 'out' } }, { node: s1, port: { kind: 'arg', index: 0 } });
  g.wire({ node: s1, port: { kind: 'out' } }, { node: succ.id, port: { kind: 'result' } });
  window.__next.ctx.refresh();
});
assert.ok(await solved(), 'double: Match, arms, Self');

// Make a dependent proposition, rather than a proof of it.
assert.equal(await page.locator('#palette [data-palette="pi"]').count(), 0);
await openJob(page, 'forall_em');
await page.getByRole('button', { name: 'Terraces', exact: true }).click();
await page.getByRole('button', { name: 'All', exact: true }).click();
await view(page, 0.4);
root = await rootId(page);
const findPart = (kind, name) => page.evaluate(([kind, name]) =>
  window.__next.game.machine.nodes.find((n) => !n.locked && n.kind === kind && (name === undefined || n.name === name))?.id,
  [kind, name]);
const em = await findPart('const', 'Classical.em');
assert.ok(em, 'the job provides Classical.em');
const connect = async (from, outlet, to, socket, target) => {
  const a = await at(page, from, 'outlet', outlet), b = target ?? await at(page, to, 'socket', socket);
  await drag(page, a, b);
  assert.ok(await page.evaluate(([from, to, socket]) => window.__next.game.machine.wires.some((w) => w.from.node === from && w.to.node === to &&
    (w.to.port.kind === socket || `${w.to.port.kind}:${w.to.port.port ?? w.to.port.index}` === socket)), [from, to, socket]), `${from} → ${to} ${socket}`);
};
await connect(em, 'out', root, 'result');
assert.ok(!(await solved()), 'the goal must not infer the proposition for excluded middle');
await place(page, 'pi', [800, 175]);
const pi = await findPart('pi');
assert.ok(pi, 'the player placed a Π zone');
await page.evaluate((id) => { window.__next.game.resize(id, 320, 400); window.__next.ctx.refresh(); }, pi);
const binder = (zone) => page.evaluate((id) => window.__next.game.machine.nodes.find((n) => n.id === id).ports[0].id, zone);
const placeInside = async (key, dy) => place(page, key, await page.evaluate(([id, dy]) => {
  const { x, y } = window.__next.game.scene.byId.get(id);
  return [x + 60, y + dy];
}, [pi, dy]));
await placeInside('const:Nat', 76);
const nat = await findPart('const', 'Nat');
await connect(nat, 'out', pi, `type:${await binder(pi)}`);
await placeInside('build', 215);
const pred = await findPart('build');
const buildFn = await at(page, pred, 'socket', 'fn');
await connect(root, `port:${await binder(root)}`, pred, 'fn', { ...buildFn, x: buildFn.x - 7 });
await connect(pred, 'out', pi, 'result');
await connect(pi, 'out', em, 'arg:0');
assert.ok(!(await solved()), 'the goal must not infer the bound value for P');
// Drop near the top edge of the argument hood, not on its pipe anchor.
const buildArg = await at(page, pred, 'socket', 'arg:0');
await connect(pi, `port:${await binder(pi)}`, pred, 'arg:0', { ...buildArg, y: buildArg.y - 9 });
assert.ok(await solved(), 'the Π zone builds the universal proposition');
assert.match(await page.textContent('#lean-text'), /Classical\.em\s+\(∀/);

// The blueprint tool: toggling a socket caps it.
await openJob(page, await page.evaluate(() => {
  const g = window.__next.game;
  for (let c = 0; c < g.shifts.length; c++) for (let i = 0; i < g.shifts[c].length; i++) if (g.shifts[c].level(i).allows.blueprint && g.shifts[c].level(i).allows.constants.some((n) => g.shifts[c].arity(n) > 0)) return g.shifts[c].level(i).id;
}));
await grow(page);
await page.click('#blueprint');
const constant = await page.evaluate(() => { const g = window.__next.game; g.place({ kind: 'const', name: g.job.allows.constants.find((n) => g.shift.arity(n) > 0) }, g.machine.nodes.find((n) => n.kind === 'machine').id); window.__next.ctx.refresh(); return g.machine.nodes.at(-1).id; });
await view(page);
const bp = await page.$(`[data-bp^="${constant}|"]`);
assert.ok(bp, 'a blueprint toggle on each socket');
await bp.click();
assert.ok(await page.evaluate((id) => !!window.__next.game.machine.nodes.find((n) => n.id === id).blueprint, constant), 'blueprint caps the socket');

assert.deepEqual(errors, []);
await close();
console.log('play: ok');
