// Helpers for driving the board with the mouse: where a plug is on screen.
export const ready = (page) => page.waitForFunction(() => window.__next, null, { timeout: 30000 });

// Zooms to `scale` with the scene's top left in view.
export async function view(page, scale = 0.55) {
  await page.evaluate((s) => {
    const { ctx, view } = window.__next;
    view.camera = { scale: s, x: -20 / s, y: -10 / s };
    ctx.draw();
  }, scale);
}

// Client coordinates of a plug: kind 'socket' | 'outlet' | 'node', on `node`, with `key`.
export async function at(page, node, kind, key = '') {
  return page.evaluate(([node, kind, key]) => {
    const { game, view, svg } = window.__next.ctx ? { game: window.__next.game, view: window.__next.view, svg: window.__next.ctx.svg } : {};
    const v = game.scene.byId.get(node);
    if (!v) throw new Error(`no node ${node}`);
    let p;
    if (kind === 'node') p = { x: v.x + 24, y: v.y + v.h - 18 };
    else if (kind === 'outlet') {
      const plate = v.out?.side && v.out.port?.plate;
      p = key === 'out' ? (plate ? { x: plate.x + plate.w / 2, y: plate.y + plate.h / 2 } : v.out.at)
        : v.rows.find((r) => r.outAt && `port:${r.outlet.port}` === key).outAt;
    }
    else {
      const row = [...v.rows, ...v.right].find((r) => r.key === key);
      p = row?.side ?? row?.at;
    }
    if (!p) throw new Error(`no ${kind} ${key} on ${node}`);
    const r = svg.getBoundingClientRect();
    const c = view.camera;
    return { x: r.left + (p.x - c.x) * c.scale, y: r.top + (p.y - c.y) * c.scale };
  }, [node, kind, key]);
}

export async function drag(page, from, to) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
}

export const rootId = (page) => page.evaluate(() => window.__next.game.machine.nodes.find((n) => n.kind === 'machine').id);

// Opens the job with this id, from its authored starting floor.
export async function openJob(page, id) {
  const found = await page.evaluate((id) => {
    const g = window.__next.game;
    for (let c = 0; c < g.shifts.length; c++) for (let i = 0; i < g.shifts[c].length; i++) {
      if (g.shifts[c].level(i).id === id) { window.__next.open(c, i); return true; }
    }
    return false;
  }, id);
  if (!found) throw new Error(`no job ${id}`);
}

// Isolate editor gestures from authored starter blocks in interaction tests.
export const emptyHall = (page) => page.evaluate(() => {
  const { game, ctx } = window.__next;
  const { nodes, wires } = game.machine;
  game.load({ ...game.machine, nodes: nodes.filter(n => n.locked), wires: wires.filter(w => w.locked) });
  ctx.refresh();
});

// Places a palette block by clicking its button, then the board at (x, y) world coordinates.
export async function place(page, label, world) {
  await page.click(`#palette button[data-palette="${label}"]`);
  const p = await page.evaluate(([x, y]) => {
    const { view, ctx } = window.__next;
    const r = ctx.svg.getBoundingClientRect();
    return { x: r.left + (x - view.camera.x) * view.camera.scale, y: r.top + (y - view.camera.y) * view.camera.scale };
  }, world);
  await page.mouse.click(p.x, p.y);
}

// Sizes are the player's: a test that places blocks makes room for them first.
export const grow = (page, w = 1000, h = 1000) => page.evaluate(([w, h]) => {
  const g = window.__next.game;
  g.resize(g.machine.nodes.find((n) => n.kind === 'machine').id, w, h);
  window.__next.ctx.refresh();
}, [w, h]);
