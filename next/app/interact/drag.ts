// Pointer input on the board: pan, zoom, select, place, wire.
import { CLOSED_START, fit, MIN_SCALE, PRESET, pan, preset, toWorld, zoomAt } from '../camera.ts';
import { otherKind, parseOutlet, parseSocket, pendingPlug, plugAt, plugKey, plugNear, wireEnds } from './wire.ts';
import type { Plug } from './wire.ts';
import { canCap } from '../../edit.ts';
import { portKey } from '../../graph.ts';
import type { End, Outlet } from '../../graph.ts';
import { deckVisible } from '../decks.ts';
import { chainBelow, snapNear } from '../docking.ts';
import { dropClearance } from '../clearance.ts';
import { zoneAt } from './zones.ts';
import { resized, snapSize } from './resize.ts';
import type { Edge } from './resize.ts';
import type { NodeView, Row } from '../layout.ts';
import type { Ctx } from '../view.ts';

const READABLE_HALL_SCALE = 0.7;

// Show the whole hall and its result when they fit at reading scale. On a
// larger hall, prioritize the required inputs and the editable working area.
export function fitHallOpening(ctx: Ctx, root: NodeView, inputs: readonly Row[]): boolean {
  const { clientWidth: w, clientHeight: h } = ctx.svg;
  if (!w || !h) return false;
  const edgeScale = Math.min(1, w / (root.w + 4), h / (root.h + 4));
  const paddedScale = Math.min(1, w / (root.w + 24), h / (root.h + 24));
  const hallScale = Math.min(edgeScale, Math.max(READABLE_HALL_SCALE, paddedScale));
  if (hallScale >= READABLE_HALL_SCALE) {
    ctx.view.camera = { scale: hallScale, x: root.x + (root.w - w / hallScale) / 2, y: root.y + (root.h - h / hallScale) / 2 };
    return true;
  }
  const plates = (r: Row) => r.port ? [r.port.top, ...(r.port.face ? [r.port.face] : [])] : [];
  const ports = inputs.filter(r => r.outAt).flatMap(plates);
  if (!ports.length) return false;
  const work = ctx.game.scene.nodes.filter(v => !v.locked && v !== root && deckVisible(v.deck, ctx.view.focus));
  const bounds = [...ports, ...work.flatMap(v => [v, ...v.rows.flatMap(plates), ...(v.out?.port ? [v.out.port.top] : [])])];
  const left = Math.min(...bounds.map(p => p.x));
  const right = Math.max(...bounds.map(p => p.x + p.w));
  const top = Math.min(...bounds.map(p => p.y));
  const bottom = Math.max(...bounds.map(p => p.y + p.h));
  const sw = right - left + 64, sh = bottom - top + 64;
  const available = Math.min(w / sw, h / sh);
  const scale = Math.max(MIN_SCALE, Math.min(1, available));
  const width = w / scale, height = h / scale;
  const x = (left + right - width) / 2;
  // Leave building room below the input band when it is the only content.
  const y = top - Math.max(32, (height - (bottom - top)) / (work.length ? 2 : 5));
  ctx.view.camera = { scale, x, y };
  return true;
}

// Frame the visible starting blocks, or the machine if there are none.
// Fit (`whole`) frames the entire machine.
export const fitCamera = (ctx: Ctx, whole = false) => {
  const { clientWidth: w, clientHeight: h } = ctx.svg;
  const s = ctx.game.scene;
  if (whole) {
    if (s.mode === 'terraces' && ctx.view.focus !== null) {
      const root = s.nodes[0];
      const m = fit(root.w + 80, root.h + 80, w, h);
      ctx.view.camera = { ...m, x: root.x + m.x - 40, y: root.y + m.y - 40 };
      return;
    }
    const hallOnly = s.mode === 'side' && ctx.view.focus !== null;
    const nodes = s.nodes.filter((v) => v.deck === 0);
    const sw = hallOnly ? Math.max(...nodes.map((v) => v.x + v.w)) + 40 : s.w;
    const sh = hallOnly ? Math.max(...nodes.map((v) => v.y + v.h)) + 40 : s.h;
    const m = fit(sw + 40, sh + 40, w, h);
    ctx.view.camera = { ...m, x: m.x - 20, y: m.y - 20 };
    return;
  }
  const root = s.nodes.find((v) => v.node.kind === 'machine') ?? s.nodes[0];
  const start = s.nodes.filter((v) => v !== root && !v.isZone && deckVisible(v.deck, ctx.view.focus));
  const [x0, y0, x1, y1] = (start.length ? start : [root]).reduce((r, v) => [Math.min(r[0], v.x), Math.min(r[1], v.y), Math.max(r[2], v.x + v.w), Math.max(r[3], v.y + v.h)], [Infinity, Infinity, -Infinity, -Infinity]);
  const scale = Math.max(CLOSED_START, Math.min(PRESET.closed, w / (x1 - x0 + 80), h / (y1 - y0 + 80)));
  // Centre a hall that fits; on a larger floor keep the first work in view.
  const origin = (lo: number, hi: number, wall: number, size: number, pixels: number) => {
    const span = pixels / scale;
    return size + 40 <= span ? wall + (size - span) / 2 : Math.max(wall - 20, Math.min((lo + hi - span) / 2, lo - 20));
  };
  ctx.view.camera = { scale, x: origin(x0, x1, root.x, root.w, w), y: origin(y0, y1, root.y, root.h, h) };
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
      const refused = game.place(view.placing, zone, w);
      if (!refused && !e.shiftKey) view.placing = null;
    }
    ctx.refresh();
    return true;
  };

  const cancelWire = () => { view.wiring = null; view.preview = null; };
  const finishWire = (target?: Plug, replacing?: string) => {
    const start = pendingPlug(view.wiring);
    const ends = start && target && wireEnds(start, target);
    if (!ends) return false;
    cancelWire();
    game.wire(...ends, replacing);
    ctx.refresh();
    return true;
  };

  function capSocket(plug: Plug) {
    if (plug.kind !== 'socket') return false;
    const n = game.scene.byId.get(plug.node)?.node, s = parseSocket(plug.key);
    const cap = n?.kind === 'lambda' && s?.kind === 'type' ? { kind: 'gap' as const, port: s.port } : s;
    if (!n || !('blueprint' in n) || !n.blueprint || !game.canBlueprint(n.id) || !cap || !canCap(n, cap)) return false;
    cancelWire();
    view.selected = { kind: 'node', id: n.id };
    game.cap(n.id, cap);
    ctx.refresh();
    return true;
  }

  function choosePlug(plug: Plug, to?: { x: number; y: number }) {
    if (finishWire(plug)) return false;
    const pending = view.wiring;
    cancelWire();
    const key = plugKey(plug);
    if (pending === key) { ctx.draw(); return false; }
    if (!pending && !to && capSocket(plug)) return false;
    const v = game.scene.byId.get(plug.node);
    const row = plug.kind === 'outlet' ? v?.rows.find(r => r.outlet && portKey(r.outlet) === plug.key)
      : v && [...v.rows, ...v.right].find(r => r.key === plug.key);
    const port = plug.key === 'out' ? v?.out?.port : row?.port;
    const hole = port?.hole;
    let at = row?.side ?? row?.at;
    if (plug.kind === 'outlet') {
      view.selected = { kind: 'node', id: plug.node, outlet: parseOutlet(plug.key) };
      at = plug.key === 'out' ? v?.out?.side ?? v?.out?.at : row?.outAt;
    }
    // The dock datum may be on the casing, away from the visible mouth.
    if (hole && (plug.kind === 'outlet' || row?.side)) at = { x: hole.x + hole.w / 2, y: hole.y + hole.h / 2 };
    else if (plug.kind === 'socket' && row?.socket?.kind !== 'type' && row?.socket?.kind !== 'resultType' && (row?.inlet || port?.kind === 'back')) {
      const hood = row?.inlet ?? port!;
      at = { x: hood.x, y: hood.top.y };
    }
    view.wiring = key;
    view.preview = at && to ? { from: at, to, dragging: true } : null;
    ctx.draw();
    return true;
  }

  function selectNode(id: string) {
    view.selected = { kind: 'node', id };
    cancelWire();
    ctx.draw();
  }

  type Drag = { kind: 'pan' | 'wire' | 'rewire' | 'move' | 'resize'; anchor?: Plug; x: number; y: number; moved: boolean; id?: string; capOnClick?: boolean; edge?: Edge };
  let drag: Drag | null = null;
  let lastOutletClick: { key: string; at: number; x: number; y: number } | undefined;

  const dropAt = (id: string, start: Drag, e: PointerEvent) => {
    const chain = chainBelow(game.machine, game.presentation.docks, id);
    const w = world(e), p = point(e);
    const root = game.scene.nodes[0], n = game.scene.byId.get(id)!.node;
    const field = game.presentation.boxes[id]?.field && 'zone' in n ? game.scene.fields.find((f) => f.owner === n.zone) : undefined;
    const zone = field ? (w.x >= field.x && w.y >= field.y ? field.owner : undefined)
      : zoneAt(game.scene, w.x, w.y, chain) ?? (w.x >= root.x && w.y >= root.y ? root.id : undefined);
    const delta = { x: (p.x - start.x) / view.camera.scale, y: (p.y - start.y) / view.camera.scale };
    const snap = zone && snapNear(game.machine, game.presentation.docks, game.scene, chain, zone, delta, Math.min(32, 20 / view.camera.scale));
    if (snap) { delta.x += snap.correction.x; delta.y += snap.correction.y; }
    else {
      // Blocks stand on the grid, relative to their zone.
      const v = game.scene.byId.get(chain[0]), z = field?.origin ?? (zone ? game.scene.byId.get(zone) : undefined);
      if (v && z) { delta.x = z.x + snapSize(v.x + delta.x - z.x) - v.x; delta.y = z.y + snapSize(v.y + delta.y - z.y) - v.y; }
    }
    const onBoard = p.x >= 0 && p.y >= 0 && p.x < svg.clientWidth && p.y < svg.clientHeight;
    const clear = onBoard && !!zone && dropClearance(game.scene, chain, zone, field)(delta);
    return { chain, zone, delta, joint: snap ? snap.wire : undefined, clear };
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
    const handle = t.closest('[data-resize]')?.getAttribute('data-resize');
    if (handle) {
      const [id, edge] = handle.split('|');
      drag = { kind: 'resize', x: p.x, y: p.y, moved: false, id, edge: edge as Edge };
      svg.setPointerCapture(e.pointerId);
      return;
    }
    const addPort = t.closest('[data-addport]')?.getAttribute('data-addport');
    if (addPort) { game.addPort(addPort); ctx.refresh(); return; }
    const pending = pendingPlug(view.wiring);
    const nid = t.closest('[data-node]')?.getAttribute('data-node');
    // Leave the bodies of movable parts and separate controls available for their own gestures.
    const node = nid ? game.scene.byId.get(nid) : undefined;
    const floor = node?.interior, w = world(e);
    const onFloor = floor && w.x >= floor.x && w.x <= floor.x + floor.w && w.y >= floor.y && w.y <= floor.y + floor.h;
    const onPart = (node && node.kind !== 'machine' && !onFloor) || t.closest('[data-resize], [data-wire]');
    const plug = plugAt(t) ?? (pending || !onPart ? plugNear(svg, e, pending && otherKind(pending)) : undefined);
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
    if (wid) {
      cancelWire();
      view.selected = { kind: 'wire', id: wid };
      const run = game.scene.wires.find(r => r.wire.id === wid);
      if (run && !run.locked) {
        // Pull the nearer end loose. Keep the old wire until the new drop commits.
        const dist = (q: { x: number; y: number }) => Math.hypot(w.x - q.x, w.y - q.y);
        const keepSource = dist(run.to) <= dist(run.from);
        const end = keepSource ? run.wire.from : run.wire.to;
        drag = { kind: 'rewire', id: wid, x: p.x, y: p.y, moved: false,
          anchor: { kind: keepSource ? 'outlet' : 'socket', node: end.node, key: portKey(end.port) } };
        svg.setPointerCapture(e.pointerId);
      }
      ctx.draw(); return;
    }
    if (nid && !onFloor) {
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
    if (!drag) {
      if (view.preview && view.wiring) { view.preview.to = world(e); ctx.draw(); }
      return;
    }
    const p = point(e);
    if (Math.hypot(p.x - drag.x, p.y - drag.y) > 3) drag.moved = true;
    if (drag.kind === 'rewire' && drag.moved && drag.anchor && !view.wiring) choosePlug(drag.anchor, world(e));
    if (drag.kind === 'pan') {
      view.camera = pan(view.camera, p.x - drag.x, p.y - drag.y);
      drag.x = p.x; drag.y = p.y;
      ctx.draw();
    } else if (drag.kind === 'resize' && drag.moved && drag.id) {
      const v = game.scene.byId.get(drag.id);
      if (v) view.resizing = { id: drag.id, ...resized(v, drag.edge!, (p.x - drag.x) / view.camera.scale, (p.y - drag.y) / view.camera.scale) };
      ctx.draw();
    } else if (drag.kind === 'move' && drag.moved && drag.id) {
      const { chain, delta, joint, clear } = dropAt(drag.id, drag, e);
      view.moving = { chain, delta, snap: !!joint, blocked: !clear };
      ctx.draw();
    } else if ((drag.kind === 'wire' || drag.kind === 'rewire') && view.preview) {
      view.preview.to = world(e);
      ctx.draw();
      const start = pendingPlug(view.wiring);
      const target = start && plugNear(svg, e, otherKind(start));
      if (target) svg.querySelector(`[data-${target.kind}="${CSS.escape(`${target.node}|${target.key}`)}"]`)?.setAttribute('data-wire-over', '');
    }
  });

  svg.addEventListener('pointerup', (e) => {
    const d = drag;
    drag = null;
    if (!d) return;
    if (d.kind === 'resize') {
      const r = view.resizing;
      view.resizing = null;
      if (d.moved && r) game.resize(r.id, r.w, r.h);
      ctx.refresh();
      return;
    }
    if (d.kind === 'move') {
      view.moving = null;
      if (d.moved && d.id) {
        const { zone, delta, joint, clear } = dropAt(d.id, d, e);
        if (zone && clear) game.drop(d.id, zone, delta, joint);
      }
      ctx.refresh();
      return;
    }
    if (d.kind === 'rewire' && d.anchor) {
      const p = point(e);
      const target = d.moved ? plugNear(svg, e, otherKind(d.anchor))
        : (p.x !== d.x || p.y !== d.y) ? plugAt(document.elementFromPoint(e.clientX, e.clientY)) : undefined;
      if (target && target.kind !== d.anchor.kind) {
        view.wiring = plugKey(d.anchor);
        finishWire(target, d.id);
      } else { cancelWire(); ctx.draw(); }
      return;
    }
    if (d.kind === 'wire') {
      const start = pendingPlug(view.wiring);
      if (d.moved) {
        if (start && !finishWire(plugNear(svg, e, otherKind(start)))) { cancelWire(); ctx.draw(); }
      } else {
        // At Fit two distinct ports can be less than a click's travel apart.
        // Only a direct hit may finish this short drag; reach alone would
        // turn a stationary click into a connection to a nearby port.
        const p = point(e);
        if ((p.x !== d.x || p.y !== d.y) && finishWire(plugAt(document.elementFromPoint(e.clientX, e.clientY)))) return;
        if (d.capOnClick && start && capSocket(start)) return;
        if (start?.kind === 'outlet') lastOutletClick = { key: plugKey(start), at: e.timeStamp, x: d.x, y: d.y };
        if (view.preview) view.preview.dragging = false;
        ctx.draw();
      }
    }
  });

  function cancelDrag() {
    if (!drag) return;
    drag = null; view.moving = null; view.resizing = null; cancelWire(); ctx.draw();
  }
  svg.addEventListener('pointercancel', cancelDrag);
  svg.addEventListener('lostpointercapture', cancelDrag);
  addEventListener('keydown', e => {
    if (e.key === 'Escape' || ((e.ctrlKey || e.metaKey) && ['z', 'y'].includes(e.key.toLowerCase()))) cancelDrag();
  }, { capture: true });

  function activate(el: Element) {
    if (view.placing || drag || !el.hasAttribute('data-board-focus')) return;
    const plug = plugAt(el), node = el.getAttribute('data-node');
    if (plug) choosePlug(plug);
    else if (node) selectNode(node);
  }
  svg.addEventListener('keydown', (e) => {
    if ((e.key !== 'Enter' && e.key !== ' ') || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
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
