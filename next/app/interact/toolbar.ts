import { MAX_SCALE, MIN_SCALE } from '../camera.ts';
import type { Ctx } from '../view.ts';
import type { PlaytestCount } from './playtest.ts';
import { wholeCamera } from '../framing.ts';
import { zoomPreset } from './drag.ts';

export function setupToolbar(ctx: Ctx, el: HTMLElement, count: (key: PlaytestCount) => void) {
  const { game, view, svg } = ctx;
  const button = (id: string) => el.querySelector<HTMLButtonElement>(`#${id}`)!;
  const undo = button('undo'), redo = button('redo');
  const readout = el.querySelector<HTMLElement>('#zoom-percent')!;
  const less = button('zoom-out'), more = button('zoom-in');

  const undoEdit = () => { count('undos'); if (game.undo()) ctx.refresh(); };
  undo.onclick = undoEdit;
  redo.onclick = () => { if (game.redo()) ctx.refresh(); };
  const zoom = (factor: number) => zoomPreset(ctx, view.camera.scale * factor);
  // Pan, zoom and focus moves replace the camera. Only a fitted view follows the viewport.
  let fitted: typeof view.camera;
  let width = 0, height = 0;
  const frame = () => {
    width = svg.clientWidth;
    height = svg.clientHeight;
    view.camera = fitted = wholeCamera(game.scene, width, height);
  };
  const fit = () => { count('fitFloorPresses'); frame(); ctx.draw(); };
  less.onclick = () => zoom(1 / 1.2);
  more.onclick = () => zoom(1.2);
  button('fit').onclick = fit;

  return {
    zoom, fit, undo: undoEdit,
    reset() {
      Object.assign(view, { selected: null, placing: null, feeding: null, wiring: null, preview: null, moving: null });
      view.carry = { raise: 0, at: null };
      svg.classList.remove('placing');
    },
    frame,
    resize() {
      if (view.camera === fitted && (width !== svg.clientWidth || height !== svg.clientHeight)) frame();
      ctx.draw();
    },
    refresh() {
      undo.disabled = !game.history.canUndo;
      redo.disabled = !game.history.canRedo;
    },
    draw() {
      readout.textContent = `${Math.round(view.camera.scale * 100)}%`;
      less.disabled = view.camera.scale <= MIN_SCALE;
      more.disabled = view.camera.scale >= MAX_SCALE;
    },
  };
}
