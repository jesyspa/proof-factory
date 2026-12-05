// Geometry: sizes, layer regions, the arrangement of a fresh board, and the
// least change that keeps a board consistent after an edit.
//
// Seen from above, a zone's layer 0 is its floor; layer 1 is the rest of the
// zone under its title, a band around the floor that is widest above it;
// layers 2 and up are islands standing above the floor. A zone without parts
// or inputs above its own layer has no band. Inputs sit at the top of their
// layer and the result at the bottom of the floor.
import type { NodeId } from '../../graph.ts';
import type { Presentation, Pt, Rect, Size } from '../board.ts';
import type { PartInfo, Parts, PlugInfo } from './parts.ts';

export const K = {
  BH: 40, // a block's height
  BW: 84, // a block's least width
  SOCK: 30, // the spacing of sockets on an edge
  PILL: 20, // a type pill's height
  BUILD_W: 128, // room beside the function socket for the title
  BUILD_H: 56, // leaves a margin below the function socket
  BUILD_OUTSET: 6, // between a Build and its output pill
  TITLE: 26, // a zone's title band
  TITLE_INSET: 9, // aligns the title and arm input tags
  PAD: 22, // a region's margin, wide enough for a wire
  BAND: 30, // layer 1's band beside and below the floor
  GAPX: 30, // between blocks in a row
  GAPY: 66, // between rows: the outlet pill and a wire run
  PORTS: 56, // the input tags and the first row's wire lanes
  RESULT: 46, // the row of the result tag at a floor's bottom
  HEAD: 40, // a Match's header
  ARM_FRAME: 2, // inside the Match outline
  ARM_FOOT: 5, // shared inset below the two arm results
  ARM_GUTTER: 24, // piping space between arm columns
  CHAR: 7.4, // the advance of a 12 px monospace character
  TYPEBOX: 20, // a port tag's type socket compartment
  SLANT: 10, // a port tag's slanted end
  LABEL: 24, // the head of a region with no inputs: room for its layer label
} as const;

export const textW = (s: string, size = 12) => [...s].length * size * 0.62;
export const pillW = (s: string) => Math.min(260, textW(s) + 20);
export const portText = (p: { label: string; type?: string }) => p.type ? `${p.label} : ${p.type}` : p.label;
export const resultText = (p: { type?: string; label: string }) => p.type ?? p.label;
export const zoneTitle = (part: PartInfo) => part.kind === 'machine' || part.kind === 'arm' ? part.title
  : [part.title, ...part.outlets.filter(q => q.outlet?.kind === 'port').map(q => q.label)].join(' ');
const titleWidth = (part: PartInfo) => textW(zoneTitle(part), 13) + 2 * K.TITLE_INSET;
const LAYER_CAPTION = 70; // room for the layer 1 label beside a top island

// The type socket of a zone's input, when it is shown: a λ's inferred
// parameter type is not an inlet to fill.
export function portType(part: PartInfo, o: PlugInfo): PlugInfo | undefined {
  const port = o.outlet?.kind === 'port' ? o.outlet.port : '';
  const t = part.sockets.find(s => s.socket?.kind === 'type' && s.socket.port === port);
  return t && (part.kind !== 'lambda' || t.wireable || t.wired) ? t : undefined;
}
// A port tag's width: its text, its type compartment and its slant.
export const tagW = (text: string, typed: boolean) => pillW(text) + (typed ? K.TYPEBOX : 0) + K.SLANT;
export const resultW = (part: PartInfo, result: PlugInfo) => tagW(resultText(result), part.sockets.some(s => s.key === 'resultType'));

// The pill naming what a part gives, relative to its box: under a block, or
// right of a blueprint, λ or Π whose value is a function.
export function outletPill(part: PartInfo, w: number, h: number): { rect: Rect; text: string; right: boolean } | undefined {
  const out = part.outlets.find(o => o.outlet?.kind === 'out');
  if (!out) return undefined;
  const text = out.type ?? '…';
  const right = part.blueprint || part.shape === 'zone';
  const pw = right ? pillW(text) : Math.min(pillW(text), Math.max(w + 40, 140));
  const below = part.kind === 'build' ? K.BUILD_OUTSET : 0;
  return { text, right, rect: right ? { x: w, y: h / 2 - K.PILL / 2, w: pw, h: K.PILL } : { x: w / 2 - pw / 2, y: h + below, w: pw, h: K.PILL } };
}

const clone = (r: Rect): Rect => ({ x: r.x, y: r.y, w: r.w, h: r.h });
export const inside = (r: Rect, p: Pt) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const grown = (r: Rect, dx: number, dy: number): Rect => ({ x: r.x - dx, y: r.y - dy, w: r.w + 2 * dx, h: r.h + 2 * dy });

export const socketName = (s: PlugInfo) => s.key === 'motive' ? 'result type'
  : s.label || (s.socket?.kind === 'arg' ? `arg ${s.socket.index + 1}` : s.key);
export const socketTagWidth = (s: PlugInfo) => Math.min(115, Math.max(64, textW(socketName(s), 10) + 18));

// A block's or Match's own size, from its name and sockets.
export function naturalSize(part: PartInfo): Size {
  const top = part.sockets.filter(s => s.socket?.kind !== 'fn');
  if (part.shape === 'match') {
    const spacing = Math.max(K.SOCK, ...top.map(s => socketTagWidth(s) + 4));
    return { w: Math.max(220, (top.length + 1) * spacing), h: K.HEAD + 70 };
  }
  const build = part.kind === 'build';
  return { w: Math.max(build ? K.BUILD_W : K.BW, textW(part.title, 13) + 30, top.length * K.SOCK + 20), h: build ? K.BUILD_H : K.BH };
}

// The relative layer each part and input of a zone stands on.
const rel = (parts: Parts, zone: NodeId, layer: number) => Math.max(0, layer - (parts.byId.get(zone)?.layer ?? 0));

export interface Ctx { parts: Parts; p: Presentation; children: Map<NodeId, NodeId[]>; links: { from: NodeId; to: NodeId }[] }

export function context(parts: Parts, p: Presentation, wires: readonly { from: { node: NodeId }; to: { node: NodeId } }[]): Ctx {
  const children = new Map<NodeId, NodeId[]>();
  for (const id of parts.order) {
    const up = parts.byId.get(id)!.holder;
    if (up === undefined) continue;
    if (!children.has(up)) children.set(up, []);
    children.get(up)!.push(id);
  }
  return { parts, p, children, links: wires.map(w => ({ from: w.from.node, to: w.to.node })) };
}

// The inputs of a zone by relative layer.
export function portLayers(ctx: Ctx, zone: NodeId): Map<number, PartInfo['outlets']> {
  const part = ctx.parts.byId.get(zone)!;
  const out = new Map<number, PartInfo['outlets']>();
  for (const o of part.outlets) {
    if (o.outlet?.kind !== 'port') continue;
    const r = rel(ctx.parts, zone, o.layer);
    if (!out.has(r)) out.set(r, []);
    out.get(r)!.push(o);
  }
  return out;
}

export const layerOfPart = (ctx: Ctx, id: NodeId) => {
  const part = ctx.parts.byId.get(id)!;
  const up = part.holder;
  return up === undefined || ctx.parts.byId.get(up)?.shape !== 'zone' ? 0 : rel(ctx.parts, up, part.layer);
};

const banded = (ctx: Ctx, zone: NodeId) => (ctx.p.floors[zone]?.x ?? 0) > 0;
const floorFoot = (part: PartInfo, hasBand: boolean) => part.kind === 'arm' ? K.ARM_FOOT : hasBand ? K.BAND : 0;
const body = (ctx: Ctx, zone: NodeId): Rect => {
  const b = ctx.p.boxes[zone];
  return { x: 0, y: K.TITLE, w: b.w, h: b.h - K.TITLE };
};

// A layer's whole area in zone coordinates; the areas of higher layers stand on it.
export function layerRect(ctx: Ctx, zone: NodeId, r: number): Rect | undefined {
  if (r === 0) return ctx.p.floors[zone];
  if (r === 1) return banded(ctx, zone) ? body(ctx, zone) : undefined;
  return ctx.p.islands[zone]?.[r - 2];
}

// Where a layer's own region starts: under the layer above it.
export function regionTop(ctx: Ctx, zone: NodeId, r: number): number {
  const above = ctx.p.islands[zone]?.[r - 1];
  if (r >= 1 && above) return above.y + above.h;
  return layerRect(ctx, zone, r)?.y ?? K.TITLE;
}

// The top layer at a point in zone coordinates.
export function layerAt(ctx: Ctx, zone: NodeId, at: Pt): number {
  if (ctx.parts.byId.get(zone)?.shape !== 'zone') return 0;
  const floor = ctx.p.floors[zone];
  if (floor && inside(floor, at)) return 0;
  const islands = ctx.p.islands[zone] ?? [];
  for (let i = islands.length - 1; i >= 0; i--) if (inside(islands[i], at)) return i + 2;
  return banded(ctx, zone) ? 1 : 0;
}

// The relative layers a zone needs: those of its parts and inputs.
// The machine always has a band: the player can stand blocks on layer 1.
function neededLayers(ctx: Ctx, zone: NodeId): number {
  let top = ctx.parts.byId.get(zone)?.kind === 'machine' ? 1 : 0;
  for (const id of ctx.children.get(zone) ?? []) top = Math.max(top, layerOfPart(ctx, id));
  for (const r of portLayers(ctx, zone).keys()) top = Math.max(top, r);
  return top;
}

// The head of a layer's region: its row of inputs, or room for its label.
export const headOf = (ctx: Ctx, zone: NodeId, r: number) => portLayers(ctx, zone).has(r) ? K.PORTS : r >= 2 ? K.LABEL : 14;

// Dependency rows: a part sits below the parts that feed it.
function flow(ctx: Ctx, zone: NodeId, ids: NodeId[], sizes: Map<NodeId, Size>): { w: number; h: number; at: Map<NodeId, Pt> } {
  const set = new Set(ids);
  const top = (id: NodeId): NodeId | undefined => {
    const seen = new Set<NodeId>();
    for (let cur: NodeId | undefined = id; cur !== undefined && !seen.has(cur); cur = ctx.parts.byId.get(cur)?.holder) {
      seen.add(cur);
      if (ctx.parts.byId.get(cur)?.holder === zone) return set.has(cur) ? cur : undefined;
    }
  };
  const sources = new Map<NodeId, Set<NodeId>>(ids.map(id => [id, new Set()]));
  for (const w of ctx.links) {
    const a = top(w.from), b = top(w.to);
    if (a && b && a !== b) sources.get(b)!.add(a);
  }
  const row = new Map<NodeId, number>();
  for (let round = 0; round <= ids.length; round++) {
    let changed = false;
    for (const id of ids) {
      const want = Math.max(0, ...[...sources.get(id)!].map(s => (row.get(s) ?? 0) + 1));
      if (want !== row.get(id) && round < ids.length) { row.set(id, Math.min(want, ids.length)); changed = true; }
    }
    if (!changed) break;
  }
  const rows: NodeId[][] = [];
  for (const id of ids) (rows[row.get(id) ?? 0] ??= []).push(id);
  const at = new Map<NodeId, Pt>();
  let y = 0, w = 0;
  const widths: number[] = [];
  const center = new Map<NodeId, number>();
  for (const r of rows.filter(Boolean)) {
    // Order by where the sources stand, to keep wires short.
    const bary = (id: NodeId) => {
      const xs = [...sources.get(id)!].flatMap(s => center.has(s) ? [center.get(s)!] : []);
      return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : Infinity;
    };
    r.sort((a, b) => bary(a) - bary(b));
    let x = 0, h = 0;
    for (const id of r) {
      const s = sizes.get(id)!;
      const e = extent(ctx, id, { x: 0, y: 0, ...s });
      at.set(id, { x: x - e.x, y });
      center.set(id, x - e.x + s.w / 2);
      x += e.w + K.GAPX;
      h = Math.max(h, e.h);
    }
    widths.push(x - K.GAPX);
    w = Math.max(w, x - K.GAPX);
    y += h + K.GAPY;
  }
  // Centre each row.
  let i = 0;
  for (const r of rows.filter(Boolean)) {
    const dx = (w - widths[i++]) / 2;
    for (const id of r) at.get(id)!.x += dx;
  }
  return { w: Math.max(0, w), h: Math.max(0, y - K.GAPY), at };
}

const portsWidth = (part: PartInfo, ports: PartInfo['outlets'] | undefined) => (ports ?? []).reduce((a, p) => a + tagW(portText(p), !!portType(part, p)) + 12, 0);

// Lays out a zone and everything in it from scratch.
function arrangeZone(ctx: Ctx, zone: NodeId): Size {
  const part = ctx.parts.byId.get(zone)!;
  const kids = ctx.children.get(zone) ?? [];
  const sizes = new Map<NodeId, Size>();
  for (const id of kids) sizes.set(id, arrangePart(ctx, id));
  const ports = portLayers(ctx, zone);
  const top = neededLayers(ctx, zone);
  const by = new Map<number, NodeId[]>();
  for (const id of kids) {
    const r = layerOfPart(ctx, id);
    if (!by.has(r)) by.set(r, []);
    by.get(r)!.push(id);
  }
  const flows = new Map<number, ReturnType<typeof flow>>();
  for (let r = 0; r <= top; r++) flows.set(r, flow(ctx, zone, by.get(r) ?? [], sizes));
  const head = (r: number) => headOf(ctx, zone, r);
  const contentW = (r: number) => Math.max(flows.get(r)!.w, portsWidth(part, ports.get(r)));
  const result = part.sockets.find(s => s.key === 'result');
  const flowH = flows.get(0)!.h;
  const emptyLambda = part.kind === 'lambda' && flowH === 0 && !result?.wired;
  const least = part.kind === 'machine' ? 420 : emptyLambda ? 300 : 170;
  const floorW = Math.max(least, contentW(0) + 2 * K.PAD, result ? resultW(part, result) + 2 * K.PAD + 40 : 0);
  const workSpace = flowH === 0 ? 30 : result?.wired ? 0 : 16;
  const floorH = Math.max(emptyLambda ? 264 : 0, head(0) + flowH + K.RESULT + workSpace);
  const foot = floorFoot(part, top > 0);
  const titleW = titleWidth(part);
  const place = (r: number, x: number, y: number, w: number) => {
    const f = flows.get(r)!;
    for (const [id, at] of f.at) ctx.p.boxes[id] = { x: x + (w - f.w) / 2 + at.x, y: y + at.y, ...sizes.get(id)! };
  };
  if (top === 0) {
    const w = Math.max(floorW, titleW);
    ctx.p.floors[zone] = { x: 0, y: K.TITLE, w, h: floorH };
    delete ctx.p.islands[zone];
    place(0, 0, K.TITLE + head(0), w);
    return { w, h: K.TITLE + floorH + foot };
  }
  // Islands nest at the top: layer r's own region is under layer r + 1's.
  const regionH = (r: number) => head(r) + flows.get(r)!.h + 12;
  const islands: Rect[] = [];
  let islandW = 0;
  for (let r = top; r >= 2; r--) islandW = Math.max(islandW, contentW(r) + 2 * K.PAD + (ports.has(r) ? 60 : 0) + (r - 2) * 16);
  let y = 0;
  const tops = new Map<number, number>();
  for (let r = top; r >= 2; r--) {
    tops.set(r, y);
    y += regionH(r);
  }
  for (let r = 2; r <= top; r++) {
    islands[r - 2] = { x: titleW + (r - 2) * 8, y: 0, w: islandW - (r - 2) * 16, h: tops.get(r)! + regionH(r) };
  }
  const oneTop = top >= 2 ? y : K.TITLE;
  const floorY = oneTop + regionH(1);
  const w = Math.max(floorW + 2 * K.BAND, contentW(1) + 2 * K.PAD, titleW + islandW + LAYER_CAPTION);
  ctx.p.floors[zone] = { x: K.BAND, y: floorY, w: w - 2 * K.BAND, h: floorH };
  if (islands.length) ctx.p.islands[zone] = islands; else delete ctx.p.islands[zone];
  for (let r = top; r >= 2; r--) place(r, islands[r - 2].x, tops.get(r)! + head(r), islands[r - 2].w);
  place(1, 0, oneTop + head(1), w);
  place(0, K.BAND, floorY + head(0), w - 2 * K.BAND);
  return { w, h: floorY + floorH + foot };
}

const matchSize = (arms: Size[]): Size => ({
  w: arms.reduce((w, arm) => w + arm.w, 2 * K.ARM_FRAME + Math.max(0, arms.length - 1) * K.ARM_GUTTER),
  h: K.HEAD + K.ARM_FRAME + Math.max(0, ...arms.map(arm => arm.h)),
});

function sizeZone(ctx: Ctx, id: NodeId, w: number, h: number) {
  const b = ctx.p.boxes[id], floor = ctx.p.floors[id];
  if (floor) { floor.w += w - b.w; floor.h += h - b.h; }
  b.w = w; b.h = h;
}

function fillMatch(ctx: Ctx, id: NodeId, size: Size) {
  const arms = ctx.children.get(id) ?? [];
  const needed = matchSize(arms.map(arm => ctx.p.boxes[arm]));
  const own = naturalSize(ctx.parts.byId.get(id)!);
  size.w = Math.max(size.w, needed.w, own.w);
  size.h = Math.max(size.h, needed.h, own.h);
  const extra = (size.w - needed.w) / arms.length;
  let x = K.ARM_FRAME;
  for (const arm of arms) {
    const b = ctx.p.boxes[arm];
    sizeZone(ctx, arm, b.w + extra, size.h - K.HEAD - K.ARM_FRAME);
    Object.assign(b, { x, y: K.HEAD });
    x += b.w + K.ARM_GUTTER;
  }
}

function arrangeMatch(ctx: Ctx, id: NodeId): Size {
  const arms = ctx.children.get(id) ?? [];
  for (const arm of arms) ctx.p.boxes[arm] = { x: 0, y: K.HEAD, ...arrangePart(ctx, arm) };
  const size = naturalSize(ctx.parts.byId.get(id)!);
  fillMatch(ctx, id, size);
  // In a fresh layout, keep a standalone result producer by its outlet rail.
  for (const arm of arms) {
    const kids = ctx.children.get(arm) ?? [];
    if (kids.length !== 1) continue;
    const [only] = kids;
    if (layerOfPart(ctx, only) !== 0 || ctx.parts.byId.get(only)!.shape !== 'block' ||
      ctx.links.some(w => w.to === only) || !ctx.links.some(w => w.from === only && w.to === arm)) continue;
    const floor = ctx.p.floors[arm];
    ctx.p.boxes[only].y = floor.y + floor.h - K.RESULT - extent(ctx, only).h;
  }
  return size;
}

// Lays out a part and its contents; returns its size and leaves its box to the caller.
function arrangePart(ctx: Ctx, id: NodeId): Size {
  const part = ctx.parts.byId.get(id)!;
  return part.shape === 'zone' ? arrangeZone(ctx, id) : part.shape === 'match' ? arrangeMatch(ctx, id) : naturalSize(part);
}

export function arrange(ctx: Ctx, root: NodeId) {
  ctx.p.boxes = {}; ctx.p.floors = {}; ctx.p.islands = {};
  const s = arrangePart(ctx, root);
  ctx.p.boxes[root] = { x: 0, y: 0, ...s };
}

// What a part occupies, relative to its holder: its box and its outlet's pill.
export function extent(ctx: Ctx, id: NodeId, b: Rect = ctx.p.boxes[id]): Rect {
  const pill = outletPill(ctx.parts.byId.get(id)!, b.w, b.h);
  const r = { x: b.x, y: b.y, w: b.w, h: b.h };
  if (!pill) return r;
  const x0 = Math.min(r.x, b.x + pill.rect.x), y1 = Math.max(r.y + r.h, b.y + pill.rect.y + pill.rect.h);
  const x1 = Math.max(r.x + r.w, b.x + pill.rect.x + pill.rect.w);
  return { x: x0, y: r.y, w: x1 - x0, h: y1 - r.y };
}
const footprint = (r: Rect): Rect => grown(r, 8, 8);

// The free regions where a part on layer r of a zone may stand, and what is in the way.
function region(ctx: Ctx, zone: NodeId, r: number, skip: NodeId): { area: Rect; blocked: Rect[] } {
  const part = ctx.parts.byId.get(zone)!;
  const box = ctx.p.boxes[zone];
  const blocked: Rect[] = [];
  for (const id of ctx.children.get(zone) ?? []) if (id !== skip && ctx.p.boxes[id]) blocked.push(footprint(extent(ctx, id)));
  if (part.shape !== 'zone') return { area: { x: 10, y: K.HEAD, w: box.w - 20, h: box.h - K.HEAD - 10 }, blocked };
  const area = clone(layerRect(ctx, zone, r) ?? ctx.p.floors[zone]);
  const t = regionTop(ctx, zone, r) + (portLayers(ctx, zone).has(r) ? K.PORTS : r >= 2 ? K.LABEL : 8);
  area.h -= t - area.y; area.y = t;
  if (r === 0) area.h -= K.RESULT;
  if (r >= 1) blocked.push(grown(ctx.p.floors[zone], 4, 4));
  const above = ctx.p.islands[zone]?.[r - 1];
  if (above) blocked.push(grown(above, 4, 4));
  return { area, blocked };
}

// The first free place for a box of `size` on layer r, near `near` when given.
export function findSpot(ctx: Ctx, zone: NodeId, r: number, { w, h }: Size, skip: NodeId, near?: Pt): Pt {
  const { area, blocked } = region(ctx, zone, r, skip);
  const e = extent(ctx, skip, { x: 0, y: 0, w, h });
  const fits = (x: number, y: number) => !blocked.some(b => overlaps(b, footprint({ ...e, x: x + e.x, y })));
  const lo = { x: area.x + K.PAD / 2 - e.x, y: area.y };
  if (near) {
    const x = Math.max(lo.x, near.x), y = Math.max(lo.y, near.y);
    if (fits(x, y)) return { x, y };
  }
  for (let y = lo.y; y + e.h <= area.y + area.h; y += 12) {
    for (let x = lo.x; x + e.x + e.w <= area.x + area.w - K.PAD / 2; x += 12) if (fits(x, y)) return { x, y };
  }
  const bottom = Math.max(lo.y, ...blocked.filter(b => b.x < area.x + area.w && b.x + b.w > area.x && b.y + b.h > area.y && b.y < area.y + area.h).map(b => b.y + b.h + 12));
  return { x: lo.x, y: r === 1 && bottom > area.y + area.h ? lo.y : bottom };
}

// Gives a zone the layers its parts and inputs need.
function ensureLayers(ctx: Ctx, zone: NodeId) {
  const top = neededLayers(ctx, zone);
  if (top >= 1 && !banded(ctx, zone)) {
    const floor = ctx.p.floors[zone];
    const room = headOf(ctx, zone, 1) + K.BH + K.GAPY;
    for (const id of ctx.children.get(zone) ?? []) { const b = ctx.p.boxes[id]; if (b) { b.x += K.BAND; b.y += room; } }
    for (const r of ctx.p.islands[zone] ?? []) { r.x += K.BAND; r.y += room; }
    ctx.p.floors[zone] = { x: K.BAND, y: floor.y + room, w: floor.w, h: floor.h };
    ctx.p.boxes[zone].w += 2 * K.BAND;
    ctx.p.boxes[zone].h += room + floorFoot(ctx.parts.byId.get(zone)!, true) - floorFoot(ctx.parts.byId.get(zone)!, false);
  }
  const part = ctx.parts.byId.get(zone)!;
  const islands = ctx.p.islands[zone] ?? [];
  if (islands.length) {
    const dx = Math.max(0, titleWidth(part) - islands[0].x);
    for (const isl of islands) {
      isl.x += dx;
      isl.h += isl.y;
      isl.y = 0;
    }
    if (dx) for (const id of ctx.children.get(zone) ?? []) {
      const b = ctx.p.boxes[id];
      if (b && layerOfPart(ctx, id) >= 2) b.x += dx;
    }
  }
  for (let r = islands.length + 2; r <= top; r++) {
    const under = islands.at(-1);
    const h = headOf(ctx, zone, r) + K.BH + K.GAPY;
    for (const id of ctx.children.get(zone) ?? []) {
      const b = ctx.p.boxes[id];
      if (b) b.y += h;
    }
    ctx.p.floors[zone].y += h;
    ctx.p.boxes[zone].h += h;
    for (const isl of islands) isl.h += h;
    islands.push({ x: under ? under.x + 8 : titleWidth(part), y: 0, w: Math.max(200, portsWidth(part, portLayers(ctx, zone).get(r)) + 2 * K.PAD + 60), h });
  }
  if (islands.length) ctx.p.islands[zone] = islands;
}

// Grows a zone, Match or layer so that what stands in it fits.
function fitContents(ctx: Ctx, id: NodeId) {
  const part = ctx.parts.byId.get(id)!;
  const box = ctx.p.boxes[id];
  if (!box) return;
  const kids = (ctx.children.get(id) ?? []).filter(k => ctx.p.boxes[k]);
  const need = { w: 0, h: 0 };
  const want = (r: Rect, right: number, bottom: number) => {
    need.w = Math.max(need.w, r.x + r.w + right);
    need.h = Math.max(need.h, r.y + r.h + bottom);
  };
  if (part.shape === 'match') { fillMatch(ctx, id, box); return; }
  if (part.shape !== 'zone') {
    const size = naturalSize(part);
    box.w = Math.max(box.w, size.w);
    box.h = Math.max(box.h, size.h);
    return;
  }
  const ports = portLayers(ctx, id);
  const floor = ctx.p.floors[id];
  const islands = ctx.p.islands[id] ?? [];
  if (islands.length) {
    const oldTops = islands.map((isl, i) => islands[i + 1] ? islands[i + 1].y + islands[i + 1].h : isl.y);
    // Grow islands from the highest down. Their own regions start below
    // the island above, so growth there shifts the next region down.
    for (let i = islands.length - 1; i >= 0; i--) {
      const isl = islands[i], above = islands[i + 1];
      const top = above ? above.y + above.h : isl.y;
      const dy = top - oldTops[i];
      isl.h = Math.max(isl.h + dy, top - isl.y + headOf(ctx, id, i + 2) + 12);
      if (above) isl.w = Math.max(isl.w, above.x + above.w + 8 - isl.x);
      for (const k of kids) {
        if (layerOfPart(ctx, k) !== i + 2) continue;
        ctx.p.boxes[k].y += dy;
        const b = extent(ctx, k);
        isl.w = Math.max(isl.w, b.x + b.w + K.PAD - isl.x);
        isl.h = Math.max(isl.h, b.y + b.h + 12 - isl.y);
      }
      isl.w = Math.max(isl.w, portsWidth(part, ports.get(i + 2)) + 2 * K.PAD + (ports.has(i + 2) ? 60 : 0));
    }
    const top = islands[0].y + islands[0].h;
    const previousFloorY = floor.y;
    floor.y = Math.max(floor.y, top + headOf(ctx, id, 1) + 12);
    for (const k of kids) {
      if (layerOfPart(ctx, k) !== 1 || ctx.p.boxes[k].y >= previousFloorY) continue;
      const b = ctx.p.boxes[k];
      b.y = Math.max(b.y, top + headOf(ctx, id, 1));
      const e = extent(ctx, k);
      floor.y = Math.max(floor.y, e.y + e.h + 12);
    }
    for (const k of kids) if (layerOfPart(ctx, k) === 0) ctx.p.boxes[k].y += floor.y - previousFloorY;
    box.h += floor.y - previousFloorY;
  }
  const fl = { w: floor.x + floor.w, h: floor.y + floor.h };
  for (const k of kids) {
    if (layerOfPart(ctx, k) !== 0) continue;
    const b = extent(ctx, k);
    fl.w = Math.max(fl.w, b.x + b.w + K.PAD);
    fl.h = Math.max(fl.h, b.y + b.h + K.RESULT);
  }
  const result = part.sockets.find(s => s.key === 'result');
  fl.h = Math.max(fl.h, regionTop(ctx, id, 0) + headOf(ctx, id, 0) + K.RESULT + 10);
  fl.w = Math.max(fl.w, floor.x + portsWidth(part, ports.get(0)) + 2 * K.PAD, floor.x + (result ? resultW(part, result) + 2 * K.PAD + 40 : 0));
  floor.w = fl.w - floor.x;
  floor.h = fl.h - floor.y;
  const hasBand = banded(ctx, id);
  const foot = floorFoot(part, hasBand);
  for (const k of kids) want(extent(ctx, k), K.PAD, 14);
  for (const isl of islands) want(isl, K.BAND, 0);
  want(floor, hasBand ? K.BAND : 0, foot);
  need.w = Math.max(need.w, portsWidth(part, ports.get(1)) + 2 * K.PAD, titleWidth(part),
    islands[0] ? islands[0].x + islands[0].w + LAYER_CAPTION : 0);
  box.w = Math.max(box.w, need.w);
  box.h = Math.max(box.h, need.h);
  floor.w = box.w - 2 * floor.x;
  floor.h = box.h - floor.y - foot;
}

// Keeps a part inside its region, moving it in from the left and top.
function clampIn(ctx: Ctx, id: NodeId) {
  const up = ctx.parts.byId.get(id)!.holder;
  if (up === undefined) return;
  const b = ctx.p.boxes[id];
  const { area } = region(ctx, up, layerOfPart(ctx, id), id);
  b.x = Math.max(b.x, area.x + 4 + b.x - extent(ctx, id).x);
  b.y = Math.max(b.y, area.y);
}

export const centre = (b: Rect): Pt => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

// Brings the presentation up to date with the machine: new parts get a free
// place on their layer, a part whose layer changed moves to it, and zones
// grow just enough to hold what they hold. Nothing else moves.
export function settle(ctx: Ctx, root: NodeId, placed?: { id: NodeId; at: Pt }) {
  const { p, parts } = ctx;
  for (const map of [p.boxes, p.floors, p.islands, p.moved]) for (const id of Object.keys(map)) if (!parts.byId.has(id)) delete map[id];
  if (!p.boxes[root] || !p.floors[root]) { arrange(ctx, root); return; }
  for (const id of parts.order) {
    const part = parts.byId.get(id)!;
    if (part.shape === 'zone' && !p.floors[id]) delete p.boxes[id];
  }
  for (const id of parts.order) {
    const part = parts.byId.get(id)!;
    const up = part.holder;
    if (up === undefined) continue;
    if (part.kind === 'arm') {
      p.boxes[id] ??= { x: K.ARM_FRAME, y: K.HEAD, ...arrangePart(ctx, id) };
      continue;
    }
    if (parts.byId.get(up)?.shape === 'zone') ensureLayers(ctx, up);
    const r = layerOfPart(ctx, id);
    const b = p.boxes[id];
    if (!b) {
      const size = arrangePart(ctx, id);
      const at = placed?.id === id ? placed.at : undefined;
      p.boxes[id] = { ...findSpot(ctx, up, r, size, id, at), ...size };
    } else if (parts.byId.get(up)?.shape === 'zone' && layerAt(ctx, up, centre(b)) !== r) {
      Object.assign(b, findSpot(ctx, up, r, b, id));
    }
    clampIn(ctx, id);
  }
  ensureLayers(ctx, root);
  for (const id of [...parts.order].reverse()) fitContents(ctx, id);
}

// The least size of a part: its contents and plugs.
export function leastSize(ctx: Ctx, id: NodeId): Size {
  const part = ctx.parts.byId.get(id)!;
  if (part.shape === 'block') return naturalSize(part);
  if (part.shape === 'match') {
    const own = naturalSize(part);
    const need = matchSize((ctx.children.get(id) ?? []).map(arm => leastSize(ctx, arm)));
    return { w: Math.max(own.w, need.w), h: Math.max(own.h, need.h) };
  }
  const probe: Ctx = { ...ctx, p: structuredClone(ctx.p) };
  const b = probe.p.boxes[id], floor = probe.p.floors[id];
  if (floor && banded(probe, id)) { b.w = floor.x + K.BAND; b.h = floor.y + K.BAND; }
  else { b.w = 0; b.h = floor ? floor.y : 0; }
  if (floor) { floor.w = 0; floor.h = 0; }
  fitContents(probe, id);
  return { w: Math.max(part.kind === 'arm' ? 170 : 0, b.w), h: b.h };
}

export function dividerRange(ctx: Ctx, left: NodeId) {
  const arm = ctx.parts.byId.get(left);
  if (arm?.kind !== 'arm' || arm.holder === undefined) return;
  const arms = ctx.children.get(arm.holder)!;
  const right = arms[arms.indexOf(left) + 1];
  if (right === undefined) return;
  return { right, min: Math.min(0, leastSize(ctx, left).w - ctx.p.boxes[left].w),
    max: Math.max(0, ctx.p.boxes[right].w - leastSize(ctx, right).w) };
}

export function tradeArmWidth(ctx: Ctx, left: NodeId, right: NodeId, dx: number) {
  const l = ctx.p.boxes[left], r = ctx.p.boxes[right];
  sizeZone(ctx, left, l.w + dx, l.h);
  sizeZone(ctx, right, r.w - dx, r.h);
}

// Resizes a part to at least its least size; a zone's floor follows.
export function resizeTo(ctx: Ctx, id: NodeId, size: Size) {
  const least = leastSize(ctx, id);
  const b = ctx.p.boxes[id];
  const w = Math.max(least.w, size.w), h = Math.max(least.h, size.h);
  if (ctx.parts.byId.get(id)?.shape === 'match') {
    const arms = ctx.children.get(id) ?? [];
    let trim = Math.max(0, matchSize(arms.map(arm => ctx.p.boxes[arm])).w - w);
    for (const arm of arms.toReversed()) {
      const col = ctx.p.boxes[arm];
      const cut = Math.min(trim, Math.max(0, col.w - leastSize(ctx, arm).w));
      sizeZone(ctx, arm, col.w - cut, h - K.HEAD - K.ARM_FRAME);
      trim -= cut;
    }
  }
  sizeZone(ctx, id, w, h);
}

