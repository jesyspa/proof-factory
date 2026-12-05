// Where a block being placed lands: the zone under the pointer, the layer
// there (or the layer of the socket it feeds), and its corner.
import type { Pt } from '../board.ts';
import { layerAt } from '../canvas/geometry.ts';
import { holderAt } from '../canvas/scene.ts';
import { layerOf, portLayer } from '../layers.ts';
import type { Game } from '../state.ts';
import type { View } from '../view.ts';

export const GHOST = { w: 100, h: 40 };

export function placementAt(game: Game, view: View, pointer: Pt) {
  const zone = holderAt(game.scene, pointer);
  const at = { x: pointer.x - GHOST.w / 2, y: pointer.y - GHOST.h / 2 };
  if (!zone) return { zone: undefined, at, layer: 0, relLayer: 0 };
  const relLayer = layerAt(game.scene.ctx, zone.id, { x: pointer.x - zone.x, y: pointer.y - zone.y });
  const layer = view.feeding ? portLayer(game.layers, view.feeding.node, view.feeding.port) : layerOf(game.layers, zone.id) + relLayer;
  return { zone: zone.id, at, layer, relLayer };
}
