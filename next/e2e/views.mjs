// Deck focus, zoom tiers, light and dark, undo; text never under 14 px.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openNext } from './browser.mjs';
import { at, drag, openJob, ready, view } from './helpers.mjs';

const { page, errors, close } = await openNext();
await ready(page);
const shots = mkdtempSync(join(tmpdir(), 'next-views-'));
const mode = (name) => page.getByRole('button', { name, exact: true });
const pressed = (name) => mode(name).getAttribute('aria-pressed');
await page.setViewportSize({ width: 1440, height: 900 });
await openJob(page, 'keep');
assert.ok(await page.evaluate(() => window.__next.loadReference()));
assert.equal(await pressed('Hall'), 'true');
assert.equal(await page.locator('#board [data-wire-coupling]').count(), 0, 'Keepsake has continuous Hall carriers after loading the editable reference');
for (const [id, deck, names] of [
  ['specialize', 1, ['h', 'a']],
  ['match_exists', 1, ['h']], // The upper-deck witness is inside the future Match arm.
  ['witness', 1, ['a', 'h']],
  ['forall_chain', 1, ['hpq', 'hqr', 'a', 'hp']],
  ['append_assoc', 2, ['α', 'xs', 'ys', 'zs']],
]) {
  // The staged append proof needs a wider board to fit at reading scale.
  if (id === 'append_assoc') await page.setViewportSize({ width: 2800, height: 1000 });
  await openJob(page, id);
  assert.equal(await pressed('Hall'), 'true', `${id}: opens in Hall`);
  assert.equal(await page.getByRole('button', { name: 'Type field', exact: true }).getAttribute('aria-pressed'), 'false');
  const { clipped, upper, whole } = await page.evaluate((names) => {
    const { game, view, ctx } = window.__next;
    const root = game.scene.nodes[0];
    const { x, y, scale } = view.camera;
    const onScreen = b => (b.x - x) * scale >= 0 && (b.y - y) * scale >= 0 &&
      (b.x + b.w - x) * scale <= ctx.svg.clientWidth && (b.y + b.h - y) * scale <= ctx.svg.clientHeight;
    const clipped = names.filter(name => {
      const row = root.rows.find(r => r.label === name);
      if (!row?.port) return true;
      const port = ctx.svg.querySelector(`[data-outlet="${root.id}|port:${row.outlet.port}"]`);
      if (!port || ![...port.querySelectorAll('text')].some(t => t.textContent.includes(name) &&
          Number(t.getAttribute('font-size')) * scale >= 14)) return true;
      return ![row.port.top, row.port.face].filter(Boolean).every(onScreen);
    });
    const upper = game.scene.nodes.filter(v => v.deck > 0 && ctx.svg.querySelector(`[data-node="${v.id}"]`)).map(v => v.id);
    const goal = root.right.find(r => r.key === 'result')?.port?.top;
    const centered = Math.abs((root.x + root.w / 2 - x) * scale - ctx.svg.clientWidth / 2) < 1 &&
      Math.abs((root.y + root.h / 2 - y) * scale - ctx.svg.clientHeight / 2) < 1;
    return { clipped, upper, whole: centered && scale >= 0.7 && scale <= 1 && onScreen(root) && !!goal && onScreen(goal) };
  }, names);
  assert.ok(whole, `${id}: the full Hall and goal are centered at reading scale`);
  assert.deepEqual(clipped, [], `${id}: complete, labelled physical input ports are in the opening view`);
  assert.deepEqual(upper, [], `${id}: upper machinery stays hidden`);
  await page.screenshot({ path: join(shots, `opening-${id}.png`) });
  if (id === 'forall_chain') {
    // Pipeline starts empty. Place a Build from hpq without moving the opening camera.
    const build = await page.evaluate(() => {
      const { game, ctx } = window.__next;
      const root = game.scene.nodes[0], row = root.rows.find(r => r.label === 'hpq');
      const id = game.applyFunction({ node: root.id, port: row.outlet }, root.id, { x: 470, y: 250 });
      ctx.refresh();
      return id;
    });
    assert.ok(build, 'Pipeline: can start a Build from hpq in Hall');
    const plates = page.locator(`#board [data-socket^="${build}|"], #board [data-outlet="${build}|out"]`);
    assert.ok(await plates.evaluateAll(parts => {
      const board = document.querySelector('#board').getBoundingClientRect();
      return parts.length >= 4 && parts.every(part => [...part.querySelectorAll('.type-tag text')].some(t => {
        const b = t.getBoundingClientRect();
        return b.height >= 14 && b.left >= board.left && b.right <= board.right && b.top >= board.top && b.bottom <= board.bottom;
      }));
    }), 'Pipeline: the placed Build function, argument, and output plates are legible');
    await page.screenshot({ path: join(shots, 'pipeline-build.png') });
  }
  await mode('Terraces').click();
  assert.equal(await page.textContent('#deck-number'), `Deck ${deck}`);
  assert.ok(await page.evaluate(() => {
    const { game, view, ctx } = window.__next;
    const root = game.scene.nodes[0], { x, y, scale } = view.camera;
    return root.x >= x && root.y >= y && (root.x + root.w - x) * scale <= ctx.svg.clientWidth &&
      (root.y + root.h - y) * scale <= ctx.svg.clientHeight;
  }), `${id}: Terraces fits the whole deck`);
}
await page.setViewportSize({ width: 1270, height: 900 });
await openJob(page, 'forall_chain');
assert.ok(await page.evaluate(() => {
  const { game, view, ctx } = window.__next;
  const root = game.scene.nodes[0], { x, y, scale } = view.camera;
  const band = root.rows.filter(r => ['hpq', 'hqr', 'a', 'hp'].includes(r.label)).map(r => r.port.top);
  const onScreenX = b => (b.x - x) * scale >= 0 && (b.x + b.w - x) * scale <= ctx.svg.clientWidth;
  return !onScreenX(root) && band.length === 4 && band.every(b => onScreenX(b) && (b.y - y) * scale >= 0 &&
    (b.y + b.h - y) * scale < ctx.svg.clientHeight / 2);
}), 'a narrow board shows all required inputs and leaves working room below');
await page.setViewportSize({ width: 1440, height: 900 });
await openJob(page, 'first_delivery');
assert.equal(await pressed('Hall'), 'true', 'locked upper machinery does not change a ground-only default');
await page.evaluate(() => {
  const { game, view, ctx } = window.__next;
  const root = game.machine.nodes[0];
  game.load({ name: game.machine.name, nodes: [{ ...root, ports: [] }], wires: [] });
  view.focus = null;
  ctx.refresh();
});
assert.equal(await page.locator('#decks').isVisible(), false, 'no indicators on an entirely ground-deck board');
await openJob(page, 'specialize');
await mode('Terraces').click();
await page.reload();
await ready(page);
assert.equal(await pressed('Hall'), 'true', 'reopening also starts in Hall');
await openJob(page, 'congruence');
await page.evaluate(() => window.__next.loadReference());
const controls = await page.locator('#board-tools button:visible').evaluateAll((buttons) => buttons.map((b) => b.getBoundingClientRect().toJSON()));
assert.ok(controls.every((b) => b.y === controls[0].y && b.right <= 1440), 'all controls fit on one row');
await page.screenshot({ path: join(shots, 'toolbar-1440.png') });
await page.setViewportSize({ width: 1900, height: 1600 });

// Text is at least 14 px on screen at every zoom.
const smallest = () => page.evaluate(() => {
  const s = Number(document.querySelector('#board').dataset.scale);
  const sizes = [...document.querySelectorAll('#board text')].map((t) => Number(t.getAttribute('font-size')) * s);
  return { count: sizes.length, min: Math.min(...sizes) };
});
// The digit keys choose palette blocks, so the presets are set directly.
const preset = (scale) => page.evaluate((scale) => { const { view, ctx } = window.__next; view.camera = { ...view.camera, scale }; ctx.draw(); }, scale);
for (const [scale, tier] of [[0.3, 'far'], [1, 'closed'], [2.2, 'open'], [4.4, 'inside']]) {
  await preset(scale);
  assert.equal(await page.getAttribute('#board', 'data-tier'), tier);
  const { count, min } = await smallest();
  assert.ok(count > 0 && min >= 14, `${tier}: ${count} texts, smallest ${min}px`);
  await page.screenshot({ path: join(shots, `${tier}.png`) });
}
// A transition changes the drawing, not the number of interactive targets.
const sockets = () => page.locator('#board [data-socket]').count();
const openCount = await sockets();
const portTextSize = () => page.locator('#board [data-outlet$="|out"] .type-tag text').first().getAttribute('font-size');
const worldFont = await portTextSize();
for (const scale of [0.51, 1.55, 3.55, 4.4, 8]) {
  await page.evaluate((scale) => { const { view, ctx } = window.__next; view.camera = { ...view.camera, scale }; ctx.draw(); }, scale);
  assert.equal(await sockets(), openCount);
  assert.ok((await smallest()).min >= 14);
  if (scale >= 1.55) assert.equal(await portTextSize(), worldFont, 'the port text scales with its plate');
}
assert.equal(await page.getAttribute('#board', 'data-tier'), 'inside');

// Zoom with the wheel keeps the point under the pointer.
await preset(1);
const box = await page.locator('#board').boundingBox();
const px = box.x + 400, py = box.y + 300;
const before = await page.evaluate(([x, y]) => { const c = window.__next.view.camera; return { x: x / c.scale + c.x, y: y / c.scale + c.y }; }, [400, 300]);
await page.mouse.move(px, py);
await page.mouse.wheel(0, -300);
const after = await page.evaluate(([x, y]) => { const c = window.__next.view.camera; return { x: x / c.scale + c.x, y: y / c.scale + c.y, scale: c.scale }; }, [400, 300]);
assert.ok(after.scale > 1 && Math.abs(before.x - after.x) < 0.5 && Math.abs(before.y - after.y) < 0.5, 'wheel zooms around the pointer');

const deckJobs = [['first_delivery', 'delivery'], ['compose', 'composition'], ['transitive', 'relay']];
for (const [job, title] of deckJobs) {
  await openJob(page, job);
  assert.equal(await page.locator('#decks [data-mode="side"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#board [data-type-field], #board [data-floor-deck]').count(), 0);
  const { high, hall, links } = await page.evaluate(() => {
    const { scene } = window.__next.game;
    return {
      high: scene.nodes.filter(v => v.deck > 0).map(v => v.id),
      hall: scene.nodes.filter(v => v.deck === 0).map(({ id, x, y }) => [id, x, y]),
      links: scene.wires.flatMap(w => w.link ? [w.link] : []),
    };
  });
  assert.ok(high.length && links.length, `${title} has type machinery and cross-field connections`);
  for (const id of high) assert.equal(await page.locator(`#board [data-node="${id}"]`).count(), 0);
  const stubs = page.locator('#board [data-link]');
  assert.equal(await stubs.count(), 0, 'the hall alone shows no type link stubs');
  await page.screenshot({ path: join(shots, `${title}-hall.png`) });
  const toggle = page.getByRole('button', { name: 'Type field', exact: true });
  await toggle.click();
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
  assert.ok(await page.locator('#board [data-type-field]').count());
  for (const id of high) assert.equal(await page.locator(`#board [data-node="${id}"]`).count(), 1);
  const expected = new Set(links.map(l => l.label)).size + links.length;
  assert.equal(await stubs.count(), expected);
  assert.equal(await stubs.locator('text').count(), expected, 'stub labels are legible at fit');
  for (const key of new Set(links.map(l => l.label))) {
    assert.equal(await page.locator(`#board [data-link="${key}"][data-link-end="outlet"]`).count(), 1, 'a shared outlet has one label');
    assert.ok(await page.locator(`#board [data-link="${key}"][data-link-end="socket"]`).count());
  }
  assert.deepEqual(await page.evaluate(() => window.__next.game.scene.nodes.filter(v => v.deck === 0).map(({ id, x, y }) => [id, x, y])), hall);
  await page.screenshot({ path: join(shots, `${title}-field.png`) });
  await toggle.click();
  assert.equal(await page.locator('#board [data-type-field]').count(), 0);
  assert.equal(await stubs.count(), 0);

  if (job === 'first_delivery') continue;
  await page.evaluate(() => window.__next.loadReference());
  if (job === 'compose') {
    const bridges = page.locator('#board [data-wire-bridge]');
    assert.ok(await bridges.count(), 'Composition paints the pipe crossings as overpasses');
    assert.equal(await bridges.first().getAttribute('pointer-events'), 'none');
  }
  const link = await page.evaluate(() => {
    const { game, ctx } = window.__next;
    const w = game.scene.wires.find(w => w.link && !w.locked && w.wire.to.port.kind === 'type').wire;
    game.remove({ kind: 'wire', id: w.id });
    ctx.refresh();
    return w;
  });
  await toggle.click();
  const from = await at(page, link.from.node, 'outlet', 'out');
  const to = await at(page, link.to.node, 'socket', `type:${link.to.port.port}`);
  await drag(page, from, { ...to, y: to.y + 2 });
  assert.ok(await page.evaluate(() => window.__next.game.solved), `${title}: reconnect a type socket by dragging`);
  await toggle.click();
}

// Focus hides higher contents and their landings, but leaves steps that support visible ports.
for (const [job, title] of deckJobs) {
  await openJob(page, job);
  await mode('Terraces').click();
  // Load editable upper-deck machinery so the deck buttons are available.
  await page.evaluate(() => window.__next.loadReference());
  assert.ok(await page.locator('#decks').isVisible(), `${title}: deck controls are available`);
  assert.equal(await page.evaluate(() => window.__next.view.focus), 0);
  const max = await page.evaluate(() => window.__next.game.scene.decks.max);
  for (const deck of [...Array.from({ length: max + 1 }, (_, i) => i), null]) {
    if (deck !== 0) await page.click(deck === null ? '#deck-all' : '#deck-up');
    const failures = await page.evaluate((deck) => {
      const { game: { scene }, view } = window.__next;
      const board = document.querySelector('#board');
      const visible = (d) => deck === null || d <= deck;
      const failures = [];
      if (view.focus !== deck) failures.push('wrong focus');
      for (const v of scene.nodes) {
        if (!!board.querySelector(`[data-node="${v.id}"]`) !== visible(v.deck)) failures.push(`node ${v.id}`);
        if (v.deck > 0 && visible(v.deck)) {
          const tiles = [...board.querySelectorAll(`[data-floor-deck="${v.deck}"] rect[fill^="url(#tiles"]`)];
          if (!tiles.some((tile) => {
            const { x, y, width, height } = tile.getBBox();
            return v.x >= x && v.y >= y && v.x + v.w <= x + width && v.y + v.h <= y + height;
          })) failures.push(`floor under ${v.id}`);
        }
        if (!v.isZone && visible(v.deck)) {
          if (v.out && !board.querySelector(`[data-outlet="${v.id}|out"]`)) failures.push(`outlet ${v.id}`);
          for (const r of v.rows.filter(r => r.socket && visible(r.deck))) {
            if (!board.querySelector(`[data-socket="${v.id}|${r.key}"]`)) failures.push(`socket ${v.id}|${r.key}`);
          }
        }
        for (const r of v.rows.filter((r) => r.outlet?.kind === 'port')) {
          if (!!board.querySelector(`[data-outlet="${v.id}|port:${r.outlet.port}"]`) !== visible(r.deck)) failures.push(`port ${v.id}|${r.key}`);
        }
        for (const t of v.terraces) {
          const slab = [...board.querySelectorAll(`[data-floor-deck="${t.deck}"] > rect:first-of-type`)].find((r) => {
            const box = r.getBBox();
            return box.x === t.x && box.y === t.y && box.height === t.h;
          });
          if (!visible(t.deck) && !visible(t.deck - 1)) {
            if (slab) failures.push(`empty terrace ${t.deck} should be hidden`);
            continue;
          }
          if (!slab || slab.getBBox().width < t.w) {
            failures.push(`terrace ${t.deck} must keep its input step`);
          } else if (slab.getAttribute('fill').startsWith('url(#tiles') !== visible(t.deck)) {
            failures.push(`terrace ${t.deck} has the wrong surface`);
          }
        }
      }
      for (const w of scene.wires) {
        if (w.blocked) {
          w.blocked.ends.forEach(({ deck }, i) => {
            const end = board.querySelector(`[data-wire="${w.wire.id}"][data-wire-coupling="${i ? 'socket' : 'outlet'}"]`);
            if (!!end !== visible(deck)) failures.push(`coupling ${w.wire.id}/${i}`);
          });
        } else if (!!board.querySelector(`[data-wire="${w.wire.id}"]`) !== visible(w.deck)) failures.push(`wire ${w.wire.id}`);
      }
      return failures;
    }, deck);
    assert.deepEqual(failures, [], `${title}, deck ${deck ?? 'all'}`);
    if (deck !== null) await page.screenshot({ path: join(shots, `${title}-deck${deck}.png`) });
  }
}

// Light and dark.
const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const light = await bg();
await page.click('#menu-btn');
await page.click('#theme');
assert.notEqual(await bg(), light);
assert.equal(await page.getAttribute('html', 'data-theme'), 'dark');
await page.screenshot({ path: join(shots, 'dark.png') });
await page.click('#theme');
assert.equal(await page.getAttribute('html', 'data-theme'), 'light');
await page.getByRole('button', { name: 'Resume level' }).click();

// Physical type plates can already be readable in the far tier.
await openJob(page, 'double');
await page.evaluate(() => window.__next.loadReference());
await preset(0.61);
const natPlates = await page.locator('#board .type-tag text').evaluateAll(texts => texts
  .filter(t => t.textContent === 'Nat')
  .map(t => Number(t.getAttribute('font-size')) * 0.61));
assert.ok(natPlates.length > 0 && natPlates.every(size => size >= 14), 'Double shows readable Nat plates at 61%');
for (const label of ['n', 'k', 'Goal']) {
  const size = await page.locator('#board text').filter({ hasText: new RegExp(`^${label}$`) }).getAttribute('font-size');
  assert.ok(Number(size) * 0.61 >= 14, `Double shows a readable ${label} label at 61%`);
}

// In the fitted append proof, the cons title must clear its pattern ports.
await page.setViewportSize({ width: 1440, height: 900 });
await openJob(page, 'append_nil');
await page.evaluate(() => window.__next.loadReference());
await page.getByRole('button', { name: 'Fit machine' }).click();
const consTitleClear = await page.evaluate(() => {
  const title = [...document.querySelectorAll('[data-case-title]')].find(g => g.querySelector('text')?.textContent === 'cons');
  if (!title) return false;
  const name = title.getBoundingClientRect();
  const ports = document.querySelectorAll(`[data-outlet^="${title.dataset.caseTitle}|port:"]`);
  return ports.length > 0 && [...ports].every(port => {
    const p = port.getBoundingClientRect();
    return name.right <= p.left || name.left >= p.right || name.bottom <= p.top || name.top >= p.bottom;
  });
});
assert.ok(consTitleClear, 'the fitted cons title clears the pattern ports');
const scrutineePath = await page.evaluate(() => window.__next.game.scene.wires
  .find(w => w.deck === 0 && w.wire.to.port.kind === 'scrutinee')?.path);
assert.equal(scrutineePath?.length, 4, 'the fitted xs belt has one level run near the motive socket');
assert.equal(scrutineePath[1].y, scrutineePath[2].y);
await page.setViewportSize({ width: 1900, height: 1600 });

// Undo and redo from the toolbar.
await openJob(page, 'two');
await page.evaluate(() => window.__next.loadReference());
await view(page, 0.3);
const names = await page.evaluate(() => {
  const { game, ctx } = window.__next;
  return game.scene.nodes.filter(v => v.title === 'Nat.succ').map(v => ctx.svg.querySelector(`[data-node="${v.id}"]`).textContent);
});
assert.deepEqual(names, ['Nat.succ', 'Nat.succ'], 'Overview wraps constructor names without cutting them');
await openJob(page, 'double');
await openJob(page, 'two');
assert.ok(await page.isDisabled('#undo'));
await view(page, 1);
const floor = await page.evaluate(() => {
  const { ctx, game, view } = window.__next;
  const root = game.scene.nodes[0];
  const r = ctx.svg.getBoundingClientRect();
  const p = { x: r.left + root.interior.x + 8 - view.camera.x, y: r.top + root.interior.y + 8 - view.camera.y };
  return { ...p, target: document.elementFromPoint(p.x, p.y)?.closest('[data-node]')?.getAttribute('data-node'), root: root.id, x0: view.camera.x, y0: view.camera.y };
});
assert.ok(!floor.target || floor.target === floor.root, 'drag starts on empty machine floor');
await page.screenshot({ path: join(shots, 'floor-before-pan.png') });
await drag(page, floor, { x: floor.x + 72, y: floor.y + 51 });
assert.deepEqual(await page.evaluate(() => window.__next.view.camera), { x: floor.x0 - 72, y: floor.y0 - 51, scale: 1 });
await page.screenshot({ path: join(shots, 'floor-after-pan.png') });
assert.ok(await page.getByRole('button', { name: 'Hall', exact: true }).isVisible(), 'the locked type machinery can still be inspected');
await page.click('#zoom-in');
const scale = Number(await page.getAttribute('#board', 'data-scale'));
assert.equal(await page.textContent('#zoom-percent'), `${Math.round(scale * 100)}%`);
await page.evaluate(() => { const g = window.__next.game; g.place({ kind: 'const', name: 'Nat.zero' }, g.machine.nodes.find((n) => n.kind === 'machine').id); window.__next.ctx.refresh(); });
const count = () => page.evaluate(() => window.__next.game.machine.nodes.length);
const n = await count();
await page.click('#undo');
assert.equal(await count(), n - 1);
await page.click('#redo');
assert.equal(await count(), n);

// At Fit, the ports are small. A real press and release just outside their drawn
// hit areas still make the wire, but a release more than 20px away does not.
await openJob(page, 'origin');
await page.setViewportSize({ width: 590, height: 680 });
const [source, sink, wrong] = await page.evaluate(() => {
  const { game, ctx } = window.__next;
  const root = game.machine.nodes.find(n => n.kind === 'machine').id;
  const add = (kind, name, x, y) => {
    game.place(kind === 'const' ? { kind, name } : { kind, level: 1 }, root, { x, y });
    return game.machine.nodes.at(-1).id;
  };
  const ids = [add('const', 'Nat.zero', 85, 100), add('const', 'Nat.succ', 480, 300), add('sort', '', 715, 130)];
  ctx.refresh();
  return ids;
});
await page.getByRole('button', { name: 'Fit machine' }).click();
const outlet = page.locator(`[data-outlet="${source}|out"]`);
const socket = page.locator(`[data-socket="${sink}|arg:0"]`);
const hitRect = el => el.locator(':scope > rect[fill="transparent"]').first().boundingBox();
const a = await hitRect(outlet), b = await hitRect(socket);
assert.ok(b.width < 18, 'Fit gives a small socket');
const start = { x: a.x + a.width / 2, y: a.y + a.height + 12 };
const end = { x: b.x + b.width / 2, y: b.y - 16 };
const notDirect = p => page.evaluate(({ x, y }) => !document.elementFromPoint(x, y)?.closest('[data-socket], [data-outlet]'), p);
assert.ok(await notDirect(start));
assert.ok(await notDirect(end));
const hasWire = () => page.evaluate(([source, sink]) => window.__next.game.machine.wires.some(w =>
  w.from.node === source && w.to.node === sink && w.to.port.kind === 'arg'), [source, sink]);
await page.mouse.move(start.x, start.y);
await page.mouse.down();
await page.mouse.move(end.x, b.y - 23, { steps: 4 });
assert.match(await socket.getAttribute('class'), /\bwire-fit\b/);
await page.mouse.up();
assert.equal(await hasWire(), false);
await page.mouse.move(start.x, start.y);
await page.mouse.down();
await page.mouse.move(end.x, end.y, { steps: 4 });
await page.mouse.up();
assert.ok(await hasWire());
assert.equal(await page.locator('#board .wire-fit, #board .wire-miss').count(), 0);
await page.click('#undo');

// Click-to-wire previews the same route as a drag, without holding the button.
const preview = page.locator('#board path[stroke-dasharray="8 6"]');
await page.mouse.click(start.x, start.y);
const beforeMove = await preview.getAttribute('d');
await page.mouse.move(end.x, end.y);
assert.notEqual(await preview.getAttribute('d'), beforeMove);
await page.mouse.click(end.x, end.y);
assert.ok(await hasWire());
assert.equal(await preview.count(), 0);
await page.click('#undo');

// A block can be selected by keyboard; a socket can start a wire, with
// incompatible outlets marked, and focus and the formula survive a redraw.
const block = page.locator('#board').getByRole('button', { name: 'Nat.succ', exact: true });
await block.focus();
await page.keyboard.press('Space');
assert.ok(await block.evaluate(el => el === document.activeElement));
assert.equal(await page.evaluate(() => window.__next.view.selected.id), sink);
await page.keyboard.press('Tab');
assert.ok(await socket.evaluate(el => el === document.activeElement));
assert.match(await socket.getAttribute('aria-label'), /socket, Nat\.succ$/);
assert.equal(await page.locator('#formula-tooltip').textContent(), 'Nat');
assert.ok(await page.locator('#formula-tooltip').isVisible());
await page.keyboard.press('Enter');
assert.match(await outlet.getAttribute('class'), /\bwire-fit\b/);
assert.match(await page.locator(`[data-outlet="${wrong}|out"]`).getAttribute('class'), /\bwire-miss\b/);
assert.ok(await socket.evaluate(el => el === document.activeElement));
const fitted = Number(await page.getAttribute('#board', 'data-scale'));
await page.keyboard.press('Equal');
assert.ok(Number(await page.getAttribute('#board', 'data-scale')) > fitted);
await page.keyboard.press('Minus');
assert.equal(Number(await page.getAttribute('#board', 'data-scale')), fitted);
await page.keyboard.press('Equal');
await page.keyboard.press('f');
assert.equal(Number(await page.getAttribute('#board', 'data-scale')), fitted);
assert.ok(await socket.evaluate(el => el === document.activeElement));
assert.ok(await page.locator('#formula-tooltip').isVisible());
await outlet.focus();
await page.keyboard.press('Space');
assert.ok(await hasWire());
assert.ok(await outlet.evaluate(el => el === document.activeElement));

assert.deepEqual(errors, []);
await close();
console.log(`views: ok (screenshots in ${shots})`);
