// Pointer input on the board: pan, zoom, select, place, wire.
import { fit, pan, preset, toWorld, zoomAt } from '../camera.ts';
import { parseOutlet, parseSocket, plugAt } from './wire.ts';
import { canCap } from '../../edit.ts';
import { portKey } from '../../graph.ts';
import type { End, Outlet } from '../../graph.ts';
import { chainBelow, snapNear } from '../docking.ts';
import { zoneAt } from './zones.ts';
import type { Ctx } from '../view.ts';

// Fits the floor to the board. A job opens at a readable scale, top left,
// rather than shrinking a big floor to nothing; Fit (`whole`) shows all of it.
export const fitCamera = (ctx: Ctx, whole = false) => {
  const { clientWidth: w, clientHeight: h } = ctx.svg;
  const s = ctx.game.scene;
  const c = fit(s.w, s.h, w, h);
  if (whole) { const m = fit(s.w + 40, s.h + 40, w, h); ctx.view.camera = { ...m, x: m.x - 20, y: m.y - 20 }; return; }
  const scale = Math.max(0.55, Math.min(1, c.scale));
  ctx.view.camera = scale > c.scale ? { scale, x: -20 / scale, y: -10 / scale } : { ...c, x: -20 / c.scale, y: -10 / c.scale };
};

// Zooms to a preset scale around the selected block, or else the board's centre.
export function zoomPreset(ctx: Ctx, scale: number) {
  const { view, game, svg } = ctx;
  const sel = view.selected?.kind === 'node' ? game.scene.byId.get(view.selected.id) : undefined;
  view.camera = preset(view.camera, scale, svg.clientWidth, svg.clientHeight);
  if (sel) {
    const s = view.camera.scale;
    view.camera = { scale: s, x: sel.x + sel.w / 2 - svg.clientWidth / 2 / s, y: sel.y + Math.min(sel.h / 2, 120) - svg.clientHeight / 2 / s };
  }
  ctx.draw();
}

export function setupBoard(ctx: Ctx, renameInput: (from: End<Outlet>) => boolean) {
  const { svg, view, game } = ctx;
  const point = (e: { clientX: number; clientY: number }) => { const r = svg.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const world = (e: { clientX: number; clientY: number }) => { const p = point(e); return toWorld(view.camera, p.x, p.y); };

  // Shift keeps the block chosen for another one.
  const place = (e: { clientX: number; clientY: number; shiftKey: boolean }) => {
    if (!view.placing) return false;
    const w = world(e);
    const zone = zoneAt(game.scene, w.x, w.y);
    if (!zone) { game.message = 'Drop blocks inside the machine'; ctx.refresh(); return true; }
    if (view.placing.kind === 'build-from') {
      const id = game.applyFunction(view.placing.from, zone, w);
      if (!id) { ctx.refresh(); return true; }
      view.selected = { kind: 'node', id };
      view.placing = null;
    } else {
      game.place(view.placing, zone, w);
      if (!e.shiftKey) view.placing = null;
    }
    ctx.refresh();
    return true;
  };

  const finishWire = (target: Element | null) => {
    const from = view.wiring;
    const sock = plugAt(target, 'socket');
    if (!from || !sock) return false;
    const [node, key] = [from.slice(0, from.indexOf('|')), from.slice(from.indexOf('|') + 1)];
    const outlet = parseOutlet(key), socket = parseSocket(sock.key);
    view.wiring = null; view.preview = null;
    if (outlet && socket) game.wire({ node, port: outlet }, { node: sock.node, port: socket });
    ctx.refresh();
    return true;
  };

  type Drag = { kind: 'pan' | 'wire' | 'palette' | 'move'; x: number; y: number; moved: boolean; id?: string };
  let drag: Drag | null = null;
  let lastOutletClick: { key: string; at: number; x: number; y: number } | undefined;

  const dropAt = (id: string, start: Drag, e: PointerEvent) => {
    const chain = chainBelow(game.machine, game.presentation.docks, id);
    const w = world(e), p = point(e);
    const root = game.scene.nodes[0];
    const zone = zoneAt(game.scene, w.x, w.y, chain) ?? (w.x >= root.x && w.y >= root.y ? root.id : undefined);
    const delta = { x: (p.x - start.x) / view.camera.scale, y: (p.y - start.y) / view.camera.scale };
    const snap = zone && snapNear(game.machine, game.presentation.docks, game.scene, chain, zone, delta, 20 / view.camera.scale);
    if (snap) { delta.x += snap.correction.x; delta.y += snap.correction.y; }
    return { chain, zone, delta, joint: snap ? snap.wire : undefined };
  };

  let zoomFrame = 0;
  let targetScale = view.camera.scale;
  let lastFrame = view.camera;

  svg.addEventListener('pointerdown', (e) => {
    cancelAnimationFrame(zoomFrame);
    zoomFrame = 0;
    if (e.button !== 0) return;
    const t = e.target as Element;
    const p = point(e);
    const last = lastOutletClick;
    lastOutletClick = undefined;
    if (place(e)) { return; }
    const addPort = t.closest('[data-addport]')?.getAttribute('data-addport');
    if (addPort) { game.addPort(addPort); ctx.refresh(); return; }
    const out = plugAt(t, 'outlet');
    const outlet = out && parseOutlet(out.key);
    if (out && outlet) {
      const key = `${out.node}|${out.key}`;
      // Redrawing replaces the hit target between clicks, so native dblclick
      // cannot reliably identify the same input twice.
      if (last?.key === key && e.timeStamp - last.at < 450 && Math.hypot(p.x - last.x, p.y - last.y) < 6 &&
        renameInput({ node: out.node, port: outlet })) return;
      view.selected = { kind: 'node', id: out.node, outlet };
      view.wiring = key;
      const o = game.scene.byId.get(out.node);
      const at = out.key === 'out' ? o?.out?.at : o?.rows.find((r) => r.outAt && `port:${r.outlet?.kind === 'port' ? r.outlet.port : ''}` === out.key)?.outAt;
      view.preview = at ? { from: at, to: world(e) } : null;
      drag = { kind: 'wire', x: p.x, y: p.y, moved: false };
      svg.setPointerCapture(e.pointerId);
      ctx.draw();
      return;
    }
    if (view.wiring && finishWire(t)) return;
    const sock = plugAt(t, 'socket');
    if (sock) {
      const n = game.machine.nodes.find((x) => x.id === sock.node);
      const s = parseSocket(sock.key);
      const cap = n?.kind === 'lambda' && s?.kind === 'type' ? { kind: 'gap' as const, port: s.port } : s;
      if (n && 'blueprint' in n && n.blueprint && game.canBlueprint(n.id) && cap && canCap(n, cap)) {
        view.selected = { kind: 'node', id: n.id };
        game.cap(n.id, cap);
        ctx.refresh();
        return;
      }
      const wire = game.machine.wires.find((w) => w.to.node === sock.node && portKey(w.to.port) === sock.key);
      view.selected = wire ? { kind: 'wire', id: wire.id } : null;
      ctx.draw();
      return;
    }
    const wid = t.closest('[data-wire]')?.getAttribute('data-wire');
    if (wid) { view.selected = { kind: 'wire', id: wid }; view.wiring = null; view.preview = null; ctx.draw(); return; }
    const nid = t.closest('[data-node]')?.getAttribute('data-node');
    if (nid) {
      view.selected = { kind: 'node', id: nid }; view.wiring = null; view.preview = null;
      // Dragging a block drops it into the zone under the pointer.
      const n = game.machine.nodes.find((x) => x.id === nid);
      if (n && 'zone' in n && !n.locked) { drag = { kind: 'move', x: p.x, y: p.y, moved: false, id: nid }; svg.setPointerCapture(e.pointerId); }
      ctx.draw();
      return;
    }
    view.selected = null; view.wiring = null; view.preview = null;
    drag = { kind: 'pan', x: p.x, y: p.y, moved: false };
    svg.setPointerCapture(e.pointerId);
    ctx.draw();
  });

  svg.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const p = point(e);
    if (Math.hypot(p.x - drag.x, p.y - drag.y) > 3) drag.moved = true;
    if (drag.kind === 'pan') {
      view.camera = pan(view.camera, p.x - drag.x, p.y - drag.y);
      drag.x = p.x; drag.y = p.y;
      ctx.draw();
    } else if (drag.kind === 'move' && drag.moved && drag.id) {
      const { chain, delta, joint } = dropAt(drag.id, drag, e);
      view.moving = { chain, delta, snap: !!joint };
      ctx.draw();
    } else if (drag.kind === 'wire' && view.preview) {
      view.preview.to = world(e);
      ctx.draw();
    }
  });

  svg.addEventListener('pointerup', (e) => {
    const d = drag;
    drag = null;
    if (!d) return;
    if (d.kind === 'move') {
      view.moving = null;
      if (d.moved && d.id) {
        const { zone, delta, joint } = dropAt(d.id, d, e);
        if (zone) game.drop(d.id, zone, delta, joint);
      }
      ctx.refresh();
      return;
    }
    if (d.kind === 'wire') {
      const target = document.elementFromPoint(e.clientX, e.clientY);
      if (d.moved) {
        if (!finishWire(target)) { view.wiring = null; view.preview = null; ctx.draw(); }
      } else {
        if (view.wiring) lastOutletClick = { key: view.wiring, at: e.timeStamp, x: d.x, y: d.y };
        view.preview = null; ctx.draw();
      }
    }
  });

  svg.addEventListener('pointercancel', () => { drag = null; view.moving = null; view.preview = null; view.wiring = null; ctx.draw(); });

  svg.addEventListener('dblclick', (e) => {
    // Pointer capture and redraw can both replace the original click target.
    const wire = (e.target as Element).closest('[data-wire]') ?? document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-wire]');
    const wid = wire?.getAttribute('data-wire');
    if (wid) { game.dock(wid); ctx.refresh(); }
  });

  svg.addEventListener('wheel', (e) => {
    e.preventDefault();
    const p = point(e);
    const start = view.camera;
    const from = zoomFrame && lastFrame === start ? targetScale : start.scale;
    cancelAnimationFrame(zoomFrame);
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? svg.clientHeight : 1;
    targetScale = zoomAt({ ...start, scale: from }, Math.exp(-e.deltaY * unit * 0.0015), p.x, p.y).scale;
    const begin = performance.now();
    const duration = matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 110;
    lastFrame = start;
    const tick = (now: number) => {
      zoomFrame = 0;
      if (view.camera !== lastFrame) return; // A preset, pan or new job takes precedence.
      const t = Math.min(1, (Math.max(0, now - begin) + 10) / duration);
      view.camera = lastFrame = zoomAt(start, (targetScale / start.scale) ** (1 - (1 - t) ** 3), p.x, p.y);
      ctx.draw();
      if (t < 1) zoomFrame = requestAnimationFrame(tick);
    };
    tick(begin);
  }, { passive: false });
}
