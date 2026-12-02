import type { Ctx } from '../view.ts';

export function setupKeyboard(ctx: Ctx, tools: {
  undo(): void; theme(): void; selectionKey(key: string): boolean; shiftDeck(delta: number): void; fit(): void; zoom(factor: number): void;
}) {
  const { view, game } = ctx;
  addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.isComposing || document.querySelector('dialog[open]')) return;
    if ((event.target as Element).closest?.('input, textarea, select, [contenteditable]')) return;
    const k = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && (k === 'z' || k === 'y')) {
      event.preventDefault();
      if (k === 'y' || event.shiftKey) { if (game.redo()) ctx.refresh(); }
      else tools.undo();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (tools.selectionKey(k)) { event.preventDefault(); return; }
    if (k === 'escape') {
      if (view.placing?.kind === 'build-from') game.message = '';
      view.placing = null; view.wiring = null; view.preview = null; view.selected = null;
      ctx.refresh();
    } else if (k === ']') tools.shiftDeck(1);
    else if (k === '[') tools.shiftDeck(-1);
    else if (k === 'd') { if (view.selected?.kind === 'wire') { game.dock(view.selected.id); ctx.refresh(); } }
    else if (k === 't') tools.theme();
    else if (k === '-' || k === '=' || k === '+' || (k === 'f' && !event.shiftKey)) {
      event.preventDefault();
      if (k === 'f') tools.fit();
      else tools.zoom(k === '-' ? 1 / 1.2 : 1.2);
    }
  });
  return { draw() {} };
}
