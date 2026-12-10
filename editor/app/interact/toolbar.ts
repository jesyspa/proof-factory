import { keepShown, toScreen } from '../camera.ts';
import type { Camera, Framed } from '../camera.ts';
import type { Scene } from '../canvas/scene.ts';
import type { Ctx } from '../view.ts';
import type { PlaytestCount } from './playtest.ts';
import { FIT_EDGE, floorBounds, floorCamera, visibleFloor } from '../canvas/framing.ts';
import type { BoardPose } from '../canvas/framing.ts';
import { zoomPreset } from './drag.ts';

type Clear = { left: number; right: number; top: number; bottom: number };

// Between the example picker and the board it stands above.
export const PICKER_GAP = 6;

// The open part of the view, less the strip the example picker takes above the board.
function boardArea(svg: SVGSVGElement): Clear {
  const clear = clearArea(svg), picker = document.getElementById('examples');
  if (picker && !picker.hidden) clear.top += picker.offsetHeight + PICKER_GAP;
  return clear;
}

export function setupToolbar(ctx: Ctx, root: ParentNode, count: (key: PlaytestCount) => void, clearOf: () => Clear = () => boardArea(ctx.svg)) {
  const { game, view, svg } = ctx;
  const button = (id: string) => root.querySelector<HTMLButtonElement>(`#${id}`)!;
  const undo = button('undo'), redo = button('redo');

  const undoEdit = () => { count('undos'); if (game.undo()) ctx.refresh(); };
  undo.onclick = undoEdit;
  redo.onclick = () => { if (game.redo()) ctx.refresh(); };
  const zoom = (factor: number) => zoomPreset(ctx, view.camera.scale * factor);
  // A fit requested while the SVG is hidden completes when it has a size,
  // provided the player has not changed the camera in the meantime.
  let pendingFit: { camera: Camera; from?: BoardPose } | undefined;
  const frame = (from?: BoardPose) => {
    const width = svg.clientWidth, height = svg.clientHeight;
    const clear = clearOf();
    const rect = from && svg.getBoundingClientRect();
    const aim = from && rect && { ...from, center: { x: from.center.x - rect.left - clear.left, y: from.center.y - rect.top - clear.top } };
    const camera = floorCamera(game.scene, width - clear.left - clear.right, height - clear.top - clear.bottom, aim);
    view.camera = { ...camera, x: camera.x - clear.left / camera.scale, y: camera.y - clear.top / camera.scale };
    pendingFit = width && height ? undefined : { camera: view.camera, from };
  };
  const fit = () => { count('fitFloorPresses'); frame(); ctx.draw(); };
  // The board as last shown, to follow it when an edit grows it out of view.
  let shown: (Framed & { job: string }) | undefined;
  const follow = () => {
    const root = game.scene.nodes[0], { x, y, w, h } = root;
    const clear = clearOf(), was = shown;
    shown = {
      job: game.jobKey(), board: { x, y, w, h }, output: root.plugs.find(q => q.socket?.kind === 'result')?.pill,
      view: { x: clear.left, y: clear.top, w: svg.clientWidth - clear.left - clear.right, h: svg.clientHeight - clear.top - clear.bottom },
    };
    if (was?.job !== shown.job || !svg.clientWidth) return;
    const camera = keepShown(view.camera, was, shown);
    if (camera) { view.camera = camera; ctx.draw(); }
  };
  // The way back once panning or zooming has left the board out of the open.
  const toBoard = button('to-board');
  toBoard.onclick = () => { fit(); svg.focus({ preventScroll: true }); };
  const point = () => {
    const width = svg.clientWidth, height = svg.clientHeight;
    const cue = width && height ? offscreenCue(game.scene, view.camera, width, height, clearOf()) : null;
    toBoard.hidden = !cue;
    if (!cue) return;
    toBoard.style.left = `${cue.x}px`;
    toBoard.style.top = `${cue.y}px`;
    toBoard.querySelector<HTMLElement>('.arrow')!.style.rotate = `${cue.angle}rad`;
  };
  return {
    zoom, fit, undo: undoEdit,
    reset() {
      Object.assign(view, { selected: null, placing: null, feeding: null, wiring: null, preview: null, moving: null });
      view.carry = { raise: 0, at: null };
      svg.classList.remove('placing');
    },
    frame, follow,
    landing() {
      const { left, top, right, bottom } = clearOf(), box = svg.getBoundingClientRect();
      return { floor: visibleFloor(game.scene.nodes[0]), bounds: floorBounds(game.scene), insets: {
        left: box.left + left + FIT_EDGE, top: box.top + top + FIT_EDGE,
        right: window.innerWidth - box.right + right + FIT_EDGE, bottom: window.innerHeight - box.bottom + bottom + FIT_EDGE,
      } };
    },
    resize() {
      if (pendingFit?.camera === view.camera && svg.clientWidth && svg.clientHeight) {
        frame(pendingFit.from); ctx.draw();
      }
    },
    point,
    refresh() {
      undo.disabled = !game.history.canUndo;
      redo.disabled = !game.history.canRedo;
    },
    draw() {
      this.zoomed();
    },
    // The controls that follow the camera.
    zoomed() {
      point();
    },
  };
}

// Where to point when no block, the board's floor included, shows in the open
// part of the view by more than a sliver: a place near the edge of that part, on
// the line from its middle to the board's.
export function offscreenCue(scene: Scene, camera: Camera, width: number, height: number, clear: Clear) {
  const left = clear.left, right = width - clear.right, top = clear.top, bottom = height - clear.bottom;
  const seen = (start: number, size: number, from: number, to: number) =>
    Math.min(start + size, to) - Math.max(start, from) >= Math.min(size, 48);
  const shows = scene.nodes.some(v => {
    const p = toScreen(camera, v.x, v.y);
    return seen(p.x, v.w * camera.scale, left, right) && seen(p.y, v.h * camera.scale, top, bottom);
  });
  const machine = scene.nodes[0];
  if (shows || !machine) return null;
  const to = toScreen(camera, machine.x + machine.w / 2, machine.y + machine.h / 2);
  const x = (left + right) / 2, y = (top + bottom) / 2, dx = to.x - x, dy = to.y - y;
  // Half the cue's size, so it stays inside the open part.
  const reach = Math.min(1, Math.max(0, right - left - 128) / 2 / Math.abs(dx), Math.max(0, bottom - top - 48) / 2 / Math.abs(dy));
  return { x: x + dx * reach, y: y + dy * reach, angle: Math.atan2(dy, dx) };
}

// The part of the board no floating panel covers: each panel takes a strip
// along the edge its style names.
export function clearArea(svg: SVGSVGElement): Clear {
  const board = svg.getBoundingClientRect();
  const clear: Clear = { left: 0, right: 0, top: 0, bottom: 0 };
  for (const panel of document.querySelectorAll<HTMLElement>('.float')) {
    const r = panel.getBoundingClientRect();
    if (!r.width || !r.height || r.right <= board.left || r.left >= board.right || r.bottom <= board.top || r.top >= board.bottom) continue;
    const side = getComputedStyle(panel).getPropertyValue('--frame-edge').trim() as keyof Clear | '';
    if (!side) continue;
    const take = {
      left: r.right - board.left, right: board.right - r.left,
      top: r.bottom - board.top, bottom: board.bottom - r.top,
    };
    clear[side] = Math.max(clear[side], take[side]);
  }
  const margin = 8;
  for (const side of ['left', 'right', 'top', 'bottom'] as const) if (clear[side]) clear[side] += margin;
  return clear;
}
