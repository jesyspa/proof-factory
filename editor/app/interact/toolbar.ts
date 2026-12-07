import { CLOSED_START, keepShown } from '../camera.ts';
import type { Ctx } from '../view.ts';
import type { PlaytestCount } from './playtest.ts';
import { floorCamera, wholeCamera, workCamera } from '../canvas/framing.ts';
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
  let pendingFit: { camera: typeof view.camera; whole: boolean } | undefined;
  const reframe = (whole: boolean) => {
    const width = svg.clientWidth, height = svg.clientHeight;
    const clear = clearOf();
    const w = width - clear.left - clear.right, h = height - clear.top - clear.bottom;
    const camera = whole ? wholeCamera(game.scene, w, h) : floorCamera(game.scene, w, h);
    view.camera = { ...camera, x: camera.x - clear.left / camera.scale, y: camera.y - clear.top / camera.scale };
    pendingFit = width && height ? undefined : { camera: view.camera, whole };
  };
  const frame = () => reframe(false);
  const fit = () => { count('fitFloorPresses'); reframe(true); ctx.draw(); };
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
      if (pendingFit?.camera === view.camera && svg.clientWidth && svg.clientHeight) {
        reframe(pendingFit.whole); ctx.draw();
      }
    },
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
      work.hidden = view.camera.scale >= CLOSED_START - .01 || !workSite();
    },
  };
}

// Run an edit, then reframe if the machine grew out of sight.
export function followGrowth(ctx: Ctx, edit: () => void) {
  const machine = () => { const { x, y, w, h } = ctx.game.scene.nodes[0]; return { x, y, w, h }; };
  const before = machine();
  edit();
  const clear = clearArea(ctx.svg), after = machine();
  const camera = keepShown(ctx.view.camera, before, after, {
    x: clear.left, y: clear.top,
    w: ctx.svg.clientWidth - clear.left - clear.right, h: ctx.svg.clientHeight - clear.top - clear.bottom,
  });
  if (camera) { ctx.view.camera = camera; ctx.draw(); }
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
