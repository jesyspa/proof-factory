// Which zone a point on the board falls in.
import { MAX_DECK } from '../decks.ts';
import type { Pt, Scene } from '../layout.ts';
import type { View } from '../view.ts';

// The innermost zone whose interior holds the world point. A Match holds
// only arms, so a point in it falls to the zone around it.
export function zoneAt(scene: Scene, x: number, y: number, exclude: string[] = []): string | undefined {
  let best: { id: string; depth: number } | undefined;
  const hidden = new Set(exclude);
  for (const v of scene.nodes) {
    const n = v.node;
    if (n.kind !== 'machine' && hidden.has(n.kind === 'arm' ? n.match : n.zone)) hidden.add(v.id);
    if (hidden.has(v.id) || !v.isZone || v.kind === 'match' || !v.interior) continue;
    const r = v.interior;
    const inside = x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
    if (inside && (!best || v.depth > best.depth)) best = { id: v.id, depth: v.depth };
  }
  return best?.id;
}

// The deck of the floor drawn at a point of a zone: a step's, or the zone's own.
export function floorAt(scene: Scene, zone: string, { x, y }: Pt): number {
  const v = scene.byId.get(zone);
  return Math.max(v?.deck ?? 0, ...(v?.terraces ?? []).filter((t) => x >= t.x && x < t.x + t.w && y >= t.y && y < t.y + t.h).map((t) => t.deck));
}

// The deck of the block being placed: what it feeds is on it, else it is
// raised above the floor it is over.
export const carriedDeck = (view: Pick<View, 'carry'>, floor: number) => Math.min(MAX_DECK, floor + Math.max(0, view.carry.raise));
