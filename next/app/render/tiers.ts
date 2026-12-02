// Draw each solid and each hit target once; fade only the detail it gains.
import { tierWeights, tierOf } from '../camera.ts';
import { deckVisible } from '../decks.ts';
import type { Camera, Tier } from '../camera.ts';
import type { NodeView, Scene, WireView } from '../layout.ts';
import { portKey } from '../../graph.ts';
import { defs, plate, rect } from './kit.ts';
import { zoneWalls } from './walls.ts';
import { G } from '../layout.ts';
import type { Carry } from './kit.ts';
import { deckGrey, drawBlock, drawZone, drawZonePlugs } from './machines.ts';
import type { RenderOpts, Wiring } from './machines.ts';
import { drawBridge, drawCouplings, drawLink, drawWire, isSeam, wireBridges } from './wires.ts';

function wiring(scene: Scene): Wiring {
  const into = new Map<string, Carry>(), from = new Map<string, Carry>(), intoType = new Map<string, string>();
  for (const w of scene.wires) {
    into.set(`${w.wire.to.node}|${portKey(w.wire.to.port)}`, w.carries);
    if (w.type) intoType.set(`${w.wire.to.node}|${portKey(w.wire.to.port)}`, w.type);
    from.set(`${w.wire.from.node}|${w.wire.from.port.kind === 'port' ? `port:${w.wire.from.port.port}` : 'out'}`, w.carries);
  }
  const parentOf = (n: NodeView['node']) => n.kind === 'arm' ? n.match : n.kind === 'machine' ? undefined : n.zone;
  const children = new Map<string, NodeView[]>();
  for (const v of scene.nodes) {
    const parent = parentOf(v.node);
    if (parent === undefined) continue;
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent)!.push(v);
  }
  const floorDeck = (id: string) => {
    const v = scene.byId.get(id), parent = v && parentOf(v.node);
    return parent === undefined ? 0 : scene.byId.get(parent)?.deck ?? 0;
  };
  return {
    scene, into, from, intoType, children,
    // A wire runs on the floor of the zone it leaves from, or of the zone whose port it leaves.
    wireLift: (w) => Math.max(0, w.deck - (w.wire.from.port.kind === 'port' ? (scene.byId.get(w.wire.from.node)?.deck ?? 0) : floorDeck(w.wire.from.node))),
  };
}

function layer(scene: Scene, o: RenderOpts, tier: Tier, W: Wiring): string {
  const sel = o.selected;
  const nodes = scene.nodes.filter((v) => deckVisible(v.deck, o.focus));
  const zones = nodes.filter((v) => v.isZone);
  const wires = scene.wires.filter(w => !w.blocked && (w.link ? o.focus === null : deckVisible(w.deck, o.focus)));
  const sources = new Map<string, WireView>();
  for (const w of wires) if (w.link && (!sources.has(w.link.label) || sel?.kind === 'wire' && sel.id === w.wire.id)) sources.set(w.link.label, w);
  let out = '';
  if (o.focus === null) for (const f of scene.fields) {
    out += zoneWalls(f, 1, o.P, G.HH, G.BW, G.SW, `data-type-field="${f.owner}"`, false, false);
    const owner = scene.byId.get(f.owner)!;
    if (f.inputsY !== undefined) out += rect(f.x + G.SW, f.inputsY - 18, f.w - 2 * G.SW, 18, o.P.wall[0], ' pointer-events="none"');
    out += plate(owner.title ? `Types · ${owner.title}` : 'Types', { x: f.x + f.w - 184, y: f.y + 3, w: 168, h: 31 }, o.P, o.scale, { maxSize: 20 });
  }
  out += zones.map((v) => drawZone(v, o, W)).join('');
  const styleOf = (w: WireView) => {
    const grey = deckGrey(w.deck, o.focus);
    return {
      scale: o.scale, opacity: 1, grey, interactive: o.interactive,
      selected: sel?.kind === 'wire' && sel.id === w.wire.id, detail: o.signature,
      lift: w.lift ?? (grey || scene.mode === 'side' ? 0 : W.wireLift(w)),
    };
  };
  const wire = (w: WireView) => w.link ? drawLink(w, o.P, styleOf(w), o.focus, sources.get(w.link.label) === w) : drawWire(w, o.P, styleOf(w));
  // Draw each deck's bridges over both runs before painting the deck above.
  const runs = wires.filter(w => !isSeam(w));
  const bridges = wireBridges(runs, w => scene.byId.get(w.wire.from.node)?.depth ?? 0);
  for (const deck of [...new Set(runs.map(w => w.deck))].sort((a, b) => a - b)) {
    out += runs.filter(w => w.deck === deck).map(wire).join('');
    out += bridges.filter(b => b.wire.deck === deck).map(b => drawBridge(b, o.P, styleOf(b.wire))).join('');
  }
  // Lower decks first, so a block on a higher deck stands over what it feeds.
  out += nodes.filter((v) => !v.isZone).sort((a, b) => a.deck - b.deck).map((v) => drawBlock(v, o, tier, W)).join('');
  // A docked joint's tunnel covers the faces it joins.
  out += wires.filter(isSeam).map(wire).join('');
  out += zones.map((v) => drawZonePlugs(v, o, tier, W)).join('');
  out += scene.wires.filter(w => w.blocked).map(w => drawCouplings(w, o.P, styleOf(w), o.focus)).join('');
  return out;
}

export function renderScene(scene: Scene, cam: Camera, base: Omit<RenderOpts, 'interactive' | 'scale' | 'signature' | 'automation' | 'inside'>): string {
  const w = tierWeights(cam.scale);
  const W = wiring(scene);
  const o = { ...base, scale: cam.scale, interactive: true, signature: 1 - w.far, automation: w.open + w.inside, inside: w.inside };
  const tier = o.automation ? 'open' : o.signature ? 'closed' : 'far';
  const body = `<g data-tier="${tierOf(cam.scale)}">${layer(scene, o, tier, W)}</g>`;
  return `${defs(base.P)}<g id="world" transform="scale(${cam.scale}) translate(${-cam.x} ${-cam.y})">${body}</g>`;
}
