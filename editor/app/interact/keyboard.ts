import type { Ctx } from '../view.ts';

// Drops what is being placed or wired, and the selection.
export function cancelAction(ctx: Ctx) {
  const { view, game } = ctx;
  game.message = '';
  // A press on the board focused what lies under it, which Escape lets go.
  if (document.activeElement && ctx.svg.contains(document.activeElement)) ctx.svg.focus({ preventScroll: true });
  view.placing = null; view.feeding = null; view.carry.raise = 0; view.wiring = null; view.preview = null; view.selected = null;
  ctx.refresh();
}

export function setupKeyboard(ctx: Ctx, tools: {
  undo(): void; theme(): void; selectionKey(key: string): boolean; fit(): void; zoom(factor: number): void;
}) {
  const { game } = ctx;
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
    if (k === 'escape') cancelAction(ctx);
    else if (k === 't') tools.theme();
    else if (k === '-' || k === '=' || k === '+' || (k === 'f' && !event.shiftKey)) {
      event.preventDefault();
      if (k === 'f') tools.fit();
      else tools.zoom(k === '-' ? 1 / 1.2 : 1.2);
    }
  });
  return { draw() {} };
}
