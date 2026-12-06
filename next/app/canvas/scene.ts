// The scene: every part, plug and wire at its place on the board, from the
// machine's parts and the presentation's boxes. Nothing here moves anything.
import { portKey } from '../../graph.ts';
import type { NodeId, Wire } from '../../graph.ts';
import type { Pt, Rect } from '../board.ts';
import { K, frameOf, inside, layerAt, layerRect, outletPill, portInset, portLayers, portText, portType, regionTop, resultText, resultW, socketTagW, socketText, tagAnchor, tagW, tagsWidth } from './geometry.ts';
import type { Ctx } from './geometry.ts';
import type { PartInfo, PlugInfo, WireInfo } from './parts.ts';
import { remember, routeAround, wireWidth } from './routing.ts';
import type { Obstacle, Track } from './routing.ts';
import type { Range } from './visible.ts';
import type { Routes } from './routes.ts';

export type Side = 'top' | 'bottom' | 'left' | 'right';
export interface Plug extends PlugInfo {
  at: Pt;
  side: Side; // the edge it is on; a wire leaves or enters across it
  pill?: Rect; // the bounds of its tag; see `tagOutline`
  tag?: { result: boolean; typed: boolean }; // a zone input's or result's tag
  text?: string;
  caption?: boolean; // a block's or Match's input; signature charts leave out its tag
}
export interface Part extends PartInfo, Rect {
  depth: number;
  plugs: Plug[];
  floor?: Rect; // a zone's layer 0
  islands: Rect[]; // a zone's layers 2 and up
  banded: boolean; // a zone with a layer 1 band
}
export interface WireView { wire: Wire; info: WireInfo; from: Pt; to: Pt; path: Pt[] }
export interface Scene {
  nodes: Part[]; // outermost first
  byId: Map<NodeId, Part>;
  wires: WireView[];
  bounds: Rect;
  errors: string[];
  ctx: Ctx; // full geometry, including the hidden layers
  range: Range;
  full?: Scene;
}

const shift = (r: Rect, o: Pt): Rect => ({ x: r.x + o.x, y: r.y + o.y, w: r.w, h: r.h });

// Input tags standing on an edge from `x` to `x + w` at height `y`, each in
// its own slot unless `at` places it; the spare room is shared out between
// the slots. Every edge that takes inputs lays its tags out here.
export function inputTags(sockets: PlugInfo[], edge: { x: number; y: number; w: number }, caption: boolean, at: (s: PlugInfo) => number | undefined = () => undefined): Plug[] {
  const y = edge.y - K.PILL;
  const extra = Math.max(0, edge.w - tagsWidth(sockets)) / Math.max(1, sockets.length);
  let left = edge.x;
  return sockets.map(s => {
    const slot = socketTagW(s) + 4 + extra, width = Math.min(socketTagW(s), slot - 4);
    const x = at(s), pill = { x: x === undefined ? left + (slot - width) / 2 : x - (width - K.SLANT) / 2, y, w: width, h: K.PILL };
    left += slot;
    return { ...s, at: tagAnchor(pill, false, true), side: 'top' as const, pill, text: socketText(s), caption };
  });
}

function blockPlugs(part: PartInfo, w: number, h: number): Plug[] {
  const plugs = inputTags(part.sockets, { x: 0, y: -frameOf(part), w }, true);
  const out = outletPlug(part, w, h);
  if (out) plugs.push(out);
  return plugs;
}

function outletPlug(part: PartInfo, w: number, h: number): Plug | undefined {
  const out = part.outlets.find(o => o.outlet?.kind === 'out');
  const pill = outletPill(part, w, h);
  if (!out || !pill) return undefined;
  return { ...out, at: tagAnchor(pill.rect, false, false), side: 'bottom', pill: pill.rect, text: pill.text };
}

function zonePlugs(ctx: Ctx, part: PartInfo, w: number, h: number): Plug[] {
  const plugs: Plug[] = [];
  const gapAt = new Map<string, number>();
  const { p } = ctx;
  for (const [r, ports] of portLayers(ctx, part.id)) {
    const above = r > 0 ? p.islands[part.id]?.[r - 1] : undefined;
    const rail = above ?? layerRect(ctx, part.id, r) ?? p.floors[part.id];
    let x = rail.x + portInset(part);
    const y = regionTop(ctx, part.id, r);
    for (const o of ports) {
      const type = portType(part, o);
      const text = portText(o), pw = tagW(text, !!type);
      const pill = { x, y, w: pw, h: K.PILL }, at = tagAnchor(pill, !!type, false);
      plugs.push({ ...o, at, side: 'bottom', pill, text, tag: { result: false, typed: !!type } });
      if (type) plugs.push({ ...type, at: { x: x + K.TYPEBOX / 2, y: y + K.PILL / 2 }, side: 'top' });
      if (o.outlet?.kind === 'port') gapAt.set(o.outlet.port, at.x);
      x += pw + 12;
    }
  }
  const floor = p.floors[part.id];
  const result = part.sockets.find(s => s.key === 'result');
  if (result && floor) {
    const type = part.sockets.find(s => s.key === 'resultType');
    const text = resultText(result), pw = resultW(part, result), x = floor.x + (floor.w - pw) / 2, y = floor.y + floor.h - K.PILL;
    const pill = { x, y, w: pw, h: K.PILL };
    plugs.push({ ...result, at: tagAnchor(pill, !!type, true), side: 'top', pill, text, tag: { result: true, typed: !!type } });
    // Its wire comes from above layer 0, so it enters through the band below.
    if (type) plugs.push({ ...type, at: { x: x + K.TYPEBOX / 2, y: y + K.PILL / 2 }, side: 'bottom' });
  }
  // A λ's gap takes its input's value from outside, above the input's tag.
  const gaps = part.sockets.filter(s => s.socket?.kind === 'gap');
  plugs.push(...inputTags(gaps, { x: 0, y: 0, w }, false, s => s.socket?.kind === 'gap' ? gapAt.get(s.socket.port) : undefined));
  const out = outletPlug(part, w, h);
  if (out) plugs.push(out);
  return plugs;
}

const stub = (p: Pt, side: Side, d = 12): Pt => side === 'top' ? { x: p.x, y: p.y - d } : side === 'bottom' ? { x: p.x, y: p.y + d }
  : side === 'left' ? { x: p.x - d, y: p.y } : { x: p.x + d, y: p.y };

// A quick preview, also used when an overlap leaves no clear committed path.
export function route(a: Pt, aSide: Side, b: Pt, bSide: Side): Pt[] {
  const a1 = stub(a, aSide), b1 = stub(b, bSide);
  let mid: Pt[];
  if (bSide === 'top') {
    if (aSide !== 'bottom' || b1.y >= a.y + 4) {
      mid = aSide === 'bottom' ? [{ x: a.x, y: b1.y }, b1] : [a1, { x: a1.x, y: b1.y }, b1];
    } else {
      const x = Math.max(a1.x, b1.x) + 16;
      mid = [a1, { x, y: a1.y }, { x, y: b1.y }, b1];
    }
  } else if (bSide === 'left') {
    const y = b.y - K.BH / 2 - 12;
    if (aSide !== 'bottom' || y >= a.y + 4) {
      mid = aSide === 'bottom' ? [{ x: a.x, y }, { x: b1.x, y }, b1] : [a1, { x: a1.x, y }, { x: b1.x, y }, b1];
    } else {
      const x = Math.max(a1.x, b.x) + 16;
      mid = [a1, { x, y: a1.y }, { x, y }, { x: b1.x, y }, b1];
    }
  } else {
    mid = [a1, { x: b1.x, y: a1.y }, b1];
  }
  const pts = [a, ...mid, b];
  return pts.filter((q, i) => i === 0 || q.x !== pts[i - 1].x || q.y !== pts[i - 1].y);
}

export function buildScene(ctx: Ctx, wires: readonly Wire[], routes?: Routes): Scene {
  const { parts, p } = ctx;
  const nodes: Part[] = [];
  const byId = new Map<NodeId, Part>();
  for (const id of parts.order) {
    const info = parts.byId.get(id)!;
    const up = info.holder === undefined ? undefined : byId.get(info.holder);
    const box = p.boxes[id];
    if (!box || (info.holder !== undefined && !up)) continue;
    const o = up ? { x: up.x + box.x, y: up.y + box.y } : { x: box.x, y: box.y };
    const rel = info.shape === 'zone' ? zonePlugs(ctx, info, box.w, box.h) : blockPlugs(info, box.w, box.h);
    const floor = p.floors[id];
    const part: Part = {
      ...info, x: o.x, y: o.y, w: box.w, h: box.h, depth: up ? up.depth + 1 : 0,
      plugs: rel.map(q => ({ ...q, at: { x: q.at.x + o.x, y: q.at.y + o.y }, ...(q.pill ? { pill: shift(q.pill, o) } : {}) })),
      ...(floor?.h ? { floor: shift(floor, o) } : {}),
      islands: (p.islands[id] ?? []).map(r => shift(r, o)),
      banded: !!floor && floor.x > 0,
    };
    nodes.push(part);
    byId.set(id, part);
  }
  const root = nodes[0];
  const bounds = root ? { x: root.x, y: root.y, w: root.w, h: root.h } : { x: 0, y: 0, w: 400, h: 300 };
  for (const v of nodes) {
    bounds.w = Math.max(bounds.w, v.x + v.w + 200 - bounds.x);
    bounds.h = Math.max(bounds.h, v.y + v.h + 40 - bounds.y);
  }
  const scene: Scene = { nodes, byId, wires: [], bounds, errors: parts.errors, ctx, range: { lower: 0, upper: Infinity } };
  return { ...scene, wires: routeWires(scene, wires, routes) };
}

// Routes in order: each routed wire is a track the later ones keep clear of.
// With `routes`, reuses what it can and finishes what time allows.
export function routeWires({ nodes, byId, ctx: { parts } }: Scene, wires: readonly Wire[], routes?: Routes): WireView[] {
  const views: WireView[] = [];
  const tracks: Track[] = [];
  routes?.keep(wires.map(w => w.id));
  for (const w of wires) {
    const from = byId.get(w.from.node), to = byId.get(w.to.node);
    const a = plugOf(from, 'outlet', portKey(w.from.port));
    const b = plugOf(to, 'socket', portKey(w.to.port));
    const info = parts.wires.get(w.id);
    if (!info || !from || !to || !a || !b || b.capped) continue;
    const { obstacles, room } = wireObstacles(nodes, byId, from, a, to, b);
    const width = wireWidth(info.carries);
    const nearby = room ? tracks.filter(t => t.axis === 0
      ? t.lane >= room.y && t.lane <= room.y + room.h && t.hi >= room.x && t.lo <= room.x + room.w
      : t.lane >= room.x && t.lane <= room.x + room.w && t.hi >= room.y && t.lo <= room.y + room.h) : tracks;
    const routed = routes ? routes.path(w.id, { a, b, width, obstacles, tracks: nearby, room })
      : routeAround(a, b, width, obstacles, nearby, room);
    // A wire still being routed waits for its path rather than cut through tags and blocks.
    if (!routed && routes?.waiting(w.id)) continue;
    const path = routed ?? route(a.at, a.side, b.at, b.side);
    tracks.push(...remember(path, width, a));
    views.push({ wire: w, info, from: a.at, to: b.at, path });
  }
  return views;
}

function wireObstacles(nodes: Part[], byId: Map<NodeId, Part>, from: Part, a: Plug, to: Part, b: Plug) {
  // Only a zone that contains an endpoint can be entered. For a plug on
  // the outside edge (including a zone's outlet), its own part stays solid.
  const enclosing = (v: Part, internal: boolean) => {
    const chain: Part[] = [];
    for (let p = internal ? v : byId.get(v.holder!); p; p = byId.get(p.holder!)) chain.push(p);
    return chain;
  };
  const start = enclosing(from, a.outlet?.kind === 'port');
  const end = enclosing(to, to.shape === 'zone' && b.socket?.kind !== 'gap');
  const open = new Set([...start, ...end]);
  const room = start.find(p => end.includes(p));
  const obstacles: Obstacle[] = [];
  for (const v of nodes) {
    if (!open.has(v)) {
      if (v.holder !== undefined && !open.has(byId.get(v.holder)!)) continue;
      const pad = v.shape === 'block' && v.blueprint ? 7 : 0;
      obstacles.push({ box: { x: v.x - pad, y: v.y - pad, w: v.w + 2 * pad, h: v.h + 2 * pad },
        terminal: v === from ? a : v === to ? b : undefined });
    }
    for (const q of v.plugs) {
      // Inside an unrelated container its own outline already protects these.
      const r = 6;
      const plug = { x: q.at.x - r, y: q.at.y - r, w: r * 2, h: r * 2 };
      const hidden = (box: Rect) => !open.has(v) && v !== from && v !== to && inside(v, box) && inside(v, { x: box.x + box.w, y: box.y + box.h });
      if (q.pill && !hidden(q.pill)) {
        const terminal = v === from && inside(q.pill, a.at) ? a : v === to && inside(q.pill, b.at) ? b : undefined;
        obstacles.push({ box: q.pill, terminal });
      }
      if (!hidden(plug)) obstacles.push({ box: plug, terminal: q === a ? a : q === b ? b : undefined });
    }
  }
  for (const v of open) {
    // A title band or Match header is solid; walls keep a wire at a distance.
    const header = v.shape === 'match' ? { x: v.x, y: v.y, w: v.w, h: K.HEAD } : v.shape === 'zone' ? { x: v.x, y: v.y, w: headerWidth(v), h: K.TITLE } : undefined;
    if (header && !inside(header, a.at) && !inside(header, b.at)) obstacles.push({ box: header });
    for (const r of [v, ...(v.floor ? [v.floor] : []), ...v.islands]) obstacles.push(...edges(r).map(box => ({ box })));
  }
  return { obstacles, room };
}

// The width of a zone's title band, up to the island beside it.
export const headerWidth = (v: Part) => v.islands[0]?.y === v.y ? v.islands[0].x - v.x : v.w;

// A rectangle's sides, as zero-width boxes: they can be crossed, but only kept clear of.
const edges = ({ x, y, w, h }: Rect): Rect[] => [
  { x, y, w, h: 0 }, { x, y: y + h, w, h: 0 }, { x, y, w: 0, h }, { x: x + w, y, w: 0, h },
];

export function plugOf(part: Part | undefined, kind: 'socket' | 'outlet', key: string): Plug | undefined {
  return part?.plugs.find(q => q.key === key && (kind === 'socket' ? !!q.socket : !!q.outlet));
}

// The innermost zone or Match at a world point, leaving out `skip` and what is in it.
export function holderAt(scene: Scene, at: Pt, skip: ReadonlySet<NodeId> = new Set()): Part | undefined {
  let found: Part | undefined;
  const full = scene.full ?? scene;
  const inSkip = (v: Part): boolean => skip.has(v.id) || (v.holder !== undefined && !!full.byId.get(v.holder) && inSkip(full.byId.get(v.holder)!));
  for (const v of full.nodes) {
    if (v.shape !== 'zone' || inSkip(v)) continue;
    if (at.x >= v.x && at.x <= v.x + v.w && at.y >= v.y && at.y <= v.y + v.h && (!found || v.depth >= found.depth)) found = v;
  }
  if (!found || !scene.byId.has(found.id)) return;
  const layer = found.layer + layerAt(scene.ctx, found.id, { x: at.x - found.x, y: at.y - found.y });
  if (layer >= scene.range.lower && layer <= scene.range.upper) return found;
}
