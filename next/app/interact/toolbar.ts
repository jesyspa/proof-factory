import { CLOSED_START, MAX_SCALE, MIN_SCALE } from '../camera.ts';
import type { Ctx } from '../view.ts';
import type { PlaytestCount } from './playtest.ts';
import { wholeCamera, workCamera } from '../framing.ts';
import { socketSelector } from './wire.ts';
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
  const work = button('work-area');
  const workSite = () => {
    for (const v of game.scene.nodes) {
      const gap = [...v.rows, ...v.right].find(r => r.missing && r.wireable);
      if (!gap?.socket) continue;
      const parent = v.node.kind === 'machine' || v.node.kind === 'arm' ? undefined : game.scene.byId.get(v.node.zone);
      return { room: v.isZone ? v : parent ?? v, at: gap.at, id: v.id, socket: gap.socket };
    }
  };
  work.onclick = () => {
    const site = workSite();
    if (!site) return;
    view.camera = workCamera(site.room, site.at, svg.clientWidth, svg.clientHeight);
    view.selected = { kind: 'socket', id: site.id, socket: site.socket };
    ctx.draw();
    svg.querySelector<SVGElement>(socketSelector(site.id, site.socket))?.focus({ preventScroll: true });
  };

  return {
    zoom, fit, undo: undoEdit,
    reset() {
      Object.assign(view, { selected: null, placing: null, feeding: null, wiring: null, preview: null, moving: null });
      view.carry = { raise: 0, at: null };
      svg.classList.remove('placing');
    },
    frame,
    resize() {
      if (view.camera === fitted && (width !== svg.clientWidth || height !== svg.clientHeight)) { frame(); ctx.draw(); }
    },
    refresh() {
      undo.disabled = !game.history.canUndo;
      redo.disabled = !game.history.canRedo;
    },
    draw() {
      readout.textContent = `${Math.round(view.camera.scale * 100)}%`;
      work.hidden = view.camera.scale >= CLOSED_START - .01 || !workSite();
      work.disabled = !!(view.wiring || view.placing || view.moving);
      less.disabled = view.camera.scale <= MIN_SCALE;
      more.disabled = view.camera.scale >= MAX_SCALE;
    },
  };
}
