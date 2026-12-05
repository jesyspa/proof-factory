// The scene: every part, plug and wire at its place on the board, from the
// machine's parts and the presentation's boxes. Nothing here moves anything.
import { portKey } from '../../graph.ts';
import type { NodeId, Wire } from '../../graph.ts';
import type { Pt, Rect } from '../board.ts';
import { K, inside, layerRect, outletPill, portLayers, portText, portType, regionTop, resultText, resultW, socketName, socketTagWidth, tagW } from './geometry.ts';
import type { Ctx } from './geometry.ts';
import type { PartInfo, PlugInfo, WireInfo } from './parts.ts';
import { remember, routeAround, wireWidth } from './routing.ts';
import type { Obstacle, Track } from './routing.ts';

export type Side = 'top' | 'bottom' | 'left' | 'right';
export interface Plug extends PlugInfo {
  at: Pt;
  side: Side; // the edge it is on; a wire leaves or enters across it
  pill?: Rect; // an outlet type pill or the bounds of a zone tag
  tag?: { result: boolean; typed: boolean };
  text?: string;
  caption?: boolean; // a block socket's name and type, inset in its edge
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
  ctx: Ctx;
}

const shift = (r: Rect, o: Pt): Rect => ({ x: r.x + o.x, y: r.y + o.y, w: r.w, h: r.h });

function blockPlugs(part: PartInfo, w: number, h: number): Plug[] {
  const top = part.sockets.filter(s => s.socket?.kind !== 'fn');
  const spacing = w / (top.length + 1);
  const plugs: Plug[] = top.map((s, i) => {
    const width = Math.min(socketTagWidth(s), spacing - 4), x = spacing * (i + 1);
    const text = s.socket?.kind === 'arg' && width < 42 ? `#${s.socket.index + 1}` : socketName(s);
    return { ...s, at: { x, y: 0 }, side: 'top', pill: { x: x - width / 2, y: 0, w: width, h: K.PILL }, text, caption: true };
  });
  const fn = part.sockets.find(s => s.socket?.kind === 'fn');
  if (fn) {
    const width = Math.min(socketTagWidth(fn), w / 2 - 4);
    plugs.push({ ...fn, at: { x: 0, y: h / 2 }, side: 'left', pill: { x: 0, y: h / 2, w: width, h: K.PILL }, text: width < 60 ? 'fn' : socketName(fn), caption: true });
  }
  const out = outletPlug(part, w, h);
  if (out) plugs.push(out);
  return plugs;
}

function outletPlug(part: PartInfo, w: number, h: number): Plug | undefined {
  const out = part.outlets.find(o => o.outlet?.kind === 'out');
  const pill = outletPill(part, w, h);
  if (!out || !pill) return undefined;
  const { rect: r, right, text } = pill;
  return { ...out, at: right ? { x: r.x + r.w, y: h / 2 } : { x: w / 2, y: r.y + r.h }, side: right ? 'right' : 'bottom', pill: r, text };
}

function zonePlugs(ctx: Ctx, part: PartInfo, w: number, h: number): Plug[] {
  const plugs: Plug[] = [];
  const { p } = ctx;
  for (const [r, ports] of portLayers(ctx, part.id)) {
    const area = layerRect(ctx, part.id, r) ?? p.floors[part.id];
    const arm = part.kind === 'arm';
    let x = area.x + (arm ? K.TITLE_INSET : K.PAD);
    const y = regionTop(ctx, part.id, r) + (arm ? 0 : 8);
    for (const o of ports) {
      const type = portType(part, o);
      const text = portText(o), pw = tagW(text, !!type);
      const cx = x + (pw - K.SLANT + (type ? K.TYPEBOX : 0)) / 2;
      const pill = { x, y, w: pw, h: K.PILL };
      plugs.push({ ...o, at: { x: cx, y: y + K.PILL }, side: 'bottom', pill, text, tag: { result: false, typed: !!type } });
      if (type) plugs.push({ ...type, at: { x: x + K.TYPEBOX / 2, y: y + K.PILL / 2 }, side: 'top' });
      const port = o.outlet?.kind === 'port' ? o.outlet.port : '';
      const gap = part.sockets.find(s => s.socket?.kind === 'gap' && s.socket.port === port);
      if (gap) plugs.push({ ...gap, at: { x: cx, y: 0 }, side: 'top' });
      x += pw + 12;
    }
  }
  const floor = p.floors[part.id];
  const result = part.sockets.find(s => s.key === 'result');
  if (result && floor) {
    const type = part.sockets.find(s => s.key === 'resultType');
    const text = resultText(result), pw = resultW(part, result), x = floor.x + (floor.w - pw) / 2, y = floor.y + floor.h - K.PILL;
    const cx = x + (pw - K.SLANT + (type ? K.TYPEBOX : 0)) / 2;
    plugs.push({ ...result, at: { x: cx, y }, side: 'top', pill: { x, y, w: pw, h: K.PILL }, text, tag: { result: true, typed: !!type } });
    if (type) plugs.push({ ...type, at: { x: x + K.TYPEBOX / 2, y: y + K.PILL / 2 }, side: 'top' });
  }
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

export function buildScene(ctx: Ctx, wires: readonly Wire[]): Scene {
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
      ...(floor ? { floor: shift(floor, o) } : {}),
      islands: (p.islands[id] ?? []).map(r => shift(r, o)),
      banded: !!floor && floor.x > 0,
    };
    nodes.push(part);
    byId.set(id, part);
  }
  const views: WireView[] = [];
  const tracks: Track[] = [];
  for (const w of wires) {
    const from = byId.get(w.from.node), to = byId.get(w.to.node);
    const a = plugOf(from, 'outlet', portKey(w.from.port));
    const b = plugOf(to, 'socket', portKey(w.to.port));
    const info = parts.wires.get(w.id);
    if (!from || !to || !a || !b || !info || b.capped) continue;
    const { obstacles, room } = wireObstacles(nodes, byId, from, a, to, b);
    const width = wireWidth(info.carries);
    const nearby = room ? tracks.filter(t => t.axis === 0
      ? t.lane >= room.y && t.lane <= room.y + room.h && t.hi >= room.x && t.lo <= room.x + room.w
      : t.lane >= room.x && t.lane <= room.x + room.w && t.hi >= room.y && t.lo <= room.y + room.h) : tracks;
    const path = routeAround(a, b, width, obstacles, nearby, room) ?? route(a.at, a.side, b.at, b.side);
    tracks.push(...remember(path, width, a));
    views.push({ wire: w, info, from: a.at, to: b.at, path });
  }
  const root = nodes[0];
  const bounds = root ? { x: root.x, y: root.y, w: root.w, h: root.h } : { x: 0, y: 0, w: 400, h: 300 };
  for (const v of nodes) {
    bounds.w = Math.max(bounds.w, v.x + v.w + 200 - bounds.x);
    bounds.h = Math.max(bounds.h, v.y + v.h + 40 - bounds.y);
  }
  return { nodes, byId, wires: views, bounds, errors: parts.errors, ctx };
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
  return { obstacles, room };
}

export function plugOf(part: Part | undefined, kind: 'socket' | 'outlet', key: string): Plug | undefined {
  return part?.plugs.find(q => q.key === key && (kind === 'socket' ? !!q.socket : !!q.outlet));
}

// The innermost zone or Match at a world point, leaving out `skip` and what is in it.
export function holderAt(scene: Scene, at: Pt, skip: ReadonlySet<NodeId> = new Set()): Part | undefined {
  let found: Part | undefined;
  const inSkip = (v: Part): boolean => skip.has(v.id) || (v.holder !== undefined && !!scene.byId.get(v.holder) && inSkip(scene.byId.get(v.holder)!));
  for (const v of scene.nodes) {
    if (v.shape !== 'zone' || inSkip(v)) continue;
    if (at.x >= v.x && at.x <= v.x + v.w && at.y >= v.y && at.y <= v.y + v.h && (!found || v.depth >= found.depth)) found = v;
  }
  return found;
}
