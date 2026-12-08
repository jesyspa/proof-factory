import { CLOSED_START, keepShown, toScreen } from '../camera.ts';
import type { Camera } from '../camera.ts';
import type { Rect } from '../board.ts';
import type { Scene } from '../canvas/scene.ts';
import type { Ctx } from '../view.ts';
import type { PlaytestCount } from './playtest.ts';
import { floorCamera, workCamera } from '../canvas/framing.ts';
import { socketSelector } from './wire.ts';
import { zoomPreset } from './drag.ts';

type Clear = { left: number; right: number; top: number; bottom: number };

export function setupToolbar(ctx: Ctx, root: ParentNode, count: (key: PlaytestCount) => void, clearOf: () => Clear = () => clearArea(ctx.svg)) {
  const { game, view, svg } = ctx;
  const button = (id: string) => root.querySelector<HTMLButtonElement>(`#${id}`)!;
  const undo = button('undo'), redo = button('redo');

  const undoEdit = () => { count('undos'); if (game.undo()) ctx.refresh(); };
  undo.onclick = undoEdit;
  redo.onclick = () => { if (game.redo()) ctx.refresh(); };
  const zoom = (factor: number) => zoomPreset(ctx, view.camera.scale * factor);
  // A fit requested while the SVG is hidden completes when it has a size,
  // provided the player has not changed the camera in the meantime.
  let pendingFit: typeof view.camera | undefined;
  const frame = () => {
    const width = svg.clientWidth, height = svg.clientHeight;
    const clear = clearOf();
    const camera = floorCamera(game.scene, width - clear.left - clear.right, height - clear.top - clear.bottom);
    view.camera = { ...camera, x: camera.x - clear.left / camera.scale, y: camera.y - clear.top / camera.scale };
    pendingFit = width && height ? undefined : view.camera;
  };
  const fit = () => { count('fitFloorPresses'); frame(); ctx.draw(); };
  // The machine as last shown, to follow it when an edit grows it out of view.
  let shown: { job: string; machine: Rect; parts: Set<string> } | undefined;
  const follow = () => {
    const job = game.jobKey(), nodes = game.scene.nodes, { x, y, w, h } = nodes[0];
    const was = shown;
    shown = { job, machine: { x, y, w, h }, parts: new Set(nodes.map(v => v.id)) };
    if (was?.job !== job || !svg.clientWidth) return;
    const clear = clearOf();
    const camera = keepShown(view.camera, was.machine, shown.machine, {
      x: clear.left, y: clear.top, w: svg.clientWidth - clear.left - clear.right, h: svg.clientHeight - clear.top - clear.bottom,
    }, nodes.find(v => !was.parts.has(v.id)));
    if (camera) { view.camera = camera; ctx.draw(); }
  };
  const work = button('work-area');
  let siteOf: typeof game.scene | undefined, site: ReturnType<typeof findSite>;
  const workSite = () => {
    if (siteOf !== game.scene) { siteOf = game.scene; site = findSite(); }
    return site;
  };
  function findSite() {
    for (const v of game.scene.nodes) {
      const gap = v.plugs.find(r => r.missing && r.wireable);
      if (!gap?.socket) continue;
      const parent = v.holder === undefined ? undefined : game.scene.byId.get(v.holder);
      return { room: v.shape === 'zone' ? v : parent ?? v, at: gap.at, id: v.id, socket: gap.socket };
    }
  }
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
    frame, follow,
    resize() {
      if (pendingFit === view.camera && svg.clientWidth && svg.clientHeight) {
        frame(); ctx.draw();
      }
    },
    point,
    refresh() {
      undo.disabled = !game.history.canUndo;
      redo.disabled = !game.history.canRedo;
    },
    draw() {
      work.disabled = !!(view.wiring || view.placing || view.moving);
      this.zoomed();
    },
    // The controls that follow the camera.
    zoomed() {
      point();
      work.hidden = view.camera.scale >= CLOSED_START - .01 || !workSite();
    },
  };
}

// Where to point when no block, the machine's floor included, shows in the open
// part of the view by more than a sliver: a place near the edge of that part, on
// the line from its middle to the machine's.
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
