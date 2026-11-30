import { wireClearance } from './clearance.mjs';
import { CONTAINER_ZONES, hasValueGaps, isContainerZone } from './container-zones.mjs';
import { isZone, rootOf } from './model.mjs';
import { buildScene } from './scene.mjs';

const container = (n) => isZone(n) || n.kind === 'match';
const end = (r, axis) => r[axis] + r[axis === 'x' ? 'w' : 'h'];
const overlaps = (a, b, gap = 0) => ['x', 'y'].every((axis) =>
  a[axis] < end(b, axis) + gap && b[axis] < end(a, axis) + gap);
const shareView = (a, b) => a.lo <= b.hi + 1 && b.lo <= a.hi + 1;

// Separate each pair along its existing row or column. The constraints on
// each axis run in coordinate order, so the earliest possible slots give
// equal clearance without rearranging the drawing into a new grid.
function pack(entries, fixed, geometry, origin, limit, gap, pitch, inArm) {
  const axes = ['x', 'y'];
  const before = new Map(entries.map((entry) => [entry, { x: [], y: [] }]));
  const coordinate = (r, axis) => axis === 'x' && inArm ? (r.x + end(r, 'x')) / 2 : r[axis];
  const order = Object.fromEntries(axes.map((axis) => [axis, [...entries].sort((a, b) =>
    coordinate(geometry.get(a.node.id), axis) - coordinate(geometry.get(b.node.id), axis))]));
  for (const [i, a] of entries.entries()) for (const b of entries.slice(i + 1)) {
    if (!shareView(a, b)) continue;
    const A = geometry.get(a.node.id), B = geometry.get(b.node.id);
    const space = (axis) => Math.max(A[axis], B[axis]) - Math.min(end(A, axis), end(B, axis));
    const separation = (axis) => space(axis) / Math.max(1, Math.min(end(A, axis) - A[axis], end(B, axis) - B[axis]));
    // Keep a neighboring column alongside a tall nested frame. Scaling by
    // the shorter block's height alone would put that column below the frame.
    const beside = inArm && (container(a.node) || container(b.node)) && space('x') >= 0 && space('y') <= space('x') + pitch;
    // A tall type-level frame can sit beside the value-level chain instead
    // of putting a frame-sized gap between the chain and its arm input.
    const levelColumn = inArm && [a, b].some((frame) => (hasValueGaps(frame.node) || frame.node.kind === 'pi') &&
      frame.box.h > 1.5 * frame.box.w && frame.lo !== (frame === a ? b : a).lo);
    const axis = beside || levelColumn || separation('x') > separation('y') ? 'x' : 'y';
    const [first, second] = coordinate(A, axis) <= coordinate(B, axis) ? [a, b] : [b, a];
    before.get(second)[axis].push(first);
  }
  const snap = (entry, x) => entry.box.x + Math.ceil((x - entry.box.x) / pitch) * pitch;
  for (const axis of axes) for (const e of order[axis]) {
    const at = Math.max(origin[axis], ...before.get(e)[axis].map((prev) => end(prev.at, axis) + gap));
    e.at = { ...e.box, ...e.at, [axis]: axis === 'x' ? snap(e, at) : at };
  }
  // Avoid fixed statement footprints without moving them. Propagate any
  // displacement to subsequent blocks on the same row or column.
  function push(e, axis, at) {
    const next = axis === 'x' ? snap(e, at) : at;
    if (next <= e.at[axis]) return;
    e.at[axis] = next;
    for (const other of order[axis]) if (before.get(other)[axis].includes(e)) push(other, axis, end(e.at, axis) + gap);
  }
  while (true) {
    const e = entries.find((e) => fixed.some((f) => shareView(e, f) && overlaps(e.at, f.box, gap)));
    if (!e) break;
    const f = fixed.find((f) => shareView(e, f) && overlaps(e.at, f.box, gap));
    const x = end(f.box, 'x') + gap, y = end(f.box, 'y') + gap;
    const cost = (axis, next) => next - e.at[axis] + 4 * Math.max(0, next + end(e.at, axis) - e.at[axis] - limit[axis]);
    if (cost('x', snap(e, x)) < cost('y', y)) push(e, 'x', x);
    else push(e, 'y', y);
  }
}

function arrange(floor, analysis, { geometry, clearance, zones }, M, gap, room) {
  const root = rootOf(floor);
  const pitch = M.lane ?? 12;
  const snap = (x) => Math.ceil(x / pitch) * pitch;
  const children = new Map();
  const entryById = new Map();
  for (const n of floor.nodes) {
    const parent = n.kind === 'arm' ? n.match : n.zone;
    const lo = analysis.levels[n.id] ?? n.level ?? 0;
    const entry = { node: n, box: clearance.get(n.id), children: [], lo, hi: lo };
    entryById.set(n.id, entry);
    (children.get(parent) ?? children.set(parent, []).get(parent)).push(entry);
  }
  function move(e, dx, dy) {
    if (!dx && !dy) return;
    e.node.x += dx;
    e.node.y += dy;
    e.box = { ...e.box, x: e.box.x + dx, y: e.box.y + dy };
    for (const c of e.children) move(c, dx, dy);
  }
  function fit(e) {
    const n = e.node, z = zones.get(n.id);
    e.children = children.get(n.id) ?? [];
    for (const child of e.children) fit(child);
    e.hi = Math.max(e.lo, ...e.children.map((c) => c.hi));
    e.fixed = n.locked || e.children.some((c) => c.fixed);
    if (!z || z.compact || (n.locked && n !== root)) return;
    const movable = e.children.filter((c) => !c.fixed);
    if (n.kind === 'match') {
      n.compactArms = true;
      let right = n.x;
      for (const arm of movable.sort((a, b) => a.box.x - b.box.x)) {
        const x = right + gap;
        move(arm, snap(x - arm.box.x), n.y + z.top - arm.box.y);
        right = end(arm.box, 'x');
      }
    } else {
      const dockCounts = new Map();
      for (const { level } of z.docks) dockCounts.set(level, (dockCounts.get(level) ?? 0) + 1);
      const busyArm = n.kind === 'arm' && [...dockCounts.values()].some((count) => count > 1);
      // Allow the outlets' straight leads, then space for their turns.
      const inputLanes = hasValueGaps(n) && z.docks.length ? room.lambda : busyArm ? room.arm : 2;
      const space = busyArm ? Math.max(gap, room.between * pitch) : gap;
      pack(movable, e.children.filter((c) => c.fixed), geometry,
        { x: n.x + gap, y: n.y + z.top + Math.max(gap, inputLanes * pitch) },
        { x: n.x + z.size.w - gap, y: n.y + z.size.h - z.bottom - gap }, space, pitch, n.kind === 'arm');
      for (const c of movable) move(c, c.at.x - c.box.x, c.at.y - c.box.y);
    }
    if (n.locked) return;
    let dockEdge = gap + (isContainerZone(n) ? M.textW(CONTAINER_ZONES[n.kind], M.zone.titleSize) : 0);
    const docks = new Map();
    for (const { d, w, side } of [...z.docks].sort((a, b) => a.d.x - b.d.x)) {
      const cx = snap(n.x + dockEdge + side + w / 2) - n.x;
      dockEdge = cx + w / 2 + M.port.gap;
      docks.set(d.id, cx);
    }
    const w = Math.ceil(Math.max(z.width, 4 * pitch, dockEdge + gap,
      ...e.children.map((c) => end(c.box, 'x') - n.x + gap)));
    const bottom = z.bottom + (n.kind === 'match' ? 0 : gap);
    const h = Math.ceil(Math.max(z.top + bottom + gap,
      ...e.children.map((c) => end(c.box, 'y') - n.y + bottom)));
    // Never enlarge a zone to force a tidy layout inside it. Compare with
    // the scene footprint because content can already outgrow the saved size.
    n.w = Math.min(w, z.size.w);
    n.h = Math.min(h, z.size.h);
    if (n.docks) n.docks = n.docks.map((d) => ({ ...d, x: docks.get(d.id) }));
    if ('resultX' in n) n.resultX = Math.round(n.w / 2);
    e.box = { ...e.box, w: w + e.box.w - z.size.w, h: h + e.box.h - z.size.h };
  }
  fit(entryById.get(root.id));
}

export function tidyLayout(floor, analysis, view, metrics, options = {}) {
  const measure = (draft) => buildScene(draft, analysis, view, null, metrics, { ...options, measure: true });
  const before = measure(floor);
  const { zones, positions } = before;
  const parent = (n) => n.kind === 'arm' ? n.match : n.zone;
  const level = (n) => analysis.levels[n.id] ?? n.level ?? 0;
  const peers = floor.nodes.flatMap((a, i) => floor.nodes.slice(i + 1).filter((b) =>
    parent(a) === parent(b) && Math.abs(level(a) - level(b)) <= 1 && !(a.locked && b.locked)).map((b) => [a.id, b.id]));
  const draw = (draft, focus, expanded) => buildScene(draft, analysis, { ...view, focus, expanded }, null, metrics, options);
  const failed = (scene) => [...scene.routes.values()].flatMap((r) => r.failed);
  const maxLevel = Math.max(view.focus, analysis.maxLevel ?? 0);
  const checks = Array.from({ length: maxLevel + 1 }, (_, focus) => ({ focus, expanded: false }));
  checks.push({ focus: view.focus, expanded: true });
  const inputs = new Set(floor.nodes.filter((n) => hasValueGaps(n) || n.kind === 'arm')
    .flatMap((n) => n.docks.map((d) => `${n.id}|dock:${d.id}`)));
  const profiles = [{ lambda: 4, arm: 4, between: 0 }];
  if (inputs.size) profiles.push({ lambda: 5, arm: 8, between: 3 }, { lambda: 2, arm: 2, between: 0 });
  let best = null, bestPorts = Infinity, bestParallel = Infinity;
  for (const room of profiles) for (const gap of [24, 20, 18]) {
    const candidate = { ...floor, nodes: floor.nodes.map((n) => {
      const { x, y } = positions.get(n.id);
      return n.locked ? n : { ...n, x, y };
    }) };
    arrange(candidate, analysis, before, metrics, gap, room);
    const measured = measure(candidate);
    if ([...measured.zones].some(([id, z]) => z.size.w > zones.get(id).size.w || z.size.h > zones.get(id).size.h)) continue;
    if (peers.some(([a, b]) => overlaps(measured.geometry.get(a), measured.geometry.get(b)))) continue;
    const focused = draw(candidate, view.focus, view.expanded);
    // Prefer keeping the port gap and avoid bundling runs from zone inputs.
    // A compact candidate can still be useful when the roomier one won't fit.
    const clearance = inputs.size ? wireClearance(focused, candidate) : null;
    const ports = clearance?.port.length ?? 0;
    const parallel = clearance?.parallel.filter(({ nets }) => nets.split(' ').some((key) => inputs.has(key))).length ?? 0;
    if (ports > bestPorts || (ports === bestPorts && parallel >= bestParallel)) continue;
    if (checks.some((check) => {
      const { focus, expanded } = check;
      const scene = focus === view.focus && expanded === view.expanded ? focused : draw(candidate, focus, expanded);
      const lost = failed(scene);
      if (!lost.length) return false;
      check.before ??= new Set(failed(draw(floor, focus, expanded)));
      return lost.some((id) => !check.before.has(id));
    })) continue;
    if (!ports && !parallel) return candidate.nodes;
    best = candidate.nodes;
    bestPorts = ports;
    bestParallel = parallel;
  }
  return best;
}
