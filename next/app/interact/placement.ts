// Where a block being placed lands: the zone under the pointer, the layer
// there (or the layer of the socket it feeds), and its corner.
import type { Pt } from '../board.ts';
import { layerAt } from '../canvas/geometry.ts';
import { holderAt } from '../canvas/scene.ts';
import { deckOf, portDeck } from '../decks.ts';
import type { Game } from '../state.ts';
import type { View } from '../view.ts';

export const GHOST = { w: 100, h: 40 };

export function placementAt(game: Game, view: View, pointer: Pt) {
  const zone = holderAt(game.scene, pointer);
  const at = { x: pointer.x - GHOST.w / 2, y: pointer.y - GHOST.h / 2 };
  if (!zone) return { zone: undefined, at, deck: 0, layer: 0 };
  const layer = layerAt(game.scene.ctx, zone.id, { x: pointer.x - zone.x, y: pointer.y - zone.y });
  const deck = view.feeding ? portDeck(game.decks, view.feeding.node, view.feeding.port) : deckOf(game.decks, zone.id) + layer;
  return { zone: zone.id, at, deck, layer };
}
