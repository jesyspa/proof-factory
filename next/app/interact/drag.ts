// Pointer input on the board: pan, zoom, select, place, wire, resize.
import { pan, preset, toWorld, zoomAt } from '../camera.ts';
import { otherKind, parseOutlet, parseSocket, pendingPlug, plugAt, plugBounds, plugKey, plugNear, socketSelector, wireEnds } from './wire.ts';
import type { Plug } from './wire.ts';
import { canCap } from '../../edit.ts';
import type { End, Outlet } from '../../graph.ts';
import { chainBelow, snapNear } from '../docking.ts';
import { inletPoint, outletPoint } from '../layout.ts';
import { zoneAt } from './zones.ts';
import { placementAt } from './placement.ts';
import { resized, RESIZE_STEP } from './resize.ts';
import type { Ctx } from '../view.ts';

// Zooms around the selected socket or block, or else the board's centre.
export function zoomPreset(ctx: Ctx, scale: number) {
  const { view, game, svg } = ctx;
  const sel = view.selected;
  let anchor;
  if (sel?.kind === 'socket') {
    const el = svg.querySelector(socketSelector(sel.id, sel.socket));
    if (el) {
      const r = plugBounds(el), board = svg.getBoundingClientRect();
      anchor = toWorld(view.camera, r.left + r.width / 2 - board.left, r.top + r.height / 2 - board.top);
    }
  } else if (sel?.kind === 'node') {
    const v = game.scene.byId.get(sel.id);
    if (v) anchor = { x: v.x + v.w / 2, y: v.y + Math.min(v.h / 2, 120) };
  }
  view.camera = preset(view.camera, scale, svg.clientWidth, svg.clientHeight);
  if (anchor) {
    const s = view.camera.scale;
    view.camera = { scale: s, x: anchor.x - svg.clientWidth / 2 / s, y: anchor.y - svg.clientHeight / 2 / s };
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
    view.carry.at = world(e);
    const { zone, at, requested, blocked } = placementAt(game, view, view.carry.at)!;
    if (!zone || blocked) {
      game.message = zone ? 'No clear space here' : 'Drop blocks inside the machine';
      ctx.refresh(); return true;
    }
    if (view.placing.kind === 'build-from') {
      const id = game.applyFunction(view.placing.from, zone, at, requested);
      if (!id) { ctx.refresh(); return true; }
      view.selected = { kind: 'node', id };
      view.placing = null; view.carry.raise = 0;
    } else {
      const refused = game.place(view.placing, zone, at, { deck: requested, feeds: view.feeding ?? undefined });
      if (!refused) {
        if (!e.shiftKey || view.feeding) { view.placing = null; view.carry.raise = 0; }
        view.feeding = null;
      }
    }
    ctx.refresh();
    return true;
  };

  const cancelWire = () => { view.wiring = null; view.preview = null; };
  const finishWire = (target?: Plug) => {
    const start = pendingPlug(view.wiring);
    const ends = start && target && wireEnds(start, target);
    if (!ends) return false;
    cancelWire();
    game.wire(...ends);
    ctx.refresh();
    return true;
  };

  function capSocket(plug: Plug) {
    if (plug.kind !== 'socket') return false;
    const n = game.scene.byId.get(plug.node)?.node, s = parseSocket(plug.key);
    if (!n || n.kind === 'lambda' || !('blueprint' in n) || !n.blueprint || !game.canBlueprint(n.id) || !s || !canCap(n, s)) return false;
    if (game.scene.byId.get(plug.node)?.rows.some(r => r.key === plug.key && r.wired && !r.capped)) return false;
    cancelWire();
    view.selected = { kind: 'node', id: n.id };
    game.cap(n.id, s);
    ctx.refresh();
    return true;
  }

  const uncap = (el: Element) => {
    const key = el.closest('[data-cap]')?.getAttribute('data-cap');
    if (!key) return false;
    const plug = pendingPlug(`socket:${key}`);
    if (plug && !view.wiring) capSocket(plug);
    return true;
  };

  const anchor = (plug: Plug) => {
    const v = game.scene.byId.get(plug.node);
    if (!v) return;
    if (plug.kind === 'outlet') return outletPoint(v, plug.key);
    const row = [...v.rows, ...v.right].find(r => r.key === plug.key);
    return row && inletPoint(row);
  };
  let lastPreview: { scene: typeof game.scene; start: string | null; target: string; path: ReturnType<typeof game.previewResult> } | undefined;
  const movePreview = (e: PointerEvent) => {
    if (!view.preview) return;
    const start = pendingPlug(view.wiring);
    const target = start && plugNear(svg, e, otherKind(start));
    view.preview.to = (target && anchor(target)) || world(e);
    view.preview.path = undefined;
    if (!start || !target) return;
    const key = plugKey(target);
    if (lastPreview?.scene !== game.scene || lastPreview.start !== view.wiring || lastPreview.target !== key) {
      const ends = wireEnds(start, target);
      lastPreview = { scene: game.scene, start: view.wiring, target: key, path: ends && game.previewResult(...ends) };
    }
    view.preview.path = lastPreview.path;
  };

  function choosePlug(plug: Plug, to?: { x: number; y: number }) {
    if (finishWire(plug)) return false;
    const pending = view.wiring;
    cancelWire();
    const key = plugKey(plug);
    if (pending === key) { ctx.draw(); return false; }
    if (!pending && !to && capSocket(plug)) return false;
    const at = anchor(plug);
    if (plug.kind === 'outlet') view.selected = { kind: 'node', id: plug.node, outlet: parseOutlet(plug.key) };
    view.wiring = key;
    view.preview = at && to ? { from: at, to, reverse: plug.kind === 'socket', dragging: true } : null;
    ctx.draw();
    return true;
  }

  function selectNode(id: string) {
    view.selected = { kind: 'node', id };
    cancelWire();
    ctx.draw();
  }

  type Drag = { kind: 'pan' | 'wire' | 'move' | 'resize'; x: number; y: number; moved: boolean; id?: string; capOnClick?: boolean };
  let drag: Drag | null = null;
  let lastOutletClick: { key: string; at: number; x: number; y: number } | undefined;
  const resizeAt = (d: Drag, p: { x: number; y: number }) => {
    const v = game.scene.byId.get(d.id!);
    if (v?.minSize) return { id: v.id, ...resized(v, (p.x - d.x) / view.camera.scale, (p.y - d.y) / view.camera.scale) };
  };

  const dropAt = (id: string, start: Drag, e: PointerEvent) => {
    const chain = chainBelow(game.machine, game.presentation.docks, id);
    const w = world(e), p = point(e);
    const root = game.scene.nodes[0];
    const zone = zoneAt(game.scene, w.x, w.y, chain) ?? (w.x >= root.x && w.y >= root.y ? root.id : undefined);
    const delta = { x: (p.x - start.x) / view.camera.scale, y: (p.y - start.y) / view.camera.scale };
    const snap = zone && !view.carry.raise && snapNear(game.machine, game.presentation.docks, game.scene, chain, zone, delta, 20 / view.camera.scale);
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
    const resizeId = t.closest('[data-resize]')?.getAttribute('data-resize');
    // At far zoom a fixed-size grip can overlap a fitting. Give the plug priority.
    const underGrip = resizeId ? document.elementsFromPoint(e.clientX, e.clientY).map(plugAt).find(Boolean) : undefined;
    if (resizeId && !underGrip && game.canResize(resizeId)) {
      drag = { kind: 'resize', x: p.x, y: p.y, moved: false, id: resizeId };
      svg.setPointerCapture(e.pointerId);
      return;
    }
    if (uncap(t)) return;
    const addPort = t.closest('[data-addport]')?.getAttribute('data-addport');
    if (addPort) { game.addPort(addPort); ctx.refresh(); return; }
    const pending = pendingPlug(view.wiring);
    const nid = t.closest('[data-node]')?.getAttribute('data-node');
    // Leave the bodies of movable parts and separate controls available for their own gestures.
    const onPart = (nid && game.scene.byId.get(nid)?.kind !== 'machine') || t.closest('[data-wire]');
    const plug = underGrip ?? plugAt(t) ?? (pending || !onPart ? plugNear(svg, e, pending && otherKind(pending)) : undefined);
    // A dense room can have a carrier entirely under the result's transparent
    // landing target. Select that carrier there, but leave the fitting itself
    // and the landing for an in-progress connection available for wiring.
    if (!pending && plug?.kind === 'socket' && plug.key === 'result' && t.hasAttribute('data-plug-hit')) {
      const p = world(e);
      const incoming = game.scene.wires.find(w => w.wire.to.node === plug.node && w.wire.to.port.kind === 'result');
      if (incoming && p.y < incoming.to.y - 1 && Math.abs(p.x - incoming.to.x) <= 6 &&
        document.elementsFromPoint(e.clientX, e.clientY).some(el => el.getAttribute('data-wire') === incoming.wire.id)) {
        view.selected = { kind: 'wire', id: incoming.wire.id }; cancelWire(); ctx.draw(); return;
      }
    }
    if (plug) {
      const key = plugKey(plug);
      const outlet = plug.kind === 'outlet' && parseOutlet(plug.key);
      // The hit target is replaced between clicks, so use the outlet's key for double-clicks.
      if (outlet && last?.key === key && e.timeStamp - last.at < 450 && Math.hypot(p.x - last.x, p.y - last.y) < 6 &&
        renameInput({ node: plug.node, port: outlet })) return;
      if (choosePlug(plug, world(e))) {
        drag = { kind: 'wire', x: p.x, y: p.y, moved: false, capOnClick: !pending };
        svg.setPointerCapture(e.pointerId);
      }
      return;
    }
    const wid = t.closest('[data-wire]')?.getAttribute('data-wire');
    if (wid) { view.selected = { kind: 'wire', id: wid }; cancelWire(); ctx.draw(); return; }
    if (nid) {
      // Dragging a block drops it into the zone under the pointer.
      const n = game.scene.byId.get(nid)?.node;
      if (n && 'zone' in n && !n.locked) { drag = { kind: 'move', x: p.x, y: p.y, moved: false, id: nid }; svg.setPointerCapture(e.pointerId); }
      selectNode(nid);
      return;
    }
    view.selected = null; cancelWire();
    drag = { kind: 'pan', x: p.x, y: p.y, moved: false };
    svg.setPointerCapture(e.pointerId);
    ctx.draw();
  });

  svg.addEventListener('pointermove', (e) => {
    if (!drag && view.placing) { view.carry.at = world(e); ctx.draw(); return; }
    if (!drag) {
      if (view.preview && view.wiring) { movePreview(e); ctx.draw(); }
      return;
    }
    const p = point(e);
    if (Math.hypot(p.x - drag.x, p.y - drag.y) > 3) drag.moved = true;
    if (drag.kind === 'pan') {
      view.camera = pan(view.camera, p.x - drag.x, p.y - drag.y);
      drag.x = p.x; drag.y = p.y;
      ctx.draw();
    } else if (drag.kind === 'resize' && drag.moved) {
      view.resizing = resizeAt(drag, p) ?? null;
      ctx.draw();
    } else if (drag.kind === 'move' && drag.moved && drag.id) {
      const { chain, delta, joint } = dropAt(drag.id, drag, e);
      view.moving = { chain, delta, snap: !!joint };
      ctx.draw();
    } else if (drag.kind === 'wire' && view.preview) {
      movePreview(e);
      ctx.draw();
    }
  });

  svg.addEventListener('pointerup', (e) => {
    const d = drag;
    drag = null;
    if (!d) return;
    if (d.kind === 'resize') {
      view.resizing = null;
      const r = d.moved && resizeAt(d, point(e));
      if (r) game.resize(r.id, r);
      ctx.refresh();
      return;
    }
    if (d.kind === 'move') {
      view.moving = null;
      if (d.moved && d.id) {
        const { zone, delta, joint } = dropAt(d.id, d, e);
        if (zone) game.drop(d.id, zone, delta, joint, view.carry.raise);
      }
      view.carry.raise = 0;
      ctx.refresh();
      return;
    }
    if (d.kind === 'wire') {
      const start = pendingPlug(view.wiring);
      if (d.moved) {
        if (start && !finishWire(plugNear(svg, e, otherKind(start)))) { cancelWire(); ctx.draw(); }
      } else {
        if (d.capOnClick && start && capSocket(start)) return;
        if (start?.kind === 'outlet') lastOutletClick = { key: plugKey(start), at: e.timeStamp, x: d.x, y: d.y };
        if (view.preview) view.preview.dragging = false;
        ctx.draw();
      }
    }
  });

  svg.addEventListener('pointerleave', () => { if (view.carry.at) { view.carry.at = null; ctx.draw(); } });
  svg.addEventListener('pointercancel', () => { drag = null; view.moving = null; view.resizing = null; view.carry.raise = 0; cancelWire(); ctx.draw(); });

  function nudgeRoom(id: string, dx: number, dy: number) {
    const v = game.scene.byId.get(id);
    if (!v?.minSize || drag) return;
    game.resize(id, { w: v.w + dx * RESIZE_STEP, h: v.h + dy * RESIZE_STEP });
    ctx.refresh();
  }
  function activate(el: Element) {
    if (view.placing || drag || !el.hasAttribute('data-board-focus')) return;
    const id = el.getAttribute('data-resize');
    if (id) { nudgeRoom(id, 1, 1); return; }
    if (uncap(el)) return;
    const plug = plugAt(el), node = el.getAttribute('data-node');
    if (plug) choosePlug(plug);
    else if (node) selectNode(node);
  }
  svg.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
    if (e.key === 'Escape' && drag?.kind === 'resize') {
      drag = null; view.resizing = null;
      e.preventDefault(); ctx.draw(); return;
    }
    const id = (e.target as Element).getAttribute('data-resize');
    if (id && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
      e.preventDefault();
      if (!e.repeat) nudgeRoom(id, Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft'),
        Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp'));
      return;
    }
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    if (!e.repeat) activate(e.target as Element);
  });
  // Assistive technology may activate a button by sending a click without a press.
  svg.addEventListener('click', (e) => { if (e.detail === 0) activate(e.target as Element); });

  svg.addEventListener('dblclick', (e) => {
    // Pointer capture and redraw can both replace the original click target.
    const wire = (e.target as Element).closest('[data-wire]') ?? document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-wire]');
    const wid = wire?.getAttribute('data-wire');
    if (wid) { game.dock(wid); ctx.refresh(); }
  });

  svg.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (drag?.kind === 'resize') return;
    const p = point(e);
    const start = view.camera;
    const from = zoomFrame && lastFrame === start ? targetScale : start.scale;
    cancelAnimationFrame(zoomFrame);
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? svg.clientHeight : 1;
    targetScale = zoomAt({ ...start, scale: from }, Math.exp(-e.deltaY * unit * 0.0015), p.x, p.y).scale;
    const begin = performance.now();
    const duration = matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 110;
    lastFrame = start;
    const tick = (now: number, first = false) => {
      zoomFrame = 0;
      if (view.camera !== lastFrame) return; // A preset, pan or new job takes precedence.
      const t = Math.min(1, (Math.max(0, now - begin) + 10) / duration);
      view.camera = lastFrame = zoomAt(start, (targetScale / start.scale) ** (1 - (1 - t) ** 3), p.x, p.y);
      ctx.draw(first);
      if (t < 1) zoomFrame = requestAnimationFrame(tick);
    };
    tick(begin, true);
  }, { passive: false });
}
