// The Problems panel: status lines, the sockets to wire, and pressing an
// entry to select its block or wire.
import assert from 'node:assert/strict';
import { openNext } from './browser.mjs';
import { at, openJob, ready, rootId, view } from './helpers.mjs';

const { page, errors, close } = await openNext();
try {
  await ready(page);
  const check = page.locator('#check');
  const status = () => check.locator('[role="status"]').textContent();
  const entries = () => check.locator('.errors li').allTextContents();
  const state = () => page.evaluate(() => {
    const { view } = window.__next;
    return { selected: view.selected, wiring: view.wiring };
  });
  const nodeId = (pick) => page.evaluate((pick) => window.__next.game.machine.nodes.find(new Function('n', `return ${pick}`)).id, pick);

  await page.setViewportSize({ width: 1440, height: 900 });
  await openJob(page, 'specialize');
  assert.match(await page.textContent('.statement'), /^theorem specialize \(α : Type\)/);
  assert.deepEqual(await page.locator('aside h2').allTextContents(), ['Job 1: Prove P at a', 'Statement', 'Problems']);
  await page.getByText('To Lean', { exact: true }).click();
  assert.match(await page.textContent('#lean-text'), /^-- Machine unfinished/);
  assert.equal(await page.isDisabled('#copy-lean'), true);
  assert.equal(await page.evaluate(() => window.__next.solved()), false);
  const help = await page.locator('#help-btn').boundingBox();
  assert.ok(help.x + help.width >= 1428, 'Help sits against the right edge');

  // Keep the wired Matches when only an inner arm's result is missing.
  await openJob(page, 'match_nested');
  await page.evaluate(() => {
    const { game, ctx } = window.__next;
    const m = game.shift.machine(game.i, { solution: true });
    const inner = m.nodes.find(n => n.kind === 'match' && m.nodes.some(z => z.kind === 'arm' && z.id === n.zone));
    const arm = m.nodes.find(n => n.kind === 'arm' && n.match === inner.id);
    m.wires = m.wires.filter(w => !(w.to.node === arm.id && w.to.port.kind === 'result'));
    game.load(m);
    ctx.refresh();
  });
  const draft = await page.textContent('#lean-text');
  assert.equal(draft.match(/\bmatch\b/g)?.length, 2);
  assert.match(draft, /sorry/);
  assert.equal(await status(), 'Machine unfinished');
  assert.equal(await page.isDisabled('#copy-lean'), true);

  await openJob(page, 'forall_em');
  assert.equal(await status(), 'Machine unfinished');
  assert.deepEqual(await entries(), [
    'Classical.em (deck 1): this job requires a wire to input 1 of type Prop',
  ]);
  await check.getByRole('button', { name: /^Classical\.em/ }).click();
  const em = await nodeId("n.kind === 'const' && n.name === 'Classical.em'");
  assert.deepEqual(await state(), { selected: { kind: 'node', id: em }, wiring: null });

  // A λ zone's unwired value socket points to To blueprint on the selection.
  await openJob(page, 'assume');
  await page.evaluate(() => {
    const { game, ctx } = window.__next;
    game.blueprint(game.machine.nodes.find(n => n.kind === 'lambda' && !n.locked).id);
    ctx.refresh();
  });
  await check.locator('.gap').filter({ hasText: 'or use To blueprint' }).getByRole('button').first().click();
  assert.equal(await page.getByRole('button', { name: 'To blueprint', exact: true }).isVisible(), true);
  assert.equal(await page.getAttribute('#blueprint', 'aria-pressed'), 'false');

  // A wire of the wrong type is an error on that wire, and pressing it selects the wire.
  await openJob(page, 'deliver_machine');
  const wire = await page.evaluate(() => {
    const { game, ctx } = window.__next;
    const m = game.shift.machine(game.i, { solution: true });
    const root = m.nodes.find((n) => n.kind === 'machine');
    const out = m.wires.find((w) => w.to.node === root.id && w.to.port.kind === 'result');
    out.from = { node: root.id, port: { kind: 'port', port: root.ports[0].id } };
    game.load(m);
    ctx.refresh();
    return out.id;
  });
  assert.equal(await check.locator('[role="status"]').count(), 0);
  assert.equal(await page.isDisabled('#copy-lean'), true);
  const [error] = await entries();
  assert.match(error, /^Expected /);
  await check.locator('.errors li button').first().click();
  assert.deepEqual((await state()).selected, { kind: 'wire', id: wire });

  await page.evaluate(() => window.__next.loadReference());
  assert.equal(await status(), '✓ Level solved');
  assert.equal(await page.isEnabled('#copy-lean'), true);
  assert.doesNotMatch(await page.textContent('#lean-text'), /sorry/);
  assert.deepEqual(await entries(), []);

  // A case input cannot feed a sibling case or the machine output.
  for (const [job, source, sibling, destination] of [
    ['cases', 'Or.inl', 'Or.inr', 'the result socket on the Or.inr case'],
    ['pred', 'Nat.succ', null, 'the machine output'],
  ]) {
    await openJob(page, job);
    await view(page);
    const [arm, port, dest] = await page.evaluate(([source, sibling]) => {
      const { nodes } = window.__next.game.machine;
      const arm = nodes.find(n => n.kind === 'arm' && n.ctor === source);
      const dest = nodes.find(n => sibling ? n.kind === 'arm' && n.ctor === sibling : n.kind === 'machine');
      return [arm.id, arm.ports[0].id, dest.id];
    }, [source, sibling]);
    const from = await at(page, arm, 'outlet', `port:${port}`);
    const to = await at(page, dest, 'socket', 'result');
    await page.mouse.click(from.x, from.y);
    await page.mouse.click(to.x, to.y);

    assert.deepEqual(await page.evaluate(() => {
      const { game } = window.__next;
      return { message: game.message, canUndo: game.history.canUndo };
    }), { message: 'The source is not visible here', canUndo: false });

    // Boards saved before admission checks can still show and repair this problem.
    await page.evaluate(([arm, port, dest]) => {
      const { game, ctx } = window.__next;
      const m = structuredClone(game.machine);
      m.wires = m.wires.filter(w => w.to.node !== dest || w.to.port.kind !== 'result');
      m.wires.push({ id: 'escaped', from: { node: arm, port: { kind: 'port', port } }, to: { node: dest, port: { kind: 'result' } } });
      game.load(m);
      ctx.refresh();
    }, [arm, port, dest]);
    const message = `A wire from the ${source} case cannot feed ${destination}: its source is only available inside its own case.`;
    await check.getByRole('button', { name: message, exact: true }).click();
    const selected = (await state()).selected;
    assert.equal(selected?.kind, 'wire');
    assert.equal(await page.evaluate(id => window.__next.game.machine.wires.find(w => w.id === id)?.to.node, selected.id), dest);
    await page.keyboard.press('Delete');
    assert.ok(!(await entries()).includes(message));
    await page.evaluate(() => window.__next.loadReference());
    assert.equal(await status(), '✓ Level solved');
  }

  await openJob(page, 'add');
  const target = page.locator('#job-target');
  const feedback = page.locator('#behavior-feedback');
  assert.match(await target.innerText(), /Add m and n/);
  assert.equal(await status(), 'Machine unfinished');
  assert.equal(await feedback.innerText(), '');
  await view(page);
  const root = await rootId(page);
  const input = await page.evaluate(() => window.__next.game.machine.nodes.find(n => n.kind === 'machine').ports[0].id);
  const from = await at(page, root, 'outlet', `port:${input}`);
  const to = await at(page, root, 'socket', 'result');
  await page.mouse.click(from.x, from.y);
  await page.mouse.click(to.x, to.y);
  assert.deepEqual(await feedback.locator('dl > *').allTextContents(), ['Input', 'add 0 3', 'Expected', '3', 'Your result', '0']);
  assert.equal(await check.isVisible(), false);
  await page.setViewportSize({ width: 640, height: 720 });
  assert.equal(await target.isVisible(), true);
  assert.equal(await feedback.getByRole('heading', { name: 'Counterexample' }).isVisible(), true);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  assert.equal(await feedback.innerText(), '');
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  assert.equal(await feedback.getByRole('heading', { name: 'Counterexample' }).isVisible(), true);
  await page.evaluate(() => window.__next.loadReference());
  assert.equal(await feedback.innerText(), '');

  await openJob(page, 'map');
  await target.locator('summary').click();
  assert.deepEqual(await target.locator('li').allTextContents(), [
    'map Nat Nat (fun x => x + 1) [1, 2] = [2, 3]',
    'map Nat (Nat × Nat) (fun x => (x, x)) [1, 2] = [(1, 1), (2, 2)]',
  ]);
  await openJob(page, 'specialize');
  assert.equal(await target.isVisible(), false);
  assert.deepEqual(errors, []);
} finally {
  await close();
}
console.log('problems: ok');
