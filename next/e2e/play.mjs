// Every campaign job loads its reference solution into the new editor and is
// solved; a sample of jobs is played with the mouse.
import assert from 'node:assert/strict';
import { openNext } from './browser.mjs';
import { at, drag, floorPoint, openJob, place, ready, rootId, view } from './helpers.mjs';

for (const campaign of ['main', 'cub-fp-2026']) {
  const { page, errors, close } = await openNext({ query: `?campaign=${campaign}` });
  await ready(page);
  const result = await page.evaluate(async () => {
    const { isAbstracted } = await import('/next/app/dist/graph.js');
    const g = window.__next.game, bad = [];
    const checkWires = () => {
      while (g.routesPending) g.refineRoutes();
      const nodes = new Map(g.machine.nodes.map(n => [n.id, n]));
      const expected = g.machine.wires.filter(w => !isAbstracted(nodes.get(w.to.node), w.to.port)).map(w => w.id);
      const actual = g.scene.wires.map(w => w.wire.id);
      if (expected.join() !== actual.join()) bad.push(`${g.job.id}: missing or extra wire views`);
      for (const { wire, path } of g.scene.wires) {
        if (path.some((p, i) => i && p.x !== path[i - 1].x && p.y !== path[i - 1].y)) {
          bad.push(`${g.job.id}: diagonal wire ${wire.id}`);
        }
      }
      for (const v of g.scene.nodes) {
        if (v.islands.some(r => r.y !== v.y || r.y + r.h > v.floor.y)) bad.push(`${g.job.id}: island not flush with the top or crosses the floor`);
      }
      if (g.job.id === 'add_assoc') {
        const match = g.scene.nodes.find(n => n.kind === 'match');
        const type = g.scene.wires.find(w => w.wire.to.node === g.scene.nodes[0].id && w.wire.to.port.kind === 'resultType');
        if (match && !type?.path.some((p, i, path) => i && p.x === path[i - 1].x &&
          (p.x < match.x - 3 || p.x > match.x + match.w + 3) &&
          path[i - 1].y <= match.y && p.y >= match.y + match.h)) {
          bad.push(`${g.job.id}: result type must pass the Match in a side gutter`);
        }
      }
    };
    let n = 0;
    await window.__next.files.open();
    for (let c = 0; c < g.outline.length; c++) for (let i = 0; i < g.outline[c].levels.length; i++) {
      await window.__next.open(c, i);
      g.setRange({ lower: 0, upper: 3 }); // every wire is drawn in full
      if (g.c !== c || g.i !== i) bad.push(`job ${c}:${i} opened ${g.c}:${g.i}`);
      if (g.solved || !document.querySelector('#copy-lean').disabled) bad.push(`${g.job.id}: starting floor complete`);
      checkWires();
      if (!window.__next.loadReference()) bad.push(`${g.job.id}: reference not solved`);
      checkWires();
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

// Job 1: follow the lesson from a fresh start, without moving the camera.
await page.getByRole('button', { name: 'Campaign (recommended)' }).click();
await page.getByRole('button', { name: 'Start job' }).waitFor();
assert.match(await page.getByRole('dialog').textContent(), /matching Goal type plate/);
await page.getByRole('button', { name: 'Start job' }).click();
let root = await rootId(page);
const ports = await page.evaluate(() => window.__next.game.machine.nodes.find(n => n.kind === 'machine').ports.map(p => p.id));
const label = async (id, kind, key) => {
  const selector = `[data-${kind}="${id}|${key}"]`;
  const text = page.locator(`${selector} circle`);
  assert.ok(await text.isVisible(), selector);
  const b = await text.boundingBox();
  const p = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  assert.ok(await page.evaluate(({ x, y, selector }) => !!document.elementFromPoint(x, y)?.closest(selector), { ...p, selector }), selector);
  return p;
};
const proof = await label(root, 'outlet', `port:${ports[1]}`), goal = await label(root, 'socket', 'result');
await page.mouse.move(proof.x, proof.y);
await page.mouse.down();
await page.mouse.move(goal.x, goal.y, { steps: 4 });
const preview = await page.evaluate(() => window.__next.view.preview);
await page.mouse.up();
assert.ok(await solved(), 'job 1 solved by dragging from plate to plate');
assert.deepEqual(await page.evaluate(() => {
  const w = window.__next.game.scene.wires.find(w => w.wire.to.port.kind === 'result');
  return [w.from, w.to];
}), [preview.from, preview.to], 'the preview and committed wire meet the same plugs');
await page.getByRole('button', { name: 'Stay here' }).click();
await page.keyboard.press('Control+z');
assert.ok(!(await solved()), 'undo takes the wire back');
await page.keyboard.press('Control+y');
assert.ok(await solved(), 'redo puts it back');

// Job 9: the lateral outlet already feeds Goal. Within the λ, x is a
// source with an inferred type, not a value or type inlet to fill.
await openJob(page, 'identity');
await view(page, 0.9);
const identity = await page.evaluate(() => {
  const { scene, machine } = window.__next.game;
  const zone = scene.nodes.find(v => v.kind === 'lambda');
  return { id: zone.id, port: zone.node.ports[0].id, wires: machine.wires };
});
const x = await at(page, identity.id, 'outlet', `port:${identity.port}`);
assert.deepEqual(await page.locator(`[data-socket^="${identity.id}|"]`).evaluateAll(els => els.map(el => el.dataset.socket)), [`${identity.id}|result`]);
await page.mouse.click(x.x, x.y);
await page.keyboard.press('Escape');
const parameter = page.getByRole('button', { name: 'Outlet, parameter x', exact: true });
await parameter.focus();
await page.keyboard.press('Enter');
assert.equal(await page.evaluate(() => window.__next.view.wiring), `${identity.id}|port:${identity.port}`);
await page.keyboard.press('Escape');
const unchanged = await page.evaluate(() => {
  const { game } = window.__next;
  return { wires: game.machine.wires, canUndo: game.history.canUndo };
});
assert.deepEqual(unchanged, { wires: identity.wires, canUndo: false });
await page.waitForTimeout(500); // not a double-click on the outlet clicked above
await drag(page, await label(identity.id, 'outlet', `port:${identity.port}`), await label(identity.id, 'socket', 'result'));
assert.ok(await solved(), 'returning x as the body is legal');
await page.getByRole('button', { name: 'Stay here' }).click();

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
await view(page);
await place(page, 'const:Nat.zero', await floorPoint(page, 300, 60));
const { z, inner } = await page.evaluate(() => {
  const m = window.__next.game.machine;
  return { z: m.nodes.find((n) => n.name === 'Nat.zero').id,
    inner: m.nodes.find((n) => n.name === 'Nat.succ' && !m.wires.some((w) => w.to.node === n.id)).id };
});
await drag(page, await at(page, z, 'outlet', 'out'), await at(page, inner, 'socket', 'arg:0'));
assert.ok(await solved(), 'two = succ (succ zero) by hand');
assert.match(await page.textContent('#lean-text'), /Nat\.succ/);

// Campaign prose renders through campaign/text.mjs: inline Lean shows, highlighted.
await openJob(page, 'both');
const code = page.locator('#job .prose .lean-code').first();
assert.equal(await code.textContent(), 'p ∧ q');
assert.equal(await code.locator('.lean-operator').count(), 1);

// Create the arms of a placed but unwired Match.
await openJob(page, 'replace_zero');
await view(page, 1);
root = await rootId(page);
const match = await page.evaluate(() => window.__next.game.machine.nodes.find((n) => n.kind === 'match').id);
const motiveCaption = page.locator(`[data-socket="${match}|motive"]`);
assert.deepEqual(await motiveCaption.locator('text').allTextContents(), ['result type']);
await view(page, 0.8);
assert.deepEqual(await motiveCaption.locator('text').allTextContents(), ['result type'], 'a tag keeps its text when zoomed out');
assert.match(await motiveCaption.locator('title').textContent(), /^result type/);
await view(page, 0.5);
const nPort = await page.evaluate(() => window.__next.game.machine.nodes.find((n) => n.kind === 'machine').ports[1].id);
await drag(page, await at(page, root, 'outlet', `port:${nPort}`), await at(page, match, 'socket', 'scrutinee'));
const arms = await page.evaluate(() => window.__next.game.machine.nodes.filter((n) => n.kind === 'arm').map((n) => n.ctor));
assert.deepEqual(arms.sort(), ['Nat.succ', 'Nat.zero'], 'arms appear for the scrutinee’s constructors');
const [left, right, child] = await page.evaluate(id => {
  const { game: g, ctx } = window.__next;
  const m = g.scene.byId.get(id);
  g.resize(id, { w: m.w + 200, h: m.h + 80 });
  const [l, r] = g.scene.nodes.filter(v => v.holder === id);
  g.place({ kind: 'const', name: 'Nat.zero' }, r.id, { x: r.x + 145, y: r.y + 75 });
  ctx.refresh();
  return [l.id, r.id, g.machine.nodes.at(-1).id];
}, match);
const columns = () => page.evaluate(ids => ids.map(id => window.__next.game.presentation.boxes[id]), [match, left, right, child]);
const beforeSplit = await columns();
const [m, l, r] = beforeSplit;
assert.equal(l.y, r.y);
assert.equal(l.h, r.h);
assert.equal(m.h - l.y - l.h, l.x, 'arms reach the bottom frame');
assert.equal(m.w - r.x - r.w, l.x, 'arms reach both side frames');
assert.equal(await page.locator(`.resize-grip[data-resize="${left}"], .resize-grip[data-resize="${right}"]`).count(), 0);
const divider = page.locator(`[data-divider="${left}"]`);
const grip = await divider.boundingBox();
const from = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 };
await drag(page, from, { ...from, x: from.x + 130 });
const afterSplit = await columns();
const [mm, ll, rr, bb] = afterSplit;
assert.deepEqual(mm, m, 'divider drag leaves Match size and position alone');
assert.ok(ll.w > l.w && rr.w < r.w, 'divider trades adjacent widths');
assert.equal(rr.x - ll.x - ll.w, r.x - l.x - l.w, 'gutter keeps its width');
assert.ok(rr.w >= bb.x + bb.w && rr.w > 170, 'a distant block stops the shrinking arm');
assert.deepEqual(bb, beforeSplit[3], 'the block stays put within its arm');
await page.keyboard.press('Control+z');
assert.deepEqual(await columns(), beforeSplit, 'undo restores the divider');
await page.keyboard.press('Control+y');
assert.deepEqual(await columns(), afterSplit);
await divider.focus();
await page.keyboard.press('ArrowLeft');
assert.ok((await columns())[1].w < ll.w, 'the focused divider responds to arrow keys');
await page.keyboard.press('Control+z');
await page.reload();
await ready(page);
await page.waitForFunction(() => window.__next.game.opened && !document.querySelector('dialog[open]'));
assert.deepEqual(await columns(), afterSplit, 'reload preserves the divider');
await view(page, 0.5);
await drag(page, await at(page, match, 'outlet', 'out'), await at(page, root, 'socket', 'result'));

// The floor of an arm pans rather than dragging the arm or its Match.
const beforePan = await page.evaluate(() => {
  const { ctx, game, view } = window.__next;
  const arm = game.scene.nodes.find(n => n.kind === 'arm');
  const r = ctx.svg.getBoundingClientRect();
  const { x, y, w, h } = arm.floor;
  const point = { x: r.left + (x + w / 2 - view.camera.x) * view.camera.scale,
    y: r.top + (y + h / 2 - view.camera.y) * view.camera.scale };
  return { point, camera: view.camera, boxes: game.presentation.boxes };
});
await drag(page, beforePan.point, { x: beforePan.point.x + 36, y: beforePan.point.y + 24 });
const afterPan = await page.evaluate(() => ({ camera: window.__next.view.camera, boxes: window.__next.game.presentation.boxes }));
assert.deepEqual(afterPan.boxes, beforePan.boxes);
assert.ok(Math.abs(afterPan.camera.x - (beforePan.camera.x - 36 / beforePan.camera.scale)) < 1e-3);
assert.ok(Math.abs(afterPan.camera.y - (beforePan.camera.y - 24 / beforePan.camera.scale)) < 1e-3);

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
await view(page, 0.4);
root = await rootId(page);
const findPart = (kind, name) => page.evaluate(([kind, name]) =>
  window.__next.game.machine.nodes.find((n) => !n.locked && n.kind === kind && (name === undefined || n.name === name))?.id,
  [kind, name]);
const em = await findPart('const', 'Classical.em');
assert.ok(em, 'the job provides Classical.em');
const connect = async (from, outlet, to, socket) => {
  const a = await at(page, from, 'outlet', outlet), b = await at(page, to, 'socket', socket);
  await drag(page, a, b);
  assert.ok(await page.evaluate(([from, to, socket]) => window.__next.game.machine.wires.some((w) => w.from.node === from && w.to.node === to &&
    (w.to.port.kind === socket || `${w.to.port.kind}:${w.to.port.port ?? w.to.port.index}` === socket)), [from, to, socket]),
    `${from} → ${to} ${socket}: ${await page.evaluate(() => window.__next.game.message)}`);
};
// Raises or lowers a block by key to the layer it has to connect on.
const toLayer = async (id, layer) => {
  const at = () => page.evaluate((id) => window.__next.game.presentation.layers[id], id);
  await page.evaluate((id) => { window.__next.view.selected = { kind: 'node', id }; window.__next.ctx.refresh(); }, id);
  for (let k = 0; k < 4 && await at() !== layer; k++) await page.keyboard.press(await at() < layer ? 'PageUp' : 'PageDown');
  assert.equal(await at(), layer);
};
assert.ok(await page.evaluate(([em, root]) => window.__next.game.machine.wires.some((w) =>
  w.from.node === em && w.to.node === root && w.to.port.kind === 'result'), [em, root]), 'Classical.em delivers to the output');
assert.ok(!(await solved()), 'the goal must not infer the proposition for excluded middle');
const openFloor = await page.evaluate(() => {
  const { floor: interior } = window.__next.game.scene.nodes[0];
  return [interior.x + interior.w / 4, interior.y + interior.h - 100];
});
await place(page, 'pi', openFloor);
const pi = await findPart('pi');
assert.ok(pi, 'the player placed a Π zone');
await toLayer(pi, 1);
const binder = (zone) => page.evaluate((id) => window.__next.game.machine.nodes.find((n) => n.id === id).ports[0].id, zone);
const placeInside = async (key, dy) => place(page, key, await page.evaluate(([id, dy]) => {
  const { floor } = window.__next.game.scene.byId.get(id);
  return [floor.x + 60, floor.y + dy];
}, [pi, dy]));
await placeInside('const:Nat', 50);
const nat = await findPart('const', 'Nat');
await toLayer(nat, 2);
await connect(nat, 'out', pi, `type:${await binder(pi)}`);
await placeInside('build', 50);
const pred = await findPart('build');
await toLayer(pred, 1);
await connect(root, `port:${await binder(root)}`, pred, 'fn');
await connect(pred, 'out', pi, 'result');
await connect(pi, 'out', em, 'arg:0');
assert.ok(!(await solved()), 'the goal must not infer the bound value for P');
await connect(pi, `port:${await binder(pi)}`, pred, 'arg:0');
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
await place(page, 'const:Eq.refl', await floorPoint(page));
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
const spot = await page.evaluate(([x, y]) => {
  const { view, ctx } = window.__next;
  const r = ctx.svg.getBoundingClientRect();
  return { x: r.left + (x - view.camera.x) * view.camera.scale, y: r.top + (y - view.camera.y) * view.camera.scale };
}, await floorPoint(page, 200, 80));
await page.mouse.click(spot.x, spot.y);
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
await connect(root, await inputKey(root, 'hp'), built, 'arg:1');
await clickAt(built, 'node');
assert.equal(await action('Apply one fewer input').isDisabled(), true, 'reducing application cannot hide a wire');

// An editable λ: add, rename, blueprint, and uncap without leaving blueprint mode on the node.
await openJob(page, 'generalize');
await view(page);
await place(page, 'lambda', await floorPoint(page, 150, 60));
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
await clickAt(lambda, 'node');
assert.ok(await action('Use in place').isVisible());
assert.equal((await readNode(lambda)).blueprint.abstract.length, 3);
for (const [mode, bound] of [['supplied', 2], ['bound', 3]]) {
  await clickAt(lambda, 'outlet', input);
  await action('Edit input…').click();
  await page.locator('#argument-mode').selectOption(mode);
  await page.locator('#rename').getByRole('button', { name: 'Save' }).click();
  assert.equal((await readNode(lambda)).blueprint.abstract.length, bound);
}
await clickAt(lambda, 'node');
await page.keyboard.press('b');
assert.equal((await readNode(lambda)).blueprint, undefined);
await page.keyboard.press('Delete');
assert.equal(await readNode(lambda), undefined);

// A Number can reach zero but cannot step below it. Its tools stay off the narrow board.
await openJob(page, 'origin');
await view(page);
await place(page, 'number', await floorPoint(page));
const zero = await findPart('const', '0');
await clickAt(zero, 'node');
assert.equal(await action('Decrease number').isDisabled(), true);
await action('Increase number').click();
assert.equal((await readNode(zero)).name, '1');
await page.setViewportSize({ width: 430, height: 600 });
assert.ok(await selectionBar.isVisible());
await page.waitForFunction(() => {
  const board = document.querySelector('#board').getBoundingClientRect();
  const bar = document.querySelector('#selection-actions').getBoundingClientRect();
  return bar.top >= 0 && bar.bottom <= board.top && bar.left >= 0 && bar.right <= innerWidth;
});
await action('Decrease number').click();
assert.equal((await readNode(zero)).name, '0');
await action('Delete').click();
assert.equal(await readNode(zero), undefined);

// Zoom reveals a dependent signature without adding any interactive parts.
await openJob(page, 'congruence');
const congrArg = await findPart('const', 'congrArg');
const inset = page.locator(`[data-node="${congrArg}"] .signature-inset`);
const targets = () => page.locator('#board :is([data-node], [data-wire], [data-socket], [data-outlet])').count();
const outline = () => page.locator(`[data-node="${congrArg}"] rect`).first().evaluate(r =>
  ['x', 'y', 'width', 'height'].map(a => r.getAttribute(a)));
await view(page, 3.3);
assert.equal(await inset.count(), 0);
const frame = await outline(), targetCount = await targets();
await view(page, 5.6);
assert.deepEqual(await outline(), frame);
assert.equal(await targets(), targetCount);
const { svg, textPixels, widthUsed } = await inset.evaluate(async el => {
  const image = new Image();
  image.src = el.getAttribute('href');
  await image.decode();
  const svg = decodeURIComponent(image.src.slice(image.src.indexOf(',') + 1));
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const [, , vw, vh] = doc.documentElement.getAttribute('viewBox').split(' ').map(Number);
  const { width, height } = el.getBoundingClientRect();
  const scale = Math.min(width / vw, height / vh);
  const font = Math.min(...[...doc.querySelectorAll('text')].map(t => Number(t.getAttribute('font-size'))));
  return { svg, textPixels: font * scale, widthUsed: vw * scale / el.parentElement.getBoundingClientRect().width };
});
assert.ok(textPixels >= 12, `signature text is ${textPixels}px`);
assert.ok(widthUsed > 0.95, `${widthUsed * 100}% of the block's width used`);
assert.doesNotMatch(svg, /sealed-hatch|LAYER/);
assert.equal(svg.match(/class="part block sort"/g)?.length, 1, 'both type parameters share one Type');
assert.doesNotMatch(svg, /signature-inset/);
const innerRoot = svg.match(/data-node="([^"]+)" class="part zone machine"/)[1];
assert.ok(!svg.includes(`data-socket="${innerRoot}|`) && !svg.includes(`data-outlet="${innerRoot}|`), 'the signature has no internal argument or result plugs');
assert.equal(await page.locator(`[data-socket^="${congrArg}|arg:"] .signature-boundary`).count(), 5, 'every input but h, which nothing refers to, is named');
assert.equal(await page.locator(`[data-outlet="${congrArg}|out"] text`).textContent(), 'f a = f b');
await view(page, 2.2);
assert.equal(await inset.count(), 0);

await openJob(page, 'add_assoc');
await view(page, 4.4);
const eq = await page.locator('#board .part.block').filter({ has: page.locator('title', { hasText: /^Eq$/ }) }).first().getAttribute('data-node');
assert.equal(await page.locator(`[data-outlet="${eq}|out"] text`).textContent(), 'Prop');

// Zooming into a Build shows what the applied function expects: hqr's first
// input is named, as the second input's type and the result refer to it.
await openJob(page, 'forall_chain');
await page.evaluate(() => window.__next.loadReference());
const build = await page.evaluate(() => window.__next.game.machine.nodes.find((n) => n.kind === 'build' &&
  window.__next.game.scene.byId.get(n.id).applies?.type.body.tag === 'pi')?.id);
await page.evaluate((id) => {
  const { view, ctx, game } = window.__next;
  const v = game.scene.byId.get(id);
  view.camera = { scale: 7, x: v.x - 20, y: v.y - 20 };
  ctx.draw();
}, build);
assert.equal(await page.locator(`[data-node="${build}"] .signature-inset`).count(), 1);
assert.deepEqual(await page.locator(`[data-socket^="${build}|arg:"] .signature-boundary`).allTextContents(), ['x']);
assert.equal(await page.locator(`[data-outlet="${build}|out"] text`).textContent(), 'R x');

assert.deepEqual(errors, []);
await close();
console.log('play: ok');
