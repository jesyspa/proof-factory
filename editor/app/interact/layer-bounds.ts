// The layer rail's rules, free of the DOM: where a handle may go.
import type { Range } from '../canvas/visible.ts';

// A handle stays between 0 and the other handle, or the top layer; dragging,
// the keys and clicks all go through this, so none can cross the other handle.
export function clampBound(range: Range, top: number, bound: keyof Range, layer: number): number {
  const lo = bound === 'lower' ? 0 : Math.min(range.lower, top);
  const hi = bound === 'upper' ? top : Math.min(range.upper, top);
  return Math.max(lo, Math.min(hi, layer));
}

// The layer a key takes a handle to, before clamping.
export function keyTarget(range: Range, top: number, bound: keyof Range, key: string): number | undefined {
  const at = Math.min(range[bound], top);
  switch (key) {
    case 'ArrowUp': case 'ArrowRight': case 'PageUp': return at + 1;
    case 'ArrowDown': case 'ArrowLeft': case 'PageDown': return at - 1;
    case 'Home': return clampBound(range, top, bound, 0);
    case 'End': return clampBound(range, top, bound, top);
  }
}
