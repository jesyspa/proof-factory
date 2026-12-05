import { portKey } from '../../graph.ts';
import type { NodeId, Wire } from '../../graph.ts';
import type { Pt, Rect } from '../board.ts';
import { arrange, extent, K, layerOfPart, portLayers, portText, portType, resultW, tagW } from './geometry.ts';
import type { Ctx } from './geometry.ts';
import { buildScene, plugOf, route } from './scene.ts';
import type { Plug } from './scene.ts';

const EDGE = 10, GAP = 24, LABEL = 70, TITLE = 24, BLOCK_H = 24, TRACK = 8;

type Item = { width: number; height: number } & ({ id: NodeId; left: number } | { key: string; typeKey?: string });

// A signature has no editable floor. Within each layer, place the statement's
// docks and computations across one strip rather than stacking dependency rows.
// Docks precede blocks, and the normal arrangement gives the blocks dependency order.
export function signatureLayout(ctx: Ctx, root: NodeId, wires: readonly Wire[]) {
  arrange(ctx, root);
  const { p, parts } = ctx;
  const part = parts.byId.get(root)!;
  const rows: Item[][] = [[]];
  const row = (layer: number) => rows[layer] ??= [];
  for (const [layer, ports] of portLayers(ctx, root)) for (const port of ports) {
    const type = portType(part, port);
    row(layer).push({ width: tagW(portText(port), !!type), height: K.PILL, key: port.key, typeKey: type?.key });
  }
  const children = [...(ctx.children.get(root) ?? [])].sort((a, b) => p.boxes[a].y - p.boxes[b].y || p.boxes[a].x - p.boxes[b].x);
  for (const id of children) {
    const info = parts.byId.get(id)!;
    if (info.shape === 'block' && !info.blueprint) {
      p.boxes[id].h = BLOCK_H;
      p.boxes[id].w = Math.max(66, info.title.length * 8 + 14, info.sockets.length * 20 + 10);
    }
    const base = p.boxes[id];
    const footprint = info.shape === 'block' && !info.blueprint ? base : extent(ctx, id);
    row(layerOfPart(ctx, id)).push({ width: footprint.w, height: footprint.h, id, left: base.x - footprint.x });
  }
  const result = part.sockets.find(s => s.key === 'result')!;
  row(0).push({ width: resultW(part, result), height: K.PILL, key: result.key, typeKey: part.sockets.find(s => s.key === 'resultType')?.key });
  const top = Math.max(1, rows.length - 1);
  const layers = Array.from({ length: top + 1 }, (_, i) => {
    const items = rows[i] ?? [];
    return { items, height: Math.max(i === 0 ? 42 : 30, ...items.map(item => item.height + 2 * TRACK)) };
  });
  const minHeight = TITLE + EDGE + layers.reduce((sum, layer) => sum + layer.height, 0);
  const contentsWidth = (items: Item[]) => items.reduce((sum, item) => sum + item.width + GAP, 0);
  const minWidth = Math.max(240, ...layers.map((l, i) => contentsWidth(l.items) + 4 * EDGE + LABEL + Math.max(0, i - 2) * 3));

  function scene(width: number, height: number) {
    let nextY = TITLE;
    const extraH = (height - minHeight) / layers.length;
    const strips = layers.map(({ items, height }) => ({ items, h: height + extraH, y: 0 }));
    for (let i = top; i >= 0; i--) {
      strips[i].y = nextY;
      nextY += strips[i].h;
    }
    const docks = new Map<string, { box: Rect; typeKey?: string }>();
    const rims = new Map<string, { box: Rect; lane: number }>();
    p.boxes[root] = { x: 0, y: 0, w: width, h: height };
    p.islands[root] = strips.slice(2).map((s, i) => ({ x: EDGE + i * 3, y: TITLE, w: width - 2 * (EDGE + i * 3), h: s.y + s.h - TITLE }));
    p.floors[root] = { x: EDGE, y: strips[0].y, w: width - 2 * EDGE, h: strips[0].h };
    for (const [layer, strip] of strips.entries()) {
      let x = 2 * EDGE + (layer >= 2 ? (layer - 2) * 3 : 0);
      const available = width - x - EDGE - LABEL;
      const space = Math.max(0, available - contentsWidth(strip.items)) / Math.max(1, strip.items.length);
      for (const item of strip.items) {
        const y = strip.y + (strip.h - item.height) / 2;
        const box = { x, y, w: item.width, h: item.height };
        if ('id' in item) {
          const base = p.boxes[item.id];
          base.x = x + item.left;
          base.y = y;
          rims.set(item.id, { box, lane: layer });
        } else {
          // Put the floor's result away from its incoming docks and lock.
          if (item.key === 'result') box.x = width - LABEL - item.width - 3 * EDGE;
          docks.set(item.key, { box, typeKey: item.typeKey });
          rims.set(item.key, { box, lane: layer });
          if (item.typeKey) rims.set(item.typeKey, { box, lane: layer });
        }
        x += item.width + GAP + space;
      }
    }
    const image = buildScene(ctx, wires);
    const machine = image.byId.get(root)!;
    for (const plug of machine.plugs) {
      const dock = docks.get(plug.key);
      if (!dock || !plug.pill) continue;
      const dx = dock.box.x - plug.pill.x, dy = dock.box.y - plug.pill.y;
      plug.pill.x += dx; plug.pill.y += dy;
      plug.at.x += dx; plug.at.y += dy;
      const type = dock.typeKey && plugOf(machine, 'socket', dock.typeKey);
      if (type) { type.at.x += dx; type.at.y += dy; }
      if (plug.key === 'result') plug.missing = false;
    }
    for (const id of children) {
      const v = image.byId.get(id)!;
      const out = plugOf(v, 'outlet', 'out');
      if (out?.side === 'bottom' && v.shape === 'block') {
        out.pill = undefined;
        out.at.y = v.y + v.h;
      }
    }
    const terminal = (end: Wire['from'] | Wire['to'], kind: 'socket' | 'outlet') => {
      const key = portKey(end.port);
      return { plug: plugOf(image.byId.get(end.node), kind, key), rim: rims.get(end.node === root ? key : end.node) };
    };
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
      if (!a.plug || !b.plug || (!a.rim && !b.rim)) continue;
      w.from = a.plug.at; w.to = b.plug.at;
      if (!a.rim || !b.rim) {
        w.path = route(w.from, a.plug.side, w.to, b.plug.side);
        continue;
      }
      const from = strips[a.rim.lane], to = strips[b.rim.lane];
      const across = a.rim.lane - b.rim.lane;
      const gutter = across > 1 || across < 0 ? width - EDGE - TRACK : a.rim.box.x + a.rim.box.w + TRACK;
      const outY = from.y + from.h - track(a.rim.lane, 'out', w.from.x, gutter);
      const inY = to.y + track(b.rim.lane, 'in', gutter, w.to.x);
      w.path = stripRoute(a.plug, b.plug, outY, inY, gutter);
    }
    return image;
  }
  return { minWidth, minHeight, scene };
}

function stripRoute(a: Plug, b: Plug, outY: number, inY: number, gutter: number): Pt[] {
  const from = a.at, to = b.at;
  const start = a.side === 'right' ? { x: from.x + TRACK, y: from.y } : from;
  const end = b.side === 'left' ? { x: to.x - TRACK, y: to.y } : to;
  const bx = b.side === 'left' ? end.x : to.x;
  return [from, start, { x: start.x, y: outY }, { x: gutter, y: outY },
    { x: gutter, y: inY }, { x: bx, y: inY }, { x: end.x, y: end.y }, to];
}
