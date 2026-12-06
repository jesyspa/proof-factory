// The scene: every part, plug and wire at its place on the board, from the
// machine's parts and the presentation's boxes. Nothing here moves anything.
import { portKey } from '../../graph.ts';
import type { NodeId, Wire } from '../../graph.ts';
import type { Pt, Rect } from '../board.ts';
import { K, factor, fnPill, frameOf, inside, layerAt, layerRect, outletPill, portInset, portLayers, portText, portType, regionTop, regionUnit, resultText, resultW, socketTagW, socketText, tagAnchor, tagBox, tagW, tagsWidth, titleWidth, topSockets } from './geometry.ts';
import type { Ctx } from './geometry.ts';
import type { PartInfo, PlugInfo, WireInfo } from './parts.ts';
import { wireWidth } from './routing.ts';
import type { Obstacle } from './routing.ts';
import type { Range } from './visible.ts';
import { Routes } from './routes.ts';
import type { RouteRequest } from './routes.ts';

export type Side = 'top' | 'bottom' | 'left' | 'right';
export interface Plug extends PlugInfo {
  at: Pt;
  side: Side; // the edge it is on; a wire leaves or enters across it
  pill?: Rect; // the bounds of its tag; see `tagOutline`
  tag?: { result: boolean; typeSocket: boolean }; // a zone input's or result's tag
  text?: string;
  caption?: boolean; // a block's or Match's input
  unit?: number; // its scale on the board
}
export interface Part extends PartInfo, Rect {
  depth: number;
  plugs: Plug[];
  floor?: Rect; // a zone's layer 0
  islands: Rect[]; // a zone's layers 2 and up
  banded: boolean; // a zone with a layer 1 band
  unit: number; // its scale on the board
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

// A world point in a part's own coordinates.
export const local = (part: Part, at: Pt): Pt => ({ x: (at.x - part.x) / part.unit, y: (at.y - part.y) / part.unit });

// Input tags standing on an edge from `x` to `x + w` at height `y`, each in
// its own slot unless `at` places it; the spare room is shared out between
// the slots. Every edge that takes inputs lays its tags out here.
export function inputTags(sockets: PlugInfo[], edge: { x: number; y: number; w: number }, caption: boolean, at: (s: PlugInfo) => number | undefined = () => undefined): Plug[] {
  const y = edge.y - K.PILL;
  const extra = Math.max(0, edge.w - tagsWidth(sockets)) / Math.max(1, sockets.length);
  let left = edge.x;
  return sockets.map(s => {
    const slot = socketTagW(s) + 4 + extra, width = Math.min(socketTagW(s), slot - 4);
    const x = at(s), pill = { x: x === undefined ? left + (slot - width) / 2 : x - K.TYPEBOX - (width - K.TYPEBOX - K.SLANT) / 2, y, w: width, h: K.PILL };
    left += slot;
    const anchor = s.sort === undefined ? tagAnchor(pill, 'top') : { x: pill.x + K.TYPEBOX / 2, y };
    return { ...s, at: anchor, side: 'top' as const, pill, text: socketText(s), caption };
  });
}

function blockPlugs(part: PartInfo, w: number, h: number): Plug[] {
  const plugs = inputTags(topSockets(part), { x: 0, y: -frameOf(part), w }, true);
  const fn = part.sockets.find(s => s.socket?.kind === 'fn'), pill = fnPill(part, h);
  if (fn && pill) plugs.push({ ...fn, at: tagAnchor(pill, 'left'), side: 'left', pill, text: socketText(fn), caption: true });
  const out = outletPlug(part, w, h);
  if (out) plugs.push(out);
  return plugs;
}

function outletPlug(part: PartInfo, w: number, h: number): Plug | undefined {
  const out = part.outlets.find(o => o.outlet?.kind === 'out');
  const pill = outletPill(part, w, h);
  if (!out || !pill) return undefined;
  return { ...out, at: tagAnchor(pill.rect, pill.side), side: pill.side, pill: pill.rect, text: pill.text };
}

function zonePlugs(ctx: Ctx, part: PartInfo, w: number, h: number): Plug[] {
  const plugs: Plug[] = [];
  const gapAt = new Map<string, number>();
  const { p } = ctx;
  for (const [r, ports] of portLayers(ctx, part.id)) {
    const above = r > 0 ? p.islands[part.id]?.[r - 1] : undefined;
    const rail = above ?? layerRect(ctx, part.id, r) ?? p.floors[part.id];
    // The statement's inputs above the floor stand small, like its parts.
    const u = regionUnit(ctx, part.id, r), unit = u === 1 ? {} : { unit: u };
    let x = rail.x + portInset(part) * u;
    const y = regionTop(ctx, part.id, r);
    const small = (q: Pt): Pt => ({ x: x + (q.x - x) * u, y: y + (q.y - y) * u });
    for (const o of ports) {
      const type = portType(part, o);
      const text = portText(o), pw = tagW(text);
      const own = { x, y, w: pw, h: K.PILL }, pill = { x, y, w: pw * u, h: K.PILL * u };
      const at = small(tagAnchor(own, 'bottom')), box = tagBox(own, 'bottom');
      plugs.push({ ...o, at, side: 'bottom', pill, text, tag: { result: false, typeSocket: !!type && !type.folded }, ...unit });
      if (type && !type.folded) plugs.push({ ...type, at: small({ x: box.x + box.w / 2, y: box.y + box.h / 2 }), side: 'top', ...unit });
      if (o.outlet?.kind === 'port') gapAt.set(o.outlet.port, at.x);
      x += (pw + 12) * u;
    }
  }
  const floor = p.floors[part.id];
  const result = part.sockets.find(s => s.key === 'result');
  if (result && floor) {
    const type = part.sockets.find(s => s.key === 'resultType');
    const text = resultText(result), pw = resultW(result), x = floor.x + (floor.w - pw) / 2, y = floor.y + floor.h - K.PILL;
    const pill = { x, y, w: pw, h: K.PILL }, box = tagBox(pill, 'top');
    plugs.push({ ...result, at: tagAnchor(pill, 'top'), side: 'top', pill, text, tag: { result: true, typeSocket: !!type && !type.folded } });
    // Its wire comes from above layer 0, so it enters through the band below.
    if (type && !type.folded) plugs.push({ ...type, at: { x: box.x + box.w / 2, y: box.y + box.h / 2 }, side: 'bottom' });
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

export function buildScene(ctx: Ctx, wires: readonly Wire[], routes = new Routes(), routeBudget = Infinity): Scene {
  const { parts, p } = ctx;
  const nodes: Part[] = [];
  const byId = new Map<NodeId, Part>();
  for (const id of parts.order) {
    const info = parts.byId.get(id)!;
    const up = info.holder === undefined ? undefined : byId.get(info.holder);
    const box = p.boxes[id];
    if (!box || (info.holder !== undefined && !up)) continue;
    const outer = up?.unit ?? 1, unit = outer * factor(ctx, id);
    const o = up ? { x: up.x + box.x * outer, y: up.y + box.y * outer } : { x: box.x, y: box.y };
    const rel = info.shape === 'zone' ? zonePlugs(ctx, info, box.w, box.h) : blockPlugs(info, box.w, box.h);
    const floor = p.floors[id];
    const at = (q: Pt): Pt => ({ x: o.x + q.x * unit, y: o.y + q.y * unit });
    const place = (r: Rect): Rect => ({ ...at(r), w: r.w * unit, h: r.h * unit });
    const part: Part = {
      ...info, x: o.x, y: o.y, w: box.w * unit, h: box.h * unit, depth: up ? up.depth + 1 : 0, unit,
      plugs: rel.map(q => ({ ...q, at: at(q.at), ...(q.pill ? { pill: place(q.pill) } : {}), ...(q.unit || unit !== 1 ? { unit: (q.unit ?? 1) * unit } : {}) })),
      ...(floor?.h ? { floor: place(floor) } : {}),
      islands: (p.islands[id] ?? []).map(place),
      banded: !!floor && floor.x > 0,
    };
    nodes.push(part);
    byId.set(id, part);
  }
  const root = nodes[0];
  const bounds = root ? { x: root.x, y: root.y, w: root.w, h: root.h } : { x: 0, y: 0, w: 400, h: 300 };
  // What is drawn: parts and their tags.
  for (const r of nodes.flatMap(v => [v, ...v.plugs.flatMap(q => q.pill ? [q.pill] : [])])) {
    bounds.w = Math.max(bounds.w, r.x + r.w - bounds.x);
    bounds.h = Math.max(bounds.h, r.y + r.h - bounds.y);
  }
  const scene: Scene = { nodes, byId, wires: [], bounds, errors: parts.errors, ctx, range: { lower: 0, upper: Infinity } };
  const requests: RouteRequest[] = [];
  for (const w of wires) {
    const ends = wireEnds(scene, w);
    if (!ends) continue;
    const { from, to, a, b, info } = ends;
    requests.push({ id: w.id, connection: JSON.stringify([from.id, a.key, to.id, b.key]), a, b,
      width: wireWidth(info.carries) * wireUnit(a, b), typeWire: info.carries === 'type',
      ...wireObstacles(nodes, byId, from, a, to, b),
      fallback: () => route(a.at, a.side, b.at, b.side) });
  }
  routes.update(requests, routeBudget);
  return { ...scene, wires: routedWires(scene, wires, routes) };
}

// A wire between two small plugs is drawn small.
export const wireUnit = (a: Plug, b: Plug) => Math.max(a.unit ?? 1, b.unit ?? 1);

function wireEnds({ byId, ctx: { parts } }: Scene, w: Wire) {
  const from = byId.get(w.from.node), to = byId.get(w.to.node);
  const a = plugOf(from, 'outlet', portKey(w.from.port));
  const b = plugOf(to, 'socket', portKey(w.to.port));
  const info = parts.wires.get(w.id);
  if (info && from && to && a && b && !b.capped) return { from, to, a, b, info };
}

export function routedWires(scene: Scene, wires: readonly Wire[], routes: Routes): WireView[] {
  const views: WireView[] = [];
  for (const wire of wires) {
    const path = routes.path(wire.id);
    if (!path) continue;
    const ends = wireEnds(scene, wire);
    if (ends) views.push({ wire, info: ends.info, from: ends.a.at, to: ends.b.at, path });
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
      const r = 6 * (q.unit ?? 1);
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
    // Keep titles clear, but leave the unlabeled rail above Match arms open
    // to wires coming in from the enclosing zone.
    const header = v.shape === 'match' || v.kind === 'arm'
      ? { x: v.x, y: v.y, w: Math.min(headerWidth(v), titleWidth(v) * v.unit), h: (v.shape === 'match' ? K.HEAD : K.TITLE) * v.unit }
      : v.shape === 'zone' && v.kind !== 'machine' ? { x: v.x, y: v.y, w: headerWidth(v), h: K.TITLE * v.unit } : undefined;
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
  const layer = found.layer + layerAt(scene.ctx, found.id, local(found, at));
  if (layer >= scene.range.lower && layer <= scene.range.upper) return found;
}
