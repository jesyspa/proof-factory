// Cameras that frame the machine or a place in it.
import { CLOSED_END, fit } from '../camera.ts';
import type { Camera } from '../camera.ts';
import type { Pt, Rect } from '../board.ts';
import type { Scene } from './scene.ts';

export function wholeCamera(scene: Scene, w: number, h: number, rail = 0): Camera {
  const b = scene.bounds;
  const c = fit(b.w + 40, b.h + 40, available(w, rail), h);
  return { ...c, x: c.x + b.x - 20, y: c.y + b.y - 20 };
}

const available = (width: number, rail: number) => Math.max(1, width - (rail ? rail + 8 : 0));
// A job opens with tag text at its own size or larger, except in a small window,
// which shows the whole job down to this scale.
export const SMALL_LEAST = 0.75;
// Work that is only a little too large opens whole, down to this scale.
const NEARLY = 0.85;
// Frame the work, including any job tags that extend beyond the floor, and what
// shows above the floor while a socket there waits for a wire. A job that makes
// the player wire an input may need those sources before any socket waits, so
// `choosing` shows them too where they fit above the floor.
export function floorCamera(scene: Scene, w: number, h: number, rail = 0, least = 1, choosing = false): Camera {
  const root = scene.nodes?.[0];
  if (!root?.floor) return wholeCamera(scene, w, h, rail);
  const raised = scene.nodes.flatMap(v => v.plugs).filter(q => q.layer > 0 && q.missing && q.wireable);
  const b = { ...root.floor }, m = least < 1 ? 8 : 24;
  const tags = root.plugs.flatMap(q => q.pill && q.tag && q.layer === 0 ? [q.pill] : []);
  const above = raised.length || choosing ? [...root.plugs.flatMap(q => q.pill && q.tag && q.layer > 0 ? [q.pill] : []),
    ...scene.nodes.filter(v => v.holder !== undefined && v.layer > 0 && v.layer <= scene.range.upper)] : [];
  for (const part of [...tags, ...above]) {
    const right = Math.max(b.x + b.w, part.x + part.w);
    const bottom = Math.max(b.y + b.h, part.y + part.h);
    b.x = Math.min(b.x, part.x);
    b.y = Math.min(b.y, part.y);
    b.w = right - b.x;
    b.h = bottom - b.y;
  }
  // The machine's bottom edge can lie below its floor.
  b.h = Math.max(b.h, root.y + root.h - b.y);
  const width = available(w, rail);
  if (choosing && !raised.length && b.h * least > h) return floorCamera(scene, w, h, rail, least);
  const whole = fit(b.w + 16, b.h + 16, width, h, CLOSED_END).scale;
  const scale = whole < least && whole >= NEARLY ? whole : Math.max(least, fit(b.w + 2 * m, b.h + 2 * m, width, h, CLOSED_END).scale);
  // Work that fits is centered, giving up margin first; larger work starts at
  // its inputs, or lower if a waiting socket above the floor would be cut off.
  const lowest = Math.max(...raised.map(q => q.at.y + 3 * m - h / scale));
  const y = b.h > h / scale ? Math.max(b.y - m, lowest) : b.y + (b.h - h / scale) / 2;
  const widthAtScale = width / scale;
  const gap = scene.nodes.flatMap(v => v.plugs).find(q => q.missing && q.wireable && q.at.x >= b.x && q.at.x <= b.x + b.w && q.at.y >= b.y && q.at.y <= b.y + b.h);
  const centered = b.x + (b.w - widthAtScale) / 2;
  let x = centered;
  if (b.w > widthAtScale + m / 2) {
    // Start from the floor's left edge, where its inputs are, when the first
    // unfinished socket still sits well inside that view; otherwise center it.
    x = b.x - m;
    if (gap && gap.at.x > x + widthAtScale * 0.7) x = Math.max(x, Math.min(b.x + b.w + m - widthAtScale, gap.at.x - widthAtScale / 2));
    const lo = Math.max(...tags.map(r => r.x + r.w + m - widthAtScale));
    const hi = Math.min(...tags.map(r => r.x - m));
    if (lo <= hi) x = Math.max(lo, Math.min(hi, x));
  }
  return { scale, x, y };
}

// Keep a point and its surroundings together when leaving an overview.
export function workCamera(room: Rect, at: Pt, w: number, h: number): Camera {
  const scale = Math.max(.85, fit(room.w + 64, room.h + 64, w, h).scale);
  const origin = (start: number, length: number, point: number, visible: number) => {
    const center = start + length / 2 - visible / 2, pad = Math.min(64, visible / 4);
    return Math.max(point - visible + pad, Math.min(point - pad, center));
  };
  return { scale, x: origin(room.x, room.w, at.x, w / scale), y: origin(room.y, room.h, at.y, h / scale) };
}
