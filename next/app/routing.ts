// Orthogonal gutter routing in the innermost zone holding both ends.
// Straight leads clear the ports before the search can turn, and result
// wires favor wall lanes over the open floor.
import { endKey, isZone, portKey } from '../graph.ts';
import type { Node, NodeId } from '../graph.ts';
import type { Dir, NodeView, Pt, Rect, Scene, WireView } from './layout.ts';
import type { PortGeom } from './ports.ts';
import { textWidth } from './render/text.ts';
import { ENCLOSURE } from './render/walls.ts';

const STUB = 26; // includes room for the rendered corner to round off
const EDGE = 26; // inset of a result wire's hall-side lanes
const MARGIN = 12; // a wire keeps this far from a block's edge
const BEND = 40; // a bend costs as much as this much length
const OVER = 6; // a run over or under a block on another deck costs this many times its length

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
    if (r.socket) ports.set(portKey(r.socket), rect);
    if (r.outlet && r.port?.kind === 'front') ports.set(portKey(r.outlet), rect);
    if (r.outlet?.kind === 'port' && r.port) {
      const { top, plate, kind, x } = r.port;
      const w = Math.min(top.w, Math.max(20, textWidth(r.label, 24, 'bold') + 8));
      ports.set(`name:${r.key}`, { x: Math.min(plate.x + plate.w - w, Math.max(top.x, x - w / 2)), y: kind === 'front' ? top.y - 25 : top.y + top.h + 1, w, h: 24 });
    }
    if (r.socket?.kind === 'result' && v.blueprint) ports.set('stopper', { x: r.at.x - 12, y: v.y + v.h, w: 24, h: ENCLOSURE - 2 });
  }
  if (v.out?.port) ports.set('output plate', portRect(v.out.port));
  if (v.out?.exit === 'right') ports.set('out', mouth({ x: v.out.at.x + (v.isZone ? ENCLOSURE / 2 : ENCLOSURE), y: v.out.at.y }));
  else if (v.out?.port) ports.set('out', ports.get('output plate')!);
  return ports;
}

type Barriers = { all: Rect[]; start: Rect[]; end: Rect[]; source?: Rect; target?: Rect };

function barriers(scene: Scene, w: WireView, hard: NodeView[], ports: Map<string, Rect>[]): Barriers {
  const { from, to } = w.wire;
  const all: Rect[] = [...hard], start: Rect[] = hard.filter((v) => v.id !== from.node), end: Rect[] = hard.filter((v) => v.id !== to.node);
  let source: Rect | undefined, target: Rect | undefined;
  scene.nodes.forEach((v, i) => {
    const p = ports[i];
    const a = v.id === from.node ? p.get(portKey(from.port)) : undefined;
    const b = v.id === to.node ? p.get(portKey(to.port)) : undefined;
    source ??= a; target ??= b;
    const unique: Rect[] = [];
    for (const r of p.values()) {
      if (unique.some((q) => sameRect(r, q))) continue;
      unique.push(r);
      all.push(r);
      if (!a || !sameRect(r, a)) start.push(r);
      if (!b || !sameRect(r, b)) end.push(r);
    }
  });
  return { all, start, end, source, target };
}

// The innermost zone around both ends of a wire: the region it is routed in.
function region(scene: Scene, nodes: ReadonlyMap<NodeId, Node>, wv: WireView): NodeView | undefined {
  const { from, to } = wv.wire;
  const a = [...(from.port.kind === 'port' ? [from.node] : []), ...ancestors(nodes, from.node)];
  const b = new Set([...(isZone(nodes.get(to.node)!) && to.port.kind !== 'gap' ? [to.node] : []), ...ancestors(nodes, to.node)]);
  const z = a.find((id) => b.has(id));
  const v = z === undefined ? undefined : scene.byId.get(z);
  return v;
}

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
function search(start: Pt, startH: boolean, end: Pt, endH: boolean, blocks: Rect[], bounds: Rect, soft: Rect[], margin: number, trunk: Pt[][], lanes?: ReturnType<typeof wallLanes>): Pt[] | undefined {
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
  for (const x of lanes?.x ?? []) if (inB(x, bounds.y)) xs.add(x);
  for (const y of lanes?.y ?? []) if (inB(bounds.x, y)) ys.add(y);
  for (const path of trunk) for (const p of path) if (inB(p.x, p.y)) { xs.add(p.x); ys.add(p.y); }
  const X = [...xs].sort((a, b) => a - b), Y = [...ys].sort((a, b) => a - b);
  const nx = X.length, ny = Y.length;
  if (!inB(start.x, start.y) || !inB(end.x, end.y) || crosses(start, start, blocks, margin) || crosses(end, end, blocks, margin)) return undefined;
  const inside = occupancy(X, Y, blocks, margin);
  const softInside = soft.length ? occupancy(X, Y, soft, MARGIN) : () => 0;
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
      const k = key(i2, j2, h2);
      // Give branches from one outlet a modest preference for its existing
      // runs. Clearance still wins; a long detour does not earn its keep.
      const shared = len > 0 && trunk.some((path) => path.some((q, k) => {
        if (!k) return false;
        const p = path[k - 1];
        if (h2 === 0) return p.y === Y[j] && q.y === Y[j] && Math.min(p.x, q.x) <= Math.min(X[i], X[i2]) && Math.max(X[i], X[i2]) <= Math.max(p.x, q.x);
        return p.x === X[i] && q.x === X[i] && Math.min(p.y, q.y) <= Math.min(Y[j], Y[j2]) && Math.max(Y[j], Y[j2]) <= Math.max(p.y, q.y);
      }));
      const d = dist[cur] + len * (shared ? 0.8 : 1) * (h2 === 0 ? costY[j] : costX[i]) + (h2 !== h ? BEND : 0);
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
  return wv.wire.from.port.kind === 'out' ? (v?.out?.exit ?? 'down') : 'down';
};
const enterOf = (scene: Scene, wv: WireView): Dir => {
  const v = scene.byId.get(wv.wire.to.node);
  const key = portKey(wv.wire.to.port);
  return [...(v?.rows ?? []), ...(v?.right ?? [])].find((r) => r.key === key)?.enter ?? 'down';
};

// Wires from different outlets that share a stretch of one gutter line move
// apart into parallel lanes; wires from one outlet keep one lane, so a shared
// wire splits late. The first and last runs stay on their plugs.
const LANE = 6;
const crosses = (p: Pt, q: Pt, blocks: Rect[], margin = 0) => {
  const [x0, x1, y0, y1] = [Math.min(p.x, q.x), Math.max(p.x, q.x), Math.min(p.y, q.y), Math.max(p.y, q.y)];
  return blocks.some((b) => x1 > b.x - margin && x0 < b.x + b.w + margin && y1 > b.y - margin && y0 < b.y + b.h + margin);
};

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

type Route = { barriers: Barriers; start: Pt; end: Pt; clearance: number; bounds: Rect; other: Rect[] };

function separate(scene: Scene, routes: Map<WireView, Route>): void {
  type Seg = { w: WireView; i: number; horiz: boolean; at: number; lo: number; hi: number; src: string };
  const segs: Seg[] = [];
  for (const w of scene.wires) {
    if (!routes.has(w)) continue;
    const src = endKey(w.wire.from);
    for (let i = 1; i + 2 < w.path.length; i++) {
      const p = w.path[i], q = w.path[i + 1], horiz = p.y === q.y;
      segs.push({ w, i, horiz, at: horiz ? p.y : p.x, lo: Math.min(horiz ? p.x : p.y, horiz ? q.x : q.y), hi: Math.max(horiz ? p.x : p.y, horiz ? q.x : q.y), src });
    }
  }
  const groups = new Map<string, Seg[]>();
  for (const s of segs) { const k = `${s.horiz}/${s.at}`; groups.set(k, [...(groups.get(k) ?? []), s]); }
  for (const g of groups.values()) {
    const srcs = [...new Set(g.map((s) => s.src))];
    if (srcs.length < 2) continue;
    // Only outlets whose stretches overlap another's need a lane of their own.
    const clash = srcs.filter((a) => g.some((s) => s.src === a && g.some((t) => t.src !== a && t.lo < s.hi && s.lo < t.hi)));
    const span = Math.min(clash.length - 1, Math.floor((2 * MARGIN - 4) / LANE));
    clash.forEach((src, k) => {
      const off = span > 0 ? (Math.min(k, span) - span / 2) * LANE : 0;
      for (const s of g.filter((t) => t.src === src)) {
        const [p, q] = [s.w.path[s.i], s.w.path[s.i + 1]];
        const move = (k: number) => { if (s.horiz) { p.y += k; q.y += k; } else { p.x += k; q.x += k; } };
        const { barriers: { all, start, end }, start: a, end: b, clearance, bounds, other } = routes.get(s.w)!;
        const path = s.w.path, w = s.w;
        move(off);
        const exit = exitOf(scene, w), enter = enterOf(scene, w);
        if (run(w.from, path[1], exit) < run(w.from, a, exit) || run(path.at(-2)!, w.to, enter) < run(b, w.to, enter) ||
            path.some(({ x, y }) => !fits(x, y, bounds)) ||
            path.slice(1).some((r, i) => crosses(path[i], r, [...(i === 0 ? start : i === path.length - 2 ? end : all), ...other], clearance))) move(-off);
      }
    });
  }
}

export function routeWires(scene: Scene, nodes: ReadonlyMap<NodeId, Node>): void {
  const trunks = new Map<string, Pt[][]>(), routes = new Map<WireView, Route>();
  const ports = scene.nodes.map(portsOf);
  for (const wv of scene.wires) {
    if (wv.link) continue;
    const key = endKey(wv.wire.from);
    const trunk = trunks.get(key) ?? [];
    const exit = exitOf(scene, wv), enter = enterOf(scene, wv);
    if (wv.docked) {
      wv.path = [wv.from, wv.to];
      continue;
    }
    const hard = obstacles(scene, nodes, wv);
    const blocks = barriers(scene, wv, hard, ports);
    const enclosing = region(scene, nodes, wv);
    const inField = scene.mode === 'side' && wv.deck > 0 && (!enclosing || enclosing.deck === 0);
    const zone = inField ? undefined : enclosing;
    const field = inField ? scene.fields.find(f => fits(wv.from.x, wv.from.y, f) && fits(wv.to.x, wv.to.y, f)) : undefined;
    const bounds = field ?? zone ?? { x: -1e4, y: -1e4, w: 2e4, h: 2e4 };
    const other = others(scene, nodes, wv, hard);
    const socket = wv.wire.to.port.kind;
    const lanes = zone && (socket === 'result' || socket === 'resultType') ? wallLanes(zone, [...hard, ...other].filter((v) => v.isZone)) : undefined;
    const clearance = wireClearance(wv);
    const startEdge = lead(wv.from, exit, blocks.source, 0, true), endEdge = lead(wv.to, enter, blocks.target, 0, false);
    // In a short downstream gap, meet in the middle rather than leaving
    // two full leads which pass one another and force a doubled-back turn.
    const gap = exit === 'right' ? endEdge.x - startEdge.x : endEdge.y - startEdge.y;
    const cap = exit === enter && gap > 0 ? Math.min(STUB, gap / 2) : STUB;
    const tryRoute = (minLead: number, margin: number, soft: Rect[] = [], limit = cap) => {
      const solid = soft.length ? [] : other;
      const leadAt = (p: Pt, d: Dir, port: Rect | undefined, blocks: Rect[], outgoing: boolean) => {
        const blocked = [...blocks, ...solid];
        for (const length of [...new Set([limit, Math.min(limit, 14), minLead])]) {
          if (length < Math.min(limit, minLead) || length > limit) continue;
          const q = lead(p, d, port, length, outgoing);
          if (fits(q.x, q.y, bounds) && !crosses(p, q, blocked, margin)) return q;
        }
      };
      const a = leadAt(wv.from, exit, blocks.source, blocks.start, true), b = leadAt(wv.to, enter, blocks.target, blocks.end, false);
      if (!a || !b) return undefined;
      const found = search(a, exit === 'right', b, enter === 'right', [...blocks.all, ...solid], bounds, soft, margin, trunk, lanes);
      if (!found) return undefined;
      routes.set(wv, { barriers: blocks, start: a, end: b, clearance: margin, bounds, other: solid });
      return found;
    };
    const straight = exit === enter && run(wv.from, wv.to, exit) > 0 &&
      !crosses(wv.from, wv.to, [...blocks.all.filter((r) => blocks.start.includes(r) && blocks.end.includes(r)), ...other], clearance);
    const found = straight ? [] : tryRoute(STUB, MARGIN) ?? tryRoute(STUB, clearance) ?? tryRoute(STUB, clearance, other) ??
      tryRoute(14, clearance) ?? tryRoute(14, clearance, other) ?? tryRoute(clearance, clearance, other) ?? tryRoute(1, 0, other) ??
      tryRoute(1, 0, other, STUB);
    const a = lead(wv.from, exit, blocks.source, STUB, true), b = lead(wv.to, enter, blocks.target, STUB, false);
    const mid = (a.y + b.y) / 2;
    // A player can put a plug inside another solid object. Keep that wire
    // visible and editable even when there is no clear lead.
    const fallback = () => search(a, exit === 'right', b, enter === 'right', hard, bounds, other, 1, trunk, lanes) ??
      [a, { x: a.x, y: mid }, { x: b.x, y: mid }, b];
    wv.path = simplify([wv.from, ...(found ?? fallback()), wv.to]).map((p) => ({ ...p }));
    if (found) { trunk.push(wv.path); trunks.set(key, trunk); }
  }
  separate(scene, routes);
}
