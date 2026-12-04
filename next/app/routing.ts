// Wire routing: orthogonal paths through the gutters between blocks. A wire
// leaves its outlet straight (down, or right from a side outlet), arrives
// straight (down onto a top socket, or right into a Build's side), and between
// the two takes the shortest path with the fewest bends that is drawn over no
// block, and does not pass under one unless that is a long way round. It
// stays inside the innermost zone holding both ends; a value from an
// enclosing zone enters a nested zone through its wall. A wire that goes down
// does so at its end, above its socket.
import { isZone, portKey } from '../graph.ts';
import { fittingBox, landingBox } from './ports.ts';
import type { Node, NodeId } from '../graph.ts';
import { G } from './layout.ts';
import type { Dir, NodeView, Pt, Rect, Scene, WireView } from './layout.ts';
import { rise } from './project.ts';

const STUB = 14;
const MARGIN = 12; // a wire keeps this far from a block's edge
const BEND = 40; // a bend costs as much as this much length
const OVER = 6; // a run that would hide behind a block, or whose posts would stand on one, costs this many times its length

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

// Keep clear of the fittings that this carrier does not enter or leave.
function portTags(scene: Scene, wv: WireView): Rect[] {
  const { from, to } = wv.wire;
  const out: Rect[] = [];
  for (const v of scene.nodes) {
    if (v.out?.exit === 'right' && v.out.fitting && !(v.id === from.node && from.port.kind === 'out')) out.push(fittingBox(v.out.fitting));
    for (const r of [...v.rows, ...v.right]) {
      const target = v.id === to.node && (portKey(to.port) === r.key || r.key === 'result' && to.port.kind === 'resultType');
      if (r.fitting && !target) {
        if (v.isZone || r.enter === 'right') out.push(fittingBox(r.fitting));
        if (r.wireable || r.wired) out.push(landingBox(r.fitting));
      }
      const source = v.id === from.node && r.outlet && portKey(r.outlet) === portKey(from.port);
      const type = v.id === to.node && to.port.kind === 'type' && r.outlet?.kind === 'port' && r.outlet.port === to.port.port;
      if (r.valueFitting && !source && !type) out.push(fittingBox(r.valueFitting));
    }
  }
  return out;
}

// The innermost zone around both ends of a wire: the region it is routed in.
export function region(scene: Scene, nodes: ReadonlyMap<NodeId, Node>, wv: WireView): NodeView | undefined {
  const { from, to } = wv.wire;
  const a = [...(from.port.kind === 'port' ? [from.node] : []), ...ancestors(nodes, from.node)];
  const b = new Set([...(isZone(nodes.get(to.node)!) && to.port.kind !== 'gap' ? [to.node] : []), ...ancestors(nodes, to.node)]);
  const z = a.find((id) => b.has(id));
  return z === undefined ? undefined : scene.byId.get(z);
}

// The steps of a room that are higher than the wire: it keeps in front of them.
function steps(v: NodeView | undefined, deck: number): Rect[] {
  return (v?.terraces ?? []).filter((t) => t.deck > deck).map((t) => ({ x: t.x, y: t.y, w: t.w, h: t.h + rise(Math.min(t.down, t.deck - deck)) }));
}

const step = (p: Pt, d: Dir, k: number): Pt => (d === 'down' ? { x: p.x, y: p.y + k } : { x: p.x + k, y: p.y });

function simplify(path: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of path) {
    if (out.length && out.at(-1)!.x === p.x && out.at(-1)!.y === p.y) continue;
    if (out.length >= 2) {
      const a = out.at(-2)!, b = out.at(-1)!;
      if ((a.x === b.x && b.x === p.x) || (a.y === b.y && b.y === p.y)) out.pop();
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

// Interleave the grid coordinates with the exact edge midpoints the clearance
// checks use, so one coverage mask handles both vertices and edge interiors.
function samples(coords: number[]): Float64Array {
  const out = new Float64Array(2 * coords.length - 1);
  for (let i = 0; i < coords.length; i++) {
    out[2 * i] = coords[i];
    if (i + 1 < coords.length) out[2 * i + 1] = (coords[i] + coords[i + 1]) / 2;
  }
  return out;
}

function firstSample(axis: Float64Array, edge: number, strict: boolean): number {
  let lo = 0, hi = axis.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (axis[mid] < edge || (strict && axis[mid] === edge)) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function coverage(x: Float64Array, y: Float64Array, blocks: Rect[], margin: number): Uint8Array {
  const mask = new Uint8Array(x.length * y.length);
  for (const b of blocks) {
    const x0 = firstSample(x, b.x - margin + 1, true), x1 = firstSample(x, b.x + b.w + margin - 1, false);
    const y0 = firstSample(y, b.y - margin + 1, true), y1 = firstSample(y, b.y + b.h + margin - 1, false);
    if (y0 >= y1) continue;
    for (let i = x0; i < x1; i++) mask.fill(1, i * y.length + y0, i * y.length + y1);
  }
  return mask;
}

// Dijkstra over the grid of block edges, with a state per point and direction.
function search(start: Pt, startH: boolean, end: Pt, endH: boolean, blocks: Rect[], bounds: Rect, soft: Rect[] = [], margin = MARGIN, trunk: Pt[][] = []): Pt[] | undefined {
  const inB = (x: number, y: number) => x >= bounds.x && x <= bounds.x + bounds.w && y >= bounds.y && y <= bounds.y + bounds.h;
  if (!inB(start.x, start.y) || !inB(end.x, end.y)) return undefined;
  const xs = new Set([start.x, end.x, bounds.x, bounds.x + bounds.w]);
  const ys = new Set([start.y, end.y, bounds.y, bounds.y + bounds.h]);
  for (const b of [...blocks, ...soft]) {
    for (const x of [b.x - margin, b.x + b.w + margin]) if (x >= bounds.x && x <= bounds.x + bounds.w) xs.add(x);
    for (const y of [b.y - margin, b.y + b.h + margin]) if (y >= bounds.y && y <= bounds.y + bounds.h) ys.add(y);
  }
  for (const path of trunk) for (const p of path) if (inB(p.x, p.y)) { xs.add(p.x); ys.add(p.y); }
  const X = [...xs].sort((a, b) => a - b), Y = [...ys].sort((a, b) => a - b);
  const nx = X.length, ny = Y.length;
  const sx = samples(X), sy = samples(Y);
  const hardMask = coverage(sx, sy, blocks, margin);
  const stride = sy.length;
  const sample = (i: number, j: number) => 2 * (i * stride + j);
  const si = X.indexOf(start.x), sj = Y.indexOf(start.y), ei = X.indexOf(end.x), ej = Y.indexOf(end.y);
  // Every edge requires both endpoints to be clear. A route that only turns
  // in place, however, has no edge to check.
  if ((si !== ei || sj !== ej) && (hardMask[sample(si, sj)] || hardMask[sample(ei, ej)])) return undefined;
  const softMask = soft.length ? coverage(sx, sy, soft, MARGIN) : undefined;
  const openEdge = (mid: number, delta: number) => !hardMask[mid] && !hardMask[mid - delta] && !hardMask[mid + delta];
  const over = (mid: number) => softMask?.[mid] ? OVER : 1;
  const N = nx * ny * 2;
  const dist = new Float64Array(N).fill(Infinity), prev = new Int32Array(N).fill(-1), done = new Uint8Array(N);
  const key = (i: number, j: number, h: number) => (i * ny + j) * 2 + h;
  const open = heap();
  const s0 = key(si, sj, startH ? 0 : 1);
  dist[s0] = 0; open.push(s0, 0);
  let best = -1;
  while (open.size) {
    const cur = open.pop();
    if (done[cur]) continue;
    done[cur] = 1;
    const h = cur % 2, cell = (cur - h) / 2, i = Math.floor(cell / ny), j = cell % ny;
    if (i === ei && j === ej && h === (endH ? 0 : 1)) { best = cur; break; }
    const go = (i2: number, j2: number, h2: number, len: number) => {
      const k = key(i2, j2, h2);
      // Give branches from one outlet a modest preference for its existing
      // runs. Clearance still wins; a long detour does not earn its keep.
      const shared = len > 0 && trunk.some((path) => path.some((q, k) => {
        if (!k) return false;
        const p = path[k - 1];
        if (h2 === 0) return p.y === Y[j] && q.y === Y[j] && Math.min(p.x, q.x) <= Math.min(X[i], X[i2]) && Math.max(X[i], X[i2]) <= Math.max(p.x, q.x);
        return p.x === X[i] && q.x === X[i] && Math.min(p.y, q.y) <= Math.min(Y[j], Y[j2]) && Math.max(Y[j], Y[j2]) <= Math.max(p.y, q.y);
      }));
      const d = dist[cur] + len * (shared ? 0.8 : 1) + (h2 !== h ? BEND : 0);
      if (d < dist[k]) { dist[k] = d; prev[k] = cur; open.push(k, d); }
    };
    // Turning in place costs a bend; reaching the end point in the wrong
    // direction is fixed by turning there.
    go(i, j, 1 - h, 0);
    const p = sample(i, j);
    if (i + 1 < nx && openEdge(p + stride, stride)) go(i + 1, j, 0, (X[i + 1] - X[i]) * over(p + stride));
    if (i > 0 && openEdge(p - stride, stride)) go(i - 1, j, 0, (X[i] - X[i - 1]) * over(p - stride));
    if (j + 1 < ny && openEdge(p + 1, 1)) go(i, j + 1, 1, (Y[j + 1] - Y[j]) * over(p + 1));
    if (j > 0 && openEdge(p - 1, 1)) go(i, j - 1, 1, (Y[j] - Y[j - 1]) * over(p - 1));
  }
  if (best < 0) return undefined;
  const pts: Pt[] = [];
  for (let k = best; k >= 0; k = prev[k]) { const cell = (k - (k % 2)) / 2; pts.push({ x: X[Math.floor(cell / ny)], y: Y[cell % ny] }); }
  return pts.reverse();
}

const exitOf = (scene: Scene, wv: WireView): Dir => {
  const v = scene.byId.get(wv.wire.from.node);
  return wv.wire.from.port.kind === 'out' && !v?.out?.fitting ? (v?.out?.exit ?? 'down') : 'down';
};
const enterOf = (scene: Scene, wv: WireView): Dir => {
  const v = scene.byId.get(wv.wire.to.node);
  const row = [...(v?.rows ?? []), ...(v?.right ?? [])].find(r => r.key === portKey(wv.wire.to.port));
  return row?.fitting ? 'down' : row?.enter ?? 'down';
};

function baysAlong(scene: Scene, nodes: ReadonlyMap<NodeId, Node>, { wire: { from, to } }: WireView): Rect[] {
  const rooms = new Set([...ancestors(nodes, from.node), ...ancestors(nodes, to.node)]);
  if (from.port.kind === 'port') rooms.add(from.node);
  if (to.port.kind !== 'gap') rooms.add(to.node);
  return [...rooms].flatMap(id => { const bay = scene.byId.get(id)?.workBay; return bay ? [bay] : []; });
}

// Wires from different outlets that share a stretch of one gutter line move
// apart into parallel lanes; wires from one outlet keep one lane, so a shared
// wire splits late. The first and last runs stay on their plugs.
const LANE = 6;
const crosses = (path: Pt[], blocks: Rect[]) => path.slice(1).some((q, i) => {
  const p = path[i];
  const [x0, x1, y0, y1] = [Math.min(p.x, q.x), Math.max(p.x, q.x), Math.min(p.y, q.y), Math.max(p.y, q.y)];
  return blocks.some((b) => x1 > b.x + 0.5 && x0 < b.x + b.w - 0.5 && y1 > b.y + 0.5 && y0 < b.y + b.h - 0.5);
});
function separate(scene: Scene, nodes: ReadonlyMap<NodeId, Node>): void {
  type Seg = { w: WireView; i: number; horiz: boolean; at: number; lo: number; hi: number; src: string };
  const segs: Seg[] = [];
  for (const w of scene.wires) {
    if (w.docked) continue;
    const src = `${w.wire.from.node}/${JSON.stringify(w.wire.from.port)}`;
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
        const bays = baysAlong(scene, nodes, s.w).filter(b => !crosses(s.w.path, [b]));
        move(off);
        // A lane that would run into a block or a clear bay stays on the gutter line.
        const hard = obstacles(scene, nodes, s.w);
        if (crosses(s.w.path, [...bays, ...hard.flatMap((v) => v.solids), ...others(scene, nodes, s.w, hard)])) move(-off);
      }
    });
  }
}

// Give neighboring value carriers a strip of floor between their edges.
// Shift only middle runs: mouths, shared trunks and tight turns stay put.
function spaceCarriers(scene: Scene, nodes: ReadonlyMap<NodeId, Node>) {
  const lanes = scene.wires.filter(w => w.carries !== 'type' && !w.docked).flatMap(w => w.path.slice(1, -2).map((a, i) => {
    const b = w.path[i + 2], axis = a.x === b.x ? 'x' as const : 'y' as const;
    return { w, a, b, axis, along: axis === 'x' ? 'y' as const : 'x' as const, before: w.path[i], after: w.path[i + 3] };
  }));
  const gap = 20;
  for (const lane of lanes) {
    const { w, axis, along, a, b, before, after } = lane;
    const near = lanes.filter(l => l.axis === axis && l.w !== w &&
      !(l.w.wire.from.node === w.wire.from.node && portKey(l.w.wire.from.port) === portKey(w.wire.from.port)) &&
      Math.max(Math.min(a[along], b[along]), Math.min(l.a[along], l.b[along])) + STUB <
      Math.min(Math.max(a[along], b[along]), Math.max(l.a[along], l.b[along])));
    if (!near.some(l => Math.abs(a[axis] - l.a[axis]) < gap)) continue;
    const at = a[axis], room = region(scene, nodes, w);
    const positions = near.flatMap(l => [l.a[axis] - gap, l.a[axis] + gap]).filter(k => Math.abs(at - k) <= gap &&
      near.every(l => Math.abs(k - l.a[axis]) >= gap) &&
      [before, after].every(p => (at - p[axis]) * (k - p[axis]) > 0 && Math.abs(k - p[axis]) >= 8) &&
      (!room || (k >= room[axis] + G.SW && k <= room[axis] + (axis === 'x' ? room.w : room.h) - G.SW)));
    if (!positions.length) continue;
    const hard = obstacles(scene, nodes, w);
    const solids = hard.flatMap<Rect>(v => v.id === w.wire.from.node || v.id === w.wire.to.node ? v.solids : [v]);
    const barriers = [...solids, ...others(scene, nodes, w, hard), ...steps(room, w.deck), ...portTags(scene, w), ...baysAlong(scene, nodes, w)];
    const local = [before, a, b, after];
    for (const k of positions.sort((p, q) => Math.abs(p - at) - Math.abs(q - at))) {
      a[axis] = b[axis] = k;
      if (!crosses(local, barriers)) break;
      a[axis] = b[axis] = at;
    }
  }
}

const distance = (a: Pt, b: Pt) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const length = (path: Pt[]) => path.slice(1).reduce((sum, p, i) => sum + distance(path[i], p), 0);
const pad = (b: Rect, d: number): Rect => ({ x: b.x - d, y: b.y - d, w: b.w + 2 * d, h: b.h + 2 * d });

// A wall run may cross another connection, but must not take over its lane.
function sharesLane(path: Pt[], other: Pt[], clearance: number): boolean {
  return path.slice(1).some((b, i) => {
    const a = path[i], axis = a.x === b.x ? 'x' : 'y', along = axis === 'x' ? 'y' : 'x';
    return other.slice(1).some((d, j) => {
      const c = other[j];
      return c[axis] === d[axis] && Math.abs(a[axis] - c[axis]) < clearance &&
        Math.max(Math.min(a[along], b[along]), Math.min(c[along], d[along])) <
        Math.min(Math.max(a[along], b[along]), Math.max(c[along], d[along]));
    });
  });
}

// Approach the result from the front service strip, using a side wall if the
// producer is too far north. Keep the existing outlet stub and socket approach.
// These candidates must clear the picture as drawn, including opaque floors at
// other heights. A blocked service lane never takes precedence over a gutter.
function mountResult(scene: Scene, nodes: ReadonlyMap<NodeId, Node>, w: WireView): void {
  const { from, to } = w.wire;
  if (w.docked || (to.port.kind !== 'result' && to.port.kind !== 'resultType')) return;
  const room = region(scene, nodes, w);
  if (!room || room.id !== to.node || (from.port.kind === 'port' ? from.node : container(nodes.get(from.node))) !== room.id) return;

  const a = step(w.from, exitOf(scene, w), STUB);
  const south = Math.min(room.y + room.h - G.BW - 28, w.to.y - STUB) - rise(w.drop);
  if (a.y > south || a.y < room.y + 14 || a.x < room.x || a.x > room.x + room.w) return;
  const ordinary = length(w.path);
  // A short delivery (for example a blueprint directly above its Goal) does
  // not need a detour to the wall.
  const fromInput = from.port.kind === 'port';
  if (w.path.length === 2 || (!fromInput && to.port.kind === 'result' && Math.abs(a.x - w.to.x) <= 2 * G.GAPX && ordinary <= distance(w.from, w.to) + STUB)) return;

  const lip = room.right.find(r => r.key === 'result')?.fitting;
  const barriers = [
    ...scene.nodes.flatMap(v => container(v.node) === room.id ? v.id === from.node
      ? v.solids : [pad({ ...v, h: v.h + rise(v.lift) }, v.blueprint ? 23 : 5)] : []),
    ...room.terraces.filter(t => t.deck > w.deck).map(t => pad({ ...t, h: t.h + rise(t.down) }, 4)),
    ...portTags(scene, w).map(b => pad(b, 5)),
    ...baysAlong(scene, nodes, w).map(b => pad(b, 5)),
  ];
  const clear = (path: Pt[]) => !crosses(path, barriers) &&
    // Only the final approach to the type plug is allowed onto the hood.
    !(to.port.kind === 'resultType' && lip && crosses(path.slice(0, -1), [lip.top])) &&
    !scene.wires.some(other => other !== w && sharesLane(path, other.path, w.carries === 'type' && other.carries === 'type' ? 8 : 13));
  const end = { x: w.to.x, y: south };
  const candidates: { path: Pt[]; side?: number }[] = [];
  if (south - a.y <= Math.max(2 * G.GAPY, room.h / 6)) candidates.push({ path: [w.from, a, { x: a.x, y: south }, end, w.to] });
  const inset = w.carries === 'type' ? G.SW / 2 : G.SW + 4;
  for (const side of [room.x + inset, room.x + room.w - inset]) {
    candidates.push({ side, path: [w.from, a, { x: side, y: a.y }, { x: side, y: south }, end, w.to] });
  }
  const mounted = candidates.map(({ side, path }) => ({ side, path: simplify(path), cost: length(path) }))
    .sort((a, b) => a.cost - b.cost)
    .find(({ path, cost }) => cost <= ordinary * (to.port.kind === 'resultType' || fromInput ? 1.6 : 1.2) && clear(path));
  if (!mounted) return;
  w.path = mounted.path.map(p => ({ ...p }));
  w.wall = { side: mounted.side, south };
}

export function routeWires(scene: Scene, nodes: ReadonlyMap<NodeId, Node>): void {
  const trunks = new Map<string, Pt[][]>();
  for (const wv of scene.wires) {
    const key = `${wv.wire.from.node}/${JSON.stringify(wv.wire.from.port)}`;
    const trunk = trunks.get(key) ?? [];
    const exit = exitOf(scene, wv), enter = enterOf(scene, wv);
    const a = step(wv.from, exit, STUB), b = step(wv.to, enter, -STUB - rise(wv.drop));
    if (wv.docked) {
      wv.path = [wv.from, wv.to];
      continue;
    }
    const hard = obstacles(scene, nodes, wv);
    const room = region(scene, nodes, wv);
    const ends = new Set([wv.wire.from.node, wv.wire.to.node]);
    const solids = hard.flatMap<Rect>((v) => ends.has(v.id) ? v.solids : [v]);
    const own = [...solids, ...steps(room, wv.deck)];
    const blocks = [...own, ...portTags(scene, wv)];
    const bounds = room ? { x: room.x + 18, y: room.y, w: room.w - 36, h: room.h } : { x: -1e4, y: -1e4, w: 2e4, h: 2e4 };
    const other = others(scene, nodes, wv, hard);
    // Where a raised wire would pass over a lower block's floor.
    const below = [...hard, ...other].flatMap((v) => v.solids.filter((q) => !q.level && v.deck < wv.deck).map((q) => ({ ...q, y: q.y - rise(wv.deck - v.deck), h: rise(wv.deck - v.deck) })));
    const around = (barriers: Rect[], margin: number, soft: Rect[] = [], stub = STUB) => {
      const start = step(wv.from, exit, stub), end = step(wv.to, enter, -stub - rise(wv.drop));
      if (crosses([wv.from, start], barriers) || crosses([end, wv.to], barriers)) return;
      return search(start, exit === 'right', end, enter === 'right', barriers, bounds, soft, margin, trunk);
    };
    // Trade clearance for a route before sending the wire behind a block.
    const all = [...blocks, ...other], hulls = [...solids, ...other];
    const bays = baysAlong(scene, nodes, wv);
    // Keep work bays clear when possible, but never block necessary wiring.
    const clearBay = bays.length ? around([...all, ...bays], MARGIN, below) ?? around([...all, ...bays], 3, below) : undefined;
    const found = clearBay ?? around(all, MARGIN, below) ?? around(all, 3, below) ?? around(hulls, 3, below)
      ?? around(hulls, 1, below) ?? around(hulls, 1, below, 4) ?? around(solids, 1, other, 4);
    const mid = (a.y + b.y) / 2;
    wv.path = simplify([wv.from, ...(found ?? [a, { x: a.x, y: mid }, { x: b.x, y: mid }, b]), wv.to]).map((p) => ({ ...p }));
    trunk.push(wv.path); trunks.set(key, trunk);
  }
  separate(scene, nodes);
  spaceCarriers(scene, nodes);
  for (const w of scene.wires) mountResult(scene, nodes, w);
}
