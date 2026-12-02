import type { Ctx } from '../view.ts';

export function setupKeyboard(ctx: Ctx, tools: {
  theme(): void; toggleBlueprint(): void; shiftDeck(delta: number): void; fit(): void;
}) {
  const { view, game } = ctx;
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
      ctx.refresh();
    } else if (k === ']') tools.shiftDeck(1);
    else if (k === '[') tools.shiftDeck(-1);
    else if (k === 'b') tools.toggleBlueprint();
    else if (k === 'd') { if (view.selected?.kind === 'wire') { game.dock(view.selected.id); ctx.refresh(); } }
    else if (k === 't') tools.theme();
  });
  return { draw() {} };
}
