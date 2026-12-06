// Wire routes kept from one scene to the next. An edit re-routes only the
// wires whose surroundings changed near enough to matter, and spends a
// bounded time on routing; wires it could not finish get a quick path and
// are finished later by `Routes.refine` callers, in slices.
import type { Pt, Rect } from '../board.ts';
import { quickRoute, routeSteps } from './routing.ts';
import type { Obstacle, Routed, Track } from './routing.ts';
import type { Plug } from './scene.ts';

interface Room extends Rect { floor?: Rect }
export interface RouteRequest { a: Plug; b: Plug; width: number; obstacles: Obstacle[]; tracks: Track[]; room?: Room }

interface Entry {
  ends: string; // what must match for the route to be reused at all
  room?: Room;
  items: Map<string, Rect>; // every obstacle and track the route was searched among, by identity
  done: boolean; // searched to the end
  routed?: Routed; // the finished route, if the search found one
  path: Pt[]; // the finished route or a stand-in
  steps?: Generator<void, Routed | undefined>; // the search still under way for exactly these inputs
}

// An obstacle reaches this far into the costs of the grid around it, and a track this far beside its lane.
const INFLUENCE = 16;
// Past the deadline, quick paths may take this much longer before plain previews stand in.
const STAND_IN_MS = 8;
const grow = ({ x, y, w, h }: Rect, d: number): Rect => ({ x: x - d, y: y - d, w: w + 2 * d, h: h + 2 * d });
const key = (r: Rect) => `${r.x},${r.y},${r.w},${r.h}`;
const leadKey = (p: Plug) => `${p.at.x},${p.at.y},${p.side}`;

function describe({ a, b, width, obstacles, tracks, room }: RouteRequest) {
  const role = (t: unknown) => t === a ? 'a' : t === b ? 'b' : '';
  const items = new Map<string, Rect>();
  const seen = new Map<string, number>();
  const add = (k: string, r: Rect) => {
    const n = seen.get(k) ?? 0;
    seen.set(k, n + 1);
    items.set(n ? `${k}#${n}` : k, r);
  };
  for (const o of obstacles) add(`o${role(o.terminal)}:${key(o.box)}`, o.box);
  for (const t of tracks) {
    const r = t.axis === 0 ? { x: t.lo, y: t.lane, w: t.hi - t.lo, h: 0 } : { x: t.lane, y: t.lo, w: 0, h: t.hi - t.lo };
    add(`t${t.source === a ? 'a' : leadKey(t.source as Plug)}:${t.axis},${t.width}:${key(r)}`, r);
  }
  // Routes with both ends off the floor keep clear of it.
  const ends = `${leadKey(a)}|${leadKey(b)}|${width}|${room ? 'room' : ''}|${room?.floor ? key(room.floor) : ''}`;
  return { ends, items };
}

// The least sum of distances from `p` and `q` to a point of `r`.
function spread(r: Rect, p: Pt, q: Pt) {
  const axis = (lo: number, hi: number, u: number, v: number) =>
    Math.abs(u - v) + 2 * Math.max(0, lo - Math.max(u, v), Math.min(u, v) - hi);
  return axis(r.x, r.x + r.w, p.x, q.x) + axis(r.y, r.y + r.h, p.y, q.y);
}

const edges = (r: Rect): Rect[] => [
  { x: r.x, y: r.y, w: r.w, h: 0 }, { x: r.x, y: r.y + r.h, w: r.w, h: 0 },
  { x: r.x, y: r.y, w: 0, h: r.h }, { x: r.x + r.w, y: r.y, w: 0, h: r.h },
];

// Whether the old route is still the one a fresh search would find: every
// change lies beyond where any path at most as cheap could pass.
function unchanged(entry: Entry, ends: string, items: Map<string, Rect>, room: Room | undefined, a: Pt, b: Pt): boolean | 'exact' {
  if (entry.ends !== ends) return false;
  const changed: Rect[] = [];
  for (const [k, r] of items) if (!entry.items.has(k)) changed.push(r);
  for (const [k, r] of entry.items) if (!items.has(k)) changed.push(r);
  const old = entry.room;
  if (old && room && key(old) !== key(room)) changed.push(...edges(old), ...edges(room));
  if (!changed.length) return 'exact';
  const routed = entry.routed;
  if (!routed || routed.blocked) return false;
  return changed.every(r => spread(grow(r, INFLUENCE), a, b) > routed.reach);
}

export class Routes {
  private entries = new Map<string, Entry>();
  private deadline = Infinity;
  pending = false; // some wire has only a stand-in path

  // Routes are given until `ms` from now, then stand-ins. Without a limit every route is finished.
  begin(ms = Infinity) {
    this.deadline = performance.now() + ms;
    this.pending = false;
  }

  path(id: string, request: RouteRequest): Pt[] | undefined {
    const { a, b, room } = request;
    const { ends, items } = describe(request);
    const old = this.entries.get(id);
    const same = old && unchanged(old, ends, items, room, a.at, b.at);
    if (old?.done && same) {
      old.items = items; old.room = room;
      return old.path.length ? old.path : undefined;
    }
    const entry: Entry = old && same === 'exact' ? old
      : { ends, room, items, path: [], done: false, steps: routeSteps(a, b, request.width, request.obstacles, request.tracks, room) };
    this.entries.set(id, entry);
    // Later wires keep clear of earlier ones, so search them in order.
    while (entry.steps && !this.pending && performance.now() < this.deadline) {
      const step = entry.steps.next();
      if (!step.done) continue;
      entry.steps = undefined;
      entry.done = true;
      entry.routed = step.value;
      entry.path = step.value?.path ?? [];
      return step.value?.path;
    }
    this.pending = true;
    // Keep showing the wire where it was while its ends stay put.
    entry.path = old?.ends === ends ? old.path : performance.now() > this.deadline + STAND_IN_MS ? [] : quickRoute(a, b, request.width, request.obstacles, request.tracks, room) ?? [];
    return entry.path.length ? entry.path : undefined;
  }

  // Whether the wire's search is still under way.
  waiting(id: string) { return this.entries.get(id)?.done === false; }

  // Forgets the wires not in `ids`.
  keep(ids: Iterable<string>) {
    const live = new Set(ids);
    for (const id of this.entries.keys()) if (!live.has(id)) this.entries.delete(id);
  }
}
