// The camera: a continuous scale and an offset, and the detail bands the
// scale falls into. screen = (world - origin) * scale.
import type { Rect } from './board.ts';

export interface Camera { x: number; y: number; scale: number }

export const MIN_SCALE = 0.15;
export const MAX_SCALE = 16;
// Tier edges: far below FAR_END, closed from CLOSED_START to CLOSED_END, open
// above OPEN_START. The port plates can carry 14 px text from CLOSED_START.
export const FAR_END = 0.42, CLOSED_START = 0.56, CLOSED_END = 1.3, OPEN_START = 1.8;
export const PRESET = { far: 0.3, closed: 1, open: 2.2, inside: 4.4 } as const;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export const toScreen = (c: Camera, x: number, y: number) => ({ x: (x - c.x) * c.scale, y: (y - c.y) * c.scale });
export const toWorld = (c: Camera, x: number, y: number) => ({ x: x / c.scale + c.x, y: y / c.scale + c.y });

// Zooms by `factor` keeping the world point under screen point (px, py) fixed.
export function zoomAt(c: Camera, factor: number, px: number, py: number): Camera {
  const scale = clamp(c.scale * factor, MIN_SCALE, MAX_SCALE);
  const w = toWorld(c, px, py);
  return { scale, x: w.x - px / scale, y: w.y - py / scale };
}

export function setScaleAt(c: Camera, scale: number, px: number, py: number): Camera {
  return zoomAt(c, clamp(scale, MIN_SCALE, MAX_SCALE) / c.scale, px, py);
}

export const pan = (c: Camera, dx: number, dy: number): Camera => ({ ...c, x: c.x - dx / c.scale, y: c.y - dy / c.scale });

export type Tier = 'far' | 'closed' | 'open' | 'inside';
export type TierWeights = Record<Tier, number>;

function ramp(v: number, a: number, b: number) {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

// How much of each tier shows at a scale. The weights cross-fade between
// the tiers and always add up to one.
export function tierWeights(scale: number): TierWeights {
  const far = 1 - ramp(scale, FAR_END, CLOSED_START);
  const open = ramp(scale, CLOSED_END, OPEN_START);
  const inside = ramp(scale, 2.7, 4.4);
  return { far, closed: 1 - far - open, open: open - inside, inside };
}

export function tierOf(scale: number): Tier {
  const w = tierWeights(scale);
  return (Object.keys(w) as Tier[]).reduce((a, b) => w[a] >= w[b] ? a : b);
}

// Centre the scene at the largest scale that fits, up to `most`.
export function fit(w: number, h: number, vw: number, vh: number, most = 1): Camera {
  const scale = clamp(Math.min(vw / w, vh / h), MIN_SCALE, most);
  return { scale, x: -(vw / scale - w) / 2, y: -(vh / scale - h) / 2 };
}

// Framing never zooms out further than this, so that board labels stay readable.
export const LEAST_FRAMED = 0.8;

// A camera that brings `after` back into `view` (screen coordinates) when
// growing from `before` pushed an edge out of it; zooms out only if it must,
// and not below LEAST_FRAMED. What is then too large keeps its bottom, where
// the output is, and `focus`, the work just done, in view.
export function keepShown(c: Camera, before: Rect, after: Rect, view: Rect, focus?: Rect): Camera | undefined {
  const edges = (r: Rect) => {
    const a = toScreen(c, r.x, r.y), b = toScreen(c, r.x + r.w, r.y + r.h);
    return [view.x - a.x, view.y - a.y, b.x - view.x - view.w, b.y - view.y - view.h];
  };
  const was = edges(before);
  if (!edges(after).some((out, i) => out > 0.5 && was[i] <= 0.5)) return;
  const m = 8;
  const scale = Math.min(c.scale, Math.max(LEAST_FRAMED, fit(after.w + 2 * m, after.h + 2 * m, view.w, view.h, c.scale).scale));
  const origin = (start: number, length: number, visible: number, rest: number, from?: number, size = 0) => {
    if (length + 2 * m <= visible) return start - (visible - length) / 2;
    return from === undefined ? rest : Math.max(from + size + m - visible, Math.min(from - m, rest));
  };
  const w = view.w / scale, h = view.h / scale;
  return {
    scale,
    x: origin(after.x, after.w, w, after.x + (after.w - w) / 2, focus?.x, focus?.w) - view.x / scale,
    y: origin(after.y, after.h, h, after.y + after.h + m - h, focus?.y, focus?.h) - view.y / scale,
  };
}

// Zooms to a preset scale around the viewport centre.
export const preset = (c: Camera, scale: number, vw: number, vh: number) => setScaleAt(c, scale, vw / 2, vh / 2);
