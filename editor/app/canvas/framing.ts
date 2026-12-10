// Cameras that frame the board or a place in it.
import { CLOSED_END, fit } from '../camera.ts';
import type { Camera } from '../camera.ts';
import type { Pt, Rect } from '../board.ts';
import type { Scene } from './scene.ts';

export interface BoardPose { floor: Rect; center: Pt; scale: number }
export interface SceneLanding {
  floor: Rect;
  bounds: Rect;
  insets: { left: number; top: number; right: number; bottom: number };
}
export const FIT_EDGE = 8;

export const visibleFloor = (root: Scene['nodes'][number]): Rect => (root.banded && root.floor) || root;
export const sameFloor = (a: Rect, b: Rect) => Math.abs(a.w - b.w) < 0.1 && Math.abs(a.h - b.h) < 0.1;

// Include the tags, the room for values and even the faded layers.
export function floorBounds(scene: Scene): Rect {
  const root = scene.nodes[0];
  const parts: Rect[] = [root, ...root.plugs.flatMap(q => q.pill && q.tag ? [q.pill] : [])];
  // Room under the output for an example's mark.
  const output = root.plugs.find(q => q.socket?.kind === 'result')?.pill;
  if (output) parts.push({ ...output, y: output.y + output.h, h: 30 });
  const x0 = Math.min(...parts.map(r => r.x)), y0 = Math.min(...parts.map(r => r.y));
  return { x: x0, y: y0, w: Math.max(...parts.map(r => r.x + r.w)) - x0, h: Math.max(...parts.map(r => r.y + r.h)) - y0 };
}

// A scene handoff keeps the floor where it was, if it fits.
export function floorCamera(scene: Scene, w: number, h: number, from?: BoardPose): Camera {
  const b = floorBounds(scene), floor = visibleFloor(scene.nodes[0]);
  const m = 24, edge = FIT_EDGE;
  if (from && sameFloor(floor, from.floor) && w > 2 * edge && h > 2 * edge) {
    const scale = Math.min(from.scale, (w - 2 * edge) / b.w, (h - 2 * edge) / b.h);
    const origin = (center: number, aim: number, start: number, size: number, room: number) => {
      const min = start + size - (room - edge) / scale, max = start - edge / scale;
      return Math.max(min, Math.min(max, center - aim / scale));
    };
    return { scale,
      x: origin(floor.x + floor.w / 2, from.center.x, b.x, b.w, w),
      y: origin(floor.y + floor.h / 2, from.center.y, b.y, b.h, h),
    };
  }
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
