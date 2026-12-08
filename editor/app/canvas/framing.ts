// Cameras that frame the machine or a place in it.
import { CLOSED_END, fit } from '../camera.ts';
import type { Camera } from '../camera.ts';
import type { Pt, Rect } from '../board.ts';
import type { Scene } from './scene.ts';

// Frame the whole machine, with the layers over its floor and any job tags
// beyond it, however small that makes it, as opening a job and Fit do.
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
  // Margin gives way before tags shrink below their own size.
  const scale = Math.max(fitted(m), Math.min(1, fitted(edge)));
  return { scale, x: b.x + (b.w - w / scale) / 2, y: b.y + (b.h - h / scale) / 2 };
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
