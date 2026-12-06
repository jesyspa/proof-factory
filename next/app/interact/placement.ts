// The zone under the pointer and the layer requested for placement.
import type { Pt } from '../board.ts';
import { layerAt } from '../canvas/geometry.ts';
import { holderAt, local } from '../canvas/scene.ts';
import { layerOf, portLayer } from '../layers.ts';
import type { Game } from '../state.ts';
import type { View } from '../view.ts';

export function placementAt(game: Game, view: View, pointer: Pt) {
  const zone = holderAt(game.scene, pointer);
  if (!zone) return { zone: undefined, layer: 0 };
  const relLayer = layerAt(game.scene.ctx, zone.id, local(zone, pointer));
  const layer = view.feeding ? portLayer(game.layers, view.feeding.node, view.feeding.port) : layerOf(game.layers, zone.id) + relLayer;
  return { zone: zone.id, layer };
}
