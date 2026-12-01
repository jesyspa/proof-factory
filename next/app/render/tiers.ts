// The whole scene as SVG, in the tier the camera's scale falls into. Between
// tiers the two neighbours cross-fade.
import { tierWeights } from '../camera.ts';
import type { Camera, Tier } from '../camera.ts';
import type { Scene } from '../layout.ts';
import { defs } from './kit.ts';
import { deckState, drawBlock, drawZone, drawZonePlugs } from './machines.ts';
import type { RenderOpts } from './machines.ts';
import { drawWire } from './wires.ts';

function layer(scene: Scene, o: RenderOpts, tier: Tier): string {
  const sel = o.selected;
  let out = scene.nodes.filter((v) => v.isZone).map((v) => drawZone(v, o, tier)).join('');
  out += scene.wires.map((w) => {
    const state = deckState(w.deck, o.focus);
    if (state === 'hidden') return '';
    return drawWire(w, o.P, {
      scale: o.scale, opacity: state === 'ghost' ? 0.35 : 1, grey: state === 'grey', interactive: o.interactive && state !== 'ghost',
      selected: sel?.kind === 'wire' && sel.id === w.wire.id, detail: tier !== 'far',
      floorShadow: w.deck > (o.focus ?? 0) && state !== 'ghost',
    });
  }).join('');
  // Lower decks first, so a block on a higher deck stands over what it feeds.
  out += scene.nodes.filter((v) => !v.isZone).sort((a, b) => a.deck - b.deck).map((v) => drawBlock(v, o, tier)).join('');
  out += scene.nodes.filter((v) => v.isZone).map((v) => drawZonePlugs(v, o, tier)).join('');
  return out;
}

export function renderScene(scene: Scene, cam: Camera, base: Omit<RenderOpts, 'interactive' | 'scale'>): string {
  const w = tierWeights(cam.scale);
  const tiers = (['far', 'closed', 'open'] as Tier[]).filter((t) => w[t] > 0.001);
  const lead = tiers.reduce((a, b) => (w[b] > w[a] ? b : a), tiers[0]);
  const body = tiers.map((t) => {
    const o: RenderOpts = { ...base, scale: cam.scale, interactive: t === lead };
    const inner = layer(scene, o, t);
    return tiers.length === 1 ? `<g data-tier="${t}">${inner}</g>` : `<g data-tier="${t}" opacity="${w[t].toFixed(3)}"${t === lead ? '' : ' pointer-events="none"'}>${inner}</g>`;
  }).join('');
  return `${defs(base.P)}<g id="world" transform="scale(${cam.scale}) translate(${-cam.x} ${-cam.y})">${body}</g>`;
}
