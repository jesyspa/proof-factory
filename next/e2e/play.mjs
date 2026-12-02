// Every campaign job loads its reference solution into the new editor and is
// solved; a sample of jobs is played with the mouse.
import assert from 'node:assert/strict';
import { openNext } from './browser.mjs';
import { at, drag, grow, openJob, place, ready, rootId, view } from './helpers.mjs';

const plateAt = async (page, selector) => {
  const box = await page.locator(`${selector} .type-tag rect`).first().boundingBox();
  assert.ok(box, `${selector} has a type plate`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

for (const campaign of ['main', 'cub-fp-2026']) {
  const { page, errors, close } = await openNext({ query: `?campaign=${campaign}` });
  await ready(page);
  const result = await page.evaluate(() => {
    const g = window.__next.game, bad = [];
    let n = 0;
    for (let c = 0; c < g.shifts.length; c++) for (let i = 0; i < g.shifts[c].length; i++) {
      window.__next.open(c, i);
      if (g.c !== c || g.i !== i) bad.push(`job ${c}:${i} opened ${g.c}:${g.i}`);
      if (g.solved || !document.querySelector('#copy-lean').disabled) bad.push(`${g.job.id}: starting floor complete`);
      const { view, ctx } = window.__next;
      view.focus = null;
      view.camera.scale = 1;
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
  await view(page);
  const [lambda, input] = await page.evaluate(() => {
    const n = window.__next.game.machine.nodes.find((n) => n.kind === 'lambda' && !n.locked);
    assertStarter(n);
    return [n.id, n.ports[0].id];
    function assertStarter(n) {
      if (!n?.blueprint || !window.__next.game.machine.wires.some(w => w.from.node === n.id && w.to.node === window.__next.game.machine.nodes[0].id)) {
        throw new Error('Expected the authored blueprint and output wire');
      }
    }
  });
  await drag(page, await at(page, lambda, 'outlet', `port:${input}`), await at(page, lambda, 'socket', 'result'));
  assert.ok(await page.evaluate(() => window.__next.game.solved), `${campaign}: Blueprint solved from its starter by mouse`);

  // Keepsake leaves the right-side blueprint outlet unwired.
  await openJob(page, 'keep');
  await view(page);
  const root = await rootId(page);
  const [keep, hp] = await page.evaluate(() => {
    const nodes = window.__next.game.machine.nodes;
    return [nodes.find(n => n.kind === 'lambda' && !n.locked).id, nodes.find(n => n.kind === 'machine').ports.find(p => p.name === 'hp').id];
  });
  await drag(page, await at(page, root, 'outlet', `port:${hp}`), await at(page, keep, 'socket', 'result'));
  assert.ok(!(await page.evaluate(() => window.__next.game.solved)), 'the blueprint must still deliver its output');
  const plate = await plateAt(page, `[data-outlet="${keep}|out"][data-side-port]`);
  await page.mouse.move(plate.x, plate.y); await page.mouse.down();
  assert.ok(await page.evaluate(id => {
    const { game, view } = window.__next, mouth = game.scene.byId.get(id).out.port.hole;
    const p = view.preview.from;
    return p.x >= mouth.x && p.x <= mouth.x + mouth.w && p.y >= mouth.y && p.y <= mouth.y + mouth.h;
  }, keep), 'the preview leaves the side outlet opening, not the blueprint wall');
  const goal = await at(page, root, 'socket', 'result');
  await page.mouse.move(goal.x, goal.y, { steps: 6 }); await page.mouse.up();
  assert.ok(await page.evaluate(() => window.__next.game.solved), `${campaign}: drag from the right-side type plate`);
  assert.deepEqual(errors, []);
  console.log(`${campaign}: ${result.n} jobs solved from their reference`);
  await close();
}

const { page, errors, close } = await openNext();
await ready(page);
const solved = () => page.evaluate(() => window.__next.game.solved);

// Job 1: wire the proof straight through.
await openJob(page, 'first_delivery');
await view(page, 1);
let root = await rootId(page);
const ports = await page.evaluate(() => window.__next.game.machine.nodes.find((n) => n.kind === 'machine').ports.map((p) => p.id));
const proofInput = `[data-outlet="${root}|port:${ports[1]}"]`, result = `[data-socket="${root}|result"]`;
assert.equal(await page.locator(`${proofInput} .type-tag text`).textContent(), 'p');
const from = await plateAt(page, proofInput), to = await plateAt(page, result);
await page.mouse.move(from.x, from.y);
assert.equal(await page.locator(`${proofInput} .port-cue`).evaluate((e) => getComputedStyle(e).opacity), '1');
await page.mouse.down();
await page.mouse.move(to.x, to.y, { steps: 8 });
assert.equal(await page.locator(`${result}[data-wire-over]`).count(), 1, 'result highlights under the drag');
await page.mouse.up();
assert.ok(await solved(), 'drag from the input plate to the result plate');
await page.getByRole('button', { name: 'Stay here' }).click();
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

// The first Build already receives its function and feeds the result.
await openJob(page, 'modus_ponens');
const { application, hp } = await page.evaluate(() => {
  const nodes = window.__next.game.machine.nodes;
  return { application: nodes.find(n => n.kind === 'build').id, hp: nodes.find(n => n.kind === 'machine').ports.find(p => p.name === 'hp').id };
});
root = await rootId(page);
await drag(page, await at(page, root, 'outlet', `port:${hp}`), await at(page, application, 'socket', 'arg:0'));
assert.ok(await solved(), 'the first Build needs only the supplied proof');

// Finish the prewired number by plugging zero into its open socket.
await openJob(page, 'two');
await grow(page);
await view(page);
await place(page, 'const:Nat.zero', [400, 120]);
const { z, inner } = await page.evaluate(() => {
  const m = window.__next.game.machine;
  return { z: m.nodes.find((n) => n.name === 'Nat.zero').id,
    inner: m.nodes.find((n) => n.name === 'Nat.succ' && !m.wires.some((w) => w.to.node === n.id)).id };
});
await drag(page, await at(page, z, 'outlet', 'out'), await at(page, inner, 'socket', 'arg:0'));
assert.ok(await solved(), 'two = succ (succ zero) by hand');
assert.match(await page.textContent('#lean-text'), /Nat\.succ/);

// Campaign prose renders through campaign/text.mjs: a Lean block shows, highlighted.
await openJob(page, 'twice');
assert.equal(await page.textContent('#job .lean-example'), 'p ∧ p');
assert.equal(await page.locator('#job .lean-example .lean-operator').count(), 1);

// Create the arms of a placed but unwired Match.
await openJob(page, 'replace_zero');
await view(page, 0.5);
root = await rootId(page);
const match = await page.evaluate(() => window.__next.game.machine.nodes.find((n) => n.kind === 'match').id);
const nPort = await page.evaluate(() => window.__next.game.machine.nodes.find((n) => n.kind === 'machine').ports[1].id);
await drag(page, await at(page, root, 'outlet', `port:${nPort}`), await at(page, match, 'socket', 'scrutinee'));
const arms = await page.evaluate(() => window.__next.game.machine.nodes.filter((n) => n.kind === 'arm').map((n) => n.ctor));
assert.deepEqual(arms.sort(), ['Nat.succ', 'Nat.zero'], 'arms appear for the scrutinee’s constructors');
await drag(page, await at(page, match, 'outlet', 'out'), await at(page, root, 'socket', 'result'));

// Fill both arms of the prewired Match, using Self in the successor case.
await openJob(page, 'double');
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
assert.ok(await page.evaluate(([em, root]) => window.__next.game.machine.wires.some((w) =>
  w.from.node === em && w.to.node === root && w.to.port.kind === 'result'), [em, root]), 'Classical.em delivers to the output');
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

const selectionBar = page.locator('#selection-actions');
const action = (name) => selectionBar.getByRole('button', { name, exact: true });
const clickAt = async (id, kind, key) => { const p = await at(page, id, kind, key); await page.mouse.click(p.x, p.y); };
const readNode = (id) => page.evaluate((id) => window.__next.game.machine.nodes.find(n => n.id === id), id);
const inputKey = async (id, name) => `port:${(await readNode(id)).ports.find(p => p.name === name).id}`;

// Use the first universal proof at an explicit value on the staged board.
await openJob(page, 'specialize');
await view(page);
root = await rootId(page);
const firstBuild = await findPart('build');
assert.ok(firstBuild && !(await solved()), 'specialize needs a wire for the value');
await connect(root, await inputKey(root, 'a'), firstBuild, 'arg:0');
assert.ok(await solved(), 'specialize solved by wiring the value');
await page.getByRole('button', { name: 'Stay here' }).click();

// Supply the witness, not another proof of P a.
await openJob(page, 'witness');
await view(page);
root = await rootId(page);
assert.ok(!(await solved()));
await connect(root, await inputKey(root, 'a'), await findPart('const', 'Exists.intro'), 'arg:2');
assert.ok(await solved(), 'witness solved by wiring the value');
await page.getByRole('button', { name: 'Stay here' }).click();

// Prove the first equality by placing reflexivity and delivering its proof.
await openJob(page, 'reflexive');
await view(page);
root = await rootId(page);
assert.ok(!(await solved()));
await place(page, 'const:Eq.refl', [420, 200]);
await connect(await findPart('const', 'Eq.refl'), 'out', root, 'result');
assert.ok(await solved(), 'reflexive solved without wiring the inferred value');
await page.getByRole('button', { name: 'Stay here' }).click();

// Apply a locked statement outlet as a function without editing the statement.
await openJob(page, 'forall_chain');
await view(page);
root = await rootId(page);
const h = await inputKey(root, 'hpq');
await clickAt(root, 'outlet', h);
assert.deepEqual(await selectionBar.locator('button:visible').allTextContents(), ['Apply function'], JSON.stringify(await page.evaluate(() => {
  const { view, game } = window.__next;
  return { selected: view.selected, preview: view.preview, outlets: game.machine.nodes[0].ports.map(p => p.name) };
})));
await page.keyboard.press('F2');
assert.equal(await page.locator('#rename').isVisible(), false, 'the statement input cannot be renamed');
await action('Apply function').click();
assert.match(await page.textContent('#placing-line'), /Click where the Build goes/);
const board = await page.locator('#board').boundingBox();
await page.mouse.click(board.x + 370, board.y + 170);
const built = await findPart('build');
assert.ok(built);
assert.ok(await page.evaluate(([root, key, built]) => window.__next.game.machine.wires.some(w =>
  w.from.node === root && w.from.port.port === key.slice(5) && w.to.node === built && w.to.port.kind === 'fn'), [root, h, built]));
assert.equal(await action('To blueprint').isVisible(), false, 'blueprints are not allowed in this job');
assert.equal(await action('Apply one more input').isDisabled(), true);
await action('Apply one fewer input').click();
assert.equal(await page.locator(`[data-socket="${built}|arg:1"]`).count(), 0);
await action('Apply one more input').click();
assert.equal(await page.locator(`[data-socket="${built}|arg:1"]`).count(), 1);
await page.locator('#board').click({ position: { x: 10, y: 10 } });
await connect(root, await inputKey(root, 'hp'), built, 'arg:1');
await clickAt(built, 'node');
assert.equal(await action('Apply one fewer input').isDisabled(), true, 'reducing application cannot hide a wire');

// An editable λ: add, rename, blueprint, and uncap without leaving blueprint mode on the node.
await openJob(page, 'generalize');
await view(page);
await place(page, 'lambda', [480, 200]);
const lambda = await findPart('lambda');
await clickAt(lambda, 'node');
await action('Add input').click();
await page.keyboard.press('F2');
await page.locator('#rename input').fill('argument');
await page.getByRole('button', { name: 'Save', exact: true }).click();
const input = await inputKey(lambda, 'argument');
const p = await at(page, lambda, 'outlet', input);
await page.mouse.dblclick(p.x, p.y);
await page.locator('#rename input').fill('renamed');
await page.keyboard.press('Enter');
assert.equal(await inputKey(lambda, 'renamed'), input);
await clickAt(lambda, 'node');
await page.keyboard.press('i');
assert.equal((await readNode(lambda)).ports.length, 3);
await action('Remove input').click();
assert.equal((await readNode(lambda)).ports.length, 2);
await page.keyboard.press('Control+z');
await clickAt(lambda, 'node');
const chooser = selectionBar.getByRole('combobox', { name: 'Remove input' });
await chooser.selectOption(input.slice(5));
assert.ok(!(await readNode(lambda)).ports.some(p => p.id === input.slice(5)));
await page.keyboard.press('Control+z');
assert.equal(await inputKey(lambda, 'renamed'), input);
await clickAt(lambda, 'node');
assert.equal(await action('To blueprint').getAttribute('aria-pressed'), 'true');
assert.equal((await readNode(lambda)).blueprint.abstract.length, 3);
await page.getByRole('button', { name: 'Terraces', exact: true }).click();
await page.getByRole('button', { name: 'All', exact: true }).click();
await view(page);
const socket = page.locator(`[data-socket="${lambda}|type:${input.slice(5)}"]`);
await socket.click();
assert.equal((await readNode(lambda)).blueprint.abstract.length, 2);
const gap = page.locator(`[data-socket="${lambda}|gap:${input.slice(5)}"]`);
await gap.click();
assert.equal((await readNode(lambda)).blueprint.abstract.length, 3);
assert.equal(await gap.count(), 0, 'a capped λ gap is no longer a wire target');
await page.keyboard.press('b');
assert.equal((await readNode(lambda)).blueprint, undefined);
await page.keyboard.press('Delete');
assert.equal(await readNode(lambda), undefined);

// A constant's argument can also be capped by clicking its socket.
await place(page, 'const:And.intro', [480, 200]);
const andIntro = await findPart('const', 'And.intro');
await clickAt(andIntro, 'node');
await action('To blueprint').click();
const arg0Capped = async () => (await readNode(andIntro)).blueprint.abstract.some(({ socket }) => socket.kind === 'arg' && socket.index === 0);
assert.equal(await arg0Capped(), false);
await clickAt(andIntro, 'socket', 'arg:0');
assert.equal(await arg0Capped(), true);
await clickAt(andIntro, 'socket', 'arg:0');
assert.equal(await arg0Capped(), false);

// A Number can reach zero but cannot step below it. The bar still fits on a narrow board.
await openJob(page, 'origin');
await view(page);
await place(page, 'number', [310, 170]);
const zero = await findPart('const', '0');
await clickAt(zero, 'node');
assert.equal(await action('Decrease number').isDisabled(), true);
await action('Increase number').click();
assert.equal((await readNode(zero)).name, '1');
await page.setViewportSize({ width: 430, height: 600 });
assert.ok(await selectionBar.isVisible());
await page.waitForFunction(id => {
  const board = document.querySelector('#board').getBoundingClientRect();
  const bar = document.querySelector('#selection-actions').getBoundingClientRect();
  if (bar.left < board.left || bar.right > board.right || bar.top < board.top || bar.bottom > board.bottom) return false;
  return [...document.querySelectorAll(`[data-outlet^="${id}|"]`)].every(el => {
    const p = el.getBoundingClientRect();
    return bar.right <= p.left || bar.left >= p.right || bar.bottom <= p.top || bar.top >= p.bottom;
  });
}, zero, { timeout: 3000 });
await action('Decrease number').click();
assert.equal((await readNode(zero)).name, '0');
await action('Delete').click();
assert.equal(await readNode(zero), undefined);

assert.deepEqual(errors, []);
await close();
console.log('play: ok');
