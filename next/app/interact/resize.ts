// Resize handles on the selected node: its right edge, its bottom edge and
// its bottom right corner. Dragging one sets the node's stored size.
import { GRID } from '../board.ts';
import type { NodeView } from '../layout.ts';
import type { Palette } from '../render/theme.ts';

export type Edge = 'e' | 's' | 'se';

export const snapSize = (v: number) => Math.round(v / GRID) * GRID;

// The size a drag to `edge` gives, from the node's size at the start of it.
export function resized(v: NodeView, edge: Edge, dx: number, dy: number): { w: number; h: number } {
  const w = edge === 's' ? v.w : Math.max(v.min.w, snapSize(v.w + dx));
  const h = edge === 'e' ? v.h : Math.max(v.min.h, snapSize(v.h + dy));
  return { w, h };
}

export function handles(v: NodeView, scale: number, P: Palette): string {
  const r = 7 / scale;
  const at: [Edge, number, number][] = [['e', v.x + v.w, v.y + v.h / 2], ['s', v.x + v.w / 2, v.y + v.h], ['se', v.x + v.w, v.y + v.h]];
  return at.map(([edge, x, y]) => `<rect data-resize="${v.id}|${edge}" x="${x - r}" y="${y - r}" width="${2 * r}" height="${2 * r}" fill="${P.select}" fill-opacity=".85" stroke="#fff" stroke-width="${1.5 / scale}" style="cursor:${edge === 'e' ? 'ew' : edge === 's' ? 'ns' : 'nwse'}-resize"/>`).join('');
}
