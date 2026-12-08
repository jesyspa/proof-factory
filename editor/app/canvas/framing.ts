// Cameras that frame the machine or a place in it.
import { CLOSED_END, LEAST_FRAMED, fit } from '../camera.ts';
import type { Camera } from '../camera.ts';
import type { Pt, Rect } from '../board.ts';
import type { Scene } from './scene.ts';

// Frame the whole machine, with the layers over its floor and any job tags
// beyond it, as opening a job and Fit do. A machine too large to read whole
// keeps its output in view, and its inputs where there is room.
export function floorCamera(scene: Scene, w: number, h: number): Camera {
  const root = scene.nodes[0];
  const floor = root.floor ?? root;
  // With the layers over the floor out of view, only the floor needs room.
  const parts: Rect[] = [scene.range.upper > 0 ? root : floor,
    ...root.plugs.flatMap(q => q.pill && q.tag && q.layer <= scene.range.upper ? [q.pill] : [])];
  // The machine's bottom edge can lie below its floor.
  parts.push({ x: floor.x, y: floor.y, w: floor.w, h: root.y + root.h - floor.y });
  const x0 = Math.min(...parts.map(r => r.x)), y0 = Math.min(...parts.map(r => r.y));
  const b = { x: x0, y: y0, w: Math.max(...parts.map(r => r.x + r.w)) - x0, h: Math.max(...parts.map(r => r.y + r.h)) - y0 };
  const m = 24, edge = 8;
  const fitted = (margin: number) => fit(b.w + 2 * margin, b.h + 2 * margin, w, h, CLOSED_END).scale;
  // Margin gives way before tags shrink below their own size, and tags before
  // the machine is cut off.
  const scale = Math.max(LEAST_FRAMED, fitted(m), Math.min(1, fitted(edge)));
  const widthAtScale = w / scale, heightAtScale = h / scale;
  const y = b.h + 2 * edge > heightAtScale ? b.y + b.h + edge - heightAtScale : b.y + (b.h - heightAtScale) / 2;
  const centered = b.x + (b.w - widthAtScale) / 2;
  let x = centered;
  if (b.w > widthAtScale) {
    // Start from the left edge, where the inputs are, when the first unfinished
    // socket still sits well inside that view; otherwise center it.
    x = b.x - edge;
    const gap = scene.nodes.flatMap(v => v.plugs).find(q => q.missing && q.wireable && q.at.y >= y);
    if (gap && gap.at.x > x + widthAtScale * 0.7) x = Math.max(x, Math.min(b.x + b.w + edge - widthAtScale, gap.at.x - widthAtScale / 2));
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
