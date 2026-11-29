// Corridor routing: lays a floor's wires in lanes (design-notes.md § Showing
// the information). scene.mjs calls it once blocks, zones and ports are placed.
//   - Wires run on lanes `pitch` apart, horizontally or vertically, so wires
//     that travel together form parallel lanes in the channels between blocks.
//     Lanes sit on multiples of the pitch, plus a column through every port.
//   - Two nets never share a lane segment or run along special lanes that
//     are too close together. They may cross at right angles, at a cost.
//   - Running beside another net in the same direction is slightly cheaper,
//     which gathers wires into corridors instead of spreading them out.
//   - A net (one outlet and every socket it feeds) is a tree: the trunk goes
//     to the farthest socket and the others branch off it, preferring branch
//     points far along the trunk, so shared wires split late, near their targets.
//   - A wire leaves and enters each port straight for at least `lead` where
//     there is room, keeps `portGap` off ports it does not connect to, and
//     keeps `apart` lanes from wires of other nets running beside it. Where
//     a wire finds no way, it gives up the spacing, then the port gap.
//   - Blocks, with room for their ports, are obstacles; zone bands cost extra,
//     and so does running within a lane of a block or a zone's wall, so
//     wires keep clear of them where there is room.
//   - Running up or to the left costs extra, so routes flow top to bottom and
//     left to right.
//     A wire enters a zone only through its side walls, horizontally, inwards,
//     and only zones it has to reach; each crossing is a gate. Frames of other
//     levels (dashed echoes) do not count.
// Short nets go first; then every net is ripped up and routed again with the
// others in place, which removes most crossings the first order caused.
// If those lanes cannot connect a wire, route it independently against
// the exact block outlines, without the corridor or zone constraints.
//
// routeNets(nets, scene, nodes, options) takes
//   nets: [{ key, level, vis, src: {x, y}, from: {node, port},
//            targets: [{ wire, b: {x, y, edge?}, to: {node, port} }], fixed? }]
// where a socket with edge 'left' takes its wire horizontally from the left,
// and `fixed` is an earlier result to keep as it is (its lanes stay taken);
// scene: the scene's items and ports so far. It returns, per net key,
//   { chains: [{ points, start, end }], junctions, gates: [{ x, y, zone, side }], ends: Map<wire, chain index>, failed: [wire] }
// Chains run between branch points; start and end name tree nodes ('src',
// a grid node, or `dst<i>` for target i), so a socket's path back to the
// outlet follows the chains whose end is the previous chain's start.
import { outletScope, socketScope } from './model.mjs';

const H = 0, V = 1;
const steps = [[-1, 0, H], [1, 0, H], [0, -1, V], [0, 1, V]];

export const DEFAULTS = {
  pitch: 12,       // distance between lanes
  bend: 1.5,       // cost of a bend, in lanes
  cross: 6,        // cost of crossing another wire, in lanes
  beside: 0.3,     // discount for running beside another wire in the same direction
  late: 0.15,      // cost per lane of branching early on a shared trunk
  sideways: 0.01,  // cost per lane of distance between a sideways run and the target's row
  clear: 5,        // clearance from zone walls
  band: 8,         // cost per lane of running over a zone's header or result band
  hug: 2,          // cost per lane of running within a lane of a block or a zone's wall
  back: 0.5,       // cost per lane of running up or to the left, against the flow
  blockPad: { x: 7, top: 13, bottom: 13 }, // room around a block for its ports
  lead: 22,        // straight run out of and into a port, from its drawn edge
  short: 4,        // cost per lane by which a wire turns short of the lead, at most
  portGap: 10,     // room around a port that other nets' wires keep off
  portH: 16,       // a port's drawn height
  apart: 1.5,      // least distance between parallel wires of two nets, in lanes
  rounds: 3,       // rip-up and reroute rounds
  expanded: false, // every level shown, each shifted: route each among its own blocks
};

export function routeNets(nets, scene, nodes, options = {}) {
  const o = { ...DEFAULTS, ...options, blockPad: { ...DEFAULTS.blockPad, ...options.blockPad } };
  const out = new Map();
  // Each visible level is routed on its own: the faint level below has its
  // own frames and is drawn under the focused one.
  for (const level of new Set(nets.map((n) => n.level))) {
    const group = nets.filter((n) => n.level === level);
    for (const [key, r] of routeLevel(group, level, scene, nodes, o)) out.set(key, r);
  }
  return out;
}

function routeLevel(nets, level, scene, nodes, o) {
  const P = o.pitch;
  // Frames of containers (zones, Matches, arms) as drawn on this level.
  const frames = new Map();
  for (const it of scene.items) {
    if (it.type !== 'zone' || it.echo) continue;
    const prev = frames.get(it.id);
    if (!prev || it.level === level || (prev.level !== level && it.level < prev.level)) frames.set(it.id, it);
  }
  const containers = [];
  for (const [id, it] of frames) {
    const n = nodes.get(id);
    if (!n) continue;
    // A frame from another level shows here only as a dashed echo, which
    // wires on this level pass over.
    if (it.level !== level) continue;
    containers.push({ id, n, box: it.outer ?? it.rect, inner: it.rect, header: it.header ?? 0, bottom: it.bottom ?? 0, depth: visualDepth(nodes, id) });
  }
  containers.sort((a, b) => a.depth - b.depth);
  // Wires on the focused level keep off every block. Wires on the faint level
  // below keep off that level's blocks and may pass under the focused ones.
  const all = nets[0]?.vis === 'vivid' && !o.expanded;
  const blocks = scene.items.filter((it) => it.type === 'block' && (all || it.level === level)).map((it) => ({ id: it.id, r: it.bp?.box ?? it.rect }));
  // Ports as drawn; only a port's own wire runs through the room around it,
  // on its stub.
  const portRects = scene.items.filter((it) => (all || it.level === level) && (it.type === 'socket' || it.type === 'outlet' || it.type === 'dock'))
    .map((it) => (it.type === 'dock' ? it.rect : { x: it.x - it.w / 2, y: it.y - o.portH / 2, w: it.w, h: o.portH }));

  // The grid: lanes on multiples of the pitch, plus a column through every
  // port entered from above or below and a row through every port entered
  // from the side. Ports less than half a lane apart share a column; a wire
  // ends a few pixels off its port's centre rather than jogging just above it.
  const ends = nets.flatMap((n) => [n.src, ...n.targets.map((t) => t.b)]);
  const rects = [...containers.map((c) => c.box), ...blocks.map((b) => b.r), ...ends.map((p) => ({ x: p.x, y: p.y, w: 0, h: 0 }))];
  const lo = (v) => Math.floor(v / P) * P;
  const minX = lo(Math.min(...rects.map((r) => r.x))) - 3 * P, maxX = lo(Math.max(...rects.map((r) => r.x + r.w))) + 4 * P;
  const minY = lo(Math.min(...rects.map((r) => r.y))) - 3 * P, maxY = lo(Math.max(...rects.map((r) => r.y + r.h))) + 4 * P;
  const axis = (special, from, to) => {
    special.sort((a, b) => a - b);
    const merged = [];
    for (let i = 0; i < special.length;) {
      let j = i;
      while (j + 1 < special.length && special[j + 1] - special[i] < 0.5 * P) j++;
      merged.push((special[i] + special[j]) / 2);
      i = j + 1;
    }
    const lanes = [...merged];
    for (let v = from; v <= to; v += P) if (!merged.some((c) => Math.abs(c - v) < P - 1)) lanes.push(v);
    return lanes.sort((a, b) => a - b);
  };
  const xs = axis(ends.filter((p) => !p.edge).map((p) => p.x), minX, maxX);
  const ys = axis(ends.filter((p) => p.edge).map((p) => p.y), minY, maxY);
  const NX = xs.length, NY = ys.length;
  const idx = (i, j) => j * NX + i;
  const nearest = (vs, v) => {
    let best = 0;
    for (let i = 1; i < vs.length; i++) if (Math.abs(vs[i] - v) < Math.abs(vs[best] - v)) best = i;
    return best;
  };

  // Per node: the innermost container it lies in, whether it is blocked, and
  // whether it only takes horizontal travel (crossing a side wall).
  const NN = NX * NY;
  const X = new Float64Array(NN), Y = new Float64Array(NN);
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) { X[idx(i, j)] = xs[i]; Y[idx(i, j)] = ys[j]; }
  const owner = new Array(NN).fill(null);
  const ownerOf = new Int32Array(NN).fill(-1); // index into containers
  const blocked = new Uint8Array(NN);
  const hOnly = new Uint8Array(NN);
  const soft = new Uint8Array(NN);
  const core = new Uint8Array(NN); // inside a block itself
  const close = new Uint8Array(NN); // within a lane of a block or a wall
  const nearPort = new Uint8Array(NN); // within the gap around a port
  const C = o.clear;
  const pad = o.blockPad;
  for (let j = 0; j < NY; j++) {
    for (let i = 0; i < NX; i++) {
      const x = xs[i], y = ys[j], k = idx(i, j);
      containers.forEach((c, ci) => {
        const { box: B, inner: r } = c;
        if (!(x > B.x - C && x < B.x + B.w + C && y > B.y - C && y < B.y + B.h + C)) return;
        const inB = x > B.x && x < B.x + B.w && y > B.y && y < B.y + B.h;
        if (inB) { owner[k] = c; ownerOf[k] = ci; }
        const inR = x > r.x + C && x < r.x + r.w - C && y > r.y && y < r.y + r.h;
        const nearTopBottom = Math.abs(y - B.y) < C || Math.abs(y - B.y - B.h) < C;
        const bands = inB && (y < r.y + c.header || y > r.y + r.h - c.bottom);
        if (Math.abs(x - r.x) < C + P || Math.abs(x - r.x - r.w) < C + P || Math.abs(x - B.x) < C + P || Math.abs(x - B.x - B.w) < C + P) {
          if (y > B.y - C && y < B.y + B.h + C) close[k] = 1;
        }
        if (nearTopBottom) blocked[k] = 1;
        else if (!inR) hOnly[k] = 1; // in or beside a side wall
        else if (bands) soft[k] = 1;
      });
      for (const r of portRects) {
        if (x > r.x - o.portGap && x < r.x + r.w + o.portGap && y > r.y - o.portGap && y < r.y + r.h + o.portGap) nearPort[k] = 1;
      }
      for (const b of blocks) {
        if (x > b.r.x - pad.x && x < b.r.x + b.r.w + pad.x && y > b.r.y - pad.top && y < b.r.y + b.r.h + pad.bottom) blocked[k] = 1;
        if (x > b.r.x && x < b.r.x + b.r.w && y > b.r.y && y < b.r.y + b.r.h) core[k] = 1;
        if (x > b.r.x - pad.x - P && x < b.r.x + b.r.w + pad.x + P && y > b.r.y - pad.top - P && y < b.r.y + b.r.h + pad.bottom + P) close[k] = 1;
      }
    }
  }
  const depthOf = new Int32Array(NN);
  for (let k = 0; k < NN; k++) depthOf[k] = owner[k]?.depth ?? -1;
  // Which containers a net may run in: its own scope and those on the way to
  // each socket (a Match encloses its arms). Indexed by container + 1, so
  // that 0 is the open floor outside every frame.
  const visualParent = (id) => {
    const n = nodes.get(id);
    if (!n) return null;
    return n.kind === 'arm' ? n.match : n.zone ?? null;
  };
  const containerIndex = new Map(containers.map((c, i) => [c.id, i]));
  function allowedFor(net) {
    const top = outletScope(nodes.get(net.from.node), net.from.port);
    const set = new Set([top]);
    for (const t of net.targets) {
      for (let z = socketScope(nodes.get(t.to.node), t.to.port), guard = 0; z != null && z !== top && guard < 50; z = visualParent(z), guard++) set.add(z);
    }
    const mask = new Uint8Array(containers.length + 1);
    for (const z of set) mask[z == null ? 0 : (containerIndex.get(z) ?? -2) + 1] = 1;
    return mask;
  }

  // Nets are numbered from 1 here; 0 is a free lane.
  nets.forEach((net, n) => { net.id = n + 1; });
  // Usage: which net holds each node's horizontal and vertical lane.
  const use = [new Int32Array(NN), new Int32Array(NN)];

  // Nets kept from an earlier route hold their lanes as drawn.
  const fixed = nets.filter((n) => n.fixed);
  const live = nets.filter((n) => !n.fixed);
  const take = (d, k, id) => { if (!use[d][k]) use[d][k] = id; };
  for (const net of fixed) {
    for (const { points } of net.fixed.chains) {
      for (let s = 1; s < points.length; s++) {
        const a = points[s - 1], b = points[s];
        if (Math.abs(a.x - b.x) < 0.5) {
          const i = nearest(xs, a.x);
          if (Math.abs(xs[i] - a.x) > 1) continue;
          for (let j = 0; j < NY; j++) if (ys[j] >= Math.min(a.y, b.y) - 0.5 && ys[j] <= Math.max(a.y, b.y) + 0.5) take(V, idx(i, j), net.id);
        } else {
          const j = nearest(ys, a.y);
          if (Math.abs(ys[j] - a.y) > 1) continue;
          for (let i = 0; i < NX; i++) if (xs[i] >= Math.min(a.x, b.x) - 0.5 && xs[i] <= Math.max(a.x, b.x) + 0.5) take(H, idx(i, j), net.id);
        }
      }
    }
  }

  // A terminal leaves its port straight up (socket), down (outlet) or
  // sideways (a socket on a side edge) to the first node outside the
  // obstacles; that stub is reserved for its net. Where ports are packed
  // tightly, an outlet and a socket can share a column with a single node
  // between them; the later stub then runs on past it. A stub never runs
  // through another block: where one sits right against the port, the stub
  // is the node on the port's edge, so the wire leaves sideways at once.
  const reserved = new Int32Array(NN);
  // Inner stub nodes, nearer their port than the lead: a wire joins a stub
  // there only at a cost, so it leaves and enters every port straight where
  // there is room. Other nets cross a stub only at right angles.
  const inner = new Uint8Array(NN);
  const stubDir = new Int8Array(NN).fill(-1);
  function terminal(p, d, step, id) {
    const t = stubFrom(p, d, step, id, false);
    if (!t.through) return t.stub.length ? claim(t) : null;
    const edge = stubFrom(p, d, step, id, true);
    return claim(edge.stub.length && !edge.through ? edge : t);
  }
  function claim(t) {
    for (const s of t.stub) if (!reserved[s]) { reserved[s] = t.id; stubDir[s] = t.d; }
    for (const s of t.stub.slice(0, t.min)) inner[s] = 1;
    return t;
  }
  function stubFrom(p, d, step, id, onEdge) {
    const strict = (v, c) => (onEdge ? (step < 0 ? v <= c + 0.5 : v >= c - 0.5) : (step < 0 ? v < c : v > c));
    const first = (vs, c) => (step < 0 ? vs.findLastIndex((v) => strict(v, c)) : vs.findIndex((v) => strict(v, c)));
    const i0 = d === V ? nearest(xs, p.x) : first(xs, p.x + (onEdge ? 0 : step * 0.5));
    const j0 = d === H ? nearest(ys, p.y) : first(ys, p.y);
    const stub = [];
    // The port's drawn edge, from which the lead is measured.
    const edge = d === V ? p.y : p.x;
    const away = (k) => Math.abs((d === V ? Y[k] : X[k]) - edge);
    const done = (k, through) => {
      const min = stub.findIndex((s) => away(s) >= o.lead - 0.5);
      // Capped below the cost of a zigzag that would reach the lead.
      const short = new Map(stub.map((s) => [s, Math.min(o.short, o.short * Math.max(0, o.lead - away(s)) / P)]));
      return { k, stub, d, id, through, short, min: min < 0 ? stub.length - 1 : min, p: d === V ? { x: xs[i0], y: p.y } : { x: p.x, y: ys[j0] } };
    };
    const free = (i, j) => {
      if (i < 0 || i >= NX || j < 0 || j >= NY) return false;
      const k = idx(i, j);
      return !blocked[k] && (d === H || !hOnly[k]) && (!reserved[k] || reserved[k] === id);
    };
    let through = false;
    let i = i0, j = j0;
    for (let n = 0; n < 12 && i >= 0 && i < NX && j >= 0 && j < NY; n++) {
      const k = idx(i, j);
      if (onEdge && n > 0) break;
      stub.push(k);
      through ||= !!core[k];
      const ni = d === V ? i : i + step, nj = d === V ? j + step : j;
      // Run on to the lead where the way on is free.
      if (onEdge || (free(i, j) && (away(k) >= o.lead - 0.5 || !free(ni, nj)))) return done(k, through);
      i = ni; j = nj;
    }
    return done(stub.at(-1), through);
  }

  // Outlets first: below an outlet there is often only its own block's
  // neighbour, while a socket's stub can run on up into a header band.
  for (const net of live) net.s = terminal(net.src, V, 1, net.id);
  for (const net of live) {
    net.allowed = allowedFor(net);
    for (const t of net.targets) {
      t.t = t.b.edge ? terminal(t.b, H, t.b.edge === 'left' ? -1 : 1, net.id) : terminal(t.b, V, -1, net.id);
    }
    for (const t of [net.s, ...net.targets.map((x) => x.t)]) if (t) net.allowed[ownerOf[t.k] + 1] = 1;
  }

  const dist = (a, b) => Math.abs(X[a] - X[b]) + Math.abs(Y[a] - Y[b]);
  const apart = o.apart * P - 1, near = (o.apart + 1) * P;

  // A* over (node, direction) from the given starts to any node of a
  // target's stub, which carries the wire on into the socket. The buffers
  // are shared between searches and reset through the list of touched states.
  const g = new Float64Array(NN * 2).fill(Infinity);
  const prev = new Int32Array(NN * 2).fill(-1);
  const touched = [];
  const isStub = new Uint8Array(NN);
  const empty = new Int32Array(NN);
  // A search keeps the full spacing and port gap where it can. Where that
  // leaves no way, it gives up first the spacing beyond a lane, then the
  // gap around ports, before the wire is routed against bare block outlines.
  function search(net, starts, t, alone = false, relax = 0) {
    for (const s of touched) { g[s] = Infinity; prev[s] = -1; }
    touched.length = 0;
    for (const s of t.stub) isStub[s] = 1;
    // A wire running straight on from the outlet's stub, where the two
    // share a column, needs no lead; nor does one whose outlet's stub ends
    // level with the socket's lead or past it, which would need a zigzag.
    const lead = t.stub[t.min], from = net.s.stub.at(-1);
    const tight = t.d === V && Y[from] >= Y[lead];
    const shortOf = (k) => (tight || net.s.stub.includes(k) ? 0 : t.short.get(k));
    const goal = t.k, gy = Y[goal];
    const id = net.id, allowed = net.allowed;
    const useH = alone ? empty : use[H], useV = alone ? empty : use[V];
    const heap = new Heap();
    const scale = (1 - o.beside) / P;
    const h = (k) => dist(k, goal) * scale;
    for (const { k, g0, d } of starts) {
      for (const dd of d === undefined ? [H, V] : [d]) {
        const s = k * 2 + dd;
        if (g0 < g[s]) { g[s] = g0; touched.push(s); heap.push(s, g0 + h(k)); }
      }
    }
    let found = -1;
    while (heap.size) {
      const s = heap.pop();
      const k = s >> 1, d = s & 1;
      if (isStub[k]) { found = s; break; }
      const gs = g[s];
      const i = k % NX, j = (k - i) / NX;
      const rk = reserved[k] === id ? id : 0;
      // On another net's stub a wire only runs straight across.
      const across = reserved[k] && !rk;
      // Turning needs both lanes of this node.
      const canTurn = (!useH[k] || useH[k] === id) && (!useV[k] || useV[k] === id);
      for (const [di, dj, dm] of steps) {
        const mi = i + di, mj = j + dj;
        if (mi < 0 || mi >= NX || mj < 0 || mj >= NY) continue;
        const m = mj * NX + mi;
        const rm = reserved[m] === id ? id : 0;
        const crossing = reserved[m] && !rm;
        if (crossing && dm === stubDir[m]) continue;
        if (across && dm !== d) continue;
        if (rm) { if (inner[m] && !isStub[m]) continue; } else if (blocked[m] || (nearPort[m] && relax < 2) || !allowed[ownerOf[m] + 1]) continue;
        if (dm !== H && ((hOnly[m] && !rm) || (hOnly[k] && !rk))) continue;
        // Crossing a wall: only horizontally and inwards, between a zone and
        // its parent, so a value reaches each zone from its own scope and
        // never passes through one arm to reach another.
        const entering = ownerOf[k] !== ownerOf[m] && !rk && !rm;
        if (entering && (dm !== H || depthOf[m] <= depthOf[k])) continue;
        const turn = dm !== d;
        if (turn && !canTurn) continue;
        const um = dm === H ? useH : useV;
        if (um[m] && um[m] !== id) continue;
        const len = dist(k, m) / P;
        let cost = len;
        if (turn) cost += o.bend;
        // Among equal routes, run sideways close to the target's row, so a
        // wire drops straight from its outlet and turns near where it ends.
        if (dm === H) cost += o.sideways * Math.abs(Y[m] - gy) / P;
        if (soft[m] && !rm) cost += o.band * len;
        // Leave clear space under the field outlets so a capture coming in
        // from the side doesn't look like part of a field's wire.
        const wall = owner[m];
        if (entering && wall?.n.kind === 'arm' && wall.n.docks.length && Y[m] < wall.inner.y + wall.header + 3 * P) cost += 4 * o.band;
        if (close[m] && !rm) cost += o.hug * len;
        if (di < 0 || dj < 0) cost += o.back * len;
        const other = (dm === H ? useV : useH)[m];
        if ((other && other !== id) || (crossing && !other)) cost += o.cross;
        if (isStub[m]) cost += shortOf(m);
        // Side terminals can introduce rows closer than a regular lane.
        // Only bundle beside another run when there's room for both strokes.
        const stride = dm === H ? NX : 1;
        const axis = dm === H ? ys : xs;
        const pos = dm === H ? mj : mi;
        let spacing = Infinity;
        for (const delta of [-1, 1]) {
          for (let j = pos + delta; j >= 0 && j < axis.length; j += delta) {
            const gap = Math.abs(axis[pos] - axis[j]);
            if (gap >= near) break;
            const peer = m + (j - pos) * stride;
            if (um[peer] && um[peer] !== id) spacing = Math.min(spacing, gap);
          }
        }
        // Ports may sit closer than that: their stubs run in anyway.
        if (spacing < apart && !((rm || relax) && spacing >= P - 1)) continue;
        if (spacing < near) cost -= o.beside * len;
        const sm = m * 2 + dm;
        if (gs + cost < g[sm]) {
          if (g[sm] === Infinity) touched.push(sm);
          g[sm] = gs + cost;
          prev[sm] = s;
          heap.push(sm, g[sm] + h(m));
        }
      }
    }
    for (const s of t.stub) isStub[s] = 0;
    if (found < 0) return null;
    const path = [];
    for (let s = found; s !== -1; s = prev[s]) path.push(s);
    return path.reverse();
  }

  // Marks a path's lanes as used. A node where the path turns holds both.
  function occupy(net, path) {
    const mark = (d, k) => { use[d][k] = net.id; net.cells.push(d * NN + k); };
    for (let n = 0; n < path.length; n++) {
      const k = path[n] >> 1, d = path[n] & 1;
      mark(d, k);
      const next = path[n + 1];
      if (next !== undefined && (next & 1) !== d) mark(next & 1, k);
    }
  }

  function routeNet(net) {
    net.edges = [];
    net.failed = 0;
    net.cells = [];
    for (const t of net.targets) t.path = null;
    if (!net.s) { net.failed = net.targets.length; return; }
    const targets = net.targets.filter((t) => t.t).sort((a, b) => dist(net.s.k, b.t.k) - dist(net.s.k, a.t.k));
    net.failed = net.targets.length - targets.length;
    // node → distance along the tree from the outlet. The outlet's stub is
    // part of the tree, so a socket right below an outlet takes its wire
    // before the stub has run on past the socket's block.
    const tree = new Map(net.s.stub.map((k, n) => [k, n * P]));
    let far = (net.s.stub.length - 1) * P;
    net.reach = -1;
    occupy(net, net.s.stub.map((k) => k * 2 + V));
    for (const t of targets) {
      occupy(net, t.t.stub.map((k) => k * 2 + t.t.d));
      if (t.unreachable) { net.failed++; continue; }
      // Leaving the outlet's stub short of the lead costs, unless the
      // socket's stub runs straight into it.
      const leave = (k) => (t.t.stub.includes(k) ? 0 : net.s.short.get(k) ?? 0);
      const starts = net.reach < 0
        ? net.s.stub.map((k) => ({ k, g0: leave(k), d: V }))
        : [...tree].map(([k, dd]) => ({ k, g0: o.late * (far - dd) / P + leave(k) }));
      const path = search(net, starts, t.t) ?? search(net, starts, t.t, false, 1) ?? search(net, starts, t.t, false, 2);
      if (!path) {
        // Where the target cannot be reached even with no other wire on the
        // floor, later rounds do not try again.
        t.unreachable = !search(net, starts, t.t, true);
        net.failed++;
        continue;
      }
      occupy(net, path);
      net.reach = Math.max(net.reach, net.s.stub.indexOf(path[0] >> 1));
      let along = tree.get(path[0] >> 1) ?? 0;
      for (let n = 1; n < path.length; n++) {
        const a = path[n - 1] >> 1, b = path[n] >> 1;
        if (a === b) continue;
        along += dist(a, b);
        if (!tree.has(b)) { tree.set(b, along); far = Math.max(far, along); }
        net.edges.push([a, b]);
      }
      t.path = path;
    }
  }
  function ripUp(net) {
    for (const c of net.cells ?? []) {
      const d = c >= NN ? 1 : 0, k = c - d * NN;
      if (use[d][k] === net.id) use[d][k] = 0;
    }
    net.cells = [];
  }
  const kept = use.map((u) => u.slice());

  // Short nets first. Each later round reroutes every net with the others in
  // place, until a round changes nothing. A net that fails moves to the
  // front for the next round; the round with the fewest failures, then
  // crossings, is kept.
  let order = [...live].sort((a, b) => span(a) - span(b));
  let best = null;
  const score = () => {
    let failed = 0, crossings = 0;
    for (const net of live) failed += net.failed;
    for (let k = 0; k < NN; k++) if (use[H][k] && use[V][k] && use[H][k] !== use[V][k]) crossings++;
    return failed * 1000 + crossings;
  };
  let fresh = true, last = -1;
  for (let r = 0; r < o.rounds + 4 && live.length; r++) {
    // After a failure the next round starts from the kept nets alone, so the
    // failed nets, now first, do not meet the old routes of the others.
    if (fresh) { use[H].set(kept[H]); use[V].set(kept[V]); for (const net of live) net.cells = []; }
    for (const net of order) { ripUp(net); routeNet(net); }
    const sc = score();
    const improved = !best || sc < best.sc;
    if (!best || sc < best.sc) best = { sc, routes: live.map((n) => [n.edges, n.failed, n.targets.map((t) => t.path), n.reach]) };
    const failed = order.filter((n) => n.failed);
    if (!failed.length && (r + 1 >= o.rounds || sc === 0 || sc === last)) break;
    last = sc;
    // Failures that only blocked targets cause, or that a fresh start did
    // not reduce, are there to stay.
    const blockedOnly = failed.every((n) => n.targets.every((t) => !t.t || t.unreachable || t.path));
    if (failed.length && (blockedOnly || (fresh && r > 0 && !improved))) break;
    order = [...failed, ...order.filter((n) => !n.failed)];
    fresh = failed.length > 0;
  }
  if (best) live.forEach((n, i) => { [n.edges, n.failed, , n.reach] = best.routes[i]; n.targets.forEach((t, j) => { t.path = best.routes[i][2][j]; }); });

  // Geometry for drawing: chains between branch points, junctions and gates.
  const pt = (k) => ({ x: xs[k % NX], y: ys[Math.floor(k / NX)] });
  const result = new Map(fixed.map((net) => [net.key, net.fixed]));
  for (const net of live) {
    const adj = new Map();
    const link = (a, b) => {
      (adj.get(a) ?? adj.set(a, new Set()).get(a)).add(b);
      (adj.get(b) ?? adj.set(b, new Set()).get(b)).add(a);
    };
    for (const [a, b] of net.edges) link(a, b);
    // Stubs end at the ports themselves.
    const extra = new Map();
    const portNode = (t, key, from = t.k) => {
      let last = from;
      for (const s of t.stub.slice(0, t.stub.indexOf(from)).reverse()) { link(last, s); last = s; }
      link(last, key);
      extra.set(key, t.p);
    };
    if (net.s && net.reach >= 0) portNode(net.s, 'src', net.s.stub[net.reach]);
    net.targets.forEach((t, n) => { if (t.path) portNode(t.t, `dst${n}`, t.path.at(-1) >> 1); });
    const where = (k) => extra.get(k) ?? pt(k);
    const chains = [];
    const seen = new Set();
    const ekey = (a, b) => `${a}>${b}`;
    const walk = (from, to) => {
      const points = [where(from), where(to)];
      seen.add(ekey(from, to)); seen.add(ekey(to, from));
      let a = from, b = to;
      while (adj.get(b)?.size === 2) {
        const c = [...adj.get(b)].find((x) => x !== a);
        if (seen.has(ekey(b, c))) break;
        seen.add(ekey(b, c)); seen.add(ekey(c, b));
        points.push(where(c));
        a = b; b = c;
      }
      chains.push({ points: simplify(points), start: from, end: b });
      return b;
    };
    const stack = ['src'];
    const visited = new Set();
    while (stack.length) {
      const n = stack.pop();
      if (visited.has(n)) continue;
      visited.add(n);
      for (const m of adj.get(n) ?? []) {
        if (seen.has(ekey(n, m))) continue;
        stack.push(walk(n, m));
      }
    }
    const junctions = [...adj].filter(([k, s]) => s.size >= 3 && typeof k === 'number').map(([k]) => pt(k));
    const gates = [];
    for (const [a, b] of net.edges) {
      const oa = owner[a], ob = owner[b];
      if (oa === ob) continue;
      const inner = oa && ob ? (oa.depth > ob.depth ? oa : ob) : oa ?? ob;
      const p = pt(a);
      const left = Math.abs(p.x - inner.box.x) < Math.abs(p.x - inner.box.x - inner.box.w);
      gates.push({ x: left ? inner.box.x : inner.box.x + inner.box.w, y: p.y, zone: inner.id, side: left ? 'left' : 'right' });
    }
    // Near a cramped port, even a successful lane search can have a stub
    // or a long grid step that crosses a block between grid nodes.
    if (chains.some(({ points }) => points.slice(1).some((b, i) => hitsBlock(points[i], b, blocks)))) {
      chains.length = junctions.length = gates.length = 0;
    }
    const ends = new Map();
    net.targets.forEach((t, n) => {
      const end = `dst${n}`;
      let c = chains.findIndex((ch) => ch.end === end);
      if (c < 0) {
        const points = routeAgainstBlocks(net.src, t.b, blocks, P);
        if (!points) return;
        c = chains.length;
        chains.push({ points, start: 'src', end });
      }
      ends.set(t.wire, c);
    });
    result.set(net.key, { chains, junctions, gates, ends, failed: net.targets.filter((t) => !ends.has(t.wire)).map((t) => t.wire) });
  }
  return result;
}

function hitsBlock(a, b, blocks) {
  const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x);
  const y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
  return blocks.some(({ r }) => x0 < r.x + r.w && x1 > r.x && y0 < r.y + r.h && y1 > r.y);
}

// The exact terminal and rectangle-edge coordinates form a visibility grid:
// even a gap narrower than a lane has a path, possibly along its boundary.
// The two port directions are preferences, so a blocked exit can turn early.
function routeAgainstBlocks(a, b, blocks, pitch) {
  if (hitsBlock(a, a, blocks) || hitsBlock(b, b, blocks)) return null;
  const axis = (values) => [...new Set(values)].sort((x, y) => x - y);
  const socketX = b.x + (b.edge === 'left' ? -pitch : b.edge === 'right' ? pitch : 0);
  const socketY = b.y - (b.edge ? 0 : pitch);
  const xs = axis([a.x, b.x, socketX, ...blocks.flatMap(({ r }) => [r.x, r.x + r.w])]);
  const ys = axis([a.y, a.y + pitch, b.y, socketY, ...blocks.flatMap(({ r }) => [r.y, r.y + r.h])]);
  const nx = xs.length;
  const start = ys.indexOf(a.y) * nx + xs.indexOf(a.x);
  const end = ys.indexOf(b.y) * nx + xs.indexOf(b.x);
  const point = (k) => ({ x: xs[k % nx], y: ys[Math.floor(k / nx)] });
  const distance = (p, q) => Math.abs(p.x - q.x) + Math.abs(p.y - q.y);
  const cost = new Float64Array(2 * nx * ys.length).fill(Infinity);
  const prev = new Int32Array(cost.length).fill(-1);
  const queue = new Heap();
  cost[2 * start + V] = 0;
  queue.push(2 * start + V, distance(a, b));
  while (queue.size) {
    const state = queue.pop(), k = state >> 1;
    if (k === end) {
      const points = [];
      for (let s = state; s !== -1; s = prev[s]) points.push(point(s >> 1));
      return simplify(points.reverse());
    }
    const i = k % nx, j = Math.floor(k / nx), p = point(k);
    for (const [di, dj, d] of steps) {
      const x = i + di, y = j + dj;
      if (x < 0 || x >= nx || y < 0 || y >= ys.length) continue;
      const m = y * nx + x, q = point(m);
      if (hitsBlock(p, q, blocks)) continue;
      const wrongExit = k === start && dj !== 1;
      const wrongEntry = m === end && (b.edge ? di !== (b.edge === 'left' ? 1 : -1) : dj !== 1);
      const next = 2 * m + d;
      const g = cost[state] + distance(p, q) + pitch * ((d !== (state & 1)) + 2 * (wrongExit + wrongEntry));
      if (g >= cost[next]) continue;
      cost[next] = g;
      prev[next] = state;
      queue.push(next, g + distance(q, b));
    }
  }
  return null;
}

function span(net) {
  const ps = [net.src, ...net.targets.map((t) => t.b)];
  return Math.max(...ps.map((p) => p.x)) - Math.min(...ps.map((p) => p.x)) + Math.max(...ps.map((p) => p.y)) - Math.min(...ps.map((p) => p.y));
}

function visualDepth(nodes, id) {
  let d = 0;
  for (let n = nodes.get(id); n; d++) n = nodes.get(n.kind === 'arm' ? n.match : n.zone);
  return d;
}

// Drops repeated points and points in the middle of straight runs.
function simplify(points) {
  const pts = points.filter((p, i) => i === 0 || p.x !== points[i - 1].x || p.y !== points[i - 1].y);
  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = out.at(-1), b = pts[i], c = pts[i + 1];
    if ((a.x === b.x && b.x === c.x) || (a.y === b.y && b.y === c.y)) continue;
    out.push(b);
  }
  if (pts.length > 1) out.push(pts.at(-1));
  return out;
}

class Heap {
  constructor() { this.k = []; this.p = []; }
  get size() { return this.k.length; }
  push(k, p) {
    const K = this.k, Pr = this.p;
    let i = K.length;
    K.push(k); Pr.push(p);
    while (i > 0) {
      const q = (i - 1) >> 1;
      if (Pr[q] <= p) break;
      K[i] = K[q]; Pr[i] = Pr[q]; i = q;
    }
    K[i] = k; Pr[i] = p;
  }
  pop() {
    const K = this.k, Pr = this.p;
    const top = K[0];
    const k = K.pop(), p = Pr.pop();
    if (K.length) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= K.length) break;
        if (c + 1 < K.length && Pr[c + 1] < Pr[c]) c++;
        if (Pr[c] >= p) break;
        K[i] = K[c]; Pr[i] = Pr[c]; i = c;
      }
      K[i] = k; Pr[i] = p;
    }
    return top;
  }
}
