import { fit } from './camera.ts';
import type { Camera } from './camera.ts';
import type { NodeView, Pt, Scene } from './layout.ts';

export function wholeCamera(scene: Scene, w: number, h: number): Camera {
  const c = fit(scene.w + 40, scene.h + 40, w, h);
  return { ...c, x: c.x - 20, y: c.y - 20 };
}

// Keep the socket and its surroundings together when leaving an overview.
export function workCamera(room: NodeView, socket: Pt, w: number, h: number): Camera {
  const scale = Math.max(.85, fit(room.w + 64, room.h + 64, w, h).scale);
  const origin = (start: number, length: number, point: number, visible: number) => {
    const center = start + length / 2 - visible / 2, pad = Math.min(64, visible / 4);
    return Math.max(point - visible + pad, Math.min(point - pad, center));
  };
  return { scale, x: origin(room.x, room.w, socket.x, w / scale), y: origin(room.y, room.h, socket.y, h / scale) };
}
