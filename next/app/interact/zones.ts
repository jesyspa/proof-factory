// Which zone a point on the board falls in.
import type { Scene } from '../layout.ts';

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
