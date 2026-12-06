import { CLOSED_START, MAX_SCALE, MIN_SCALE } from '../camera.ts';
import type { Ctx } from '../view.ts';
import type { PlaytestCount } from './playtest.ts';
import { floorCamera, wholeCamera, workCamera } from '../canvas/framing.ts';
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
  // A fit requested while the SVG is hidden completes when it has a size,
  // provided the player has not changed the camera in the meantime.
  let pendingFit: { camera: typeof view.camera; whole: boolean } | undefined;
  const reframe = (whole: boolean) => {
    const width = svg.clientWidth, height = svg.clientHeight;
    const rail = svg.parentElement?.querySelector<HTMLElement>('.layer-range')?.offsetWidth ?? 0;
    view.camera = whole ? wholeCamera(game.scene, width, height, rail) : floorCamera(game.scene, width, height, rail);
    pendingFit = width && height ? undefined : { camera: view.camera, whole };
  };
  const frame = () => reframe(false);
  const fit = () => { count('fitFloorPresses'); reframe(true); ctx.draw(); };
  less.onclick = () => zoom(1 / 1.2);
  more.onclick = () => zoom(1.2);
  button('fit').onclick = fit;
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
      readout.textContent = `${Math.round(view.camera.scale * 100)}%`;
      work.hidden = view.camera.scale >= CLOSED_START - .01 || !workSite();
      less.disabled = view.camera.scale <= MIN_SCALE;
      more.disabled = view.camera.scale >= MAX_SCALE;
    },
  };
}
