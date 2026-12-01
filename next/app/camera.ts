// The camera: a continuous scale and an offset, and the three tiers the
// scale falls into. screen = (world - origin) * scale.
export interface Camera { x: number; y: number; scale: number }

export const MIN_SCALE = 0.15;
export const MAX_SCALE = 4;
// Tier edges: far below FAR_END, closed from CLOSED_START to CLOSED_END, open
// above OPEN_START. CLOSED_START is where type tags (layout.ts, TYPE_FS) read at 14 px.
export const FAR_END = 0.42, CLOSED_START = 0.6, CLOSED_END = 1.3, OPEN_START = 1.8;
export const PRESET = { far: 0.3, closed: 1, open: 2.2 } as const;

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

export type Tier = 'far' | 'closed' | 'open';
export interface TierWeights { far: number; closed: number; open: number }

const ramp = (v: number, a: number, b: number) => clamp((v - a) / (b - a), 0, 1);

// How much of each tier shows at a scale. The weights cross-fade between
// the tiers and always add up to one.
export function tierWeights(scale: number): TierWeights {
  const far = 1 - ramp(scale, FAR_END, CLOSED_START);
  const open = ramp(scale, CLOSED_END, OPEN_START);
  return { far, open, closed: 1 - far - open };
}

export function tierOf(scale: number): Tier {
  const w = tierWeights(scale);
  return w.far >= w.closed && w.far >= w.open ? 'far' : w.open > w.closed ? 'open' : 'closed';
}

// A camera showing a w x h scene in a vw x vh viewport, centred. It stops
// short of a cross-fade, where two tiers' labels would show over each other.
export function fit(w: number, h: number, vw: number, vh: number): Camera {
  let scale = clamp(Math.min(vw / w, vh / h), MIN_SCALE, 1);
  if (scale > FAR_END && scale < CLOSED_START) scale = FAR_END;
  return { scale, x: -(vw / scale - w) / 2, y: -(vh / scale - h) / 2 };
}

// Zooms to a preset scale around the viewport centre.
export const preset = (c: Camera, scale: number, vw: number, vh: number) => setScaleAt(c, scale, vw / 2, vh / 2);
