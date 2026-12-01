// Which zone a point on the board falls in.
import { G } from '../layout.ts';
import type { Scene } from '../layout.ts';

// The innermost zone whose interior holds the world point. A Match holds
// only arms, so a point in it falls to the zone around it.
export function zoneAt(scene: Scene, x: number, y: number): string | undefined {
  let best: { id: string; depth: number } | undefined;
  for (const v of scene.nodes) {
    if (!v.isZone || v.kind === 'match' || !v.interior) continue;
    const inside = x >= v.x + G.LW && x <= v.x + v.w && y >= v.y + G.HH && y <= v.y + v.h;
    if (inside && (!best || v.depth > best.depth)) best = { id: v.id, depth: v.depth };
  }
  return best?.id;
}
