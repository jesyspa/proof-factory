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
    if (kind === 'node') {
      const board = svg.getBoundingClientRect();
      const c = view.camera;
      const target = `[data-node="${CSS.escape(node)}"]`;
      const parts = svg.querySelectorAll(`${target}.block :is(path, polygon, rect), ${target} [data-move-face]`);
      for (const part of parts) {
        const r = part.getBoundingClientRect();
        for (const [px, py] of [[.5, .5], [.25, .25], [.75, .25], [.5, .75]]) {
          const x = r.left + px * r.width, y = r.top + py * r.height;
          const hit = document.elementFromPoint(x, y);
          if (hit?.closest('[data-node]')?.getAttribute('data-node') === node &&
              !hit.closest('[data-socket], [data-outlet], [data-addport]')) return { x, y };
        }
      }
      throw new Error(`no visible face on ${node}; camera ${c.scale} at ${c.x},${c.y}, board ${board.width}×${board.height}`);
    } else {
      p = v.plugs.find(q => q.key === key && (kind === 'outlet' ? q.outlet : q.socket))?.at;
      const plug = svg.querySelector(`[data-${kind}="${CSS.escape(`${node}|${key}`)}"]`);
      if (p && plug) {
        for (const part of plug.querySelectorAll(':scope > [data-plug-hit]')) {
          const r = part.getBoundingClientRect();
          for (const [px, py] of [[.5, .5], [.25, .5], [.75, .5], [.5, .25], [.5, .75], [.15, .15], [.85, .85]]) {
            const x = r.left + px * r.width, y = r.top + py * r.height;
            if (plug.contains(document.elementFromPoint(x, y))) return { x, y };
          }
        }
      }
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

// Opens the job with this id, from its empty starting floor.
export async function openJob(page, id) {
  const found = await page.evaluate(async (id) => {
    const { files, game } = window.__next;
    await files.open();
    for (const [c, shift] of game.outline.entries()) {
      const i = shift.levels.findIndex((l) => l.id === id);
      if (i >= 0) { await window.__next.open(c, i); return true; }
    }
    return false;
  }, id);
  if (!found) throw new Error(`no job ${id}`);
}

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

// A world point on a zone's floor (layer 0), `dx` and `dy` from its corner; the machine's by default.
export const floorPoint = (page, dx = 80, dy = 60, zone) => page.evaluate(([dx, dy, zone]) => {
  const { scene } = window.__next.game;
  const { floor } = zone ? scene.byId.get(zone) : scene.nodes[0];
  return [floor.x + dx, floor.y + dy];
}, [dx, dy, zone]);
