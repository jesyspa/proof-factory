// The campaign map's layout: shifts in columns by how much they build on,
// programs above proofs, joined by the dependencies the others do not imply.
// No DOM here; interact/campaign-map.ts draws it.
import { needsOf, reducedNeeds } from '../../campaign/needs.mjs';
import type { ChapterOutline, Track } from '../../campaign/schema.mjs';

export const NODE_W = 164;
export const NODE_H = 78;
const COLUMN_GAP = 100; // the channel between two columns, where edges run upright
const ROW_GAP = 30;
const LANE_TOP = 40; // room for the lane's label
const LANE_BOTTOM = 30; // as far under the last row as the gap between rows is deep, so a corridor there stays clear of the border
const LANE_GAP = 12;
const SIDE = 12;
const RADIUS = 7;

export const TRACKS: readonly Track[] = ['programs', 'proofs'];
export const trackOf = (shift: Pick<ChapterOutline, 'track'>): Track => shift.track ?? 'programs';

export interface MapNode { c: number; track: Track; column: number; x: number; y: number }
export interface MapLane { track: Track; y: number; height: number }
export interface MapEdge { from: number; to: number; path: string }
export interface MapLayout { nodes: MapNode[]; lanes: MapLane[]; edges: MapEdge[]; width: number; height: number }

type Point = [number, number];

// A path through the points with rounded corners.
export function rounded(points: Point[]): string {
  const p = points.filter(([x, y], i) => i === 0 || x !== points[i - 1][0] || y !== points[i - 1][1]);
  // A point on a straight run adds nothing.
  const pts = p.filter((q, i) => i === 0 || i === p.length - 1
    || !((p[i - 1][0] === q[0] && q[0] === p[i + 1][0]) || (p[i - 1][1] === q[1] && q[1] === p[i + 1][1])));
  let d = `M${pts[0][0]} ${pts[0][1]}`;
  for (let i = 1; i < pts.length; i++) {
    const [x, y] = pts[i];
    if (i === pts.length - 1) { d += `L${x} ${y}`; break; }
    const [px, py] = pts[i - 1], [nx, ny] = pts[i + 1];
    const before = Math.hypot(x - px, y - py), after = Math.hypot(nx - x, ny - y);
    const r = Math.min(RADIUS, before / 2, after / 2);
    d += `L${x + (px - x) / before * r} ${y + (py - y) / before * r}Q${x} ${y} ${x + (nx - x) / after * r} ${y + (ny - y) / after * r}`;
  }
  return d;
}

// Greedy interval colouring: the track of each interval, so that two that
// overlap never share one. Returns the tracks and how many there are.
function tracksOf(intervals: [lo: number, hi: number][]): { track: number[]; count: number } {
  const order = intervals.map((_, i) => i).sort((a, b) => intervals[a][0] - intervals[b][0] || intervals[a][1] - intervals[b][1]);
  const ends: number[] = [], track: number[] = [];
  for (const i of order) {
    let t = ends.findIndex((end) => end < intervals[i][0]);
    if (t < 0) t = ends.length;
    ends[t] = intervals[i][1];
    track[i] = t;
  }
  return { track, count: ends.length };
}

export function layoutMap(shifts: readonly ChapterOutline[]): MapLayout {
  const n = shifts.length;
  const needs = shifts.map((_, c) => reducedNeeds(shifts, c).map((id) => shifts.findIndex((s) => s.id === id)).filter((c) => c >= 0));
  const opens: number[][] = shifts.map(() => []);
  needs.forEach((list, c) => list.forEach((m) => opens[m].push(c)));

  // A shift stands one column right of the furthest shift it builds on.
  const column: number[] = [];
  const depth = (c: number): number => column[c] ??= needs[c].length ? 1 + Math.max(...needs[c].map(depth)) : 0;
  shifts.forEach((_, c) => depth(c));
  const columns = n ? Math.max(...column) + 1 : 0;
  const present = TRACKS.filter((t) => shifts.some((s) => trackOf(s) === t));

  // Order each lane's column to cross few edges: sweep from either side,
  // placing a shift among the others by where its neighbours stand.
  const slots = new Map<string, number[]>();
  const key = (t: Track, col: number) => `${t}/${col}`;
  shifts.forEach((s, c) => {
    const k = key(trackOf(s), column[c]);
    slots.set(k, [...slots.get(k) ?? [], c]);
  });
  const height = (c: number): number => {
    const list = slots.get(key(trackOf(shifts[c]), column[c]))!;
    return list.indexOf(c) - (list.length - 1) / 2;
  };
  const toward = (c: number, near: number): number => trackOf(shifts[near]) === trackOf(shifts[c]) ? height(near)
    : trackOf(shifts[near]) === 'programs' ? -4 : 4;
  for (let sweep = 0; sweep < 8; sweep++) {
    const forward = sweep % 2 === 0;
    const cols = [...Array(columns).keys()];
    for (const col of forward ? cols : cols.reverse()) {
      for (const t of present) {
        const list = slots.get(key(t, col));
        if (!list || list.length < 2) continue;
        const bary = new Map(list.map((c) => {
          const near = forward ? needs[c] : opens[c];
          return [c, near.length ? near.reduce((sum, m) => sum + toward(c, m), 0) / near.length : height(c)] as const;
        }));
        list.sort((a, b) => bary.get(a)! - bary.get(b)! || a - b);
      }
    }
  }

  // Lanes are as tall as their fullest column.
  const rows = (t: Track) => Math.max(1, ...Array.from({ length: columns }, (_, col) => slots.get(key(t, col))?.length ?? 0));
  const pitch = NODE_H + ROW_GAP;
  const lanes: MapLane[] = [];
  let top = 0;
  for (const track of present) {
    const h = LANE_TOP + rows(track) * pitch - ROW_GAP + LANE_BOTTOM;
    lanes.push({ track, y: top, height: h });
    top += h + LANE_GAP;
  }
  const laneOf = new Map(lanes.map((l) => [l.track, l]));
  const nodes: MapNode[] = shifts.map((s, c) => {
    const track = trackOf(s), lane = laneOf.get(track)!;
    const centre = (rows(track) - 1) / 2 + height(c);
    return { c, track, column: column[c], x: SIDE + column[c] * (NODE_W + COLUMN_GAP), y: lane.y + LANE_TOP + centre * pitch };
  });
  const width = n ? SIDE * 2 + columns * NODE_W + (columns - 1) * COLUMN_GAP : 0;

  // Edges leave a shift's right side, run upright in the channel beside its
  // column, and a long one then travels along a free corridor between rows to
  // the channel before its target.
  const links = needs.flatMap((list, to) => list.map((from) => ({ from, to })));
  const mid = (c: number) => nodes[c].y + NODE_H / 2;
  const blocked = (y: number, from: number, to: number) => nodes.some((m) => m.column > nodes[from].column && m.column < nodes[to].column
    && y > m.y - 8 && y < m.y + NODE_H + 8);
  const candidates: number[] = [];
  for (const lane of lanes) {
    for (let k = 0; LANE_TOP - ROW_GAP / 2 + k * pitch / 2 <= lane.height - LANE_BOTTOM + ROW_GAP / 2; k++) candidates.push(lane.y + LANE_TOP - ROW_GAP / 2 + k * pitch / 2);
  }
  const used = new Map<number, number>();
  const corridor = links.map(({ from, to }) => {
    if (nodes[to].column - nodes[from].column < 2) return undefined;
    const wanted = (mid(from) + mid(to)) / 2;
    const options = [mid(from), mid(to), ...candidates].filter((y) => !blocked(y, from, to));
    const cost = (y: number) => Math.abs(y - wanted) * 0.5 + Math.abs(y - mid(from)) * 0.1 + (used.get(y) ?? 0) * 60;
    const y = options.reduce((best, o) => cost(o) < cost(best) ? o : best);
    used.set(y, (used.get(y) ?? 0) + 1);
    return y;
  });

  // Where the upright runs stand within each channel. The edges leaving one
  // shift share a run, as do those arriving at one; each channel orders its
  // runs to cross as few of the sideways strokes as it can.
  type Trunk = { lo: number; hi: number; left: number[]; right: number[]; x: number };
  const channels = new Map<number, Map<string, Trunk>>();
  const trunkOf = new Map<string, Trunk>();
  links.forEach(({ from, to }, link) => {
    const y1 = mid(from), y2 = mid(to), yc = corridor[link];
    const add = (gap: number, end: 'from' | 'to', node: number, a: number, b: number, left: number, right: number) => {
      const group = channels.get(gap) ?? channels.set(gap, new Map()).get(gap)!;
      const id = `${end}${node}`;
      const t = group.get(id) ?? { lo: Infinity, hi: -Infinity, left: [], right: [], x: 0 };
      t.lo = Math.min(t.lo, a, b); t.hi = Math.max(t.hi, a, b);
      t.left.push(left); t.right.push(right);
      group.set(id, t);
      trunkOf.set(`${link}/${end}`, t);
    };
    if (yc === undefined) add(nodes[from].column, 'from', from, y1, y2, y1, y2);
    else { add(nodes[from].column, 'from', from, y1, yc, y1, yc); add(nodes[to].column - 1, 'to', to, yc, y2, yc, y2); }
  });
  const inside = (y: number, t: Trunk) => y > t.lo + 0.5 && y < t.hi - 0.5;
  for (const [gap, group] of channels) {
    const all = [...group.values()];
    const { track, count } = tracksOf(all.map((t) => [t.lo, t.hi]));
    const step = Math.min(9, (COLUMN_GAP - 20) / Math.max(1, count - 1));
    const left = SIDE + gap * (NODE_W + COLUMN_GAP) + NODE_W + COLUMN_GAP / 2 - step * (count - 1) / 2;
    // Try the orders of the slots (all of them when there are few) and keep the one with fewest crossings.
    const crossings = (slotOf: number[]) => {
      let sum = 0;
      for (const [i, t] of all.entries()) for (const [j, u] of all.entries()) {
        if (i === j || slotOf[track[i]] === slotOf[track[j]]) continue;
        const uLeftOfT = slotOf[track[j]] < slotOf[track[i]];
        sum += (uLeftOfT ? t.left : t.right).filter((y) => inside(y, u)).length;
      }
      return sum;
    };
    let best = [...Array(count).keys()], bestCost = crossings(best);
    if (count <= 7) {
      const permute = (rest: number[], done: number[]) => {
        if (!rest.length) { const cost = crossings(done.map((_, i) => done.indexOf(i))); if (cost < bestCost) { best = done.map((_, i) => done.indexOf(i)); bestCost = cost; } return; }
        for (const r of rest) permute(rest.filter((q) => q !== r), [...done, r]);
      };
      permute([...Array(count).keys()], []);
    }
    all.forEach((t, i) => { t.x = left + best[track[i]] * step; });
  }
  const runX = (link: number, end: 'from' | 'to') => trunkOf.get(`${link}/${end}`)!.x;
  // Corridors that overlap in length and height run side by side.
  const lines = links.flatMap(({ from, to }, link) => corridor[link] === undefined ? [] : [{ link, y: corridor[link]!, lo: runX(link, 'from'), hi: runX(link, 'to') }]);
  const apart = new Map<number, number>();
  for (const y of new Set(lines.map((l) => l.y))) {
    const same = lines.filter((l) => l.y === y);
    const { track } = tracksOf(same.map((l) => [l.lo, l.hi]));
    same.forEach((l, i) => apart.set(l.link, track[i] * 5));
  }

  const edges: MapEdge[] = links.map(({ from, to }, link) => {
    const x1 = nodes[from].x + NODE_W, y1 = mid(from), x2 = nodes[to].x, y2 = mid(to);
    const yc = corridor[link];
    const points: Point[] = yc === undefined
      ? [[x1, y1], [runX(link, 'from'), y1], [runX(link, 'from'), y2], [x2, y2]]
      : [[x1, y1], [runX(link, 'from'), y1], [runX(link, 'from'), yc + apart.get(link)!],
        [runX(link, 'to'), yc + apart.get(link)!], [runX(link, 'to'), y2], [x2, y2]];
    return { from, to, path: rounded(points) };
  });
  return { nodes, lanes, edges, width, height: Math.max(0, top - LANE_GAP) };
}

// The shifts that build on `c` directly, as the map's edges have it.
export const opensOf = (shifts: readonly ChapterOutline[], c: number): number[] =>
  shifts.flatMap((_, other) => needsOf(shifts, other).includes(shifts[c].id) ? [other] : []);
