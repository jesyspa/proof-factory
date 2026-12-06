import type { Presentation, Pt, Rect } from '../board.ts';
import type { Camera } from '../camera.ts';
import { layerAt } from '../canvas/geometry.ts';
import { holderAt, local } from '../canvas/scene.ts';
import { layerOf, portLayer } from '../layers.ts';
import { shows } from '../canvas/visible.ts';
import type { Range } from '../canvas/visible.ts';
import type { Game, Placement } from '../state.ts';
import type { View } from '../view.ts';

const targetLayer = (game: Game, view: View, layer: number) => view.feeding
  ? portLayer(game.layers, view.feeding.node, view.feeding.port) : layer;

export function placementAt(game: Game, view: View, pointer: Pt) {
  const zone = holderAt(game.scene, pointer);
  if (!zone) return { zone: undefined, layer: 0 };
  const relLayer = layerAt(game.scene.ctx, zone.id, local(zone, pointer));
  return { zone: zone.id, layer: targetLayer(game, view, layerOf(game.layers, zone.id) + relLayer) };
}

export function sizesOnPlacement(tool: Placement) {
  return tool.kind === 'lambda' || tool.kind === 'pi' || tool.kind === 'match' || tool.kind === 'map' || tool.kind === 'bind';
}

export type ZoneDraft = {
  tool: Placement;
  presentation: Presentation;
  range: Range;
  camera: Camera;
  press: Pt;
  to?: Pt;
};

export function currentDraft(game: Game, view: View) {
  const d = view.zoneDraft;
  if (d && d.tool === view.placing && d.presentation === game.presentation && d.range === game.range && d.camera === view.camera) return d;
}

export function placementAim(game: Game, view: View, pointer: Pt) {
  const d = currentDraft(game, view);
  const press = d?.press ?? pointer;
  const target = placementAt(game, view, press);
  const at = d?.to ? { x: Math.min(press.x, d.to.x), y: Math.min(press.y, d.to.y) } : press;
  const size = d?.to && { w: Math.abs(press.x - d.to.x), h: Math.abs(press.y - d.to.y) };
  return { zone: target.zone, at, options: { layer: target.layer, feeds: view.feeding ?? undefined, centred: !size, size } };
}

// Paint in hit-test order: deeper holders win, and within each holder the
// floor wins over islands, then higher islands win over lower ones.
export function placementAreas(game: Game, view: View): { box: Rect; fits: boolean }[] {
  const { placing, feeding } = view, { scene } = game;
  if (!placing) return [];
  const zones = (scene.full ?? scene).nodes.filter(v => v.shape === 'zone').sort((a, b) => a.depth - b.depth);
  return zones.flatMap(v => {
    const area = (box: Rect, relative: number) => {
      const layer = v.layer + relative;
      const fits = scene.byId.has(v.id) && shows(scene.range, layer) &&
        game.placementFits(placing, v.id, { layer: targetLayer(game, view, layer), feeds: feeding ?? undefined });
      return { box, fits };
    };
    const areas = [area(v, v.banded ? 1 : 0)];
    if (v.banded) {
      v.islands.forEach((box, i) => areas.push(area(box, i + 2)));
      if (v.floor) areas.push(area(v.floor, 0));
    }
    return areas;
  });
}
