// An edit reserves every path it can keep before routing a new or blocked wire.
import type { Pt, Rect } from '../board.ts';
import { remember, routeSteps } from './routing.ts';
import type { Obstacle, Track } from './routing.ts';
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

function stillFits(old: Entry, req: RouteRequest, keys: string[]) {
  const { a, b, obstacles, room } = req;
  const { path } = old;
  if (room && key(room) !== key(old.room) && path.some(p => !inside(p, room) && (!old.room || inside(p, old.room)))) return false;
  const floor = room?.floor;
  if (floor && key(floor) !== key(old.room?.floor) && !inside(a.at, floor) && !inside(b.at, floor)
    && blocked(path, floor) && (!old.room?.floor || !blocked(path, old.room.floor))) return false;
  for (let i = 0; i < obstacles.length; i++) {
    if (old.obstacles.has(keys[i])) continue;
    const { box, terminal } = obstacles[i];
    // The lead can run out through its own tag, but the rest must clear it.
    if (blocked(path, box, terminal === a ? 1 : 0, path.length - (terminal === b ? 3 : 2))) return false;
  }
  return true;
}

const inRoom = (t: Track, r: Room) => t.axis === 0
  ? t.lane >= r.y && t.lane <= r.y + r.h && t.hi >= r.x && t.lo <= r.x + r.w
  : t.lane >= r.x && t.lane <= r.x + r.w && t.hi >= r.y && t.lo <= r.y + r.h;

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
    const tracks: Track[] = [];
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
        for (const t of remember(old.path, width, a)) tracks.push(t);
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
      for (const { req, ends, obstacles } of affected) {
        const { id, a, b, width, room } = req;
        const nearby = room ? tracks.filter(t => inRoom(t, room)) : tracks;
        const routed = yield* routeSteps(a, b, width, req.obstacles, nearby, room);
        const path = routed?.path ?? req.fallback();
        entries.set(id, { ends, obstacles, room, path });
        for (const t of remember(path, width, a)) tracks.push(t);
        yield;
      }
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
