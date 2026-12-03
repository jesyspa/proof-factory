// Draw each solid and each hit target once; fade only the detail it gains.
import { tierWeights, tierOf } from '../camera.ts';
import type { Camera, Tier } from '../camera.ts';
import { G } from '../layout.ts';
import type { NodeView, Pt, Scene, WireView } from '../layout.ts';
import { portKey } from '../../graph.ts';
import { defs } from './kit.ts';
import type { Carry } from './kit.ts';
import { drawBlock, drawZone, drawZonePlugs, shadow } from './machines.ts';
import type { RenderOpts, Wiring } from './machines.ts';
import { drawWire, isSeam, wireShadow } from './wires.ts';
import type { Run } from './wires.ts';
import { rise } from '../project.ts';

function wiring(scene: Scene): Wiring {
  const into = new Map<string, Carry>(), from = new Map<string, Carry>(), intoType = new Map<string, string>();
  for (const w of scene.wires) {
    into.set(`${w.wire.to.node}|${portKey(w.wire.to.port)}`, w.carries);
    if (w.type) intoType.set(`${w.wire.to.node}|${portKey(w.wire.to.port)}`, w.type);
    from.set(`${w.wire.from.node}|${w.wire.from.port.kind === 'port' ? `port:${w.wire.from.port.port}` : 'out'}`, w.carries);
  }
  return { scene, into, from, intoType };
}

const holder = (v: NodeView): string | undefined => v.node.kind === 'machine' ? undefined : v.node.kind === 'arm' ? v.node.match : v.node.zone;
// The room a wire runs in: the one it ends in.
const roomOf = (scene: Scene, w: WireView): string | undefined => {
  const v = scene.byId.get(w.wire.to.node)!;
  return v.isZone && v.kind !== 'match' && w.wire.to.port.kind !== 'gap' ? v.id : holder(v);
};

// How many decks above `room`'s floor a place drawn at (x, y) is, on `deck`.
function liftAt(room: NodeView, deck: number, x: number, y: number): number {
  let floor = room.deck;
  // A step's front edge, seen from `deck`, is lower in the picture the lower the deck.
  for (const t of room.terraces) if (t.deck > floor && x < t.x + t.w && y < t.y + t.h + rise(t.deck - deck)) floor = t.deck;
  return Math.max(0, deck - floor);
}

const bottom = (v: NodeView) => v.y + v.h - G.BW;

// The parts of a wire above the floor. A post does not stand on a block.
const SPAN = 120;
function runs(scene: Scene, w: WireView): Run[] {
  const room = scene.byId.get(roomOf(scene, w) ?? '');
  if (!room || room.kind === 'match' || w.docked) return [];
  const out: Run[] = [];
  const solid = (p: Pt) => scene.nodes.some((v) => holder(v) === room.id && p.x > v.x - 4 && p.x < v.x + v.w + 4 && p.y > v.y && p.y < v.y + v.h + 4);
  let since = SPAN / 2;
  for (let i = 0; i + 1 < w.path.length; i++) {
    const p = w.path[i], q = { ...w.path[i + 1] };
    if (i + 2 === w.path.length) q.y -= rise(w.drop);
    const ts = room.terraces;
    const cuts = p.x === q.x ? ts.map((t) => t.y + t.h + rise(t.deck - w.deck)) : ts.map((t) => t.x + t.w);
    const along = p.x === q.x ? 'y' as const : 'x' as const;
    const lo = Math.min(p[along], q[along]), hi = Math.max(p[along], q[along]);
    let stops = [lo, ...cuts.filter((c) => c > lo && c < hi).sort((a, b) => a - b), hi];
    if (p[along] > q[along]) stops = stops.reverse();
    for (let k = 0; k + 1 < stops.length; k++) {
      const a = { ...p, [along]: stops[k] }, b = { ...p, [along]: stops[k + 1] };
      const lift = liftAt(room, w.deck, (a.x + b.x) / 2, (a.y + b.y) / 2), len = Math.abs(stops[k + 1] - stops[k]);
      if (!lift || len < 1) { since = SPAN / 2; continue; }
      const posts: Pt[] = [];
      for (let at = SPAN - since; at < len; at += SPAN) {
        const m = { ...a, [along]: a[along] + Math.sign(b[along] - a[along]) * at };
        const foot = { x: m.x, y: m.y + rise(lift) };
        if (foot.y < bottom(room) - 4 && !solid(foot)) posts.push(m);
      }
      since = (since + len) % SPAN;
      out.push({ a, b, lift, posts });
    }
  }
  return out;
}

// A room: its floor, then what is in it, lower decks first, so a raised run
// passes over a lower one and a wire passes under a raised block.
function room(scene: Scene, v: NodeView, o: RenderOpts, tier: Tier, W: Wiring, inside: Map<string | undefined, { nodes: NodeView[]; wires: WireView[] }>): string {
  const sel = o.selected;
  const { nodes = [], wires = [] } = inside.get(v.id) ?? {};
  const above = new Map(wires.map((w) => [w, runs(scene, w)]));
  const wire = (w: WireView) => drawWire(w, o.P, { interactive: o.interactive, selected: sel?.kind === 'wire' && sel.id === w.wire.id, detail: o.signature, runs: above.get(w)! });
  let out = drawZone(v, o, W);
  if (v.kind !== 'match') out += nodes.map((k) => shadow(k, o.P)).join('') + wires.map((w) => wireShadow(above.get(w)!, w.carries, bottom(v), o.P)).join('');
  for (const deck of [...new Set([...nodes.map((k) => k.deck), ...wires.map((w) => w.deck)])].sort((a, b) => a - b)) {
    out += wires.filter((w) => w.deck === deck && !isSeam(w)).map(wire).join('');
    out += nodes.filter((k) => k.deck === deck).sort((a, b) => a.y - b.y).map((k) => k.isZone ? room(scene, k, o, tier, W, inside) : drawBlock(k, o, tier, W)).join('');
  }
  // A docked joint's tunnel covers the faces it joins.
  out += wires.filter(isSeam).map(wire).join('');
  return out + drawZonePlugs(v, o, tier, W);
}

function layer(scene: Scene, o: RenderOpts, tier: Tier, W: Wiring): string {
  const inside = new Map<string | undefined, { nodes: NodeView[]; wires: WireView[] }>();
  const at = (id: string | undefined) => { if (!inside.has(id)) inside.set(id, { nodes: [], wires: [] }); return inside.get(id)!; };
  for (const v of scene.nodes) at(holder(v)).nodes.push(v);
  for (const w of scene.wires) at(roomOf(scene, w)).wires.push(w);
  return at(undefined).nodes.map((v) => room(scene, v, o, tier, W, inside)).join('');
}

export function renderScene(scene: Scene, cam: Camera, base: Omit<RenderOpts, 'interactive' | 'scale' | 'signature' | 'automation' | 'inside'>): string {
  const w = tierWeights(cam.scale);
  const W = wiring(scene);
  const o = { ...base, scale: cam.scale, interactive: true, signature: 1 - w.far, automation: w.open + w.inside, inside: w.inside };
  const tier = o.automation ? 'open' : o.signature ? 'closed' : 'far';
  const body = `<g data-tier="${tierOf(cam.scale)}">${layer(scene, o, tier, W)}</g>`;
  return `${defs(base.P)}<g id="world" transform="scale(${cam.scale}) translate(${-cam.x} ${-cam.y})">${body}</g>`;
}
