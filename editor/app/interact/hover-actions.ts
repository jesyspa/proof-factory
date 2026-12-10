// The actions of the block, outlet or wire under the pointer, beside it, each with
// its key. A click on a block or pipe shows them at once; otherwise they appear
// once the pointer rests on the item. Their keys act on it from the moment it is
// hovered. A pointer on its way to them may cross other items without losing them.
import type { Ctx, Selection } from '../view.ts';
import type { Action } from './selection.ts';
import { esc } from '../canvas/render.ts';
import { parseOutlet, plugAt, plugSelector } from './wire.ts';

type Point = { x: number; y: number };
type Box = { left: number; right: number; top: number; bottom: number };

// Whether `p` lies in the wedge from `from` to the near side of `box`.
export function headingFor(from: Point, p: Point, box: Box, slack = 12) {
  const near = from.x <= box.left ? box.left : from.x >= box.right ? box.right : undefined;
  if (near === undefined) return false;
  const along = (p.x - from.x) / (near - from.x || 1);
  if (along < 0 || along > 1) return false;
  const edge = (to: number) => from.y + along * (to - from.y);
  return p.y >= edge(box.top) - slack && p.y <= edge(box.bottom) + slack;
}

// How long the pointer rests on an item before a tooltip shows, and how far it
// moves over a newly opened level before any does.
export const REST_MS = 600;
const WAKE = 8;
// How far a press may travel and still count as a click.
const CLICK = 6;

export function setupHoverActions(ctx: Ctx, bar: HTMLElement, actions: {
  actionsFor(sel: Selection): Action[];
  run(sel: Selection, action: Action['id']): void;
}) {
  const { svg, view } = ctx;
  let subject: { sel: Selection; el: Element; list: Action[] } | null = null;
  let leaving = 0, resting = 0, opening = 0;
  // Where the pointer was first seen on a level just opened.
  let asleep: Point | 'unseen' | null = 'unseen';
  // Where the pointer last was on the subject.
  let from: Point = { x: 0, y: 0 };
  // The press under way, with the block or pipe it began on.
  let press: (Point & { id: string }) | null = null;

  const busy = () => !!(view.placing || view.wiring || view.moving || view.resizing || view.dividing || view.preview?.dragging);
  const stay = () => { clearTimeout(leaving); clearTimeout(resting); };
  function hide() {
    stay();
    clearTimeout(opening);
    subject = null;
    bar.hidden = true;
  }
  function place(el: Element, pointer: { x: number; y: number }) {
    const r = el.getBoundingClientRect(), b = bar.getBoundingClientRect();
    // Beside a small item; inside the top corner of one that fills the view.
    const wide = r.width > innerWidth / 2;
    let x = wide ? pointer.x + 16 : r.right + 2, y = wide ? pointer.y + 16 : r.top;
    if (x + b.width > innerWidth - 8) x = Math.max(8, r.left - b.width - 2);
    // A zone's input has the zone's + beside it, so its actions stand above.
    if (subject?.sel.kind === 'node' && subject.sel.outlet?.kind === 'port') y = r.top - b.height;
    y = Math.max(8, Math.min(innerHeight - b.height - 8, y));
    bar.style.left = `${x}px`; bar.style.top = `${y}px`;
  }
  const same = (a: Selection, b: Selection) => JSON.stringify(a) === JSON.stringify(b);
  function fill(sel: Selection, el: Element) {
    const list = actions.actionsFor(sel);
    if (!list.length) { hide(); return false; }
    subject = { sel, el, list };
    bar.innerHTML = list.filter((a) => !a.keyOnly).map((a) => `<button type="button" data-action="${a.id}" aria-keyshortcuts="${a.press}"${a.title ? ` title="${esc(a.title)}"` : ''}><span>${esc(a.label)}</span><kbd>${esc(a.key)}</kbd></button>`).join('');
    return true;
  }
  function show(sel: Selection, el: Element, pointer: { x: number; y: number }) {
    stay();
    // A redraw replaces the element; the item and its actions stay.
    if (subject && same(subject.sel, sel)) {
      subject.el = el;
      if (bar.hidden) reveal(el, pointer);
      return;
    }
    if (!fill(sel, el)) return;
    bar.hidden = true;
    reveal(el, pointer);
  }
  function openNow(el: Element, pointer: Point) {
    clearTimeout(opening);
    if (subject!.list.every((a) => a.keyOnly)) return;
    bar.hidden = false;
    place(el, pointer);
  }
  // The drawn block or pipe `sel` names.
  const drawnAs = (sel: Selection) => {
    const id = CSS.escape(sel.id);
    return sel.kind === 'wire' ? svg.querySelector(`[data-wire="${id}"]`)
      : sel.kind === 'node' && !sel.outlet ? svg.querySelector(`.sheet[data-node="${id}"]`) ?? svg.querySelector(`[data-node="${id}"]`) : null;
  };
  // Shows the bar after the pointer has rested; each move starts the wait again.
  function reveal(el: Element, pointer: Point) {
    clearTimeout(opening);
    opening = window.setTimeout(() => {
      if (subject?.el !== el || subject.list.every((a) => a.keyOnly)) return;
      bar.hidden = false;
      place(el, pointer);
    }, REST_MS);
  }
  const later = () => { clearTimeout(leaving); leaving = window.setTimeout(hide, 500); };

  // Runs an action. Stepping is repeated, so its actions stay up beside the redrawn item.
  function act(s: NonNullable<typeof subject>, id: Action['id']) {
    const again = id === 'less' || id === 'more';
    const node = s.sel.kind === 'node' ? s.sel.id : undefined;
    const open = !bar.hidden;
    hide();
    actions.run(s.sel, id);
    const el = again && node ? svg.querySelector(`[data-node="${CSS.escape(node)}"]`) : null;
    if (!el) return;
    show(s.sel.kind === 'node' && s.sel.outlet?.kind === 'out' ? { kind: 'node', id: node! } : s.sel, el, from);
    if (open) { clearTimeout(opening); bar.hidden = false; place(el, from); }
  }

  svg.addEventListener('pointermove', (e) => {
    if (e.buttons || busy()) { if (subject) hide(); return; }
    const t = e.target as Element, pointer = { x: e.clientX, y: e.clientY };
    if (asleep === 'unseen') asleep = pointer;
    if (asleep) {
      if (Math.hypot(pointer.x - asleep.x, pointer.y - asleep.y) < WAKE) return;
      asleep = null;
    }
    // An outlet with actions of its own is a subject; a block's other ports and
    // its grips are drawn apart from it, and belong to it.
    const plug = plugAt(t), outlet = plug?.kind === 'outlet' ? parseOutlet(plug.key) : undefined;
    const own: Selection | undefined = outlet && actions.actionsFor({ kind: 'node', id: plug!.node, outlet })
      .some((a) => a.id === 'edit' || a.id === 'apply') ? { kind: 'node', id: plug!.node, outlet } : undefined;
    if (!own && subject?.sel.kind === 'node' && (plug?.node ?? t.closest('[data-resize], [data-addport]')?.getAttribute(
      t.closest('[data-resize]') ? 'data-resize' : 'data-addport')) === subject.sel.id) { stay(); from = pointer; return; }
    const wire = own ? null : t.closest('[data-wire]');
    // A blueprint's margin is its resize handle; the bar stands by the whole sheet.
    const band = t.closest('.resize-band')?.getAttribute('data-resize');
    const node = own || wire ? null : band ? svg.querySelector(`.sheet[data-node="${CSS.escape(band)}"]`) : t.closest('[data-node]');
    const id = wire?.getAttribute('data-wire') ?? node?.getAttribute('data-node');
    const part = node && id ? ctx.game.scene.byId.get(id) : undefined;
    const el = own ? t.closest(plugSelector) : id && !(node && (!part || part.kind === 'machine')) ? (wire ?? node)! : null;
    const over = () => {
      if (!el) { if (subject) later(); return; }
      show(own ?? (wire ? { kind: 'wire', id: id! } : { kind: 'node', id: id! }), el, pointer);
      from = pointer;
    };
    if (subject && el !== subject.el && headingFor(from, pointer, bar.getBoundingClientRect())) {
      // On the way: what lies here takes over only if the pointer rests on it.
      stay();
      resting = window.setTimeout(() => { if (el) over(); else hide(); }, 400);
    } else { clearTimeout(resting); over(); }
  });
  svg.addEventListener('pointerleave', (e) => { clearTimeout(resting); if (subject && e.pointerType === 'mouse') later(); });
  svg.addEventListener('pointerdown', (e) => {
    asleep = null;
    const t = (e.target as Element).closest('[data-wire], [data-node], [data-resize]');
    const id = t?.getAttribute('data-wire') ?? t?.getAttribute('data-node') ?? t?.getAttribute('data-resize');
    press = e.button === 0 && id && !busy() ? { x: e.clientX, y: e.clientY, id } : null;
  });
  svg.addEventListener('pointerup', (e) => {
    const p = press, pointer = { x: e.clientX, y: e.clientY };
    press = null;
    if (!p || Math.hypot(pointer.x - p.x, pointer.y - p.y) > CLICK) return;
    // Once the board has handled the release and redrawn.
    setTimeout(() => {
      const sel = view.selected, el = sel?.id === p.id && !busy() ? drawnAs(sel) : null;
      // The whole board has no actions to offer.
      if (!sel || !el || ctx.game.scene.byId.get(sel.id)?.kind === 'machine') return;
      stay();
      if (!fill(sel, el)) return;
      from = pointer;
      openNow(el, pointer);
    });
  });
  bar.addEventListener('pointerenter', stay);
  bar.addEventListener('pointerleave', later);
  bar.addEventListener('click', (e) => {
    const id = (e.target as Element).closest<HTMLElement>('[data-action]')?.dataset.action as Action['id'] | undefined;
    const s = subject;
    if (!id || !s) return;
    act(s, id);
  });

  return {
    // A level opened under a pointer that has not asked for anything yet.
    reset() { hide(); asleep = 'unseen'; },
    // The scene was redrawn: follow the item to its new element, if it is still there.
    draw() {
      if (!subject) return;
      if (busy()) { hide(); return; }
      if (subject.el.isConnected) return;
      const el = drawnAs(subject.sel);
      if (!el) { hide(); return; }
      if (fill(subject.sel, el) && !bar.hidden) place(el, from);
    },
    key(k: string) {
      const action = subject?.list.find((a) => a.press === k || (k === 'backspace' && a.id === 'delete'));
      if (!action || !subject) return false;
      act(subject, action.id);
      return true;
    },
  };
}
