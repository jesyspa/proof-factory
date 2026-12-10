// The scene: every part, plug and wire at its place on the board, from the
// board's parts and the presentation's boxes. Nothing here moves anything.
import { portKey } from '../../graph.ts';
import type { NodeId, Wire } from '../../graph.ts';
import type { Pt, Rect } from '../board.ts';
import { K, armChip, badgeRect, factor, fnPlug, functionAnchor, functionPort, inside, isBoxed, layerAt, outletPill, sheetOf, portType, resultPill, resultTyped, portText, tagText, tagAnchor, tagBox, topTagLayout, zonePortTags, blockersOf, cramped, hasLayers, stepWidths } from './geometry.ts';
import type { Ctx } from './geometry.ts';
import type { PartInfo, PlugInfo, WireInfo } from './parts.ts';
import { JOG, wireWidth, RIM, clearPath } from './routing.ts';
import type { Obstacle } from './routing.ts';
import type { Range } from './visible.ts';
import { Routes } from './routes.ts';
import type { RouteRequest } from './routes.ts';

export type Side = 'top' | 'bottom' | 'left' | 'right';
export interface Plug extends PlugInfo {
  at: Pt;
  nudge?: number; // how far its dot stands to the side of `at`; see `alignDots`
  side: Side; // the edge it is on; a wire leaves or enters across it
  spread?: number; // see `merging`
  pill?: Rect; // the bounds of its tag; see `tagOutline`
  boxed?: boolean; // its tag ends in a type box
  slim?: Rect; // the tag as wires route round it, without the name of what it makes
  badge?: true; // a Match's result type, drawn as its motive socket
  tag?: { result: boolean; typeSocket: boolean }; // a zone input's or result's tag
  text?: string;
  unit?: number; // its scale on the board
}
export interface Part extends PartInfo, Rect {
  cramped?: boolean; // a Match whose arms are not shown
  blockers?: NodeId[]; // what keeps such a Match from growing
  depth: number;
  plugs: Plug[];
  floor?: Rect; // a zone's layer 0
  islands: Rect[]; // a zone's layers 2 and up
  banded: boolean; // a zone with a layer above its floor
  steps?: Rect[]; // a terraced zone's layers above its floor, from layer 1 up
  chip?: Rect; // an arm's label
  sheet?: Rect; // a blueprint's sheet
  unit: number; // its scale on the board
}
// Where a plug's dot is drawn: mostly outside its tag's edge, clear of the
// label. Wires still end on the edge, at `at`.
export function dotCenter({ at, side, pill, badge, nudge = 0, unit = 1 }: Plug): Pt {
  if (!pill || badge || side === 'left' || side === 'right') return at;
  return { x: at.x + nudge, y: at.y + (side === 'top' ? -1 : 1) * K.DOT_OUT * unit };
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

// The steps of a block's or Match's outline, the lowest first: one for each
// layer above its own up to its highest input's, each reaching from the left
// wall past the tags that stand on it or higher.
export function stepsOf(v: Part): { box: Rect; layer: number }[] {
  if (v.shape === 'zone') return [];
  const tags = v.plugs.filter(q => q.side === 'top' && q.pill && !q.badge);
  const top = Math.max(v.layer, ...tags.map(q => q.layer));
  return Array.from({ length: top - v.layer }, (_, i) => {
    const layer = v.layer + i + 1, on = tags.filter(q => q.layer >= layer);
    const unit = on[0].pill!.h / K.PILL, h = K.STEP * unit;
    const end = Math.max(...on.map(q => q.pill!.x + q.pill!.w)) + K.STEP_ROOM * unit;
    return { box: { x: v.x, y: v.y - (i + 1) * h, w: Math.min(v.w, end - v.x), h }, layer };
  });
}

function topPlugs(ctx: Ctx, part: PartInfo, w: number, ports?: ReturnType<typeof zonePortTags>): Plug[] {
  return topTagLayout(ctx, part, w, ports).map(({ s, at, pill, boxed }) => ({ ...s, at, side: 'top', pill, boxed, text: tagText(s) }));
}

function blockPlugs(ctx: Ctx, part: PartInfo, w: number, h: number): Plug[] {
  const plugs = topPlugs(ctx, part, w);
  const fn = part.sockets.find(s => s.socket?.kind === 'fn'), at = fnPlug(part, h);
  if (fn && at) plugs.push({ ...fn, at, side: 'left', pill: functionPort(0, h, 'left') });
  const motive = part.shape === 'match' && part.sockets.find(s => s.socket?.kind === 'motive');
  if (motive) {
    const pill = badgeRect(part, w);
    plugs.push({ ...motive, at: { x: pill.x + pill.h / 2, y: pill.y + pill.h / 2 }, side: 'top', pill, badge: true, text: part.result?.type ?? '?' });
  }
  const out = outletPlug(part, w, h);
  if (out) plugs.push(out);
  return plugs;
}

function outletPlug(part: PartInfo, w: number, h: number): Plug | undefined {
  const out = part.outlets.find(o => o.outlet?.kind === 'out');
  const pill = outletPill(part, w, h, true);
  if (!out || !pill) return undefined;
  if (pill.side === 'right') return { ...out, at: functionAnchor(pill.rect, 'right'), side: 'right', pill: pill.rect };
  return { ...out, at: tagAnchor(pill.rect, pill.side, pill.boxed), side: pill.side, pill: pill.rect, boxed: pill.boxed, text: pill.text,
    ...(out.makes ? { slim: outletPill(part, w, h)!.rect } : {}) };
}

// The strip of each layer above a terraced zone's floor, from layer 1 up.
function layerSteps(ctx: Ctx, id: NodeId): Rect[] {
  const islands = ctx.p.islands[id] ?? [];
  return stepWidths(ctx, id).map((w, i) => {
    const y = islands[i] ? islands[i].h : 0;
    return { x: 0, y, w, h: (i ? islands[i - 1].h : ctx.p.floors[id].y) - y };
  });
}

function zonePlugs(ctx: Ctx, part: PartInfo, w: number, h: number): Plug[] {
  const plugs: Plug[] = [];
  const ports = zonePortTags(ctx, part);
  for (const { o, at, pill, text, u, boxed } of ports) {
    const type = portType(part, o), unit = u === 1 ? {} : { unit: u };
    plugs.push({ ...o, at, side: 'bottom', pill, boxed, text, tag: { result: false, typeSocket: !!type && !type.folded }, ...unit });
    const box = tagBox(pill, u);
    if (type && !type.folded) plugs.push({ ...type, at: { x: box.x + box.w / 2, y: box.y + box.h / 2 }, side: 'top', ...unit });
  }
  const floor = ctx.p.floors[part.id];
  const result = part.sockets.find(s => s.key === 'result');
  if (result && floor) {
    const type = part.sockets.find(s => s.key === 'resultType');
    const text = portText(result), pill = resultPill(part, floor, result), box = tagBox(pill);
    const boxed = isBoxed(result, resultTyped(part));
    plugs.push({ ...result, at: tagAnchor(pill, 'top', boxed), side: 'top', pill, boxed, text, tag: { result: true, typeSocket: !!type && !type.folded } });
    // Its wire comes from above layer 0. The board's comes down the band beside
    // the floor and in at the type box's end; a zone's, through the band below.
    if (type && !type.folded) plugs.push({ ...type, at: { x: box.x + box.w / 2, y: box.y + box.h / 2 }, side: part.kind === 'machine' ? 'left' : 'bottom' });
  }
  // A λ's gap takes its input's value from outside, above the input's tag.
  plugs.push(...topPlugs(ctx, part, w, ports));
  const out = outletPlug(part, w, h);
  if (out) {
    // A blueprint's function stands on the floor's wall, which reaches farthest.
    const down = out.side === 'right' && floor && hasLayers(floor) ? Math.max(0, floor.y - out.pill!.y) : 0;
    plugs.push(down ? { ...out, at: { x: out.at.x, y: out.at.y + down }, pill: { ...out.pill!, y: out.pill!.y + down } } : out);
  }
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
  } else if (bSide === 'left' || (bSide === 'right' && aSide === 'bottom')) {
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
    if (!box || (info.holder !== undefined && !up) || (info.kind === 'arm' && cramped(ctx, info.holder!))) continue;
    const outer = up?.unit ?? 1, unit = outer * factor(ctx, id);
    const o = up ? { x: up.x + box.x * outer, y: up.y + box.y * outer } : { x: box.x, y: box.y };
    const rel = info.shape === 'zone' ? zonePlugs(ctx, info, box.w, box.h) : blockPlugs(ctx, info, box.w, box.h);
    const floor = p.floors[id];
    const at = (q: Pt): Pt => ({ x: o.x + q.x * unit, y: o.y + q.y * unit });
    const place = (r: Rect): Rect => ({ ...at(r), w: r.w * unit, h: r.h * unit });
    const sheet = sheetOf(info, box.w, box.h);
    const part: Part = {
      ...info, x: o.x, y: o.y, w: box.w * unit, h: box.h * unit, depth: up ? up.depth + 1 : 0, unit,
      plugs: rel.map(q => ({ ...q, at: at(q.at), ...(q.pill ? { pill: place(q.pill) } : {}), ...(q.slim ? { slim: place(q.slim) } : {}), ...(q.unit || unit !== 1 ? { unit: (q.unit ?? 1) * unit } : {}) })),
      ...(floor?.h ? { floor: place(floor) } : {}),
      ...(sheet ? { sheet: place({ ...sheet, x: sheet.x, y: sheet.y }) } : {}),
      islands: (p.islands[id] ?? []).map(place),
      banded: hasLayers(floor),
      ...(stepWidths(ctx, id).length ? { steps: layerSteps(ctx, id).map(place) } : {}),
      ...(cramped(ctx, id) ? { cramped: true, blockers: blockersOf(ctx, id) } : {}),
      ...(info.kind === 'arm' ? { chip: place(armChip(ctx, info, box.w, zonePortTags(ctx, info))) } : {}),
    };
    nodes.push(part);
    byId.set(id, part);
  }
  const root = nodes[0];
  const bounds = root ? { x: root.x, y: root.y, w: root.w, h: root.h } : { x: 0, y: 0, w: 400, h: 300 };
  // What is drawn: parts and their tags.
  for (const r of nodes.flatMap(v => [v.sheet ?? v, ...v.plugs.flatMap(q => q.pill ? [q.pill] : [])])) {
    bounds.w = Math.max(bounds.w, r.x + r.w - bounds.x);
    bounds.h = Math.max(bounds.h, r.y + r.h - bounds.y);
  }
  const scene: Scene = { nodes, byId, wires: [], bounds, errors: parts.errors, ctx, range: { lower: 0, upper: Infinity } };
  alignDots(scene, wires);
  const requests: RouteRequest[] = [];
  for (const w of wires) {
    const ends = wireEnds(scene, w);
    if (!ends) continue;
    const { from, to, a, b, info } = ends;
    // A function is drawn as a double line, wider than a value's.
    if (info.tool) a.spread = 3 * wireUnit(a, b);
    requests.push({ id: w.id, connection: JSON.stringify([from.id, a.key, to.id, b.key]), a, b,
      width: wireWidth(info.carries) * wireUnit(a, b), typeWire: info.carries === 'type',
      ...wireObstacles(nodes, byId, from, a, to, b),
      fallback: () => route(a.at, a.side, b.at, b.side) });
  }
  routes.update(requests, routeBudget);
  return { ...scene, wires: routedWires(scene, wires, routes) };
}

// How far a dot may slide along its tag, and how far off its center a wire may
// then meet it.
const SLIDE = 4, MEET = 3;

// Where a wire drops between dots a few pixels out of line, one of them gives a
// little to meet the other.
function alignDots(scene: Scene, wires: readonly Wire[]) {
  const homes = new Map<Plug, number>();
  const ends = wires.flatMap(w => wireEnds(scene, w) ?? []);
  const slide = (plug: Plug, x: number, { preserve = false, travel = SLIDE, dry = false, partner }:
    { preserve?: boolean; travel?: number; dry?: boolean; partner?: Plug } = {}) => {
    const { pill, badge, unit = 1 } = plug;
    if (!pill || badge) return false;
    // An input standing in its zone's result column stays there unless that removes a jog.
    if (preserve && !partner && plug.tag && !plug.tag.result && scene.nodes.some(v => v.plugs.includes(plug)
      && v.plugs.some(q => q.tag?.result && Math.abs(q.at.x - plug.at.x) < 0.5))) return false;
    const home = homes.get(plug) ?? plug.at.x;
    if (Math.abs(x - home) > (travel + MEET) * unit + 0.5) return false;
    // Keep it on the tag's free edge.
    if (x < pill.x + K.PLUG_R * unit || x > pill.x + pill.w - K.SLANT / 2 * unit) return false;
    // Leave no other wire at this dot with a jog it did not have.
    const jogs = (to: number) => ends.filter(({ a, b }) => {
      const other = a === plug ? b : b === plug ? a : undefined;
      const off = other ? Math.abs(other.at.x - to) : 0;
      return other !== partner && off > 0.5 && off < JOG;
    }).length;
    if (preserve ? jogs(x) > jogs(plug.at.x) : jogs(x) >= jogs(plug.at.x)) return false;
    if (dry) return true;
    homes.set(plug, home);
    plug.at = { x, y: plug.at.y };
    plug.nudge = home + Math.max(-travel * unit, Math.min(travel * unit, x - home)) - x;
    return true;
  };
  for (const { from, to, a, b } of ends) {
    // A dot overhead of a left function socket moves out far enough to turn in once.
    if (b.socket?.kind === 'fn' && b.side === 'left' && a.side === 'bottom' && b.at.y > a.at.y
      && a.at.x > b.at.x - JOG && a.at.x < b.at.x + JOG) slide(a, b.at.x - JOG, { preserve: true });
    const off = Math.abs(b.at.x - a.at.x);
    if (a.side !== 'bottom' || b.side !== 'top' || b.at.y <= a.at.y || off <= 0.5 || off >= 2 * JOG) continue;
    // A step just too long to count as a jog still reads as one.
    const preserve = off >= JOG;
    if (slide(a, b.at.x, { preserve }) || slide(b, a.at.x, { preserve })) continue;
    // Split a short offset between the two tag dots instead of asking either
    // dot to move the full distance. Other branches must stay free of new jogs.
    if (off >= JOG || !from.steps || !a.tag || a.tag.result || a.layer !== b.layer || to.shape !== 'block' || b.socket?.kind !== 'arg') continue;
    const unitA = a.unit ?? 1, unitB = b.unit ?? 1;
    const middle = (a.at.x * unitB + b.at.x * unitA) / (unitA + unitB);
    const travel = Math.min(8, Math.max(SLIDE, off / (unitA + unitB) - MEET));
    const together = { preserve: true, travel };
    if (slide(a, middle, { ...together, dry: true, partner: b }) && slide(b, middle, { ...together, dry: true, partner: a })) {
      slide(a, middle, { ...together, partner: b });
      slide(b, middle, { ...together, partner: a });
    }
  }
  // A dot left over a zone's wall slides off it, so its wire need not step aside.
  const walls = scene.nodes.flatMap(v => v.shape === 'block' ? [] : [{ x: v.x, y: v.y }, { x: v.x + v.w, y: v.y }]);
  for (const { a, b } of ends) {
    const wall = a.side === 'bottom' && walls.find(w => w.y > a.at.y && w.y < b.at.y && Math.abs(w.x - a.at.x) < 2 * RIM);
    if (!wall) continue;
    // Toward a function socket facing back at it, which it then reaches in one turn.
    const toward = ends.some(e => e.a === a && e.b.side === 'left' && e.b.at.x > wall.x) || b.at.x > wall.x;
    const aside = (toward ? 1 : -1) * (2 * RIM + 1);
    // Clearing a wall on one branch must not kink another branch.
    if (!slide(a, wall.x + aside, { preserve: true })) slide(a, wall.x - aside, { preserve: true });
  }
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
  // Above a block's inputs there is room to move a run; around a zone, not.
  tidyBundles(views.filter(v => scene.byId.get(v.wire.to.node)?.shape === 'block'));
  splitOnce(scene, views);
  return views;
}

// Down, across, down.
const dogleg = ({ path }: WireView) => path.length === 4 && path[0].x === path[1].x && path[1].y === path[2].y && path[2].x === path[3].x
  && path[1].y > path[0].y && path[3].y > path[2].y;
const level = (w: WireView, y: number) => { w.path = [w.path[0], { ...w.path[1], y }, { ...w.path[2], y }, w.path[3]]; };

// Whether an upright and a level run cross; touching counts.
function crosses(a: Pt, b: Pt, c: Pt, d: Pt) {
  if (a.x === b.x) return c.y === d.y && (a.x - c.x) * (a.x - d.x) <= 0 && (c.y - a.y) * (c.y - b.y) <= 0;
  return c.x === d.x && (c.x - a.x) * (c.x - b.x) <= 0 && (a.y - c.y) * (a.y - d.y) <= 0;
}

// The branches of one output leave their shared run at one height, where each
// stays clear there.
function splitOnce(scene: Scene, views: WireView[]) {
  // How many other outlets' wires a path crosses.
  const crossed = (path: Pt[], from: Pt) => path.slice(1).reduce((sum, q, i) => sum + views.filter(u => u.from !== from).reduce((n, u) =>
    n + u.path.slice(1).filter((d, k) => crosses(path[i], q, u.path[k], d)).length, 0), 0);
  for (const branches of Map.groupBy(views.filter(dogleg), v => v.from).values()) {
    if (new Set(branches.map(v => v.path[1].y)).size < 2) continue;
    const clearAt = (v: WireView, y: number) => {
      const { from, to, a, b } = wireEnds(scene, v.wire)!;
      const path = [v.path[0], { ...v.path[1], y }, { ...v.path[2], y }, v.path[3]];
      return y > v.path[0].y && y < v.path[3].y && crossed(path, v.from) <= crossed(v.path, v.from)
        && clearPath(path, a, b, wireObstacles(scene.nodes, scene.byId, from, a, to, b).obstacles);
    };
    // The height most branches can take; of those, the lowest.
    const [best] = branches.map(v => v.path[1].y).map(y => ({ y, takers: branches.filter(v => v.path[1].y === y || clearAt(v, y)) }))
      .sort((p, q) => q.takers.length - p.takers.length || q.y - p.y);
    for (const v of best.takers) level(v, best.y);
  }
}

// Two wires into one part whose level runs lie close read as one, or cross in a
// tight bundle. Branches of one outlet share a run; other pairs stand a third of
// the way from either end.
function tidyBundles(views: WireView[]) {
  const span = ({ path }: WireView) => [Math.min(path[1].x, path[2].x), Math.max(path[1].x, path[2].x)];
  const bent = views.filter(dogleg);
  for (const [i, v] of bent.entries()) for (const u of bent.slice(i + 1)) {
    if (v.wire.to.node !== u.wire.to.node) continue;
    const [a, b] = span(v), [c, d] = span(u);
    const near = Math.abs(v.path[1].y - u.path[1].y) < JOG && Math.min(b, d) > Math.max(a, c);
    const swapped = (v.from.x - u.from.x) * (v.to.x - u.to.x) < 0;
    if (v.from === u.from) {
      if (near) level(u, v.path[1].y);
      continue;
    }
    if (!near && !(swapped && v.wire.from.node === u.wire.from.node)) continue;
    const top = Math.max(v.from.y, u.from.y), third = (Math.min(v.to.y, u.to.y) - top) / 3;
    if (third <= Math.abs(v.path[1].y - u.path[1].y)) continue;
    const [high, low] = v.path[1].y < u.path[1].y ? [v, u] : [u, v];
    level(high, top + third);
    level(low, top + 2 * third);
  }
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
  const end = enclosing(to, to.shape === 'zone' && b.socket?.kind !== 'gap' || !!b.badge);
  const open = new Set([...start, ...end]);
  const room = start.find(p => end.includes(p));
  const obstacles: Obstacle[] = [];
  for (const v of nodes) {
    if (!open.has(v)) {
      if (v.holder !== undefined && !open.has(byId.get(v.holder)!)) continue;
      const { x, y, w, h } = v.sheet ?? v;
      obstacles.push({ box: { x, y, w, h }, terminal: v === from ? a : v === to ? b : undefined });
    }
    // A zone's walls are drawn: no wire runs along one, or so close as to cover it.
    if (v.shape !== 'block') obstacles.push(...wallsOf(v).map(({ x, y, w, h }) => ({
      box: w ? { x, y: y - RIM, w, h: 2 * RIM } : { x: x - RIM, y, w: 2 * RIM, h }, rim: true as const,
    })));
    // A sheet's frame is drawn, whether the wire is inside or outside it.
    if (v.sheet) obstacles.push(...frameOf(v, v.sheet).map(({ x, y, w, h }) => ({
      box: { x: x - RIM, y: y - RIM, w: w + 2 * RIM, h: h + 2 * RIM }, rim: true as const,
    })));
    if (!open.has(v)) obstacles.push(...stepsOf(v).map(({ box }) => ({ box })));
    for (const q of v.plugs) {
      // Inside an unrelated container its own outline already protects these.
      const r = 6 * (q.unit ?? 1);
      const plug = { x: q.at.x - r, y: q.at.y - r, w: r * 2, h: r * 2 };
      const hidden = (box: Rect) => !open.has(v) && v !== from && v !== to && inside(v, box) && inside(v, { x: box.x + box.w, y: box.y + box.h });
      const pill = q.slim ?? q.pill;
      if (pill && !hidden(pill)) {
        const terminal = v === from && inside(pill, a.at) ? a : v === to && inside(pill, b.at) ? b : undefined;
        obstacles.push({ box: pill, terminal });
      }
      if (!hidden(plug)) obstacles.push({ box: plug, terminal: q === a ? a : q === b ? b : undefined });
    }
  }
  for (const v of open) {
    // A captured wire can drop directly through the band into an inter-arm
    // gutter. Keep the title, badges and the band over each arm clear.
    const header = v.kind === 'arm' ? v.chip
      : v.shape === 'zone' && v.kind !== 'machine' ? { x: v.x, y: v.y, w: headerWidth(v), h: K.TITLE * v.unit } : undefined;
    if (header && !inside(header, a.at) && !inside(header, b.at)) obstacles.push({ box: header });
    if (v.shape === 'match') {
      const arms = nodes.filter(p => p.holder === v.id && p.kind === 'arm').sort((a, b) => a.x - b.x);
      let x = v.x;
      for (const [i, arm] of arms.entries()) {
        const right = i === arms.length - 1 ? v.x + v.w : arm.x + arm.w;
        const band = { x, y: v.y, w: right - x, h: K.TITLE * v.unit };
        if (!inside(band, a.at) && !inside(band, b.at)) obstacles.push({ box: band });
        x = arms[i + 1]?.x ?? right;
      }
      obstacles.push({ box: { x: v.x, y: v.y, w: v.w, h: (K.HEAD + 2) * v.unit }, rim: true });
      // The bars that join the arms: crossed, but never run along.
      for (let up = 0; up <= K.ARM_FOOT; up += 2 * RIM - 1) obstacles.push({ box: { x: v.x, y: v.y + v.h - up * v.unit, w: v.w, h: 0 }, rim: true });
    }
    for (const r of v.steps ?? [...(v.floor ? [v.floor] : []), ...v.islands]) obstacles.push(...edges(r).map(box => ({ box })));
    // A wire inside a terraced zone never rises above the layer it starts on.
    const at = start.indexOf(v);
    if (v.steps && at >= 0) {
      const rises = v.steps.slice((at ? start[at - 1] : a).layer! - v.layer);
      if (rises.length && !rises.some(r => inside(r, b.at))) {
        const top = rises.at(-1)!.y;
        obstacles.push(...rises.map(r => ({ box: r })), { box: { x: v.x, y: top - K.PAD, w: v.w, h: K.PAD } });
      }
    }
    // Beside a step is outside the zone.
    obstacles.push(...(v.steps ?? []).filter(r => r.w < v.w).map(r => ({ box: { x: r.x + r.w, y: r.y, w: v.x + v.w - r.x - r.w, h: Math.min(r.y + r.h, shoulder(v)) - r.y } })));
    // A wire from above the floor into the output comes down the gutter, and
    // steps onto the floor only beside the output.
    const output = v === to && v.kind === 'machine' && (b.key === 'result' || b.key === 'resultType') ? v.plugs.find(q => q.key === 'result')?.pill : undefined;
    if (output && v.steps && v.floor && at >= 0 && (at ? start[at - 1] : a).layer! > v.layer) {
      const { x, y, w, h } = v.floor, reach = output.y - K.PAD / 4;
      obstacles.push({ box: { x, y, w, h: reach - y } }, { box: { x, y: reach, w: output.x - K.PAD * 0.6 - x, h: y + h - reach } });
    }
  }
  return { obstacles, room };
}

// The width of a zone's title band, up to the island beside it.
export const headerWidth = (v: Part) => v.steps?.at(-1)!.w ?? (v.islands[0]?.y === v.y ? v.islands[0].x - v.x : v.w);

// Where a terraced zone's wall right of its steps runs: a gutter over the floor.
export const shoulder = (v: Part) => Math.max(v.steps![0].y, v.floor!.y - K.BAND);

// A zone's walls: its box's, or the outline it steps along.
function wallsOf(v: Part): Rect[] {
  if (!v.steps || !v.floor) return edges(v);
  const right = v.x + v.w, bottom = v.y + v.h;
  const low = shoulder(v);
  const walls = [{ x: v.x, y: v.y, w: 0, h: v.h }, { x: v.x, y: bottom, w: v.w, h: 0 }, { x: right, y: low, w: 0, h: bottom - low }];
  let from = v.x;
  for (const r of v.steps.toReversed()) {
    walls.push({ x: from, y: r.y, w: r.x + r.w - from, h: 0 }, { x: r.x + r.w, y: r.y, w: 0, h: Math.min(r.y + r.h, low) - r.y });
    from = r.x + r.w;
  }
  walls.push({ x: from, y: low, w: right - from, h: 0 });
  return walls;
}

// The four strips of a blueprint's sheet showing around its block or zone.
export const frameOf = (v: Rect, s: Rect): Rect[] => [
  { x: s.x, y: s.y, w: s.w, h: v.y - s.y }, { x: s.x, y: v.y + v.h, w: s.w, h: s.y + s.h - v.y - v.h },
  { x: s.x, y: s.y, w: v.x - s.x, h: s.h }, { x: v.x + v.w, y: s.y, w: s.x + s.w - v.x - v.w, h: s.h },
];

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
