import { fit } from './camera.ts';
import type { Camera } from './camera.ts';
import type { Scene } from './layout.ts';

export function wholeCamera(scene: Scene, w: number, h: number): Camera {
  const c = fit(scene.w + 40, scene.h + 40, w, h);
  return { ...c, x: c.x - 20, y: c.y - 20 };
}
