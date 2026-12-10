import type { Pt, Rect } from '../board.ts';
import type { WireInfo } from './parts.ts';
import type { Side } from './scene.ts';

export const wireWidth = (kind: WireInfo['carries']) => kind === 'proof' ? 4 : kind === 'type' ? 1.8 : 2.6;

// `spread` is how much wider than its width a wire from here is drawn.
interface Lead { at: Pt; side: Side; spread?: number }
// How near two runs lie when their strokes read as one: where they meet, and
// with a double line among them, wherever they leave no gap.
export function merging(a: number, from: Lead, b: number, to: Lead) {
  const spread = (from.spread ?? 0) + (to.spread ?? 0);
  return (a + b) / 2 + (spread && spread / 2 + 1);
}
interface Room extends Rect { floor?: Rect }
interface Lane { rims: Rect[]; walls: Rect[]; margins: Rect[]; work?: Rect; sides: Rect[]; along: Track[]; across: Track[]; corridor?: Rect[] }
// A zero-width obstacle, such as a wall, is only kept clear of, never blocked by.
// A rim is a drawn border or frame, given as a box of any width, zero included:
// wires cross it but never run along its longer side.
export interface Obstacle { box: Rect; terminal?: Lead; rim?: true }
export const RIM = 3; // how close a wire may run beside a rim
// Whether a run of `axis` (0 across, 1 down) at `lane` would run along a rim.
export const onRim = (axis: number, lane: number, r: Rect) => axis
  ? r.h > r.w && lane > r.x - RIM && lane < r.x + r.w + RIM
  : r.w >= r.h && lane > r.y - RIM && lane < r.y + r.h + RIM;
interface PaddedObstacle extends Obstacle { margin: Rect }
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
const covers = (lo: number, hi: number, origin: number, size: number) => lo >= origin - epsilon && hi <= origin + size + epsilon;
const grow = ({ x, y, w, h }: Rect, d: number): Rect => ({ x: x - d, y: y - d, w: w + 2 * d, h: h + 2 * d });
const inBox = (p: Pt, b: Rect) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;
const within = (p: Pt, b: Rect) => p.x > b.x + epsilon && p.x < b.x + b.w - epsilon && p.y > b.y + epsilon && p.y < b.y + b.h - epsilon;
// A floor and the half of the band around it nearest to it. Where a wire's
// lead heads toward the floor from within that band, the band side stops at it.
function apron(floor: Rect, room: Rect, clearance: number, ends: [Lead, Pt][]): Rect {
  const band = Math.min(floor.x - room.x, room.x + room.w - floor.x - floor.w, room.y + room.h - floor.y - floor.h) / 2;
  const d = Math.max(clearance, band);
  let top = d, bottom = d, left = d, right = d;
  for (const [{ side }, p] of ends) {
    if (!inBox(p, grow(floor, d)) || within(p, floor)) continue;
    if (side === 'bottom' && p.y <= floor.y) top = Math.min(top, floor.y - p.y);
    if (side === 'top' && p.y >= floor.y + floor.h) bottom = Math.min(bottom, p.y - floor.y - floor.h);
    if (side === 'right' && p.x <= floor.x) left = Math.min(left, floor.x - p.x);
    if (side === 'left' && p.x >= floor.x + floor.w) right = Math.min(right, p.x - floor.x - floor.w);
  }
  return { x: floor.x - left, y: floor.y - top, w: floor.w + left + right, h: floor.h + top + bottom };
}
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

// A shared trunk occupies one lane regardless of how many destinations use it.
function mergeTracks(tracks: Track[]): Track[] {
  const groups = new Map<Lead, Map<string, Track[]>>();
  for (const t of tracks) {
    const lanes = groups.get(t.source) ?? new Map<string, Track[]>();
    groups.set(t.source, lanes);
    const key = `${t.axis}:${t.lane}:${t.width}`;
    const lane = lanes.get(key) ?? [];
    lanes.set(key, lane);
    lane.push(t);
  }
  const runs: Track[] = [];
  for (const lanes of groups.values()) for (const lane of lanes.values()) {
    let last: Track | undefined;
    for (const t of lane.sort((a, b) => a.lo - b.lo)) {
      if (last && t.lo <= last.hi + epsilon) last.hi = Math.max(last.hi, t.hi);
      else runs.push(last = { ...t });
    }
  }
  return runs;
}

export interface Routed {
  path: Pt[];
  retry(tracks: Track[]): Generator<void, Pt[] | undefined>;
}

export function routeAround(a: Lead, b: Lead, width: number, obstacles: Obstacle[], tracks: Track[], room?: Room): Pt[] | undefined {
  return drain(routeSteps(a, b, width, obstacles, tracks, room))?.path;
}

export function drain<T>(steps: Generator<void, T>): T {
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

// Yields every few thousand search steps, so a caller can spread one route over several frames.
export function* routeSteps(a: Lead, b: Lead, width: number, obstacles: Obstacle[], tracks: Track[], room?: Room): Generator<void, Routed | undefined> {
  // Make stroke clearance a preference beyond the solid boundary, so tight
  // gaps don't force a detour. Leave each socket face by just enough to turn.
  const clearance = 2 + width * 1.5;
  const hasBareLead = !obstacles.some(o => o.terminal === a) || !obstacles.some(o => o.terminal === b);
  tracks = mergeTracks(tracks);
  const attempts = [[width / 2 + 1, 0, room], [0, 0, room]] as const;
  const preferred = [[width / 2 + 1, 15, room]] as const;
  const unbounded = [[0, 0, undefined]] as const;
  const lateral = a.side === 'left' || a.side === 'right';
  // Carry a lateral outlet past its tag before turning down the block's side.
  // If a neighbor blocks that stub, use the socket's usual minimum clearance.
  const clearances = [...(hasBareLead ? preferred : []), ...attempts, ...(room ? unbounded : [])];
  const outletLeads = lateral ? [18 + width, 0] : [0];
  for (const [[padding, freeLead, bound], outletLead] of
    clearances.flatMap(attempt => outletLeads.map(lead => [attempt, lead] as const))) {
    const boxes: PaddedObstacle[] = obstacles.map(o => ({ ...o, box: o.box.w && o.box.h && !o.rim ? grow(o.box, padding) : o.box, margin: grow(o.box, clearance) }))
      .filter(o => !bound || touches(bound, o.margin));
    const terminal = (t: Lead) => {
      const minimum = boxes.some(o => o.terminal === t) ? 0 : freeLead;
      let distance = t === a ? Math.max(minimum, outletLead) : minimum;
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
      if (boxes.some(o => o.terminal !== t && !o.rim && intersects(stub, o.box))) return;
      return p;
    };
    const start = terminal(a), end = terminal(b);
    if (!start || !end) continue;
    // Padding can push facing stubs past each other, leaving no way between the
    // two ends but around a block. Try without it.
    if (padding && a.side === 'bottom' && b.side === 'top' && b.at.y > a.at.y && end.y < start.y) continue;
    // A wire with both ends off layer 0 keeps off it, running mid-gutter.
    const work = room?.floor && !within(start, room.floor) && !within(end, room.floor) ? apron(room.floor, room, clearance, [[a, start], [b, end]]) : undefined;
    let found: Pt[] | undefined;
    if (bound) {
      const area = neighborhood(start, end, bound);
      if (area) {
        // A path leaving this neighborhood cannot be cheaper than this bound,
        // even at the discounted rate for sharing an existing trunk.
        const minCostOutside = (Math.abs(end.x - start.x) + Math.abs(end.y - start.y) + 2 * SEARCH_MARGIN) * minimumRate(a, tracks);
        found = yield* search(start, end, a, b, width, boxes.filter(o => touches(area, o.margin)), tracks, work, area, minCostOutside);
      }
    }
    found ??= yield* search(start, end, a, b, width, boxes, tracks, work, bound);
    if (found) {
      const finish = (points: Pt[], others: Track[]) => dejog(simplify([a.at, ...points, b.at]), a, b, width, obstacles, others, bound);
      const path = finish(found, tracks);
      return { path, *retry(tracks) {
        // Look for a nearby detour without relaxing the original route's clearances.
        const runs = remember(path, width, a);
        const corridor = runs.map(t => grow(trackBox(t), REPAIR_MARGIN));
        const others = mergeTracks(tracks);
        const detour = yield* search(start, end, a, b, width, boxes, others, work, bound, Infinity, { runs, corridor });
        return detour && finish(detour, others);
      } };
    }
  }
}

const SEARCH_MARGIN = 70;
const REPAIR_MARGIN = 42;
const SHARED_DISCOUNT = 0.08;
const BEND_COST = 22;
const CROSSING_COST = 128;
const FINAL_RUN = 24;
// How far a crossing keeps from a bend.
const BEND_GAP = 5;
// A function's double line crossing another wire this near a port reads as a tangle at the port; far away, as a plain crossing.
const PORT_ZONE = 240;
// The cost of the last turn, this far before the socket.
const finalTurn = (remaining: number) => remaining > FINAL_RUN ? (remaining - FINAL_RUN) / 2 : 2 * (FINAL_RUN - remaining);
const SIDE_RATE = 0.02;
const YIELD_STEPS = 2048;
const minimumRate = (a: Lead, tracks: Track[]) => 1 - SIDE_RATE - (tracks.some(t => t.source === a) ? SHARED_DISCOUNT : 0);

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

// A run between two turns shorter than this reads as a kink.
export const JOG = 16;

const length = (a: Pt, b: Pt) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

// The search steps a wire out of a margin or a lane by a few pixels. Take such
// a step out by sliding the run on one side of it into line with the other, or
// else widen it into a plain turn, where the wire stays clear and meets no more
// of the other wires. Failing that, a slide may cost one more crossing.
// Whether a run between two inner turns is shorter than a jog. The first and
// last runs belong to the ports.
export function jogged(path: Pt[]): boolean {
  const turns = simplify(path);
  return turns.slice(1, -2).some((p, i) => {
    const d = length(p, turns[i + 2]);
    return d > 0.5 && d < JOG - 0.5;
  });
}

// The path with its jogs slid out, whatever other wires that crowds.
export const straighten = (path: Pt[], a: Lead, b: Lead, width: number, boxes: Obstacle[], room?: Rect, tracks: Track[] = []) =>
  dejog(path, a, b, width, boxes, tracks, room);

// Whether a path stays off blocks and does not run along a rim; its two ends
// leave their own part.
export function clearPath(points: Pt[], a: Lead, b: Lead, boxes: Obstacle[], room?: Rect): boolean {
  return points.slice(1).every((q, i) => {
    const r = run(points[i], q), last = i === points.length - 2;
    if (room && !(inBox(points[i], room) || !i) && !(inBox(q, room) || last)) return false;
    return !boxes.some(o => o.rim
      ? onRim(r.axis, r.lane, o.box) && (r.axis ? overlap(r.lo, r.hi, o.box.y, o.box.y + o.box.h) : overlap(r.lo, r.hi, o.box.x, o.box.x + o.box.w)) > epsilon
      : !(i === 0 && o.terminal === a) && !(last && o.terminal === b) && !!o.box.w && !!o.box.h && intersects(r, o.box));
  });
}

function dejog(path: Pt[], a: Lead, b: Lead, width: number, boxes: Obstacle[], tracks: Track[], room?: Rect): Pt[] {
  const clashes = (points: Pt[]) => {
    let n = 0;
    for (const p of remember(points, width, a)) for (const t of tracks) {
      if (t.source === a) continue;
      if (t.axis !== p.axis) n += covers(t.lane, t.lane, p.lo, p.hi - p.lo) && covers(p.lane, p.lane, t.lo, t.hi - t.lo) ? 1 : 0;
      else if (Math.abs(t.lane - p.lane) < Math.max(merging(width, a, t.width, t.source), (width + t.width) / 2 + 1) && overlap(p.lo, p.hi, t.lo, t.hi) > epsilon) n += 2;
    }
    return n;
  };
  const clear = (points: Pt[]) => clearPath(points, a, b, boxes, room);
  // An end keeps its direction and enough of its run to be seen.
  const leads = (points: Pt[]) => [[path[0], path[1], points[0], points[1]], [path.at(-1)!, path.at(-2)!, points.at(-1)!, points.at(-2)!]]
    .every(([p, q, r, s]) => Math.sign(q.x - p.x) === Math.sign(s.x - r.x) && Math.sign(q.y - p.y) === Math.sign(s.y - r.y)
      && length(r, s) >= Math.min(length(p, q), JOG / 4) - epsilon);
  // One move can undo another, so no path is taken twice.
  const taken = new Set([JSON.stringify(path)]);
  for (let k = 1; k < path.length - 2; k++) {
    const p = path[k], q = path[k + 1];
    if (length(p, q) >= JOG - epsilon) continue;
    const axis = p.x === q.x ? 'y' : 'x';
    const wide = Math.sign(q[axis] - p[axis]) * JOG;
    const moved = [[k + 1, k + 2, p[axis]], [k - 1, k, q[axis]], [k + 1, k + 2, p[axis] + wide], [k - 1, k, q[axis] - wide],
      [k + 1, k + 2, p[axis], 1], [k - 1, k, q[axis], 1],
      [k + 1, k + 2, p[axis] + 1.3 * wide, 1], [k - 1, k, q[axis] - 1.3 * wide, 1]].flatMap(([i, j, to, extra = 0]) => {
      if (i === 0 || j === path.length - 1) return [];
      const next = simplify(path.map((v, n) => n === i || n === j ? { ...v, [axis]: to } : v));
      return next.length > 1 && !taken.has(JSON.stringify(next)) && leads(next) && clear(next)
        && clashes(next) <= clashes(path) + extra ? [next] : [];
    })[0];
    if (moved) {
      path = moved;
      taken.add(JSON.stringify(path));
      k = 0;
    }
  }
  return path;
}

const trackBox = ({ axis, lane, lo, hi }: Run): Rect => axis
  ? { x: lane, y: lo, w: 0, h: hi - lo }
  : { x: lo, y: lane, w: hi - lo, h: 0 };
interface RepairArea { runs: Run[]; corridor: Rect[] }

// Search the orthogonal grid induced by obstacle edges, terminals and track clearances.
// This keeps the search independent of the dimensions of a board or zone.
function* search(start: Pt, end: Pt, a: Lead, b: Lead, width: number, boxes: PaddedObstacle[], tracks: Track[], keepClear?: Rect, room?: Rect, limit = Infinity, repair?: RepairArea): Generator<void, Pt[] | undefined> {
  const xs = new Set([start.x, end.x]), ys = new Set([start.y, end.y]);
  if (repair) {
    boxes = boxes.filter(o => repair.corridor.some(r => touches(r, o.margin)));
    tracks = tracks.filter(t => {
      const reach = grow(trackBox(t), separation(width, t.width));
      return repair.corridor.some(r => touches(r, reach));
    });
  }
  const add = (axis: 0 | 1, x: number) => {
    const lo = axis ? room?.x : room?.y, hi = axis ? room?.w : room?.h;
    if (lo === undefined || (x >= lo && x <= lo + hi!)) (axis ? xs : ys).add(x);
  };
  for (const t of repair?.runs ?? []) add(t.axis, t.lane);
  for (const r of [...boxes.flatMap(({ box, margin }) => [box, margin]), ...(keepClear ? [keepClear] : []), ...(repair?.corridor ?? [])]) {
    add(1, r.x); add(1, r.x + r.w);
    add(0, r.y); add(0, r.y + r.h);
  }
  for (const t of tracks) {
    const d = separation(width, t.width);
    add(t.axis, t.lane - d); add(t.axis, t.lane + d);
    if (t.source === a) add(t.axis, t.lane);
    else {
      // A perpendicular lane must be able to go around the end of a track,
      // even in an empty gutter where no obstacle edge supplies that lane.
      const p = t.axis ? start.y : start.x, q = t.axis ? end.y : end.x;
      if (overlap(Math.min(p, q) - d, Math.max(p, q) + d, t.lo, t.hi) > epsilon) {
        const across = t.axis === 0 ? 1 : 0;
        if (Math.abs(t.lo - Math.min(p, q)) < CROSSING_COST / 3) add(across, t.lo - d);
        if (Math.abs(t.hi - Math.max(p, q)) < CROSSING_COST / 3) add(across, t.hi + d);
      }
    }
  }
  const x = [...xs].sort((a, b) => a - b), y = [...ys].sort((a, b) => a - b);
  const nx = x.length, ny = y.length;
  const leads = [run(a.at, start), run(end, b.at)];
  const lengthRate = minimumRate(a, tracks);
  const edges = [new Float64Array(nx * ny).fill(-1), new Float64Array(nx * ny).fill(-1)];
  const rims = boxes.flatMap(o => o.rim ? [o.box] : []);
  const walls = boxes.flatMap(o => o.rim ? [] : [o.box]), margins = boxes.map(o => o.margin);
  // Built per line on first use: a search usually touches only a few of them.
  const lanes: (Lane | undefined)[][] = [new Array(ny), new Array(nx)];
  const laneAt = (axis: number, index: number): Lane => lanes[axis][index] ??= (() => {
    const lane = axis ? x[index] : y[index];
    const within = (box: Rect) => axis
      ? lane > box.x + epsilon && lane < box.x + box.w - epsilon
      : lane > box.y + epsilon && lane < box.y + box.h - epsilon;
    return {
      rims: rims.filter(box => onRim(axis, lane, box)),
      walls: walls.filter(within),
      margins: margins.filter(within),
      work: keepClear && within(keepClear) ? keepClear : undefined,
      sides: margins.filter(box => axis
        ? Math.abs(lane - box.x) <= epsilon || Math.abs(lane - box.x - box.w) <= epsilon
        : Math.abs(lane - box.y) <= epsilon || Math.abs(lane - box.y - box.h) <= epsilon),
      along: tracks.filter(t => t.axis === axis && Math.abs(t.lane - lane) < separation(width, t.width) - epsilon),
      across: tracks.filter(t => t.axis !== axis && t.source !== a && lane >= t.lo - epsilon && lane <= t.hi + epsilon),
      corridor: repair?.corridor.filter(box => axis ? covers(lane, lane, box.x, box.w) : covers(lane, lane, box.y, box.h)),
    };
  })();
  // A local retry can spend more on a detour without sending the wire across the board.
  const clashScale = repair ? 3 : 1;
  const crossingCost = clashScale * CROSSING_COST;
  function edgeCost(axis: number, i: number, j: number) {
    const k = j * nx + i;
    const known = edges[axis][k];
    if (known !== -1) return known;
    const lo = axis ? y[j] : x[i], hi = axis ? y[j + 1] : x[i + 1];
    const lane = axis ? x[i] : y[j];
    const { rims, walls, margins, work, sides, along, across, corridor } = laneAt(axis, axis ? i : j);
    // Corridor boundaries are grid lines, so an edge in the corridor fits one box.
    if (corridor && !corridor.some(r => axis ? covers(lo, hi, r.y, r.h) : covers(lo, hi, r.x, r.w))) {
      return edges[axis][k] = Infinity;
    }
    const inside = (box: Rect) => axis ? overlap(lo, hi, box.y, box.y + box.h) : overlap(lo, hi, box.x, box.x + box.w);
    for (const box of [...walls, ...rims]) if (inside(box) > epsilon) return edges[axis][k] = Infinity;
    for (const t of leads) if (t.axis === axis && t.lane === lane && overlap(lo, hi, t.lo, t.hi) > epsilon) return edges[axis][k] = Infinity;
    let margin = 0, side = 0;
    for (const box of margins) margin = Math.max(margin, inside(box));
    for (const box of sides) side = Math.max(side, inside(box));
    let c = hi - lo + 1.5 * margin - SIDE_RATE * side;
    if (work) c += 6 * inside(work);
    let shared = 0;
    for (const t of along) {
      const together = overlap(lo, hi, t.lo, t.hi), d = Math.abs(t.lane - lane);
      if (t.source === a && d < epsilon) shared = Math.max(shared, together);
      else {
        const crowded = 1 - d / separation(width, t.width);
        const touching = d < merging(width, a, t.width, t.source) + epsilon;
        c += (3 * crowded ** 2 + (touching ? 6 * clashScale : 0)) * together;
      }
    }
    for (const t of across) {
      if (t.lane > lo + epsilon && t.lane < hi - epsilon) {
        const at = axis ? { x: lane, y: t.lane } : { x: t.lane, y: lane };
        const near = (a.spread || t.source.spread) && [a.at, b.at, t.source.at].some(p => Math.abs(p.x - at.x) + Math.abs(p.y - at.y) < PORT_ZONE);
        // Nor close to where the other wire bends.
        const atBend = lane - t.lo < BEND_GAP || t.hi - lane < BEND_GAP;
        c += crossingCost * ((near ? 2 : 1) + (atBend ? 1 : 0));
      }
      else if (Math.abs(t.lane - lo) <= epsilon || Math.abs(t.lane - hi) <= epsilon) c += crossingCost / 2;
    }
    return edges[axis][k] = c - SHARED_DISCOUNT * shared;
  }
  // The other wires a bend on each line could stand too close to.
  const foreign = tracks.filter(t => t.source !== a);
  const beside = [y, x].map((lines, axis) => lines.map(line => foreign.filter(t => t.axis === axis && Math.abs(t.lane - line) < BEND_GAP)));
  const crowdsBend = (i: number, j: number) => beside[1][i].some(t => y[j] >= t.lo && y[j] <= t.hi)
    || beside[0][j].some(t => x[i] >= t.lo && x[i] <= t.hi);
  const source = y.indexOf(start.y) * nx + x.indexOf(start.x), target = y.indexOf(end.y) * nx + x.indexOf(end.x);
  // Direction is part of the state so we can charge for bends.
  const dxs = [-1, 1, 0, 0], dys = [0, 0, -1, 1];
  const dir = (side: Side) => side === 'left' ? 0 : side === 'right' ? 1 : side === 'top' ? 2 : 3;
  const first = source * 4 + dir(a.side), into = dir(b.side) ^ 1;
  const best = new Float64Array(nx * ny * 4).fill(Infinity);
  const prev = new Int32Array(best.length).fill(-1);
  const queue = new MinQueue();
  best[first] = 0;
  queue.push(first, 0, 0);
  const inlet = Math.abs(b.at.x - end.x) + Math.abs(b.at.y - end.y);
  let finish = -1, total = limit;
  for (let steps = 1; queue.size; steps++) {
    if (queue.top() >= total) break;
    if (steps % YIELD_STEPS === 0) yield;
    const cost = queue.cost(), key = queue.pop();
    if (cost !== best[key]) continue;
    const index = key >> 2, entered = key & 3;
    if (index === target && entered !== (into ^ 1)) {
      const c = cost + (entered === into ? 0 : BEND_COST + finalTurn(inlet));
      if (c < total) { finish = key; total = c; }
      continue;
    }
    const i = index % nx, j = (index - i) / nx;
    const remaining = Math.abs(end.x - x[i]) + Math.abs(end.y - y[j]);
    for (let next = 0; next < 4; next++) {
      if (next === (entered ^ 1)) continue;
      const u = i + dxs[next], v = j + dys[next];
      if (u < 0 || u >= nx || v < 0 || v >= ny) continue;
      const dest = v * nx + u;
      if (dest === source || (dest === target && next === (into ^ 1))) continue;
      const hx = Math.abs(end.x - x[u]), hy = Math.abs(end.y - y[v]);
      // Prefer forward progress and leave the inlet's approach lane clear
      // until the final turn, so neighboring wires can pass above it, but
      // make that turn far enough out that the wire enters the socket straight.
      const backtrack = Math.max(0, hx + hy - remaining);
      // A descending wire should not climb into the row it came from just to
      // skip a crossing. A local repair can try a short return around a track.
      const rise = next === 2 && end.y > start.y ? (repair ? 1 : 12) * (y[j] - y[v]) : 0;
      const approach = next === into && (next < 2 ? hy : hx) <= epsilon ? finalTurn(remaining + inlet) : 0;
      const turn = next === entered ? 0 : BEND_COST + approach + (crowdsBend(i, j) ? crossingCost : 0);
      const c = cost + edgeCost(next >> 1, Math.min(i, u), Math.min(j, v)) + backtrack + rise + turn;
      const k = dest * 4 + next;
      if (c >= best[k]) continue;
      const bend = (next < 2 ? hy : hx) > 0 ? BEND_COST : 0;
      best[k] = c;
      prev[k] = key;
      queue.push(k, c, c + (hx + hy) * lengthRate + bend);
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

// A binary heap of (key, cost) by priority, in flat arrays to keep the search off the garbage collector.
class MinQueue {
  private keys = new Int32Array(1024);
  private costs = new Float64Array(1024);
  private priorities = new Float64Array(1024);
  size = 0;

  top() { return this.priorities[0]; }
  cost() { return this.costs[0]; }

  push(key: number, cost: number, priority: number) {
    if (this.size === this.keys.length) {
      const grow = <T extends Int32Array | Float64Array>(a: T): T => { const b = new (a.constructor as new (n: number) => T)(a.length * 2); b.set(a); return b; };
      this.keys = grow(this.keys); this.costs = grow(this.costs); this.priorities = grow(this.priorities);
    }
    const { keys, costs, priorities } = this;
    let i = this.size++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (priorities[p] <= priority) break;
      keys[i] = keys[p]; costs[i] = costs[p]; priorities[i] = priorities[p]; i = p;
    }
    keys[i] = key; costs[i] = cost; priorities[i] = priority;
  }

  pop(): number {
    const { keys, costs, priorities } = this;
    const first = keys[0], n = --this.size;
    const key = keys[n], cost = costs[n], priority = priorities[n];
    let i = 0;
    for (let child = 1; child < n; child = i * 2 + 1) {
      if (child + 1 < n && priorities[child + 1] < priorities[child]) child++;
      if (priorities[child] >= priority) break;
      keys[i] = keys[child]; costs[i] = costs[child]; priorities[i] = priorities[child]; i = child;
    }
    keys[i] = key; costs[i] = cost; priorities[i] = priority;
    return first;
  }
}
