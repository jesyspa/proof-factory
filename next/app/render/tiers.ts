// The whole scene as SVG, in the tier the camera's scale falls into. Between
// tiers the two neighbours cross-fade.
import { tierWeights } from '../camera.ts';
import type { Camera, Tier } from '../camera.ts';
import type { Scene, WireView } from '../layout.ts';
import { portKey } from '../../graph.ts';
import { defs } from './kit.ts';
import type { Carry } from './kit.ts';
import { deckState, drawBlock, drawZone, drawZonePlugs } from './machines.ts';
import type { RenderOpts, Wiring } from './machines.ts';
import { drawWire } from './wires.ts';

function wiring(scene: Scene): Wiring {
  const into = new Map<string, Carry>(), from = new Map<string, Carry>(), intoType = new Map<string, string>();
  for (const w of scene.wires) {
    into.set(`${w.wire.to.node}|${portKey(w.wire.to.port)}`, w.carries);
    if (w.type) intoType.set(`${w.wire.to.node}|${portKey(w.wire.to.port)}`, w.type);
    from.set(`${w.wire.from.node}|${w.wire.from.port.kind === 'port' ? `port:${w.wire.from.port.port}` : 'out'}`, w.carries);
  }
  // The deck of the floor a node stands on: its zone's, or its Match's for an arm.
  const floorDeck = (id: string) => {
    const nd = scene.byId.get(id)?.node;
    const up = nd && (nd.kind === 'arm' ? nd.match : nd.kind === 'machine' ? undefined : nd.zone);
    return up === undefined ? 0 : (scene.byId.get(up)?.deck ?? 0);
  };
  return {
    scene, into, from, intoType,
    lift: (id) => Math.max(0, (scene.byId.get(id)?.deck ?? 0) - floorDeck(id)),
    // A wire runs on the floor of the zone it leaves from, or of the zone whose port it leaves.
    wireLift: (w) => Math.max(0, w.deck - (w.wire.from.port.kind === 'port' ? (scene.byId.get(w.wire.from.node)?.deck ?? 0) : floorDeck(w.wire.from.node))),
  };
}

function layer(scene: Scene, o: RenderOpts, tier: Tier, W: Wiring): string {
  const sel = o.selected;
  let out = scene.nodes.filter((v) => v.isZone).map((v) => drawZone(v, o, tier, W)).join('');
  const wire = (w: WireView) => {
    const state = deckState(w.deck, o.focus);
    if (state === 'hidden') return '';
    return drawWire(w, o.P, {
      scale: o.scale, opacity: state === 'ghost' ? 0.35 : 1, grey: state === 'grey', interactive: o.interactive && state !== 'ghost',
      selected: sel?.kind === 'wire' && sel.id === w.wire.id, detail: tier !== 'far',
      lift: state === 'normal' ? W.wireLift(w) : 0,
    });
  };
  // Wires on lower decks first, so a raised run passes over them.
  out += scene.wires.filter((w) => !w.wire.docked).sort((a, b) => a.deck - b.deck).map(wire).join('');
  // Lower decks first, so a block on a higher deck stands over what it feeds.
  out += scene.nodes.filter((v) => !v.isZone).sort((a, b) => a.deck - b.deck).map((v) => drawBlock(v, o, tier, W)).join('');
  // A docked joint's tunnel covers the faces it joins.
  out += scene.wires.filter((w) => w.wire.docked).map(wire).join('');
  out += scene.nodes.filter((v) => v.isZone).map((v) => drawZonePlugs(v, o, tier, W)).join('');
  return out;
}

export function renderScene(scene: Scene, cam: Camera, base: Omit<RenderOpts, 'interactive' | 'scale'>): string {
  const w = tierWeights(cam.scale);
  const W = wiring(scene);
  const tiers = (['far', 'closed', 'open'] as Tier[]).filter((t) => w[t] > 0.001);
  const lead = tiers.reduce((a, b) => (w[b] > w[a] ? b : a), tiers[0]);
  const body = tiers.map((t) => {
    const o: RenderOpts = { ...base, scale: cam.scale, interactive: t === lead };
    const inner = layer(scene, o, t, W);
    return tiers.length === 1 ? `<g data-tier="${t}">${inner}</g>` : `<g data-tier="${t}" opacity="${w[t].toFixed(3)}"${t === lead ? '' : ' pointer-events="none"'}>${inner}</g>`;
  }).join('');
  return `${defs(base.P)}<g id="world" transform="scale(${cam.scale}) translate(${-cam.x} ${-cam.y})">${body}</g>`;
}
