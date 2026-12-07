// Cameras that frame the machine or a place in it.
import { CLOSED_END, fit } from '../camera.ts';
import type { Camera } from '../camera.ts';
import type { Pt, Rect } from '../board.ts';
import { K } from './geometry.ts';
import type { Scene } from './scene.ts';

export function wholeCamera(scene: Scene, w: number, h: number, rail = 0): Camera {
  const b = scene.bounds;
  const c = fit(b.w + 40, b.h + 40, available(w, rail), h);
  return { ...c, x: c.x + b.x - 20, y: c.y + b.y - 20 };
}

const available = (width: number, rail: number) => Math.max(1, width - (rail ? rail + 8 : 0));
// A job opens with tag text at its own size. A view too small for the least
// floor at that size shrinks it to fit, down to SMALLEST.
const READABLE = 1, SMALLEST = 0.72;

// Frame the work, including any job tags that extend beyond the floor.
export function floorCamera(scene: Scene, w: number, h: number, rail = 0): Camera {
  const root = scene.nodes?.[0];
  if (!root?.floor) return wholeCamera(scene, w, h, rail);
  const b = { ...root.floor }, m = 24;
  const tags = root.plugs.flatMap(q => q.pill && q.tag && q.layer === 0 ? [q.pill] : []);
  for (const tag of tags) {
    const right = Math.max(b.x + b.w, tag.x + tag.w);
    const bottom = Math.max(b.y + b.h, tag.y + tag.h);
    b.x = Math.min(b.x, tag.x);
    b.y = Math.min(b.y, tag.y);
    b.w = right - b.x;
    b.h = bottom - b.y;
  }
  const width = available(w, rail);
  const least = Math.min(READABLE, Math.max(SMALLEST, Math.min(width / (K.FLOOR_W + 2 * m), h / (K.FLOOR_H + 2 * m))));
  const scale = Math.max(least, fit(b.w + 2 * m, b.h + 2 * m, width, h, CLOSED_END).scale);
  // If the work area is larger than a legible view, start at its inputs.
  const y = Math.min(b.y - m, b.y + (b.h - h / scale) / 2);
  const widthAtScale = width / scale;
  const gap = scene.nodes.flatMap(v => v.plugs).find(q => q.missing && q.wireable && q.at.x >= b.x && q.at.x <= b.x + b.w && q.at.y >= b.y && q.at.y <= b.y + b.h);
  const centered = b.x + (b.w - widthAtScale) / 2;
  let x = centered;
  if (b.w + 2 * m > widthAtScale) {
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
