import { portKey } from '../../graph.ts';
import type { NodeId, Wire } from '../../graph.ts';
import type { Pt, Rect } from '../board.ts';
import { arrange, extent, layerOfPart } from './geometry.ts';
import type { Ctx } from './geometry.ts';
import { buildScene, plugOf, route } from './scene.ts';
import type { Plug, Side } from './scene.ts';

const EDGE = 10, GAP = 24, LABEL = 70, TITLE = 28, BLOCK_H = 24, TRACK = 8;

type Item = { width: number; height: number; id: NodeId; left: number };
export interface Boundary {
  inputs: { valueX: number; typeX: number }[];
  output: { at: Pt; side: 'bottom' | 'right' };
}

// The signature computes types above a sealed floor. Its only sources of
// argument values, and the destinations of the computed types, are on the rim.
export function signatureLayout(ctx: Ctx, root: NodeId, wires: readonly Wire[], argumentIds: string[]) {
  arrange(ctx, root);
  const { p, parts } = ctx;
  const children = [...(ctx.children.get(root) ?? [])].sort((a, b) => p.boxes[a].y - p.boxes[b].y || p.boxes[a].x - p.boxes[b].x);
  const rows: Item[][] = [[]];
  for (const id of children) {
    const info = parts.byId.get(id)!;
    const compact = info.shape === 'block' && !info.blueprint;
    const base = p.boxes[id];
    if (compact) {
      base.h = BLOCK_H;
      base.w = Math.max(66, info.title.length * 8 + 14, info.sockets.length * 20 + 10);
    }
    const footprint = compact ? base : extent(ctx, id);
    (rows[Math.max(1, layerOfPart(ctx, id))] ??= []).push({ width: footprint.w, height: footprint.h, id, left: base.x - footprint.x });
  }
  const top = Math.max(1, rows.length - 1);
  const layers = Array.from({ length: top + 1 }, (_, i) => {
    const items = rows[i] ?? [];
    return { items, height: Math.max(i === 0 ? 42 : 30, ...items.map(item => item.height + 2 * TRACK)) };
  });
  const minHeight = TITLE + EDGE + layers.reduce((sum, layer) => sum + layer.height, 0);
  const contentsWidth = (items: Item[]) => items.reduce((sum, item) => sum + item.width + GAP, 0);
  const minWidth = Math.max(240, ...layers.map((l, i) => contentsWidth(l.items) + 4 * EDGE + LABEL + Math.max(0, i - 2) * 3));

  function scene(width: number, height: number, boundary: Boundary) {
    let nextY = TITLE;
    const extraH = (height - minHeight) / layers.length;
    const strips = layers.map(({ items, height }) => ({ items, h: height + extraH, y: 0 }));
    for (let i = top; i >= 0; i--) {
      strips[i].y = nextY;
      nextY += strips[i].h;
    }
    const rims = new Map<NodeId, { box: Rect; lane: number }>();
    p.boxes[root] = { x: 0, y: 0, w: width, h: height };
    p.islands[root] = strips.slice(2).map((s, i) => ({ x: EDGE + i * 3, y: TITLE, w: width - 2 * (EDGE + i * 3), h: s.y + s.h - TITLE }));
    p.floors[root] = { x: EDGE, y: strips[0].y, w: width - 2 * EDGE, h: strips[0].h };
    for (const [layer, strip] of strips.entries()) {
      let x = 2 * EDGE + Math.max(0, layer - 2) * 3;
      const available = width - x - EDGE - LABEL;
      const space = Math.max(0, available - contentsWidth(strip.items)) / Math.max(1, strip.items.length);
      x += space / 2;
      for (const { id, width: w, height: h, left } of strip.items) {
        const y = strip.y + (strip.h - h) / 2;
        p.boxes[id].x = x + left;
        p.boxes[id].y = y;
        rims.set(id, { box: { x, y, w, h }, lane: layer });
        x += w + GAP + space;
      }
    }
    const image = buildScene(ctx, wires);
    const machine = image.byId.get(root)!;
    const place = (kind: 'socket' | 'outlet', key: string, at: Pt, side: Side) => {
      const q = plugOf(machine, kind, key);
      if (q) { q.at = at; q.side = side; }
    };
    argumentIds.forEach((id, i) => {
      const pin = boundary.inputs[i];
      if (!pin) return;
      place('outlet', `port:${id}`, { x: pin.valueX, y: 0 }, 'bottom');
      place('socket', `type:${id}`, { x: pin.typeX, y: 0 }, 'bottom');
    });
    place('socket', 'resultType', boundary.output.at, boundary.output.side);
    for (const id of children) {
      const v = image.byId.get(id)!;
      const out = plugOf(v, 'outlet', 'out');
      if (out?.side === 'bottom' && v.shape === 'block') {
        out.pill = undefined;
        out.at.y = v.y + v.h;
      }
    }
    const terminal = (end: Wire['from'] | Wire['to'], kind: 'socket' | 'outlet') => ({
      plug: plugOf(image.byId.get(end.node), kind, portKey(end.port)), rim: rims.get(end.node),
    });
    const usedTracks = new Map<string, [number, number][][]>();
    const track = (row: number, side: 'in' | 'out', a: number, b: number) => {
      const key = `${row}:${side}`;
      const tracks = usedTracks.get(key) ?? [[], [], []];
      usedTracks.set(key, tracks);
      const lo = Math.min(a, b), hi = Math.max(a, b);
      const free = tracks.findIndex(intervals => intervals.every(([l, r]) => hi < l || lo > r));
      const i = free < 0 ? tracks.findIndex(t => t.length === Math.min(...tracks.map(t => t.length))) : free;
      tracks[i].push([lo, hi]);
      return 2 + i * 2.1;
    };
    for (const w of image.wires) {
      const a = terminal(w.wire.from, 'outlet'), b = terminal(w.wire.to, 'socket');
      if (!a.plug || !b.plug) continue;
      const fromRim = w.wire.from.node === root, toRim = w.wire.to.node === root;
      if (!a.rim && !b.rim && !fromRim && !toRim) continue;
      w.from = a.plug.at; w.to = b.plug.at;
      const gutter = w.from.x < width / 2 ? EDGE * 0.65 : width - EDGE * 0.65;
      const sourceY = a.rim ? strips[a.rim.lane].y + strips[a.rim.lane].h : TITLE - 4;
      const targetY = b.rim ? strips[b.rim.lane].y : TITLE - 12;
      if (toRim && w.wire.to.port.kind === 'resultType') {
        // Bypass the sealed floor in the rim rather than crossing it.
        const right = boundary.output.side === 'right';
        const y = right ? w.to.y : height - EDGE * 0.65;
        w.path = stripRoute(a.plug, b.plug, sourceY - 4, y, right ? width - EDGE * 0.65 : gutter);
      } else if (fromRim || toRim || (a.rim && b.rim)) {
        const across = a.rim && b.rim ? a.rim.lane - b.rim.lane : undefined;
        const local = a.rim?.lane === top || (across !== undefined && (across === 0 || across === 1));
        const seam = a.rim && local ? a.rim.box.x + a.rim.box.w + TRACK
          : fromRim && b.rim?.lane === top ? w.from.x : gutter;
        const outY = sourceY - track(a.rim?.lane ?? -1, 'out', w.from.x, seam);
        const inY = targetY + track(b.rim?.lane ?? -1, 'in', seam, w.to.x);
        w.path = stripRoute(a.plug, b.plug, outY, inY, seam);
      } else {
        w.path = route(w.from, a.plug.side, w.to, b.plug.side);
      }
    }
    machine.plugs = [];
    return image;
  }
  return { minWidth, minHeight, scene };
}

function stripRoute(a: Plug, b: Plug, outY: number, inY: number, gutter: number): Pt[] {
  const from = a.at, to = b.at;
  const start = a.side === 'right' ? { x: from.x + TRACK, y: from.y } : from;
  const end = b.side === 'left' ? { x: to.x - TRACK, y: to.y } : to;
  return [from, start, { x: start.x, y: outY }, { x: gutter, y: outY },
    { x: gutter, y: inY }, { x: end.x, y: inY }, end, to];
}
