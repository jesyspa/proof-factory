// Replay the campaign's reference path through the same controls a player uses.
import assert from 'node:assert/strict';
import { openNext } from './browser.mjs';
import { at, drag, place, ready } from './helpers.mjs';

const failures = [];
const only = new Set(process.argv.slice(2));
for (const campaign of ['main', 'cub-fp-2026']) {
  const { page, errors, close } = await openNext({ query: `?campaign=${campaign}` });
  page.setDefaultTimeout(3000);
  const button = name => page.getByRole('button', { name, exact: true });
  const clickAt = async (id, kind, key) => {
    const p = await at(page, id, kind, key);
    await page.mouse.click(p.x, p.y);
  };
  const readNode = id => page.evaluate(id => window.__next.game.machine.nodes.find(n => n.id === id), id);
  const selected = () => page.evaluate(() => window.__next.view.selected);
  const fit = () => button('Fit machine').click();
  const key = p => [p.kind, p.port ?? p.index].filter(x => x !== undefined).join(':');
  const report = () => page.evaluate(() => {
    const { game } = window.__next;
    return game.message || game.problems.slice(0, 3).map(p => p.message).join('; ');
  });
  const select = async id => {
    await clickAt(id, 'node');
    const s = await selected();
    assert.ok(s?.id === id && !s.outlet, `could not select ${id}: ${JSON.stringify(s)}`);
  };
  const layer = id => page.evaluate(id => window.__next.game.layers.node.get(id), id);
  const raiseTo = async (id, target) => {
    if (await layer(id) === target) return;
    await select(id);
    for (let d; (d = await layer(id)) !== target;) {
      await page.keyboard.press(d < target ? 'PageUp' : 'PageDown');
      assert.notEqual(await layer(id), d, `could not move ${id} from layer ${d} to ${target}: ${await report()}`);
    }
  };
  const wire = async (from, to) => {
    await page.keyboard.press('Escape');
    const a = await at(page, from.node, 'outlet', key(from.port));
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    try {
      const b = await at(page, to.node, 'socket', key(to.port));
      // Pass the drag threshold even when the outlet and socket are adjacent.
      if (Math.hypot(a.x - b.x, a.y - b.y) <= 4) await page.mouse.move(a.x + 10, a.y);
      await page.mouse.move(b.x, b.y, { steps: 2 });
    } finally {
      await page.mouse.up();
    }
    const wires = await page.evaluate(() => window.__next.game.machine.wires);
    assert.ok(wires.some(w => w.from.node === from.node && key(w.from.port) === key(from.port) &&
      w.to.node === to.node && key(w.to.port) === key(to.port)),
    `${from.node}/${key(from.port)} → ${to.node}/${key(to.port)}: ${await report()}`);
  };
  const rename = async (id, port, name, bound) => {
    await clickAt(id, 'outlet', `port:${port.id}`);
    await button('Edit input…').click();
    if (name && name !== port.name) {
      await page.locator('#rename input').press('Control+a');
      await page.keyboard.insertText(name);
    }
    if (bound !== undefined && await page.locator('#argument-mode').isVisible()) {
      const mode = page.locator('#argument-mode');
      await mode.press(bound ? 'Home' : 'End');
    }
    await button('Save').click();
    await page.locator('#rename').waitFor({ state: 'hidden' });
  };
  // Leave room for outlets and later edits; prefer a free row on the floor.
  const placement = zone => page.evaluate(zone => {
    const { scene } = window.__next.game;
    const floor = scene.byId.get(zone).floor;
    const kids = scene.nodes.filter(v => v.holder === zone);
    const overlaps = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
    for (let y = floor.y + 55; y < floor.y + floor.h - 24; y += 18) {
      for (let x = floor.x + 64; x < floor.x + floor.w - 8; x += 22) {
        if (!kids.some(v => overlaps({ x: x - 60, y: y - 28, w: 230, h: 150 }, v))) return [x, y];
      }
    }
    return null;
  }, zone);
  const makeRoom = async zone => {
    const node = await readNode(zone);
    // Match arms share their parent's resize grip.
    const id = node.kind === 'arm' ? node.match : zone;
    const grip = page.locator(`[data-resize="${id}"] path`);
    const b = await grip.boundingBox();
    const { scale } = await page.evaluate(() => window.__next.view.camera);
    const p = { x: b.x + b.width * .78, y: b.y + b.height * .78 };
    const board = await page.locator('#board').boundingBox();
    await drag(page, p, { x: p.x, y: Math.min(p.y + 260 * scale, board.y + board.height - 4) });
    await fit();
  };
  const create = async step => {
    const { zone, ref, container, layer: target } = step;
    const label = container ? container.key : ref.kind === 'const' ? (/^\d+$/.test(ref.name) ? 'number' : `const:${ref.name}`) : ref.kind;
    if (!await page.locator(`[data-palette="${label}"]`).count()) throw new Error(`no palette tool ${label}`);
    if (step.reuse) {
      await select(step.reuse);
      await page.keyboard.press('Delete');
    }
    const before = await page.evaluate(() => window.__next.game.machine.nodes.map(n => n.id));
    let world = await placement(zone);
    if (!world) { await makeRoom(zone); world = await placement(zone); }
    assert.ok(world, `no free floor in ${zone}`);
    await place(page, label, world);
    const id = await page.evaluate(before => window.__next.game.machine.nodes.find(n => !before.includes(n.id))?.id, before);
    assert.ok(id, `placing ${label} in ${zone}: ${await report()}`);
    assert.equal((await readNode(id)).zone, zone, `${label} landed outside ${zone}`);
    await fit();
    await raiseTo(id, target);
    if (label === 'number' && ref.name !== '0') {
      await select(id);
      for (let n = 0; n < Number(ref.name); n++) await button('Increase number').click();
    }
    return id;
  };
  try {
    await ready(page);
    await button('Campaign (recommended)').click();
    await button(campaign === 'main' ? 'Start job' : 'Play level').click();
    const jobs = await page.evaluate(() => window.__next.game.outline.flatMap((s, c) =>
      s.levels.map(({ id }, i) => ({ c, i, id, chapter: s.id }))));
    const chosen = jobs.filter(j => !only.size || [j.id, j.chapter, `${j.chapter}/${j.id}`].some(name => only.has(name)));
    let passed = 0;
    for (const { c, i, id, chapter } of chosen) {
      const errorCount = errors.length;
      let step;
      try {
        if (await button('Stay here').isVisible()) await button('Stay here').click();
        await button('Menu').click();
        await button('Levels').click();
        const job = page.locator(`[data-job="${c}:${i}"]`);
        if (!await job.isVisible()) await job.locator('xpath=ancestor::details').locator('summary').click();
        await job.click();
        await page.waitForFunction(([c, i]) => window.__next.game.c === c && window.__next.game.i === i && !document.querySelector('dialog[open]'), [c, i], { timeout: 30000 });
        assert.deepEqual(await page.evaluate(() => {
          const { game } = window.__next;
          return [game.c, game.i, game.solved, game.history.canUndo];
        }), [c, i, false, false]);
        // The hint planner aligns starter blocks and generated arms with the reference.
        // It is read-only here: only pointer and keyboard events execute its plan.
        const plan = await page.evaluate(async () => {
          const { game } = window.__next;
          const { blockBlueprintReference } = await import('../app/dist/job-hint.js');
          const { assignLayers } = await import('../app/dist/app/layers.js');
          const { allows } = game.job;
          const starter = game.machine;
          let ref = game.shift.machine(game.i, { solution: true, locked: true });
          if (allows.blueprint && !allows.lambda) ref = blockBlueprintReference(ref, starter);
          const { analysis } = game.shift.check(game.i, ref).machines.at(-1);
          return { starter, ref, layers: Object.fromEntries(assignLayers(ref, analysis).node) };
        });
        const builds = new Map();
        for (let actions = 0; ; actions++) {
          step = await page.evaluate(async ({ starter, ref, layers }) => {
            const { game } = window.__next;
            if (game.solved) return { kind: 'solved' };
            const { nextJobHint } = await import('../app/dist/job-hint.js');
            const zones = game.shift.zones[game.i];
            const step = nextJobHint(game.machine, ref, game.analysis, {
              starter, zones, moved: new Set(Object.keys(game.presentation.moved)),
            });
            if (step.kind !== 'block') return step;
            const { container } = step;
            const key = container && `${container.kind}${zones[container.kind].length > 1 ? `:${container.impl.family}` : ''}`;
            return { ...step, layer: layers[step.ref.id], container: container && { ...container, key } };
          }, plan);
          if (step.kind === 'solved') break;
          assert.ok(actions < 160, 'reference replay stopped making progress');
          await fit();
          switch (step.kind) {
            case 'block': {
              const id = await create(step);
              if (step.ref.kind === 'build') builds.set(id, step.ref.applyCount);
              break;
            }
            case 'wire': {
              await wire(step.from, step.to);
              const target = builds.get(step.to.node);
              if (step.to.port.kind === 'fn' && target != null) {
                const count = () => page.evaluate(id => window.__next.game.analysis.applications.get(id)?.count, step.to.node);
                while (await count() > target) {
                  await select(step.to.node);
                  await button('Apply one fewer input').click();
                }
              }
              break;
            }
            case 'dock': {
              await select(step.node);
              await button('Add input').click();
              const port = (await readNode(step.node)).ports.at(-1);
              await rename(step.node, port, step.name, step.abstracted);
              break;
            }
            case 'blueprint': {
              await select(step.node);
              if (!(await readNode(step.node)).blueprint) await button('To blueprint').click();
              const caps = (await readNode(step.node)).blueprint?.abstract.map(c => key(c.socket)) ?? [];
              const needed = step.sockets.map(key);
              for (const k of [...caps.filter(k => !needed.includes(k)), ...needed.filter(k => !caps.includes(k))]) {
                await clickAt(step.node, 'socket', k);
              }
              break;
            }
            default: throw new Error(`no reference move: ${await report()}`);
          }
        }
        assert.deepEqual(errors.slice(errorCount), []);
        passed++;
      } catch (error) {
        await page.keyboard.press('Escape');
        failures.push(`${campaign}/${chapter}/${id}: ${String(error.message).split('\n').slice(0, 4).join(' ')} (${JSON.stringify(step)})`);
      }
    }
    console.log(`${campaign}: ${passed}/${chosen.length} jobs built`);
  } finally {
    await close();
  }
}
assert.ok(!failures.length, `Campaign replay failures:\n${failures.join('\n')}`);
