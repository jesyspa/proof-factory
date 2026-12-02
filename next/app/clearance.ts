// Free space for a block, or for a column of docked blocks moving together.
import { physicalPorts } from './layout.ts';
import type { NodeView, Pt, Rect, Scene } from './layout.ts';

function ports(v: NodeView): Rect[] {
  return physicalPorts(v).flatMap(p => p.face ? [p.top, p.face] : [p.top]);
}

export function dropClearance(scene: Scene, chain: string[], zone: string, field?: Rect) {
  const parent = scene.byId.get(zone)!;
  const floor = field ?? parent.interior;
  const wallPorts = ports(parent);
  const parts = chain.map(id => {
    const v = scene.byId.get(id)!;
    const obstacles = [...wallPorts];
    for (const other of scene.nodes) {
      if (chain.includes(other.id) || other.deck !== v.deck || !('zone' in other.node) || other.node.zone !== zone) continue;
      obstacles.push(other, ...ports(other));
    }
    return { footprint: [v, ...ports(v)], obstacles };
  });
  return (delta: Pt) => parts.every(({ footprint, obstacles }) => footprint.every(r => {
    const x = r.x + delta.x, y = r.y + delta.y;
    if (floor && (x < floor.x || y < floor.y || x + r.w > floor.x + floor.w || y + r.h > floor.y + floor.h)) return false;
    return obstacles.every(b => x + r.w <= b.x || b.x + b.w <= x || y + r.h <= b.y || b.y + b.h <= y);
  }));
}
