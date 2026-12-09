// An edit reserves every path it can keep before routing a new or blocked wire.
import type { Pt, Rect } from '../board.ts';
import { jogged, merging, onRim, remember, routeSteps, straighten } from './routing.ts';
import type { Obstacle, Routed, Track } from './routing.ts';
import type { Plug } from './scene.ts';

interface Room extends Rect { floor?: Rect }
export interface RouteRequest {
  id: string;
  connection: string;
  a: Plug;
  b: Plug;
  width: number;
  obstacles: Obstacle[];
  room?: Room;
  fallback: () => Pt[];
  typeWire?: boolean;
}

interface Entry {
  ends: string;
  obstacles: Set<string>;
  room?: Room;
  path: Pt[];
}

const epsilon = 1e-6;
const key = (r?: Rect) => r ? `${r.x},${r.y},${r.w},${r.h}` : '';
const leadKey = (p: Plug) => `${p.at.x},${p.at.y},${p.side}`;
const inside = (p: Pt, r: Rect) => p.x >= r.x - epsilon && p.x <= r.x + r.w + epsilon && p.y >= r.y - epsilon && p.y <= r.y + r.h + epsilon;
const overlap = (p: number, q: number, lo: number, hi: number) => Math.min(Math.max(p, q), hi) - Math.max(Math.min(p, q), lo) > epsilon;
const crosses = (p: Pt, q: Pt, r: Rect) => p.x === q.x
  ? p.x > r.x + epsilon && p.x < r.x + r.w - epsilon && overlap(p.y, q.y, r.y, r.y + r.h)
  : p.y > r.y + epsilon && p.y < r.y + r.h - epsilon && overlap(p.x, q.x, r.x, r.x + r.w);

function blocked(path: Pt[], r: Rect, first = 0, last = path.length - 2) {
  if (!r.w || !r.h) return false;
  for (let i = first; i <= last; i++) if (crosses(path[i], path[i + 1], r)) return true;
  return false;
}

const runsAlong = (path: Pt[], r: Rect) => path.some((q, i) => {
  const p = path[i - 1];
  if (!p) return false;
  return p.x === q.x ? onRim(1, q.x, r) && overlap(p.y, q.y, r.y, r.y + r.h) : onRim(0, q.y, r) && overlap(p.x, q.x, r.x, r.x + r.w);
});

function stillFits(old: Entry, req: RouteRequest, keys: string[]) {
  const { a, b, obstacles, room } = req;
  const { path } = old;
  if (room && key(room) !== key(old.room) && path.some(p => !inside(p, room) && (!old.room || inside(p, old.room)))) return false;
  const floor = room?.floor;
  if (floor && key(floor) !== key(old.room?.floor) && !inside(a.at, floor) && !inside(b.at, floor)
    && blocked(path, floor) && (!old.room?.floor || !blocked(path, old.room.floor))) return false;
  for (let i = 0; i < obstacles.length; i++) {
    if (old.obstacles.has(keys[i])) continue;
    const { box, terminal, rim } = obstacles[i];
    if (rim) {
      if (runsAlong(path, box)) return false;
      continue;
    }
    // The lead can run out through its own tag, but the rest must clear it.
    if (blocked(path, box, terminal === a ? 1 : 0, path.length - (terminal === b ? 3 : 2))) return false;
  }
  return true;
}

const inRoom = (t: Track, r: Room) => t.axis === 0
  ? t.lane >= r.y && t.lane <= r.y + r.h && t.hi >= r.x && t.lo <= r.x + r.w
  : t.lane >= r.x && t.lane <= r.x + r.w && t.hi >= r.y && t.lo <= r.y + r.h;

function intersections(path: Track[], tracks: Track[]) {
  let crossings = 0, contacts = 0, strokeOverlap = 0;
  for (const p of path) for (const q of tracks) {
    if (p.source === q.source) continue;
    if (p.axis === q.axis) {
      if (Math.abs(p.lane - q.lane) < merging(p.width, p.source, q.width, q.source) - epsilon) {
        strokeOverlap += Math.max(0, Math.min(p.hi, q.hi) - Math.max(p.lo, q.lo));
      }
      continue;
    }
    if (q.lane < p.lo - epsilon || q.lane > p.hi + epsilon || p.lane < q.lo - epsilon || p.lane > q.hi + epsilon) continue;
    contacts++;
    if (q.lane > p.lo + epsilon && q.lane < p.hi - epsilon && p.lane > q.lo + epsilon && p.lane < q.hi - epsilon) crossings++;
  }
  return { crossings, contacts, strokeOverlap };
}

const nearbyTracks = (tracks: Track[], room?: Room) => room ? tracks.filter(t => inRoom(t, room)) : tracks;
// One chunk advances the search to its next frame yield. Bound extra work
// both for the batch and for a single expensive detour.
const BATCH_REPAIR_CHUNKS = 340;
const WIRE_REPAIR_CHUNKS = 70;

function* repairCrossings(batch: { req: RouteRequest; routed?: Routed }[], entries: Map<string, Entry>, tracks: Map<string, Track[]>) {
  if (batch.length < 2) return;
  const batchTracks = batch.flatMap(({ req }) => tracks.get(req.id)!);
  const candidates: { req: RouteRequest; routed: Routed; priority: number }[] = [];
  // Once all new paths are known, try either side of a crossing. Paths
  // already settled before the edit are fixed tracks, not candidates.
  for (let i = 0; i < batch.length; i++) {
    const { req, routed } = batch[i];
    if (routed) {
      const { crossings, strokeOverlap } = intersections(tracks.get(req.id)!, batchTracks);
      if (crossings || strokeOverlap > epsilon) candidates.push({ req, routed, priority: crossings + strokeOverlap });
    }
    if (i % 8 === 0) yield;
  }
  candidates.sort((a, b) => b.priority - a.priority);
  let budget = BATCH_REPAIR_CHUNKS;
  for (const { req: { id, a, width, room }, routed } of candidates) {
    if (!budget) break;
    const others: Track[] = [];
    for (const [other, group] of tracks) if (other !== id) for (const t of group) others.push(t);
    const before = intersections(tracks.get(id)!, others);
    if (!before.crossings && before.strokeOverlap <= epsilon) continue;
    const search = routed.retry(nearbyTracks(others, room));
    for (let i = 0; budget && i < WIRE_REPAIR_CHUNKS; i++) {
      budget--;
      const step = search.next();
      if (step.done) {
        if (step.value) {
          const runs = remember(step.value, width, a);
          const after = intersections(runs, others);
          // A clean crossing is preferable to unrelated strokes sharing a lane.
          const separates = after.strokeOverlap < before.strokeOverlap - epsilon;
          const uncrosses = after.crossings < before.crossings && after.contacts < before.contacts && after.strokeOverlap <= before.strokeOverlap + epsilon;
          if (separates || uncrosses) {
            tracks.set(id, runs);
            entries.set(id, { ...entries.get(id)!, path: step.value });
          }
        }
        break;
      }
      yield;
    }
    yield;
  }
}

// A wire that still jogs takes its straightened path, and any wire that
// crowds it looks for another lane. Nothing changes unless every wire ends up
// without a jog or a shared lane.
function* repairJogs(batch: { req: RouteRequest }[], entries: Map<string, Entry>, tracks: Map<string, Track[]>) {
  for (const { req } of batch) {
    const old = entries.get(req.id)!.path;
    if (!jogged(old)) continue;
    const ideal = straighten(old, req.a, req.b, req.width, req.obstacles, req.room);
    if (jogged(ideal)) continue;
    const saved = new Map(tracks), savedPaths = new Map<string, Pt[]>();
    const set = (r: RouteRequest, path: Pt[]) => {
      if (!savedPaths.has(r.id)) savedPaths.set(r.id, entries.get(r.id)!.path);
      entries.set(r.id, { ...entries.get(r.id)!, path });
      tracks.set(r.id, remember(path, r.width, r.a));
    };
    const others = (id: string) => [...tracks].filter(([k]) => k !== id).flatMap(([, g]) => g);
    set(req, ideal);
    let ok = true;
    for (const other of batch) {
      if (!ok) break;
      if (other.req === req) continue;
      const mine = tracks.get(other.req.id)!;
      if (intersections(mine, tracks.get(req.id)!).strokeOverlap <= epsilon) continue;
      const routed = yield* routeSteps(other.req.a, other.req.b, other.req.width, other.req.obstacles, nearbyTracks(others(other.req.id), other.req.room), other.req.room);
      if (!routed) { ok = false; break; }
      let path = routed.path;
      if (jogged(path)) path = straighten(path, other.req.a, other.req.b, other.req.width, other.req.obstacles, other.req.room, nearbyTracks(others(other.req.id), other.req.room));
      if (jogged(path) && !jogged(entries.get(other.req.id)!.path)) { ok = false; break; }
      set(other.req, path);
      if (intersections(tracks.get(other.req.id)!, others(other.req.id)).strokeOverlap > epsilon) ok = false;
    }
    if (!ok) {
      for (const [id, path] of savedPaths) entries.set(id, { ...entries.get(id)!, path });
      tracks.clear();
      for (const [k, v] of saved) tracks.set(k, v);
    }
    yield;
  }
}

export class Routes {
  private entries = new Map<string, Entry>();
  private work?: Generator<void>;

  get pending() { return this.work !== undefined; }
  path(id: string) { return this.entries.get(id)?.path; }

  // Subsequent updates replace the map rather than changing a saved opening.
  copy() {
    const routes = new Routes();
    routes.entries = this.entries;
    return routes;
  }

  update(requests: RouteRequest[], ms = Infinity) {
    const prior = this.entries;
    this.entries = new Map();
    const tracks = new Map<string, Track[]>();
    const affected: { req: RouteRequest; ends: string; obstacles: Set<string> }[] = [];
    const deadline = performance.now() + ms;
    for (const req of requests) {
      const { id, connection, a, b, width, room } = req;
      const ends = `${connection}|${leadKey(a)}|${leadKey(b)}`;
      const keys = req.obstacles.map(o => `${o.terminal === a ? 'a' : o.terminal === b ? 'b' : ''}:${key(o.box)}`);
      const obstacles = new Set(keys);
      const old = prior.get(id);
      if (old?.ends === ends && stillFits(old, req, keys)) {
        this.entries.set(id, { ...old, obstacles, room });
        tracks.set(id, remember(old.path, width, a));
      } else {
        affected.push({ req, ends, obstacles });
      }
    }
    // Reserve the work connections first; contextual type wires take the
    // remaining lanes. Short connections have less room to go around others.
    const span = ({ a, b }: RouteRequest) => Math.abs(a.at.x - b.at.x) + Math.abs(a.at.y - b.at.y);
    affected.sort(({ req: a }, { req: b }) => Number(!!a.typeWire) - Number(!!b.typeWire) || span(a) - span(b));
    const entries = this.entries;
    this.work = affected.length ? (function* () {
      const batch: { req: RouteRequest; routed?: Routed }[] = [];
      for (const { req, ends, obstacles } of affected) {
        const { id, a, b, width, room } = req;
        const routed = yield* routeSteps(a, b, width, req.obstacles, nearbyTracks([...tracks.values()].flat(), room), room);
        const path = routed?.path ?? req.fallback();
        entries.set(id, { ends, obstacles, room, path });
        tracks.set(id, remember(path, width, a));
        batch.push({ req, routed });
        yield;
      }
      yield* repairCrossings(batch, entries, tracks);
      yield* repairJogs(batch, entries, tracks);
    })() : undefined;
    this.runUntil(deadline);
  }

  refine(ms: number) { this.runUntil(performance.now() + ms); }

  private runUntil(deadline: number) {
    while (this.work && performance.now() < deadline) {
      if (this.work.next().done) this.work = undefined;
    }
  }
}
