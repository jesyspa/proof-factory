import assert from 'node:assert/strict';
import { nightlyTest } from '../../../test-support/nightly.ts';
import { portKey } from '../../graph.ts';
import type { Pt, Rect } from '../board.ts';
import { campaignFixture, deferredGame } from '../game-fixture.ts';
import { Game } from '../state.ts';
import { K, tagOutline, textW } from './geometry.ts';
import { onRim } from './routing.ts';
import { dotCentre, headerWidth, plugOf, frameOf } from './scene.ts';
import type { Part, Plug, Scene } from './scene.ts';

const epsilon = 1e-6;

interface Footprint {
  id: string;
  part: Part;
  box: Rect;
  kind: 'body' | 'sheet' | 'title' | 'tag' | 'port';
  plug?: Plug;
  polygon?: Pt[];
  circle?: { center: Pt; radius: number };
}

const corners = ({ x, y, w, h }: Rect) => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
const overlap = (a: number, b: number, c: number, d: number) => Math.min(b, d) - Math.max(a, c) > epsilon;
const distanceSquared = (a: Pt, b: Pt) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;

// Bounding boxes reject distant pairs; separating axes distinguish actual tag
// and plug interiors from empty corners and intentional edge contact.
function intersects(a: Footprint, b: Footprint): boolean {
  if (!overlap(a.box.x, a.box.x + a.box.w, b.box.x, b.box.x + b.box.w)
    || !overlap(a.box.y, a.box.y + a.box.h, b.box.y, b.box.y + b.box.h)) return false;
  if (a.circle && b.circle) return distanceSquared(a.circle.center, b.circle.center) < (a.circle.radius + b.circle.radius - epsilon) ** 2;
  if (!a.circle && !b.circle && !a.polygon && !b.polygon) return true;
  const axes: Pt[] = [];
  const polygons = [a, b].map(f => f.circle ? [] : f.polygon ?? corners(f.box));
  for (const [i, points] of polygons.entries()) {
    if (!points.length) continue;
    for (let j = 0; j < points.length; j++) {
      const p = points[j], q = points[(j + 1) % points.length];
      axes.push({ x: p.y - q.y, y: q.x - p.x });
    }
    const circle = (i === 0 ? b : a).circle;
    if (circle) {
      const { center } = circle;
      const nearest = points.reduce((p, q) => distanceSquared(p, center) <= distanceSquared(q, center) ? p : q);
      axes.push({ x: nearest.x - center.x, y: nearest.y - center.y });
    }
  }
  return axes.every(({ x, y }) => {
    const len = Math.hypot(x, y);
    if (len < epsilon) return true;
    const dot = (p: Pt) => (x * p.x + y * p.y) / len;
    const span = (f: Footprint, i: number): [number, number] => {
      if (f.circle) {
        const { center, radius } = f.circle, c = dot(center);
        return [c - radius, c + radius];
      }
      const values = polygons[i].map(dot);
      return [Math.min(...values), Math.max(...values)];
    };
    return overlap(...span(a, 0), ...span(b, 1));
  });
}

const plugId = (q: Plug) => `${q.socket ? 'socket' : 'outlet'}:${q.key}`;

function footprints(part: Part): Footprint[] {
  const { id, unit } = part;
  const result: Footprint[] = [{ id: `${id} body`, part, kind: 'body', box: part }];
  if (part.sheet) result.push({ id: `${id} sheet`, part, kind: 'sheet', box: part.sheet });
  // Block text is already protected by the solid body; container titles
  // need their own keep-clear area even for content inside that container.
  if (part.chip) result.push({ id: `${id} title`, part, kind: 'title', box: part.chip });
  else if (part.shape !== 'block' && part.kind !== 'machine' && part.title) {
    const inset = (part.shape === 'match' ? 10 : K.TITLE_INSET) * unit;
    const available = headerWidth(part) - 2 * inset;
    if (available >= 13 * unit) result.push({ id: `${id} title`, part, kind: 'title', box: {
      x: part.x + inset, y: part.y + (K.TITLE / 2 - 6.5) * unit,
      w: Math.min(textW(part.title, 13) * unit, available), h: 13 * unit,
    } });
  }
  for (const q of part.plugs) {
    // The visible dot, not the larger transparent hit target.
    const radius = K.PLUG_R * (q.unit ?? 1);
    const center = dotCentre(q), { x, y } = center;
    result.push({ id: `${id} ${plugId(q)} port`, part, kind: 'port', plug: q,
      box: { x: x - radius, y: y - radius, w: 2 * radius, h: 2 * radius }, circle: { center, radius } });
    if (q.badge) result.push({ id: `${id} ${plugId(q)} tag`, part, kind: 'tag', plug: q, box: q.pill! });
    else if (q.pill) {
      const { x, y, h } = q.pill;
      // Outer silhouette of the tag's end and the label together.
      assert.ok(q.side !== 'left');
      const [, tr, br] = tagOutline(q.pill, q.side, q.unit, q.boxed);
      const polygon = [{ x, y }, tr, br, { x, y: y + h }];
      result.push({ id: `${id} ${plugId(q)} tag`, part, kind: 'tag', plug: q, box: q.pill, polygon });
    }
  }
  return result;
}

function attached(port: Plug, tag: Plug) {
  if (port === tag) return true;
  const s = port.socket, o = tag.outlet;
  return tag.tag?.typeSocket && (tag.tag.result ? s?.kind === 'resultType'
    : s?.kind === 'type' && o?.kind === 'port' && s.port === o.port);
}

// Routes are orthogonal; crossing an edge or touching it is not itself a
// penetration. Use the centerline rather than asking for stroke clearance.
function crosses(a: Pt, b: Pt, r: Rect) {
  if (Math.abs(a.x - b.x) < epsilon) return a.x > r.x + epsilon && a.x < r.x + r.w - epsilon
    && overlap(Math.min(a.y, b.y), Math.max(a.y, b.y), r.y, r.y + r.h);
  assert.ok(Math.abs(a.y - b.y) < epsilon, 'expected an orthogonal wire segment');
  return a.y > r.y + epsilon && a.y < r.y + r.h - epsilon
    && overlap(Math.min(a.x, b.x), Math.max(a.x, b.x), r.x, r.x + r.w);
}

function ancestry(scene: Scene) {
  const ancestors = new Map<Part, Set<Part>>();
  for (const v of scene.nodes) {
    const parent = v.holder === undefined ? undefined : scene.byId.get(v.holder);
    ancestors.set(v, parent ? new Set([parent, ...ancestors.get(parent)!]) : new Set());
  }
  return ancestors;
}

function overlaps(scene: Scene): string[] {
  const ancestors = ancestry(scene);
  const contains = (container: Part, part: Part) => container.shape !== 'block' &&
    (container === part || ancestors.get(part)!.has(container));
  // Ignore container backgrounds under their own contents, but not their titles.
  const intentional = (a: Footprint, b: Footprint) =>
    // A sheet lies under its own part and what that holds.
    a.kind === 'sheet' && (a.part === b.part || ancestors.get(b.part)!.has(a.part))
    || b.kind === 'sheet' && (a.part === b.part || ancestors.get(a.part)!.has(b.part))
    || a.kind === 'body' && contains(a.part, b.part)
    || b.kind === 'body' && contains(b.part, a.part)
    || a.part === b.part && (a.kind === 'tag' && b.kind === 'port' && attached(b.plug!, a.plug!)
      || b.kind === 'tag' && a.kind === 'port' && attached(a.plug!, b.plug!));
  const shapes = scene.nodes.flatMap(footprints);
  const failures: string[] = [];
  for (let i = 0; i < shapes.length; i++) for (let j = i + 1; j < shapes.length; j++) {
    const a = shapes[i], b = shapes[j];
    if (!intentional(a, b) && intersects(a, b)) failures.push([a.id, b.id].sort().join(' overlaps '));
  }
  return failures;
}

function crossings(scene: Scene): string[] {
  const ancestors = ancestry(scene);
  const failures: string[] = [];
  // A blueprint is as solid as its sheet.
  const bodies = scene.nodes.flatMap(footprints).filter(f => f.kind === 'body' || f.kind === 'sheet');
  const frames = scene.nodes.flatMap(v => v.sheet ? [{ id: v.id, strips: frameOf(v, v.sheet) }] : []);
  for (const { wire, path } of scene.wires) {
    for (const { id, strips } of frames) {
      if (strips.some(r => path.some((q, i) => i > 0 && (path[i - 1].x === q.x
        ? onRim(1, q.x, r) && overlap(Math.min(path[i - 1].y, q.y), Math.max(path[i - 1].y, q.y), r.y, r.y + r.h)
        : onRim(0, q.y, r) && overlap(Math.min(path[i - 1].x, q.x), Math.max(path[i - 1].x, q.x), r.x, r.x + r.w))))) {
        failures.push(`wire ${wire.id} runs along ${id} sheet`);
      }
    }
    for (const v of scene.nodes) {
      if (v.shape !== 'block' && path.some((q, i) => i > 1 && i < path.length - 1 && path[i - 1].x === q.x
        && [v.x, v.x + v.w].some(x => Math.abs(q.x - x) < 3) && overlap(Math.min(path[i - 1].y, q.y), Math.max(path[i - 1].y, q.y), v.y, v.y + v.h))) {
        failures.push(`wire ${wire.id} runs along ${v.id} wall`);
      }
    }
    const from = scene.byId.get(wire.from.node)!, to = scene.byId.get(wire.to.node)!;
    const a = plugOf(from, 'outlet', portKey(wire.from.port))!, b = plugOf(to, 'socket', portKey(wire.to.port))!;
    for (const f of bodies) {
      const v = f.part;
      // A route may be inside the containers of either endpoint. At the
      // endpoint itself, only internal zone ports open the container.
      if (ancestors.get(from)!.has(v) || ancestors.get(to)!.has(v)
        || f.kind === 'sheet' && (v === from || v === to)
        || v === from && a.outlet?.kind === 'port'
        || v === to && (v.shape === 'zone' && b.socket?.kind !== 'gap' || b.badge)) continue;
      if (path.some((p, i) => i > 0 && crosses(path[i - 1], p, f.box))) {
        failures.push(`${from.id} ${plugId(a)} -> ${to.id} ${plugId(b)} crosses ${f.id}`);
      }
    }
  }
  return failures;
}

// Routing is most of the cost of opening a board and never moves a part, so
// only these crowded jobs are routed and have their wires checked.
const ROUTED = ['Data/distribute', 'FunctorsAndMonads/bind_assoc', 'Implication/ready_made_function', 'Inductive/even_cases',
  'Inductive/even_half', 'Inductive/mirror_mirror', 'Inductive/tree_map', 'Lists/append_assoc', 'Lists/map_map', 'Lists/reverse_append',
  'Predicate/forall_and', 'Predicate/forall_chain', 'Predicate/forall_split', 'Predicate/witness_both', 'Propositional/de_morgan'];

nightlyTest('campaign openings and reference solutions have clear board geometry', () => {
  const unrouted = deferredGame(campaignFixture());
  const routed = new Game(campaignFixture());
  const actual: string[] = [];
  const wired: string[] = [];
  for (const [c, shift] of unrouted.outline.entries()) for (const [i, job] of shift.levels.entries()) {
    const name = `${shift.id}/${job.id}`;
    const game = ROUTED.includes(name) ? routed : unrouted;
    if (game === routed) wired.push(name);
    game.open(c, i, true);
    for (const phase of ['fresh', 'reference']) {
      if (phase === 'reference') game.load(game.shift.machine(i, { solution: true }));
      const where = `${name} ${phase}`;
      const scene = game.scene.full!; // Include obscured parts and wires on every layer.
      assert.ok(scene.nodes.length, `${where}: board is empty`);
      const failures = overlaps(scene);
      if (game === routed) {
        assert.ok(!game.routesPending, `${where}: routes must be settled`);
        failures.push(...crossings(scene));
      }
      for (const failure of failures) actual.push(`${where}: ${failure}`);
    }
  }
  assert.deepEqual(wired.sort(), ROUTED);
  assert.deepEqual(actual.sort(), []);
});
