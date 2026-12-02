import { PRESET } from '../camera.ts';
import type { Ctx } from '../view.ts';
import { zoomPreset } from './drag.ts';

export function setupKeyboard(ctx: Ctx, tools: {
  theme(): void; toggleBlueprint(): void; shiftDeck(delta: number): void; fit(): void;
}) {
  const { view, game, svg } = ctx;
  addEventListener('keydown', (event) => {
    if (event.defaultPrevented || document.querySelector('dialog[open]')) return;
    if ((event.target as Element).closest?.('input, textarea, select, [contenteditable]')) return;
    const k = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && (k === 'z' || k === 'y')) {
      event.preventDefault();
      if ((k === 'y' || event.shiftKey) ? game.redo() : game.undo()) ctx.refresh();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (k === 'delete' || k === 'backspace') {
      if (view.selected) { game.remove(view.selected); if (!game.message) view.selected = null; ctx.refresh(); }
    } else if (k === 'escape') {
      view.placing = null; view.wiring = null; view.preview = null; view.selected = null;
      svg.classList.remove('placing'); ctx.refresh();
    } else if (k === '1') zoomPreset(ctx, PRESET.far);
    else if (k === '2') zoomPreset(ctx, PRESET.closed);
    else if (k === '3') zoomPreset(ctx, PRESET.open);
    else if (k === '4') zoomPreset(ctx, PRESET.inside);
    else if (k === '0') tools.fit();
    else if (k === ']') tools.shiftDeck(1);
    else if (k === '[') tools.shiftDeck(-1);
    else if (k === 'b') tools.toggleBlueprint();
    else if (k === 'd') { if (view.selected?.kind === 'wire') { game.dock(view.selected.id); ctx.refresh(); } }
    else if (k === 't') tools.theme();
  });
  return { draw() {} };
}
