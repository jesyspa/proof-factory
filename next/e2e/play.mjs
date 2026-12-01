// Every campaign job loads its reference solution into the new editor and is
// solved; a sample of jobs is played with the mouse.
import assert from 'node:assert/strict';
import { openNext } from './browser.mjs';
import { at, drag, openJob, place, ready, rootId, view } from './helpers.mjs';

for (const campaign of ['main', 'cub-fp-2026']) {
  const { page, errors, close } = await openNext({ query: `?campaign=${campaign}` });
  await ready(page);
  const result = await page.evaluate(() => {
    const g = window.__next.game, bad = [];
    let n = 0;
    for (let c = 0; c < g.shifts.length; c++) for (let i = 0; i < g.shifts[c].length; i++) {
      window.__next.open(c, i);
      if (g.solved) bad.push(`${g.job.id}: empty floor solved`);
      if (!window.__next.loadReference()) bad.push(`${g.job.id}: reference not solved`);
      n++;
    }
    return { n, bad };
  });
  assert.deepEqual(result.bad, [], campaign);
  assert.ok(result.n > 20, `${campaign}: ${result.n} jobs`);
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
await view(page);
let root = await rootId(page);
const ports = await page.evaluate(() => window.__next.game.machine.nodes.find((n) => n.kind === 'machine').ports.map((p) => p.id));
await drag(page, await at(page, root, 'outlet', `port:${ports[1]}`), await at(page, root, 'socket', 'result'));
assert.ok(await solved(), 'job 1 solved by one wire');
await page.keyboard.press('Control+z');
assert.ok(!(await solved()), 'undo takes the wire back');
await page.keyboard.press('Control+y');
assert.ok(await solved(), 'redo puts it back');

// A number from constants: succ (succ zero).
await openJob(page, 'two');
await view(page);
root = await rootId(page);
await place(page, 'const:Nat.succ', [400, 120]);
await place(page, 'const:Nat.succ', [400, 260]);
await place(page, 'const:Nat.zero', [400, 380]);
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

// The blueprint tool: toggling a socket caps it.
await openJob(page, await page.evaluate(() => {
  const g = window.__next.game;
  for (let c = 0; c < g.shifts.length; c++) for (let i = 0; i < g.shifts[c].length; i++) if (g.shifts[c].level(i).allows.blueprint && g.shifts[c].level(i).allows.constants.some((n) => g.shifts[c].arity(n) > 0)) return g.shifts[c].level(i).id;
}));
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
