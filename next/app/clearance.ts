import type { Pt, Rect } from './layout.ts';

// Find a translation for a whole group, without moving any of the obstacles.
// A room can grow east or south. Try both so a blocked drop need not create
// a long strip of empty floor. The rectangles include fittings, not wires.
export function clearOffset(parts: Rect[], obstacles: Rect[], left: number, top: number, exact: boolean): Pt | undefined {
  const start = {
    x: Math.max(0, ...parts.map(p => left - p.x)),
    y: Math.max(0, ...parts.map(p => top - p.y)),
  };
  const overlap = (p: Rect, q: Rect, { x, y }: Pt) =>
    Math.min(p.x + x + p.w, q.x + q.w) - Math.max(p.x + x, q.x) > 1e-6 &&
    Math.min(p.y + y + p.h, q.y + q.h) - Math.max(p.y + y, q.y) > 1e-6;
  const hits = (at: Pt) => parts.flatMap(p => obstacles.filter(q => overlap(p, q, at)).map(q => [p, q] as const));
  if (exact) return start.x > 1e-6 || start.y > 1e-6 || hits({ x: 0, y: 0 }).length ? undefined : { x: 0, y: 0 };
  const clear = (axis: 'x' | 'y', size: 'w' | 'h') => {
    const at = { ...start };
    for (let blocked = hits(at); blocked.length; blocked = hits(at)) {
      at[axis] = Math.max(...blocked.map(([p, q]) => q[axis] + q[size] - p[axis] + 8));
    }
    return at;
  };
  const east = clear('x', 'w'), south = clear('y', 'h');
  return east.x + east.y < south.x + south.y ? east : south;
}
