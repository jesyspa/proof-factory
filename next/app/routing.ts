// Orthogonal gutter routing in the innermost zone holding both ends.
// Straight leads clear the ports before the search can turn, and result
// wires favor wall lanes over the open floor.
import { endKey, isZone, portKey } from '../graph.ts';
import type { Node, NodeId } from '../graph.ts';
import { G } from './layout.ts';
import type { Dir, NodeView, Pt, Rect, Scene, WireView } from './layout.ts';
import type { PortGeom } from './ports.ts';
import { ENCLOSURE } from './render/walls.ts';
import { crossingClearance } from './render/wires.ts';

const STUB = 26; // includes room for the rendered corner to round off
const EDGE = 26; // inset of a result wire's hall-side lanes
const MARGIN = 12; // a wire keeps this far from a block's edge
const BEND = 40; // a bend costs as much as this much length
const OVER = 6; // a run over or under a block on another deck costs this many times its length
const LANE = 16; // leaves a gap between adjacent full-size pipes and belts
const CROSS = 4; // prefer a detour around a crossing, not a lap of the hall
const WALL_TURN = 12; // keep the rendered bend outside a wall crossing

const container = (n: Node | undefined): NodeId | undefined => (!n || n.kind === 'machine' ? undefined : n.kind === 'arm' ? n.match : n.zone);

function ancestors(nodes: ReadonlyMap<NodeId, Node>, id: NodeId): NodeId[] {
  const out: NodeId[] = [];
  for (let z = container(nodes.get(id)); z !== undefined && !out.includes(z); z = container(nodes.get(z))) out.push(z);
  return out;
}

// The decks each zone holds something on: its own, its inputs', and every
// deck of what stands inside it.
const held = new WeakMap<Scene, Map<NodeId, Set<number>>>();
function decksHeld(scene: Scene, nodes: ReadonlyMap<NodeId, Node>): Map<NodeId, Set<number>> {
  let m = held.get(scene);
  if (m) return m;
  m = new Map();
  for (const v of scene.nodes) {
    const ds = [v.deck, ...v.rows.map((r) => r.deck)];
    for (const z of [v.id, ...ancestors(nodes, v.id)]) {
      if (!m.has(z)) m.set(z, new Set());
      for (const d of ds) m.get(z)!.add(d);
    }
  }
  held.set(scene, m);
  return m;
}

// The blocks a wire must keep clear of: every block that holds something on
// its deck, except the zones it runs inside (and the zone whose port or inner
// socket it uses).
export function obstacles(scene: Scene, nodes: ReadonlyMap<NodeId, Node>, wv: WireView): NodeView[] {
  const { from, to } = wv.wire;
  const exempt = new Set([...ancestors(nodes, from.node), ...ancestors(nodes, to.node)]);
  if (from.port.kind === 'port') exempt.add(from.node);
  const target = nodes.get(to.node);
  if (target && isZone(target) && to.port.kind !== 'gap') exempt.add(to.node);
  const decks = decksHeld(scene, nodes);
  return scene.nodes.filter((v) => !exempt.has(v.id) && (v.deck === wv.deck || !!decks.get(v.id)?.has(wv.deck)));
}

// The blocks on other decks a wire may cross, but would rather go round.
function others(scene: Scene, nodes: ReadonlyMap<NodeId, Node>, wv: WireView, hard: NodeView[]): NodeView[] {
  const { from, to } = wv.wire;
  const skip = new Set([from.node, to.node, ...ancestors(nodes, from.node), ...ancestors(nodes, to.node), ...hard.map((v) => v.id)]);
  return scene.nodes.filter((v) => !skip.has(v.id) && v.node.kind !== 'machine');
}

function portRect(g: PortGeom): Rect {
  return { ...g.top, h: g.top.h + (g.face?.h ?? 0) };
}

const mouth = (at: Pt): Rect => ({ x: at.x - 8, y: at.y - 12, w: 16, h: 24 });
const sameRect = (a: Rect, b: Rect) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

// Port plates, hoods and faces are solid even on other decks and on zones
// whose interiors we can cross. A type socket and its value opening can
// share one physical port.
function portsOf(v: NodeView): Map<string, Rect> {
  const ports = new Map<string, Rect>();
  for (const r of [...v.rows, ...v.right]) {
    const rect = r.port ? portRect(r.port) : r.enter === 'right' ? mouth(r.at) : undefined;
    if (!rect) continue;
    if (r.socket) ports.set(portKey(r.socket), r.inlet ? portRect(r.inlet) : rect);
    const hood = r.inlet ?? r.port;
    const forced = r.filled && !r.missing && !r.error && !v.isZone;
    if (hood?.kind === 'back' && r.socket && r.socket.kind !== 'resultType' && !r.wired && !r.capped && !forced) {
      ports.set(`landing:${r.key}`, { x: hood.x - 11, y: hood.top.y - 24, w: 22, h: 24 });
    }
    if (r.outlet && r.port?.kind === 'front') ports.set(portKey(r.outlet), rect);
    if (r.nameBoard) ports.set(`name:${r.key}`, r.nameBoard);
    if (r.socket?.kind === 'result' && v.blueprint) ports.set('stopper', { x: r.at.x - 12, y: v.y + v.h, w: 24, h: ENCLOSURE - 2 });
  }
  if ((v.kind === 'lambda' || v.kind === 'pi') && !v.locked) {
    ports.set('add input', { x: v.x + v.w - 42, y: v.y + G.HH / 2 - 14, w: 28, h: 28 });
  }
  if (v.out?.port) ports.set('output plate', portRect(v.out.port));
  if (v.out?.exit === 'right' && !v.out.port) ports.set('out', mouth({ x: v.out.at.x + (v.isZone ? ENCLOSURE / 2 : ENCLOSURE), y: v.out.at.y }));
  else if (v.out?.port) ports.set('out', ports.get('output plate')!);
  return ports;
}

type Barriers = { all: Rect[]; start: Rect[]; end: Rect[]; source?: Rect; target?: Rect };

const footprint = (v: NodeView): Rect => v.blueprint && v.isZone
  ? { x: v.x - ENCLOSURE, y: v.y - ENCLOSURE, w: v.w + 2 * ENCLOSURE, h: v.h + 2 * ENCLOSURE }
  : v;

function barriers(scene: Scene, w: WireView, hard: NodeView[], ports: Map<string, Rect>[], enclosing?: NodeView): Barriers {
  const { from, to } = w.wire;
  const all = hard.map(footprint), start = all.filter((_, i) => hard[i].id !== from.node), end = all.filter((_, i) => hard[i].id !== to.node);
  let source: Rect | undefined, target: Rect | undefined;
  scene.nodes.forEach((v, i) => {
    const p = ports[i];
    const a = v.id === from.node ? p.get(portKey(from.port)) : undefined;
    const b = v.id === to.node ? p.get(portKey(to.port)) : undefined;
    source ??= a; target ??= b;
    const unique: Rect[] = [];
    for (const r of p.values()) {
      // The side coupling stands above the interior pipes of its enclosure.
      if (v === enclosing && v.out?.exit === 'right' && r === p.get('out')) continue;
      if (unique.some((q) => sameRect(r, q))) continue;
      unique.push(r);
      all.push(r);
      if (!a || !sameRect(r, a)) start.push(r);
      if (!b || !sameRect(r, b)) end.push(r);
    }
  });
  return { all, start, end, source, target };
}

// A port on a zone's outside face does not count as being inside that zone.
function scopes(nodes: ReadonlyMap<NodeId, Node>, { wire: { from, to } }: WireView): [NodeId[], NodeId[]] {
  return [
    [...(from.port.kind === 'port' ? [from.node] : []), ...ancestors(nodes, from.node)],
    [...(isZone(nodes.get(to.node)!) && to.port.kind !== 'gap' ? [to.node] : []), ...ancestors(nodes, to.node)],
  ];
}

type Gate = { strip: Rect; inward: number };

// A wire imported into a floor goes through an inward-only side passage, not
// over the header or footer. A bend must be clear of the whole wall thickness.
function passages(zones: NodeView[]): { bands: Rect[]; gates: Gate[] } {
  const bands: Rect[] = [], gates: Gate[] = [];
  for (const v of zones) {
    const floor = v.interior;
    if (!floor || (v.kind !== 'lambda' && v.kind !== 'match' && v.kind !== 'arm' && v.kind !== 'pi')) continue;
    const { x, y, w, h } = footprint(v), bottom = floor.y + floor.h;
    bands.push({ x, y, w, h: floor.y - y }, { x, y: bottom, w, h: y + h - bottom });
    const outside = v.kind === 'match' ? EDGE : WALL_TURN;
    gates.push(
      { strip: { x: x - outside, y: floor.y, w: floor.x - x + outside + WALL_TURN, h: floor.h }, inward: 1 },
      { strip: { x: floor.x + floor.w - WALL_TURN, y: floor.y, w: x + w - floor.x - floor.w + WALL_TURN + outside, h: floor.h }, inward: -1 },
    );
  }
  return { bands, gates };
}

const followsGates = (p: Pt, q: Pt, gates: Gate[]) => gates.every(({ strip, inward }) =>
  (p.y === q.y && Math.sign(q.x - p.x) === inward) || !crosses(p, q, strip));

function wallLanes(zone: NodeView, nearby: NodeView[]): { x: number[]; y: number[] } {
  const floor = zone.interior ?? zone;
  return {
    x: [floor.x + EDGE, floor.x + floor.w - EDGE, ...nearby.flatMap((v) => [v.x - MARGIN, v.x + v.w + MARGIN])],
    y: [floor.y + EDGE, floor.y + floor.h - EDGE, ...nearby.flatMap((v) => [v.y - MARGIN, v.y + v.h + MARGIN])],
  };
}

const step = (p: Pt, d: Dir, k: number): Pt => (d === 'down' ? { x: p.x, y: p.y + k } : { x: p.x + k, y: p.y });
const fits = (x: number, y: number, b: Rect) => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;

function simplify(path: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of path) {
    if (out.length && out.at(-1)!.x === p.x && out.at(-1)!.y === p.y) continue;
    if (out.length >= 2) {
      const a = out.at(-2)!, b = out.at(-1)!;
      if ((a.x === b.x && b.x === p.x && (b.y - a.y) * (p.y - b.y) > 0) ||
          (a.y === b.y && b.y === p.y && (b.x - a.x) * (p.x - b.x) > 0)) out.pop();
    }
    out.push(p);
  }
  return out;
}

// A binary heap of state indices, ordered by the distance each was pushed with.
function heap() {
  const a: [number, number][] = [];
  const less = (i: number, j: number) => a[i][0] < a[j][0];
  const swap = (i: number, j: number) => { const t = a[i]; a[i] = a[j]; a[j] = t; };
  return {
    get size() { return a.length; },
    push(k: number, d: number) {
      a.push([d, k]);
      for (let i = a.length - 1; i > 0 && less(i, (i - 1) >> 1); i = (i - 1) >> 1) swap(i, (i - 1) >> 1);
    },
    pop(): number {
      const top = a[0][1], last = a.pop()!;
      if (a.length) {
        a[0] = last;
        for (let i = 0; ; ) {
          const l = 2 * i + 1, r = l + 1;
          let m = i;
          if (l < a.length && less(l, m)) m = l;
          if (r < a.length && less(r, m)) m = r;
          if (m === i) break;
          swap(i, m); i = m;
        }
      }
      return top;
    },
  };
}

// Mark intersections and edge midpoints on one interleaved grid. Range
// updates keep large zones cheap, even if they cover many individual ports.
function occupancy(X: number[], Y: number[], blocks: Rect[], margin: number): (i: number, j: number) => number {
  const split = (axis: number[]) => axis.flatMap((c, i) => i + 1 < axis.length ? [c, (c + axis[i + 1]) / 2] : [c]);
  const x = split(X), y = split(Y), nx = x.length + 1, ny = y.length + 1;
  const count = new Int32Array(nx * ny);
  const find = (axis: number[], value: number, strict: boolean) => {
    let lo = 0, hi = axis.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (axis[mid] < value || (strict && axis[mid] === value)) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  for (const b of blocks) {
    const i = find(x, b.x - margin, true), i2 = find(x, b.x + b.w + margin, false);
    const j = find(y, b.y - margin, true), j2 = find(y, b.y + b.h + margin, false);
    count[i * ny + j]++; count[i2 * ny + j]--; count[i * ny + j2]--; count[i2 * ny + j2]++;
  }
  for (let i = 0; i < nx - 1; i++) {
    let row = 0;
    for (let j = 0; j < ny - 1; j++) {
      const k = i * ny + j;
      row += count[k];
      count[k] = row + (i ? count[k - ny] : 0);
    }
  }
  return (i, j) => count[i * ny + j];
}

// A* over the grid of block edges, with a state per point and direction.
function search(start: Pt, startH: boolean, end: Pt, endH: boolean, blocks: Rect[], bounds: Rect, soft: Rect[], margin: number, trunk: Pt[][], lanes?: ReturnType<typeof wallLanes>, gates: Gate[] = [], used = emptyRuns(), earlyTurn = false): Pt[] | undefined {
  const xs = new Set([start.x, end.x]), ys = new Set([start.y, end.y]);
  const inB = (x: number, y: number) => fits(x, y, bounds);
  const addEdges = (rects: Rect[], m: number) => {
    for (const b of rects) {
      if (b.x + b.w + m <= bounds.x || bounds.x + bounds.w <= b.x - m || b.y + b.h + m <= bounds.y || bounds.y + bounds.h <= b.y - m) continue;
      for (const x of [b.x - m, b.x + b.w + m]) if (inB(x, bounds.y)) xs.add(x);
      for (const y of [b.y - m, b.y + b.h + m]) if (inB(bounds.x, y)) ys.add(y);
    }
  };
  addEdges(blocks, margin);
  addEdges(soft, MARGIN);
  addEdges(gates.map((g) => g.strip), 0);
  addEdges(used.h, 0);
  addEdges(used.v, 0);
  addEdges(used.ends, 0);
  addEdges(used.turns, 0);
  xs.add(bounds.x); xs.add(bounds.x + bounds.w);
  ys.add(bounds.y); ys.add(bounds.y + bounds.h);
  for (const x of lanes?.x ?? []) if (inB(x, bounds.y)) xs.add(x);
  for (const y of lanes?.y ?? []) if (inB(bounds.x, y)) ys.add(y);
  for (const path of trunk) for (const p of path) if (inB(p.x, p.y)) { xs.add(p.x); ys.add(p.y); }
  const X = [...xs].sort((a, b) => a - b), Y = [...ys].sort((a, b) => a - b);
  const nx = X.length, ny = Y.length;
  if (!inB(start.x, start.y) || !inB(end.x, end.y) || crosses(start, start, blocks, margin) || crosses(end, end, blocks, margin)) return undefined;
  const inside = occupancy(X, Y, blocks, margin);
  const softInside = soft.length ? occupancy(X, Y, soft, MARGIN) : () => 0;
  const hUsed = used.h.length ? occupancy(X, Y, used.h, 0) : () => 0;
  const vUsed = used.v.length ? occupancy(X, Y, used.v, 0) : () => 0;
  const ends = used.ends.length ? occupancy(X, Y, used.ends, 0) : () => 0;
  const turns = used.turns.length ? occupancy(X, Y, used.turns, 0) : () => 0;
  // Gate edges are grid lines, so an edge midpoint suffices to classify it.
  const toRight = gates.length ? occupancy(X, Y, gates.filter(g => g.inward === -1).map(g => g.strip), 0) : () => 0;
  const toLeft = gates.length ? occupancy(X, Y, gates.filter(g => g.inward === 1).map(g => g.strip), 0) : () => 0;
  const wallCost = (axis: number[], lines: number[] | undefined) => axis.map((c) => lines ? 1 + Math.min(1.8, Math.min(...lines.map((l) => Math.abs(l - c))) / 100) : 1);
  const costX = wallCost(X, lanes?.x), costY = wallCost(Y, lanes?.y);
  const hOpen = (i: number, j: number) => !inside(2 * i + 1, 2 * j) && !inside(2 * i, 2 * j) && !inside(2 * i + 2, 2 * j);
  const vOpen = (i: number, j: number) => !inside(2 * i, 2 * j + 1) && !inside(2 * i, 2 * j) && !inside(2 * i, 2 * j + 2);
  const over = (i: number, j: number) => softInside(i, j) ? OVER : 1;
  const si = X.indexOf(start.x), sj = Y.indexOf(start.y), ei = X.indexOf(end.x), ej = Y.indexOf(end.y);
  const heuristic = (i: number, j: number) => (trunk.length ? 0.8 : 1) * (Math.abs(X[i] - end.x) + Math.abs(Y[j] - end.y));
  const N = nx * ny * 2;
  const dist = new Float64Array(N).fill(Infinity), prev = new Int32Array(N).fill(-1), done = new Uint8Array(N);
  const key = (i: number, j: number, h: number) => (i * ny + j) * 2 + h;
  const open = heap();
  const s0 = key(si, sj, startH ? 0 : 1);
  dist[s0] = 0; open.push(s0, heuristic(si, sj));
  let best = -1;
  while (open.size) {
    const cur = open.pop();
    if (done[cur]) continue;
    done[cur] = 1;
    const h = cur % 2, cell = (cur - h) / 2, i = Math.floor(cell / ny), j = cell % ny;
    if (i === ei && j === ej && h === (endH ? 0 : 1)) { best = cur; break; }
    const go = (i2: number, j2: number, h2: number, len: number) => {
      // The middle route cannot double back down either straight lead.
      if (len && ((i === si && j === sj && (startH ? j2 === j && i2 < i : i2 === i && j2 < j)) ||
          (i2 === ei && j2 === ej && (endH ? j === j2 && i > i2 : i === i2 && j > j2)))) return;
      if (len && gates.length) {
        const x = i + i2, y = j + j2;
        if (j === j2 ? (i2 > i ? toRight : toLeft)(x, y) : toRight(x, y) || toLeft(x, y)) return;
      }
      const along = h2 === 0 ? hUsed : vUsed;
      const across = h2 === 0 ? vUsed : hUsed;
      if (h2 !== h && (turns(2 * i, 2 * j) || ends(2 * i, 2 * j))) return;
      if (len && (along(2 * i, 2 * j) || along(i + i2, j + j2) || along(2 * i2, 2 * j2) ||
          ends(2 * i, 2 * j) || ends(i + i2, j + j2) || ends(2 * i2, 2 * j2))) return;
      const k = key(i2, j2, h2);
      const occupied = len > 0 && across(i + i2, j + j2);
      // Give branches from one outlet a modest preference for its existing
      // runs. Clearance still wins; a long detour does not earn its keep.
      const shared = len > 0 && trunk.some((path) => path.some((q, k) => {
        if (!k) return false;
        const p = path[k - 1];
        if (h2 === 0) return p.y === Y[j] && q.y === Y[j] && Math.min(p.x, q.x) <= Math.min(X[i], X[i2]) && Math.max(X[i], X[i2]) <= Math.max(p.x, q.x);
        return p.x === X[i] && q.x === X[i] && Math.min(p.y, q.y) <= Math.min(Y[j], Y[j2]) && Math.max(Y[j], Y[j2]) <= Math.max(p.y, q.y);
      }));
      const delay = earlyTurn && h2 === 1 && i === si ? len * 2 : 0;
      const d = dist[cur] + delay + len * (occupied ? CROSS : shared ? 0.8 : 1) * (h2 === 0 ? costY[j] : costX[i]) + (h2 !== h ? BEND : 0);
      if (d < dist[k]) { dist[k] = d; prev[k] = cur; open.push(k, d + heuristic(i2, j2)); }
    };
    // Turning in place costs a bend; reaching the end point in the wrong
    // direction is fixed by turning there.
    go(i, j, 1 - h, 0);
    if (i + 1 < nx && hOpen(i, j)) go(i + 1, j, 0, (X[i + 1] - X[i]) * over(2 * i + 1, 2 * j));
    if (i > 0 && hOpen(i - 1, j)) go(i - 1, j, 0, (X[i] - X[i - 1]) * over(2 * i - 1, 2 * j));
    if (j + 1 < ny && vOpen(i, j)) go(i, j + 1, 1, (Y[j + 1] - Y[j]) * over(2 * i, 2 * j + 1));
    if (j > 0 && vOpen(i, j - 1)) go(i, j - 1, 1, (Y[j] - Y[j - 1]) * over(2 * i, 2 * j - 1));
  }
  if (best < 0) return undefined;
  const pts: Pt[] = [];
  for (let k = best; k >= 0; k = prev[k]) { const cell = (k - (k % 2)) / 2; pts.push({ x: X[Math.floor(cell / ny)], y: Y[cell % ny] }); }
  return pts.reverse();
}

const exitOf = (scene: Scene, wv: WireView): Dir => {
  const v = scene.byId.get(wv.wire.from.node);
  return wv.wire.from.port.kind === 'out' && !v?.out?.side ? (v?.out?.exit ?? 'down') : 'down';
};
const enterOf = (scene: Scene, wv: WireView): Dir => {
  const v = scene.byId.get(wv.wire.to.node);
  const key = portKey(wv.wire.to.port);
  const row = [...(v?.rows ?? []), ...(v?.right ?? [])].find((r) => r.key === key);
  return row?.side ? 'down' : row?.enter ?? 'down';
};

function crosses(p: Pt, q: Pt, b: Rect, margin?: number): boolean;
function crosses(p: Pt, q: Pt, b: Rect[], margin?: number): boolean;
function crosses(p: Pt, q: Pt, blocks: Rect | Rect[], margin = 0): boolean {
  const [x0, x1, y0, y1] = [Math.min(p.x, q.x), Math.max(p.x, q.x), Math.min(p.y, q.y), Math.max(p.y, q.y)];
  const hits = (b: Rect) => x1 > b.x - margin && x0 < b.x + b.w + margin && y1 > b.y - margin && y0 < b.y + b.h + margin;
  return Array.isArray(blocks) ? blocks.some(hits) : hits(blocks);
}

// A port's plug can lie under its plate. Measure the lead outside the
// footprint, not from the point at which the wire disappears into it.
function lead(p: Pt, d: Dir, port: Rect | undefined, length: number, exit: boolean): Pt {
  const along = d === 'right' ? p.x : p.y;
  const edge = port && (d === 'right' ? port.x + (exit ? port.w : 0) : port.y + (exit ? port.h : 0));
  const covered = edge === undefined ? 0 : Math.max(0, exit ? edge - along : along - edge);
  return step(p, d, (exit ? 1 : -1) * (covered + length));
}

const run = (p: Pt, q: Pt, d: Dir) => d === 'right' ? (p.y === q.y ? q.x - p.x : -Infinity) : (p.x === q.x ? q.y - p.y : -Infinity);
const wireClearance = (w: WireView) => w.carries === 'type' ? 3 : 8;

type Runs = { h: Rect[]; v: Rect[]; ends: Rect[]; turns: Rect[] };
const emptyRuns = (): Runs => ({ h: [], v: [], ends: [], turns: [] });

// A strip blocks parallel traffic and turns, but permits straight crossings
// away from either end. End caps keep crossings off bends and port leads.
function occupiedRuns(previous: WireView[], w: WireView): Runs {
  const runs = emptyRuns();
  const source = endKey(w.wire.from);
  for (const t of previous) {
    if (t.deck !== w.deck || endKey(t.wire.from) === source) continue;
    const gap = w.carries === 'type' && t.carries === 'type' ? LANE / 2 : LANE;
    for (let i = 1; i < t.path.length; i++) {
      const p = t.path[i - 1], q = t.path[i];
      const horizontal = p.y === q.y;
      const clear = crossingClearance(w, t);
      const padX = horizontal ? clear : gap, padY = horizontal ? gap : clear;
      const strip = (width: number): Rect => horizontal
        ? { x: Math.min(p.x, q.x), y: p.y - width, w: Math.abs(q.x - p.x), h: 2 * width }
        : { x: p.x - width, y: Math.min(p.y, q.y), w: 2 * width, h: Math.abs(q.y - p.y) };
      (horizontal ? runs.h : runs.v).push(strip(gap));
      runs.turns.push(strip(clear));
      for (const a of [p, q]) runs.ends.push({ x: a.x - padX, y: a.y - padY, w: 2 * padX, h: 2 * padY });
    }
  }
  return runs;
}

export function routeWires(scene: Scene, nodes: ReadonlyMap<NodeId, Node>): void {
  routePass(scene, nodes);
  const visibleBlocked = () => scene.wires.filter(w => w.blocked?.ends.some(e => e.deck === 0));
  const blocked = scene.mode === 'side' ? visibleBlocked() : [];
  if (blocked.length) {
    // Give the failed carriers first choice of gutter once. Keep the original
    // arrangement if the retry only moves the blockage to another carrier.
    const saved = scene.wires.map(w => ({ path: w.path, blocked: w.blocked }));
    routePass(scene, nodes, new Set(blocked));
    if (visibleBlocked().length >= blocked.length) scene.wires.forEach((w, i) => Object.assign(w, saved[i]));
  }
  let label = 0;
  for (const w of scene.wires) if (w.blocked) w.blocked.label = `W${++label}`;
}

function routePass(scene: Scene, nodes: ReadonlyMap<NodeId, Node>, first?: ReadonlySet<WireView>): void {
  const trunks = new Map<string, Pt[][]>(), previous: WireView[] = [];
  const smoothing: { wire: WireView; from: Pt; to: Pt; path: Pt[] }[] = [];
  const ports = scene.nodes.map((v) => {
    const ports = portsOf(v);
    if (scene.mode === 'side' && v.deck === 0) v.terraces.forEach((f, i) => ports.set(`hall-step:${i}`, f));
    return ports;
  });
  // Preserve aligned Hall result drops before surrounding power runs. Give
  // imported function feeds a lane out of the Hall inputs before local runs
  // cross those launches. Among left-facing intakes, start at the top.
  const intake = (w: WireView) => enterOf(scene, w) === 'right';
  const priority = (w: WireView) => {
    if (scene.mode === 'side' && w.deck === 0) {
      if (w.wire.to.port.kind === 'result' && w.from.x === w.to.x) return -3;
      if (first?.has(w)) return -2;
      if (w.wire.to.port.kind === 'fn' && w.wire.from.port.kind === 'port' &&
          !scopes(nodes, w)[0].includes(ancestors(nodes, w.wire.to.node)[0])) return -1;
    }
    return intake(w) ? 2 : w.wire.to.port.kind === 'fn' ? 1 : 0;
  };
  const ordered = [...scene.wires].sort((a, b) => priority(a) - priority(b) || (intake(a) ? a.to.y - b.to.y : 0));
  for (const wv of ordered) {
    if (wv.link || (first && wv.deck !== 0)) continue;
    wv.blocked = undefined;
    const key = endKey(wv.wire.from);
    const trunk = trunks.get(key) ?? [];
    const exit = exitOf(scene, wv), enter = enterOf(scene, wv);
    if (wv.docked) {
      wv.path = [wv.from, wv.to];
      continue;
    }
    const hard = obstacles(scene, nodes, wv);
    const [sourceScopes, targetScopes] = scopes(nodes, wv);
    const common = sourceScopes.find((id) => targetScopes.includes(id));
    const enclosing = common === undefined ? undefined : scene.byId.get(common);
    const blocks = barriers(scene, wv, hard, ports, enclosing);
    const inField = scene.mode === 'side' && wv.deck > 0 && (!enclosing || enclosing.deck === 0);
    const zone = inField ? undefined : enclosing;
    const field = inField ? scene.fields.find(f => fits(wv.from.x, wv.from.y, f) && fits(wv.to.x, wv.to.y, f)) : undefined;
    const clearance = wireClearance(wv);
    const floor = zone?.kind === 'machine' && wv.deck === zone.deck ? zone.interior : undefined;
    const frame = floor ? { x: floor.x + clearance, y: floor.y + clearance, w: floor.w - 2 * clearance, h: floor.h - 2 * clearance }
      : field ?? zone ?? { x: -1e4, y: -1e4, w: 2e4, h: 2e4 };
    const nearby = others(scene, nodes, wv, hard);
    const other = nearby.map(footprint);
    const socket = wv.wire.to.port.kind;
    const lanes = zone && (socket === 'result' || socket === 'resultType') ? wallLanes(zone, [...hard, ...nearby].filter((v) => v.isZone)) : undefined;
    const imported = inField ? [] : targetScopes.filter((id) => !sourceScopes.includes(id)).flatMap((id) => scene.byId.get(id) ?? []);
    const { bands, gates } = passages(imported);
    const left = frame.x;
    const right = floor ? frame.x + frame.w : Math.max(frame.x + frame.w,
      ...gates.filter(g => g.inward === -1).map(g => g.strip.x + g.strip.w));
    const bounds = { ...frame, w: right - left };
    const used = occupiedRuns(previous, wv);
    const turns = [...used.turns, ...used.ends];
    const source = blocks.source;
    const target = enter === 'right' && blocks.target && wv.to.y >= blocks.target.y + blocks.target.h ? undefined : blocks.target;
    const earlyTurn = exit === 'down' && enter === 'right' && imported.length > 0;
    const startEdge = lead(wv.from, exit, source, 0, true), endEdge = lead(wv.to, enter, target, 0, false);
    // In a short downstream gap, meet in the middle rather than leaving
    // two full leads which pass one another and force a doubled-back turn.
    const gap = exit === 'right' ? endEdge.x - startEdge.x : endEdge.y - startEdge.y;
    const cap = exit === enter && gap > 0 ? Math.min(STUB, gap / 2) : STUB;
    const searched = new Set<string>();
    const tryRoute = (minLead: number, margin: number, soft: Rect[] = [], startLimit = cap, endLimit = startLimit) => {
      const solid = soft.length ? [] : other;
      const leadAt = (p: Pt, d: Dir, port: Rect | undefined, blocks: Rect[], outgoing: boolean) => {
        const limit = outgoing ? startLimit : endLimit;
        const blocked = [...blocks, ...solid];
        const short = Math.min(limit, 14);
        const first = outgoing && (earlyTurn || exit === 'right') ? short : limit;
        for (const length of new Set([first, limit, short, minLead])) {
          if (length < Math.min(first, minLead) || length > limit) continue;
          const q = lead(p, d, port, length, outgoing);
          if (fits(q.x, q.y, bounds) && !crosses(p, q, blocked, margin) && !crosses(p, q, bands) &&
              !crosses(p, q, d === 'right' ? used.h : used.v) && !crosses(p, q, used.ends) &&
              followsGates(outgoing ? p : q, outgoing ? q : p, gates)) return q;
        }
      };
      const a = leadAt(wv.from, exit, source, blocks.start, true), b = leadAt(wv.to, enter, target, blocks.end, false);
      if (!a || !b) return undefined;
      // A shorter lead can still resolve to the same endpoints. Do not retry
      // an identical graph search just because the lead limits differ.
      const attempt = `${a.x},${a.y}|${b.x},${b.y}|${margin}|${!!soft.length}`;
      if (searched.has(attempt)) return undefined;
      searched.add(attempt);
      const obstacles = [...blocks.all, ...solid, ...bands];
      const path = search(a, exit === 'right', b, enter === 'right', obstacles, bounds, soft, margin, trunk, lanes, gates, used, earlyTurn);
      if (!path || wv.carries !== 'data' || exit !== 'down') return path;
      const clean = simplify([wv.from, ...path, wv.to]);
      const [launch, turn, jog, level, next] = clean;
      if (!next || launch.x !== turn.x || turn.y !== jog.y || jog.x !== level.x || level.y !== next.y ||
          Math.sign(jog.x - turn.x) !== Math.sign(next.x - level.x) ||
          turn.y - level.y <= 0 || turn.y - level.y >= clearance || level.y - startEdge.y < clearance) return path;
      // A tiny step back toward the outlet makes a belt kink. Shorten the
      // launch instead when the longer straight run has full clearance.
      const flat = { x: turn.x, y: level.y };
      if (!fits(flat.x, flat.y, bounds) || crosses(flat, level, [...obstacles, ...soft], Math.max(margin, clearance)) ||
          crosses(flat, level, [...used.h, ...used.v, ...turns]) || !followsGates(flat, level, gates)) return path;
      smoothing.push({ wire: wv, from: flat, to: level, path: [launch, flat, ...clean.slice(4)] });
      return path;
    };
    const straight = exit === enter && run(wv.from, wv.to, exit) > 0 && followsGates(wv.from, wv.to, gates) &&
      !crosses(wv.from, wv.to, turns) &&
      (!floor || fits(wv.from.x, frame.y, bounds) && fits(wv.to.x, frame.y, bounds) && wv.from.y >= frame.y && endEdge.y <= floor.y + floor.h) &&
      !crosses(wv.from, wv.to, [...blocks.all.filter((r) => blocks.start.includes(r) && blocks.end.includes(r)), ...other, ...bands], clearance);
    const found = straight ? [] : tryRoute(STUB, MARGIN) ?? tryRoute(STUB, clearance) ?? tryRoute(14, clearance) ??
      tryRoute(STUB, clearance, other) ?? tryRoute(14, clearance, other) ?? tryRoute(clearance, clearance, other) ??
      tryRoute(1, 0, other) ?? tryRoute(1, 0, other, STUB) ??
      tryRoute(1, clearance, other, Math.min(cap, clearance)) ??
      tryRoute(1, 0, other, Math.min(cap, clearance), cap) ?? tryRoute(1, 0, other, cap, Math.min(cap, clearance)) ??
      tryRoute(1, 0, other, Math.min(cap, clearance)) ?? tryRoute(1, 0, other, 1);
    if (!found) {
      const sink = scene.byId.get(wv.wire.to.node);
      const key = portKey(wv.wire.to.port);
      const row = [...(sink?.rows ?? []), ...(sink?.right ?? [])].find(r => r.key === key);
      wv.path = [];
      const deck = scene.mode === 'side' && wv.deck === 0 && sink?.deck === 0 ? 0 : row?.deck ?? sink?.deck ?? wv.deck;
      wv.blocked = { label: '', ends: [
        { at: startEdge, dir: exit, deck: wv.deck }, { at: endEdge, dir: enter, deck },
      ] };
      continue;
    }
    wv.path = simplify([wv.from, ...found, wv.to]).map(p => ({ ...p }));
    trunk.push(wv.path); trunks.set(key, trunk); previous.push(wv);
  }
  // Keep the original lanes while routing other carriers. Only smooth a
  // belt once the replacement is known to clear the finished routes.
  for (const { wire, from, to, path } of smoothing) {
    const used = occupiedRuns(previous, wire);
    if (!crosses(from, to, [...used.h, ...used.v, ...used.ends, ...used.turns])) wire.path = path;
  }
}
