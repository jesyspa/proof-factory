// The actions of the block or wire under the pointer, beside it, each with
// its key. While they show, their keys act on that item.
import type { Ctx, Selection } from '../view.ts';
import type { Action } from './selection.ts';
import { esc } from '../canvas/render.ts';

export function setupHoverActions(ctx: Ctx, bar: HTMLElement, actions: {
  actionsFor(sel: Selection): Action[];
  run(sel: Selection, action: Action['id']): void;
}) {
  const { svg, view } = ctx;
  let subject: { sel: Selection; el: Element; list: Action[] } | null = null;
  let leaving = 0;

  const busy = () => !!(view.placing || view.wiring || view.moving || view.resizing || view.dividing || view.preview?.dragging);
  function hide() {
    clearTimeout(leaving);
    subject = null;
    bar.hidden = true;
  }
  function place(el: Element, pointer: { x: number; y: number }) {
    const r = el.getBoundingClientRect(), b = bar.getBoundingClientRect();
    // Beside a small item; inside the top corner of one that fills the view.
    const wide = r.width > innerWidth / 2;
    let x = wide ? pointer.x + 16 : r.right + 6, y = wide ? pointer.y + 16 : r.top;
    if (x + b.width > innerWidth - 8) x = Math.max(8, r.left - b.width - 6);
    y = Math.max(8, Math.min(innerHeight - b.height - 8, y));
    bar.style.left = `${x}px`; bar.style.top = `${y}px`;
  }
  function show(sel: Selection, el: Element, pointer: { x: number; y: number }) {
    clearTimeout(leaving);
    if (subject?.el === el) return;
    const list = actions.actionsFor(sel);
    if (!list.length) { hide(); return; }
    subject = { sel, el, list };
    bar.innerHTML = list.map((a) => `<button type="button" data-action="${a.id}" aria-keyshortcuts="${a.press}"><span>${esc(a.label)}</span><kbd>${esc(a.key)}</kbd></button>`).join('');
    bar.hidden = false;
    place(el, pointer);
  }
  const later = () => { clearTimeout(leaving); leaving = window.setTimeout(hide, 250); };

  svg.addEventListener('pointermove', (e) => {
    if (e.buttons || busy()) { if (subject) hide(); return; }
    const t = e.target as Element;
    const wire = t.closest('[data-wire]');
    const node = wire ? null : t.closest('[data-node]');
    const id = wire?.getAttribute('data-wire') ?? node?.getAttribute('data-node');
    const part = node && id ? ctx.game.scene.byId.get(id) : undefined;
    if (!id || (node && (!part || part.kind === 'machine'))) { if (subject) later(); return; }
    show(wire ? { kind: 'wire', id } : { kind: 'node', id }, (wire ?? node)!, { x: e.clientX, y: e.clientY });
  });
  svg.addEventListener('pointerleave', () => { if (subject) later(); });
  bar.addEventListener('pointerenter', () => clearTimeout(leaving));
  bar.addEventListener('pointerleave', later);
  bar.addEventListener('click', (e) => {
    const id = (e.target as Element).closest<HTMLElement>('[data-action]')?.dataset.action as Action['id'] | undefined;
    const s = subject;
    if (!id || !s) return;
    hide();
    actions.run(s.sel, id);
  });

  return {
    // The scene was redrawn: the hovered element is gone.
    draw() { if (subject && (!subject.el.isConnected || busy())) hide(); },
    key(k: string) {
      const action = subject?.list.find((a) => a.press === k || (k === 'backspace' && a.id === 'delete'));
      if (!action || !subject) return false;
      const { sel } = subject;
      hide();
      actions.run(sel, action.id);
      return true;
    },
  };
}
