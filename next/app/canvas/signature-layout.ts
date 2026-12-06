import { portKey } from '../../graph.ts';
import type { NodeId, Wire } from '../../graph.ts';
import type { Pt, Rect } from '../board.ts';
import { arrange, extent, layerOfPart } from './geometry.ts';
import type { Ctx } from './geometry.ts';
import { remember, routeAround, wireWidth } from './routing.ts';
import type { Obstacle, Track } from './routing.ts';
import { buildScene, plugOf, route } from './scene.ts';
import type { Plug, Side } from './scene.ts';

export const SIGNATURE_HEADER = 42, SIGNATURE_EDGE = 10;
const GAP = 24, BLOCK_H = 24, TRACK = 8;
// Wires run straight from the outline down to here, past the port names.
export const SIGNATURE_LEAD = 26;
const EDGE = SIGNATURE_EDGE, TITLE = SIGNATURE_HEADER;

// Where the block's own ports meet its outline, in chart coordinates: each
// input's port and the box of its name, and where the result tag joins.
export interface Boundary {
  inputs: { x: number; name: Rect }[];
  output: { at: Pt; side: 'bottom' | 'right' };
}

// The root has no body: only the declaration's type computations go on the
// chart, wired to the outline where the block's ports are. A port whose value
// other types use sends it from the right of its port and takes its own type
// at the left.
export function signatureLayout(ctx: Ctx, root: NodeId, wires: readonly Wire[], argumentIds: string[]) {
  arrange(ctx, root);
  const { p, parts } = ctx;
  const children = [...(ctx.children.get(root) ?? [])].sort((a, b) => p.boxes[a].y - p.boxes[b].y || p.boxes[a].x - p.boxes[b].x);
  const rows: { width: number; height: number; id: NodeId; left: number }[][] = [[]];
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
  const targets = new Map(wires.flatMap(w => w.to.node !== root ? []
    : w.to.port.kind === 'type' ? [[w.from.node, argumentIds.indexOf(w.to.port.port)] as const]
    : w.to.port.kind === 'resultType' ? [[w.from.node, argumentIds.length / 2] as const] : []));
  const top = Math.max(1, rows.length - 1);
  const layers = Array.from({ length: top }, (_, i) => {
    const row = rows[i + 1] ?? [];
    const byId = new Map(row.map(item => [item.id, item]));
    const items: typeof row = [];
    const place = (id: NodeId) => {
      const item = byId.get(id);
      if (!item) return;
      byId.delete(id);
      for (const w of wires) if (w.to.node === id) place(w.from.node);
      items.push(item);
    };
    // Keep producers before their consumers while laying each row out roughly
    // in the same order as the pins it feeds.
    for (const item of [...row].sort((a, b) => (targets.get(a.id) ?? Infinity) - (targets.get(b.id) ?? Infinity))) place(item.id);
    return { items, height: Math.max(30, ...items.map(item => item.height + 2 * TRACK)) };
  });
  const minHeight = TITLE + EDGE + layers.reduce((sum, layer) => sum + layer.height, 0);
  const contentsWidth = (items: typeof rows[number]) => items.reduce((sum, item) => sum + item.width + GAP, 0);
  const minWidth = Math.max(240, ...layers.map(l => contentsWidth(l.items) + 4 * EDGE));
  const used = new Set(wires.flatMap(w => w.from.node === root && w.from.port.kind === 'port' ? [w.from.port.port] : []));

  // Moves each block toward the middle of what it is wired to, so a type
  // sits under the ports it feeds, keeping blocks in a row apart.
  function spread(strips: { items: typeof rows[number] }[], width: number, boundary: Boundary) {
    const pin = new Map(argumentIds.map((id, i) => [id, boundary.inputs[i]?.x]));
    const centre = (id: NodeId) => p.boxes[id] && p.boxes[id].x + p.boxes[id].w / 2;
    const ends = (id: NodeId) => wires.flatMap(w => {
      if (w.from.node === id) {
        if (w.to.node !== root) return [centre(w.to.node)];
        if (w.to.port.kind === 'type') return [pin.get(w.to.port.port)];
        return w.to.port.kind === 'resultType' && boundary.output.side === 'bottom' ? [boundary.output.at.x] : [];
      }
      if (w.to.node !== id) return [];
      return [w.from.node === root && w.from.port.kind === 'port' ? pin.get(w.from.port.port) : centre(w.from.node)];
    }).filter((x): x is number => x !== undefined);
    const lo = 2 * EDGE, hi = width - 2 * EDGE;
    for (let round = 0; round < 6; round++) for (const { items } of strips) {
      const want = items.map(item => {
        const xs = ends(item.id);
        const left = (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : centre(item.id)) - item.width / 2;
        return { item, left };
      }).sort((a, b) => a.left - b.left);
      for (let i = 0, edge = lo; i < want.length; i++) {
        want[i].left = Math.max(want[i].left, edge);
        edge = want[i].left + want[i].item.width + GAP;
      }
      for (let i = want.length - 1, edge = hi; i >= 0; i--) {
        want[i].left = Math.max(lo, Math.min(want[i].left, edge - want[i].item.width));
        edge = want[i].left - GAP;
      }
      for (const { item, left } of want) p.boxes[item.id].x = left + item.left;
    }
  }

  function scene(width: number, height: number, boundary: Boundary) {
    let nextY = TITLE;
    const extraH = (height - minHeight) / layers.length;
    const strips = layers.map(({ items, height }) => ({ items, h: height + extraH, y: 0 }));
    for (let i = strips.length - 1; i >= 0; i--) {
      strips[i].y = nextY;
      nextY += strips[i].h;
    }
    p.boxes[root] = { x: 0, y: 0, w: width, h: height };
    p.islands[root] = [];
    // buildScene needs a result tag to resolve resultType. Move that terminal
    // to the rim before routing; this placeholder is never rendered. At x 0
    // the chart has no layer bands.
    p.floors[root] = { x: 0, y: height - EDGE, w: width, h: 0 };
    for (const strip of strips) {
      let x = 2 * EDGE;
      const available = width - x - 2 * EDGE;
      const space = Math.max(0, available - contentsWidth(strip.items)) / Math.max(1, strip.items.length);
      x += space / 2;
      for (const { id, width: w, height: h, left } of strip.items) {
        const y = strip.y + (strip.h - h) / 2;
        p.boxes[id].x = x + left;
        p.boxes[id].y = y;
        x += w + GAP + space;
      }
    }
    spread(strips, width, boundary);
    const image = buildScene(ctx, wires);
    const machine = image.byId.get(root)!;
    const place = (kind: 'socket' | 'outlet', key: string, at: Pt, side: Side) => {
      const q = plugOf(machine, kind, key);
      if (q) { q.at = at; q.side = side; }
      return q;
    };
    const tags = argumentIds.flatMap((id, i) => {
      const pin = boundary.inputs[i];
      if (!pin) return [];
      const shift = used.has(id) ? 3 : 0;
      const value = place('outlet', `port:${id}`, { x: pin.x + shift, y: SIGNATURE_LEAD }, 'bottom');
      const type = place('socket', `type:${id}`, { x: pin.x - shift, y: SIGNATURE_LEAD }, 'bottom');
      return [{ box: pin.name, value, type }];
    });
    const { output } = boundary;
    const right = output.side === 'right';
    const margin = 6;
    const room = { x: margin, y: SIGNATURE_LEAD - 4, w: width - 2 * margin, h: height - SIGNATURE_LEAD + 4 - margin };
    const result = place('socket', 'resultType', right ? { ...output.at, x: width - margin }
      : { ...output.at, y: height - margin }, right ? 'left' : 'top');
    const blocks = children.map(id => image.byId.get(id)!);
    // A block's result leaves on the side that faces what uses it: up to the
    // inputs, down to the result or lower blocks, or sideways to both or when
    // its arguments take the top.
    for (const v of blocks) {
      const out = plugOf(v, 'outlet', 'out');
      if (out?.side !== 'bottom' || v.shape !== 'block') continue;
      out.pill = undefined;
      const ys = image.wires.filter(w => w.wire.from.node === v.id && portKey(w.wire.from.port) === 'out').map(w => {
        const to = image.byId.get(w.wire.to.node);
        return to && plugOf(to, 'socket', portKey(w.wire.to.port))?.at.y;
      }).filter(y => y !== undefined);
      const up = ys.some(y => y < v.y), down = ys.some(y => y > v.y + v.h);
      if (up && (down || v.plugs.some(q => q.socket && q.side === 'top'))) {
        out.at = { x: v.x + v.w, y: v.y + v.h / 2 };
        out.side = 'right';
      } else if (up) {
        out.at.y = v.y;
        out.side = 'top';
      } else out.at.y = v.y + v.h;
    }
    const tracks: Track[] = [];
    for (const w of image.wires) {
      const from = image.byId.get(w.wire.from.node), to = image.byId.get(w.wire.to.node);
      if ((from !== machine && from?.holder !== root) || (to !== machine && to?.holder !== root)) continue;
      const a = plugOf(from, 'outlet', portKey(w.wire.from.port));
      const b = plugOf(to, 'socket', portKey(w.wire.to.port));
      if (!a || !b) continue;
      const obstacles: Obstacle[] = tags.map(({ box }) => ({ box }));
      for (const v of blocks) {
        const terminal = v === from ? a : v === to ? b : undefined;
        const pad = v.blueprint && v.shape === 'block' ? 6 : 0;
        obstacles.push({ box: { x: v.x - pad, y: v.y - pad, w: v.w + 2 * pad, h: v.h + 2 * pad }, terminal });
        for (const q of v.plugs) {
          if (q.pill && !q.caption) obstacles.push({ box: q.pill, terminal: q === terminal ? terminal : undefined });
        }
      }
      const stroke = wireWidth(w.info.carries);
      const path = routeAround(a, b, stroke, obstacles, tracks, room) ?? route(a.at, a.side, b.at, b.side);
      tracks.push(...remember(path, stroke, a));
      // Only the leads of the real ports should touch the outline.
      w.from = tags.some(tag => tag.value === a) ? { x: a.at.x, y: 0 } : a.at;
      w.to = b === result ? output.at : tags.some(tag => tag.type === b) ? { x: b.at.x, y: 0 } : b.at;
      w.path = [...(w.from === a.at ? [] : [w.from]), ...path, ...(w.to === b.at ? [] : [w.to])];
    }
    machine.plugs = [];
    machine.floor = undefined;
    return image;
  }
  return { minWidth, minHeight, scene };
}
