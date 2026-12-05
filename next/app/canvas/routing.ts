import type { Pt, Rect } from '../board.ts';
import type { WireInfo } from './parts.ts';
import type { Side } from './scene.ts';

export const wireWidth = (kind: WireInfo['carries']) => kind === 'proof' ? 4 : kind === 'type' ? 1.8 : 2.6;

interface Lead { at: Pt; side: Side }
export interface Obstacle { box: Rect; terminal?: Lead }
interface Run { axis: 0 | 1; lane: number; lo: number; hi: number }
export interface Track extends Run { width: number; source: Lead }

const run = (a: Pt, b: Pt): Run => a.y === b.y
  ? { axis: 0, lane: a.y, lo: Math.min(a.x, b.x), hi: Math.max(a.x, b.x) }
  : { axis: 1, lane: a.x, lo: Math.min(a.y, b.y), hi: Math.max(a.y, b.y) };
const epsilon = 1e-6;
const overlap = (a: number, b: number, c: number, d: number) => Math.max(0, Math.min(b, d) - Math.max(a, c));
const intersects = (r: Run, b: Rect) => r.axis === 0
  ? r.lane > b.y + epsilon && r.lane < b.y + b.h - epsilon && overlap(r.lo, r.hi, b.x, b.x + b.w) > epsilon
  : r.lane > b.x + epsilon && r.lane < b.x + b.w - epsilon && overlap(r.lo, r.hi, b.y, b.y + b.h) > epsilon;
const grow = ({ x, y, w, h }: Rect, d: number): Rect => ({ x: x - d, y: y - d, w: w + 2 * d, h: h + 2 * d });
const inBox = (p: Pt, b: Rect) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;
const touches = (a: Rect, b: Rect) => a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
const offset = ({ at: { x, y }, side }: Lead, d: number): Pt => ({
  x: x + (side === 'left' ? -d : side === 'right' ? d : 0),
  y: y + (side === 'top' ? -d : side === 'bottom' ? d : 0),
});
// Clearance is measured between the visible stroke edges, not between centerlines.
const separation = (a: number, b: number) => (a + b) / 2 + 2 * Math.max(a, b);

export function remember(path: Pt[], width: number, source: Lead): Track[] {
  return path.slice(1).map((p, i) => ({ ...run(path[i], p), width, source }));
}

export function routeAround(a: Lead, b: Lead, width: number, obstacles: Obstacle[], tracks: Track[], room?: Rect): Pt[] | undefined {
  // In a narrow gap shorten the leads first, then sacrifice clearance before
  // allowing the wire to leave its enclosing zone.
  const clearance = 2 + width * 1.5;
  for (const [padding, lead, bound] of [[clearance, 15, room], [clearance, 0, room], [width / 2 + 1, 0, room], [0, 0, room], [0, 0, undefined]] as const) {
    const boxes = obstacles.map(o => ({ ...o, box: grow(o.box, padding) })).filter(o => !bound || touches(bound, o.box));
    const terminal = (t: Lead) => {
      let distance = lead;
      for (const { box, terminal } of boxes) {
        if (terminal !== t) continue;
        const { x, y } = t.at;
        const exit = t.side === 'top' ? y - box.y : t.side === 'bottom' ? box.y + box.h - y
          : t.side === 'left' ? x - box.x : box.x + box.w - x;
        distance = Math.max(distance, exit);
      }
      const p = offset(t, distance);
      if (bound && !inBox(p, bound)) return;
      const stub = run(t.at, p);
      if (boxes.some(o => o.terminal !== t && intersects(stub, o.box))) return;
      return p;
    };
    const start = terminal(a), end = terminal(b);
    if (!start || !end) continue;
    const mid = boxes.map(o => o.box);
    let middle: Pt[] | undefined;
    if (bound) {
      const area = neighborhood(start, end, bound);
      if (area) {
        // A path leaving this neighborhood cannot be cheaper than this bound,
        // even at the discounted rate for sharing an existing trunk.
        const minCostOutside = (Math.abs(end.x - start.x) + Math.abs(end.y - start.y) + 2 * SEARCH_MARGIN) * (tracks.some(t => t.source === a) ? 1 - SHARED_DISCOUNT : 1);
        middle = search(start, end, a, b, width, mid.filter(box => touches(area, box)), tracks, area, minCostOutside);
      }
    }
    middle ??= search(start, end, a, b, width, mid, tracks, bound);
    if (middle) return simplify([a.at, ...middle, b.at]);
  }
}

const SEARCH_MARGIN = 70;
const SHARED_DISCOUNT = 0.2;

function neighborhood(a: Pt, b: Pt, room: Rect): Rect | undefined {
  const x = Math.max(room.x, Math.min(a.x, b.x) - SEARCH_MARGIN);
  const y = Math.max(room.y, Math.min(a.y, b.y) - SEARCH_MARGIN);
  const right = Math.min(room.x + room.w, Math.max(a.x, b.x) + SEARCH_MARGIN);
  const bottom = Math.min(room.y + room.h, Math.max(a.y, b.y) + SEARCH_MARGIN);
  const w = right - x, h = bottom - y;
  if (w * h < room.w * room.h / 2) return { x, y, w, h };
}

function simplify(points: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of points) {
    const prev = out.at(-1), before = out.at(-2);
    if (prev?.x === p.x && prev.y === p.y) continue;
    if (prev && before && (before.x === prev.x && prev.x === p.x || before.y === prev.y && prev.y === p.y)) out.pop();
    out.push(p);
  }
  return out;
}

// Search the orthogonal grid induced by obstacle edges, terminals and track clearances.
// This keeps the search independent of the dimensions of a board or zone.
function search(start: Pt, end: Pt, a: Lead, b: Lead, width: number, boxes: Rect[], tracks: Track[], room?: Rect, limit = Infinity): Pt[] | undefined {
  const xs = new Set([start.x, end.x]), ys = new Set([start.y, end.y]);
  const add = (axis: 0 | 1, x: number) => {
    const lo = axis ? room?.x : room?.y, hi = axis ? room?.w : room?.h;
    if (lo === undefined || (x >= lo && x <= lo + hi!)) (axis ? xs : ys).add(x);
  };
  for (const r of boxes) {
    add(1, r.x); add(1, r.x + r.w);
    add(0, r.y); add(0, r.y + r.h);
  }
  for (const t of tracks) {
    const d = separation(width, t.width);
    add(t.axis, t.lane - d); add(t.axis, t.lane + d);
    if (t.source === a) add(t.axis, t.lane);
  }
  const x = [...xs].sort((a, b) => a - b), y = [...ys].sort((a, b) => a - b);
  const nx = x.length, ny = y.length;
  const leads = [run(a.at, start), run(end, b.at)];
  const lengthRate = tracks.some(t => t.source === a) ? 1 - SHARED_DISCOUNT : 1;
  const edges = [new Float64Array(nx * ny).fill(-1), new Float64Array(nx * ny).fill(-1)];
  const lanes = [y, x].map((coords, axis) => coords.map(lane => ({
    walls: boxes.filter(box => axis
      ? lane > box.x + epsilon && lane < box.x + box.w - epsilon
      : lane > box.y + epsilon && lane < box.y + box.h - epsilon),
    along: tracks.filter(t => t.axis === axis && Math.abs(t.lane - lane) < separation(width, t.width) - epsilon),
    across: tracks.filter(t => t.axis !== axis && t.source !== a && lane > t.lo && lane < t.hi),
  })));
  function edgeCost(axis: number, i: number, j: number) {
    const k = j * nx + i;
    if (edges[axis][k] !== -1) return edges[axis][k];
    const lo = axis ? y[j] : x[i], hi = axis ? y[j + 1] : x[i + 1];
    const lane = axis ? x[i] : y[j];
    const { walls, along, across } = lanes[axis][axis ? i : j];
    if (walls.some(box => overlap(lo, hi, axis ? box.y : box.x, axis ? box.y + box.h : box.x + box.w) > epsilon) ||
      leads.some(t => t.axis === axis && t.lane === lane && overlap(lo, hi, t.lo, t.hi) > epsilon)) return edges[axis][k] = Infinity;
    let c = hi - lo, shared = 0;
    for (const t of along) {
      const together = overlap(lo, hi, t.lo, t.hi), d = Math.abs(t.lane - lane);
      if (t.source === a && d < epsilon) shared = Math.max(shared, together);
      else c += 18 * (1 - d / separation(width, t.width)) * together;
    }
    for (const t of across) if (t.lane >= lo && t.lane < hi) c += 20;
    return edges[axis][k] = c - SHARED_DISCOUNT * shared;
  }
  const source = y.indexOf(start.y) * nx + x.indexOf(start.x), target = y.indexOf(end.y) * nx + x.indexOf(end.x);
  // Direction is part of the state so we can charge for bends.
  const directions = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  const dir = (side: Side) => side === 'left' ? 0 : side === 'right' ? 1 : side === 'top' ? 2 : 3;
  const first = source * 4 + dir(a.side), into = dir(b.side) ^ 1;
  const best = new Float64Array(nx * ny * 4).fill(Infinity);
  const prev = new Int32Array(best.length).fill(-1);
  const queue = new MinQueue();
  best[first] = 0;
  queue.push({ key: first, cost: 0, priority: 0 });
  let finish = -1, total = limit;
  for (let item; (item = queue.pop());) {
    if (item.priority >= total) break;
    const { key, cost } = item;
    if (cost !== best[key]) continue;
    const index = key >> 2, entered = key & 3;
    if (index === target && entered !== (into ^ 1)) {
      const c = cost + (entered === into ? 0 : 14);
      if (c < total) { finish = key; total = c; }
      continue;
    }
    const i = index % nx, j = Math.floor(index / nx);
    for (let next = 0; next < 4; next++) {
      if (next === (entered ^ 1)) continue;
      const [dx, dy] = directions[next];
      const u = i + dx, v = j + dy;
      if (u < 0 || u >= nx || v < 0 || v >= ny) continue;
      const c = cost + edgeCost(next >> 1, Math.min(i, u), Math.min(j, v)) + (next === entered ? 0 : 14);
      const k = (v * nx + u) * 4 + next;
      if (c >= best[k]) continue;
      const hx = Math.abs(end.x - x[u]), hy = Math.abs(end.y - y[v]);
      const bend = (next < 2 ? hy : hx) > 0 ? 14 : 0;
      best[k] = c;
      prev[k] = key;
      queue.push({ key: k, cost: c, priority: c + (hx + hy) * lengthRate + bend });
    }
  }
  if (finish < 0) return;
  const path: Pt[] = [];
  for (let k = finish; k >= 0; k = prev[k]) {
    const i = k >> 2;
    path.push({ x: x[i % nx], y: y[Math.floor(i / nx)] });
  }
  return path.reverse();
}

interface Entry { key: number; cost: number; priority: number }
class MinQueue {
  private heap: Entry[] = [];

  push(item: Entry) {
    const h = this.heap;
    let i = h.length;
    h.push(item);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (h[p].priority <= item.priority) break;
      h[i] = h[p]; i = p;
    }
    h[i] = item;
  }

  pop(): Entry | undefined {
    const h = this.heap, first = h[0], last = h.pop();
    if (!last || !h.length) return first;
    let i = 0;
    for (let child = 1; child < h.length; child = i * 2 + 1) {
      if (child + 1 < h.length && h[child + 1].priority < h[child].priority) child++;
      if (h[child].priority >= last.priority) break;
      h[i] = h[child]; i = child;
    }
    h[i] = last;
    return first;
  }
}
