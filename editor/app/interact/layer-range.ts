// The rail that sets the visible layers: a lower and an upper handle, dragged
// or moved with the arrow keys. The range lives on the game; the rail shows it.
import type { Range } from '../canvas/visible.ts';
import { plugOf } from '../canvas/scene.ts';
import { portKey } from '../../graph.ts';
import { pendingPlug } from './wire.ts';
import type { Ctx } from '../view.ts';

export function setupLayerRange(ctx: Ctx, rail: HTMLElement) {
  const { game, view } = ctx;
  const thumbs = {
    lower: rail.querySelector<HTMLElement>('[data-bound="lower"]')!,
    upper: rail.querySelector<HTMLElement>('[data-bound="upper"]')!,
  };
  const track = rail.querySelector<HTMLElement>('.layer-track')!;
  // The rail runs up to the job's top layer.
  const top = () => game.layers?.max ?? 0;
  const position = (layer: number) => `${100 * (1 - Math.min(layer, top()) / Math.max(1, top()))}%`;
  let ticks = 0;
  const min = (bound: keyof Range) => bound === 'lower' ? 0 : Math.min(game.range.lower, top());
  const max = (bound: keyof Range) => bound === 'upper' ? top() : Math.min(game.range.upper, top());

  function draw() {
    rail.hidden = top() === 0;
    if (rail.hidden) return;
    if (ticks !== top()) {
      ticks = top();
      track.style.setProperty('--layers', String(ticks));
      track.querySelector('.layer-ticks')!.innerHTML = Array.from({ length: ticks + 1 }, (_, layer) =>
        `<span style="top:${position(layer)}">${layer}</span>`).join('');
    }
    const range = { lower: Math.min(game.range.lower, top()), upper: Math.min(game.range.upper, top()) };
    for (const bound of ['lower', 'upper'] as const) {
      const thumb = thumbs[bound];
      thumb.style.top = position(range[bound]);
      thumb.setAttribute('aria-valuemin', String(min(bound)));
      thumb.setAttribute('aria-valuemax', String(max(bound)));
      thumb.setAttribute('aria-valuenow', String(range[bound]));
    }
    track.style.setProperty('--range-top', position(range.upper));
    track.style.setProperty('--range-bottom', position(range.lower));
    rail.querySelector('.layer-readout')!.textContent = range.lower === range.upper ? String(range.lower) : `${range.lower}–${range.upper}`;
  }
  function set(bound: keyof Range, layer: number) {
    const next = Math.max(min(bound), Math.min(max(bound), layer));
    if (game.range[bound] === next) return;
    game.setRange({ ...game.range, [bound]: next });
    const sel = view.selected;
    if (sel?.kind === 'wire' && !game.scene.wires.some(w => w.wire.id === sel.id) ||
      sel?.kind === 'socket' && !plugOf(game.scene.byId.get(sel.id), 'socket', portKey(sel.socket)) ||
      sel?.kind === 'node' && (!game.scene.byId.has(sel.id) || sel.outlet && !plugOf(game.scene.byId.get(sel.id), 'outlet', portKey(sel.outlet)))) view.selected = null;
    const plug = pendingPlug(view.wiring);
    if (plug && !plugOf(game.scene.byId.get(plug.node), plug.kind, plug.key)) { view.wiring = null; view.preview = null; }
    ctx.draw();
  }

  // A click on the track or a number brings the top handle there, or the
  // bottom one if it is below it.
  track.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || (event.target as Element).closest('.layer-thumb')) return;
    const { bottom, height } = track.getBoundingClientRect();
    const layer = Math.max(0, Math.min(top(), Math.round(top() * (bottom - event.clientY) / height)));
    set(layer < Math.min(game.range.lower, top()) ? 'lower' : 'upper', layer);
  });

  for (const bound of ['lower', 'upper'] as const) {
    const thumb = thumbs[bound];
    let drag: { id: number; offset: number } | undefined;
    thumb.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || drag) return;
      const box = thumb.getBoundingClientRect();
      drag = { id: event.pointerId, offset: event.clientY - box.top - box.height / 2 };
      thumb.focus({ preventScroll: true });
      thumb.setPointerCapture(event.pointerId);
    });
    thumb.addEventListener('pointermove', (event) => {
      if (drag?.id !== event.pointerId) return;
      const { bottom, height } = track.getBoundingClientRect();
      set(bound, Math.round(top() * (bottom + drag.offset - event.clientY) / height));
    });
    thumb.addEventListener('lostpointercapture', (event) => { if (drag?.id === event.pointerId) drag = undefined; });
    thumb.addEventListener('keydown', (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      let layer: number;
      switch (event.key) {
        case 'ArrowUp': case 'ArrowRight': case 'PageUp': layer = Math.min(game.range[bound], top()) + 1; break;
        case 'ArrowDown': case 'ArrowLeft': case 'PageDown': layer = Math.min(game.range[bound], top()) - 1; break;
        case 'Home': layer = min(bound); break;
        case 'End': layer = max(bound); break;
        default: return;
      }
      event.preventDefault();
      event.stopPropagation();
      set(bound, layer);
    });
  }
  return { draw };
}
