// The scene: every part, plug and wire at its place on the board, from the
// machine's parts and the presentation's boxes. Nothing here moves anything.
import type { NodeId, Wire } from '../../graph.ts';
import type { Pt, Rect } from '../board.ts';
import { K, layerRect, pillW, portLayers, portText, regionTop, resultText } from './geometry.ts';
import type { Ctx } from './geometry.ts';
import type { PartInfo, PlugInfo, WireInfo } from './parts.ts';

export type Side = 'top' | 'bottom' | 'left' | 'right';
export interface Plug extends PlugInfo {
  at: Pt;
  side: Side; // the edge it is on; a wire leaves or enters across it
  pill?: Rect; // a zone input's or result's pill, or the type under an outlet
  text?: string; // what the pill says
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
  const plugs: Plug[] = top.map((s, i) => ({ ...s, at: { x: w * (i + 1) / (top.length + 1), y: 0 }, side: 'top' }));
  const fn = part.sockets.find(s => s.socket?.kind === 'fn');
  if (fn) plugs.push({ ...fn, at: { x: 0, y: part.shape === 'match' ? K.HEAD / 2 : h / 2 }, side: 'left' });
  const out = part.outlets.find(o => o.outlet?.kind === 'out');
  if (out) plugs.push(outletPlug(out, part.blueprint, w, h));
  return plugs;
}

function outletPlug(out: PlugInfo, right: boolean, w: number, h: number): Plug {
  const text = out.type ?? '…';
  const pw = Math.min(pillW(text), Math.max(w + 60, 140));
  return right
    ? { ...out, at: { x: w, y: h / 2 }, side: 'right', pill: { x: w + 8, y: h / 2 - K.PILL / 2, w: pw, h: K.PILL }, text }
    : { ...out, at: { x: w / 2, y: h }, side: 'bottom', pill: { x: w / 2 - pw / 2, y: h + 3, w: pw, h: K.PILL }, text };
}

function zonePlugs(ctx: Ctx, part: PartInfo, w: number, h: number): Plug[] {
  const plugs: Plug[] = [];
  const { p } = ctx;
  for (const [r, ports] of portLayers(ctx, part.id)) {
    const area = layerRect(ctx, part.id, r) ?? p.floors[part.id];
    let x = area.x + K.PAD;
    const y = regionTop(ctx, part.id, r) + 8;
    for (const o of ports) {
      const text = portText(o), pw = pillW(text), cx = x + pw / 2;
      const pill = { x, y, w: pw, h: K.PILL };
      plugs.push({ ...o, at: { x: cx, y: y + K.PILL }, side: 'bottom', pill, text });
      const port = o.outlet?.kind === 'port' ? o.outlet.port : '';
      const socket = part.sockets.find(s => (s.socket?.kind === 'type' || s.socket?.kind === 'gap') && s.socket.port === port);
      // A λ's inferred parameter type is not an inlet to fill.
      if (socket?.socket?.kind === 'type') { if (part.kind !== 'lambda' || socket.wireable || socket.wired) plugs.push({ ...socket, at: { x: cx, y }, side: 'top' }); }
      else if (socket) plugs.push({ ...socket, at: { x: cx, y: 0 }, side: 'top' });
      x += pw + 12;
    }
  }
  const floor = p.floors[part.id];
  const result = part.sockets.find(s => s.key === 'result');
  if (result && floor) {
    const text = resultText(result), pw = pillW(text), cx = floor.x + floor.w / 2, y = floor.y + floor.h - K.PILL - 12;
    plugs.push({ ...result, at: { x: cx, y }, side: 'top', pill: { x: cx - pw / 2, y, w: pw, h: K.PILL }, text });
    const type = part.sockets.find(s => s.key === 'resultType');
    if (type) plugs.push({ ...type, at: { x: cx + pw / 2, y: y + K.PILL / 2 }, side: 'right' });
  }
  const out = part.outlets.find(o => o.outlet?.kind === 'out');
  if (out) plugs.push(outletPlug(out, false, w, h));
  return plugs;
}

const stub = (p: Pt, side: Side, d = 12): Pt => side === 'top' ? { x: p.x, y: p.y - d } : side === 'bottom' ? { x: p.x, y: p.y + d }
  : side === 'left' ? { x: p.x - d, y: p.y } : { x: p.x + d, y: p.y };

// An orthogonal path from an outlet to a socket.
export function route(a: Pt, aSide: Side, b: Pt, bSide: Side): Pt[] {
  const a1 = stub(a, aSide), b1 = stub(b, bSide);
  let mid: Pt[];
  if (bSide === 'top') {
    mid = b1.y >= a1.y ? [{ x: a1.x, y: b1.y }, b1] : [a1, { x: Math.max(a1.x, b1.x) + 40, y: a1.y }, { x: Math.max(a1.x, b1.x) + 40, y: b1.y }, b1];
  } else if (bSide === 'left') {
    mid = b1.x >= a1.x && b.y >= a1.y ? [{ x: a1.x, y: b.y }] : [a1, { x: b1.x, y: a1.y }, b1];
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
  for (const w of wires) {
    const a = plugOf(byId.get(w.from.node), 'outlet', w.from.port.kind === 'out' ? 'out' : `port:${w.from.port.port}`);
    const key = w.to.port.kind === 'arg' || w.to.port.kind === 'index' ? `${w.to.port.kind}:${w.to.port.index}`
      : w.to.port.kind === 'type' || w.to.port.kind === 'gap' ? `${w.to.port.kind}:${w.to.port.port}` : w.to.port.kind;
    const b = plugOf(byId.get(w.to.node), 'socket', key);
    const info = parts.wires.get(w.id);
    if (!a || !b || !info || b.capped) continue;
    views.push({ wire: w, info, from: a.at, to: b.at, path: route(a.at, a.side, b.at, b.side) });
  }
  const root = nodes[0];
  const bounds = root ? { x: root.x, y: root.y, w: root.w, h: root.h } : { x: 0, y: 0, w: 400, h: 300 };
  for (const v of nodes) {
    bounds.w = Math.max(bounds.w, v.x + v.w + 200 - bounds.x);
    bounds.h = Math.max(bounds.h, v.y + v.h + 40 - bounds.y);
  }
  return { nodes, byId, wires: views, bounds, errors: parts.errors, ctx };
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
