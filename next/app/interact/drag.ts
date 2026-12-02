// Pointer and keyboard input on the board: pan, zoom, select, place, wire.
import { CLOSED_START, fit, PRESET, pan, preset, toWorld, zoomAt } from '../camera.ts';
import { deckVisible } from '../decks.ts';
import { parseOutlet, parseSocket, plugAt } from './wire.ts';
import { chainBelow, snapNear } from '../docking.ts';
import { zoneAt } from './zones.ts';
import { resized, snapSize } from './resize.ts';
import type { Edge } from './resize.ts';
import type { Ctx } from '../view.ts';

// A job opens at Types, framed on its visible starting blocks or the machine
// itself when none are visible. Fit (`whole`) frames the entire machine.
export const fitCamera = (ctx: Ctx, whole = false) => {
  const { clientWidth: w, clientHeight: h } = ctx.svg;
  const s = ctx.game.scene;
  if (whole) {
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
  // Centred on the starting blocks, but not past the machine's own corner, and
  // with the blocks' top left in view when they are too big to show whole.
  const at = (c: number, lo: number, root: number, view: number) => Math.min(Math.max(c - view / 2 / scale, root - 20 / scale), lo - 20 / scale);
  ctx.view.camera = { scale, x: at((x0 + x1) / 2, x0, root.x, w), y: at((y0 + y1) / 2, y0, root.y, h) };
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

export function setupBoard(ctx: Ctx) {
  const { svg, view, game } = ctx;
  const point = (e: { clientX: number; clientY: number }) => { const r = svg.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const world = (e: { clientX: number; clientY: number }) => { const p = point(e); return toWorld(view.camera, p.x, p.y); };

  const place = (e: { clientX: number; clientY: number }) => {
    if (!view.placing) return false;
    const w = world(e);
    const zone = zoneAt(game.scene, w.x, w.y);
    if (!zone) { game.message = 'Drop blocks inside the machine'; ctx.refresh(); return true; }
    game.place(view.placing, zone, w);
    view.placing = null;
    svg.classList.remove('placing');
    document.querySelectorAll('#palette button.active').forEach((b) => b.classList.remove('active'));
    ctx.refresh();
    return true;
  };

  const targetKind = () => view.wiring?.kind === 'outlet' ? 'socket' : 'outlet';
  const finishWire = (target: Element | null) => {
    const start = view.wiring;
    const end = plugAt(target, targetKind());
    if (!start || !end) return false;
    const [from, to] = start.kind === 'outlet' ? [start, end] : [end, start];
    const outlet = parseOutlet(from.key), socket = parseSocket(to.key);
    view.wiring = null; view.preview = null;
    if (outlet && socket) game.wire({ node: from.node, port: outlet }, { node: to.node, port: socket });
    ctx.refresh();
    return true;
  };

  type Drag = { kind: 'pan' | 'wire' | 'palette' | 'move' | 'resize'; x: number; y: number; moved: boolean; id?: string; edge?: Edge };
  let drag: Drag | null = null;

  const dropAt = (id: string, start: Drag, e: PointerEvent) => {
    const chain = chainBelow(game.machine, game.presentation.docks, id);
    const w = world(e), p = point(e);
    const root = game.scene.nodes[0], n = game.scene.byId.get(id)!.node;
    const field = game.presentation.boxes[id]?.field && 'zone' in n ? game.scene.fields.find((f) => f.owner === n.zone) : undefined;
    const zone = field ? (w.x >= field.x && w.y >= field.y ? field.owner : undefined)
      : zoneAt(game.scene, w.x, w.y, chain) ?? (w.x >= root.x && w.y >= root.y ? root.id : undefined);
    const delta = { x: (p.x - start.x) / view.camera.scale, y: (p.y - start.y) / view.camera.scale };
    const snap = zone && snapNear(game.machine, game.presentation.docks, game.scene, chain, zone, delta, 20 / view.camera.scale);
    if (snap) { delta.x += snap.correction.x; delta.y += snap.correction.y; }
    else {
      // Blocks stand on the grid, relative to their zone.
      const v = game.scene.byId.get(chain[0]), z = field ?? (zone ? game.scene.byId.get(zone) : undefined);
      if (v && z) { delta.x = z.x + snapSize(v.x + delta.x - z.x) - v.x; delta.y = z.y + snapSize(v.y + delta.y - z.y) - v.y; }
    }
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
    const bp = plugAt(t, 'bp');
    if (bp) { const s = parseSocket(bp.key); if (s) { game.blueprint(bp.node, s); ctx.refresh(); } return; }
    if (finishWire(t)) return;
    const out = plugAt(t, 'outlet'), sock = plugAt(t, 'socket');
    const end = out ?? (sock?.key === 'result' ? sock : undefined);
    if (end) {
      const o = game.scene.byId.get(end.node);
      const at = !out ? o?.right.find((r) => r.key === end.key)?.at
        : end.key === 'out' ? o?.out?.at : o?.rows.find((r) => r.outlet && keyOf(r.outlet) === end.key)?.outAt;
      view.wiring = { ...end, kind: out ? 'outlet' : 'socket' };
      view.preview = at ? { from: at, to: world(e) } : null;
      drag = { kind: 'wire', x: p.x, y: p.y, moved: false };
      svg.setPointerCapture(e.pointerId);
      ctx.draw();
      return;
    }
    if (sock) {
      const wire = game.machine.wires.find((w) => w.to.node === sock.node && keyOf(w.to.port) === sock.key);
      view.selected = wire ? { kind: 'wire', id: wire.id } : null;
      ctx.draw();
      return;
    }
    const wid = t.closest('[data-wire]')?.getAttribute('data-wire');
    if (wid) { view.selected = { kind: 'wire', id: wid }; view.wiring = null; view.preview = null; ctx.draw(); return; }
    const nid = t.closest('[data-node]')?.getAttribute('data-node');
    const node = nid ? game.scene.byId.get(nid) : undefined;
    const floor = node?.interior;
    const w = world(e);
    const onFloor = floor && w.x >= floor.x && w.x <= floor.x + floor.w && w.y >= floor.y && w.y <= floor.y + floor.h;
    if (nid && node?.kind !== 'machine' && !onFloor) {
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
    } else if (drag.kind === 'resize' && drag.moved && drag.id) {
      const v = game.scene.byId.get(drag.id);
      if (v) view.resizing = { id: drag.id, ...resized(v, drag.edge!, (p.x - drag.x) / view.camera.scale, (p.y - drag.y) / view.camera.scale) };
      ctx.draw();
    } else if (drag.kind === 'move' && drag.moved && drag.id) {
      const { chain, delta, joint } = dropAt(drag.id, drag, e);
      view.moving = { chain, delta, snap: !!joint };
      ctx.draw();
    } else if (drag.kind === 'wire' && view.preview) {
      view.preview.to = world(e);
      ctx.draw();
      document.elementFromPoint(e.clientX, e.clientY)?.closest(`[data-${targetKind()}]`)?.setAttribute('data-wire-over', '');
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
      } else { view.preview = null; ctx.draw(); } // a click: the starting port stays chosen
    }
  });

  svg.addEventListener('pointercancel', () => { drag = null; view.moving = null; view.resizing = null; view.preview = null; view.wiring = null; ctx.draw(); });

  svg.addEventListener('dblclick', (e) => {
    const wid = (e.target as Element).closest('[data-wire]')?.getAttribute('data-wire');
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

const keyOf = (p: import('../../graph.ts').Socket | import('../../graph.ts').Outlet) => ('index' in p ? `${p.kind}:${p.index}` : 'port' in p ? `${p.kind}:${p.port}` : p.kind);

export function setupKeys(ctx: Ctx, extra: { theme(): void; toggleBlueprint(): void }) {
  const { view, game, svg } = ctx;
  const zoomTo = (s: number) => zoomPreset(ctx, s);
  const focusDeck = (n: number | null) => {
    if (game.deckMode === 'side') return;
    view.focus = n === null ? null : Math.max(0, Math.min(game.scene.decks.max, n));
    ctx.refresh();
  };
  addEventListener('keydown', (e) => {
    const tag = (e.target as HTMLElement).tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    const k = e.key;
    if ((e.ctrlKey || e.metaKey) && (k === 'z' || k === 'Z')) { e.preventDefault(); if (e.shiftKey ? game.redo() : game.undo()) ctx.refresh(); return; }
    if ((e.ctrlKey || e.metaKey) && (k === 'y' || k === 'Y')) { e.preventDefault(); if (game.redo()) ctx.refresh(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (k === 'Delete' || k === 'Backspace') {
      if (view.selected) { game.remove(view.selected); if (!game.message) view.selected = null; ctx.refresh(); }
    } else if (k === 'Escape') { view.placing = null; view.wiring = null; view.preview = null; view.selected = null; svg.classList.remove('placing'); ctx.refresh(); }
    else if (k === '1') zoomTo(PRESET.far);
    else if (k === '2') zoomTo(PRESET.closed);
    else if (k === '3') zoomTo(PRESET.open);
    else if (k === '4') zoomTo(PRESET.inside);
    else if (k === '0') { fitCamera(ctx, true); ctx.draw(); }
    else if (k === ']') focusDeck(view.focus === null ? 0 : view.focus + 1);
    else if (k === '[') focusDeck(view.focus === null || view.focus === 0 ? null : view.focus - 1);
    else if (k === 'b') extra.toggleBlueprint();
    else if (k === 'd') { if (view.selected?.kind === 'wire') { game.dock(view.selected.id); ctx.refresh(); } }
    else if (k === 't') extra.theme();
  });
}
