// Cameras that frame the machine or a place in it.
import { fit } from '../camera.ts';
import type { Camera } from '../camera.ts';
import type { Pt, Rect } from '../board.ts';
import type { Scene } from './scene.ts';

export function wholeCamera(scene: Scene, w: number, h: number): Camera {
  const b = scene.bounds;
  const c = fit(b.w + 40, b.h + 40, w, h);
  return { ...c, x: c.x + b.x - 20, y: c.y + b.y - 20 };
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
