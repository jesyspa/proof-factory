// The palette: the blocks a job allows, grouped as in the old editor, with
// digit shortcuts and a line that says how placing works.
import { lambdaTitle } from '../../graph.ts';
import { zoneLabels } from '../../../campaign/container-implementations.mjs';
import { blockLabel, blockSymbol } from '../../../core/notation.ts';
import { boardDeclaration } from '../../elaborate.ts';
import type { Template } from '../../edit.ts';
import type { Machine } from '../../graph.ts';
import { startMachine } from '../state.ts';
import type { Game } from '../state.ts';
import { esc } from '../canvas/render.ts';
import { PALETTES } from '../canvas/theme.ts';
import type { Ctx } from '../view.ts';
import { cancelAction } from './keyboard.ts';
import { placementAt, sizesOnPlacement } from './placement.ts';
import { SLOT_KEYS, editBar, readBar, shownSlots } from '../hotbar.ts';
import type { BarEdit } from '../hotbar.ts';

const BAR_KEY = 'proving-with-pipes-next:hotbar';
// Storage may be full or blocked; the bar then lasts for the visit.
function storage<T>(use: () => T): T | undefined { try { return use(); } catch { return undefined; } }
import { parseSocket, pendingPlug } from './wire.ts';

export interface Item { key: string; label: string; symbol?: string; job?: string; template: Template }
export interface Section { title: string; family?: boolean; items: Item[] }

// Free hotkey slots take these first, then the job's other blocks.
const TOOLS_FIRST = ['build', 'lambda', 'match', 'self', 'number', 'pi', 'map', 'bind'];
export const PLACING_LINE = 'Click or Enter places it under the pointer (Shift keeps placing)';
export const SIZING_LINE = 'A click places it, a drag sizes it (Shift keeps placing)';

// `congrArg` is about equality though Lean names it outside `Eq`.
const family = (name: string) => name === 'congrArg' ? 'Eq' : name.includes('.') ? name.split('.')[0] : null;
// A family is headed in plain words, not by its type's name.
const HEADINGS: Record<string, string> = {
  Nat: 'Numbers', Bool: 'Bools', Unit: 'Single value', Prod: 'Pairs', Sum: 'Sums', Option: 'Optional values', List: 'Lists',
  True: 'True', And: 'And', Or: 'Or', Iff: 'If and only if', Exists: 'There exists', Eq: 'Equality', Classical: 'Holds or not',
  Even: 'Even numbers', Vec: 'Rows', Light: 'Lights', Tree: 'Trees', Point: 'Points', Counter: 'Counters', State: 'State',
};

// A zone function is offered only where the reference solution needs a zone that
// the starting board does not already have.
function needsZone({ shift, i }: Game) {
  const zones = (m: Machine) => m.nodes.filter((n) => n.kind === 'lambda').length;
  return zones(shift.machine(i, { solution: true })) > zones(startMachine(shift, i));
}

// Blocks without a family and Number, each family of blocks, Structure, then
// Functions.
export function paletteItems(game: Game): Section[] {
  const { allows } = game.job;
  const zones = game.shift.zones[game.i];
  const constant = (name: string): Item => ({
    key: `const:${name}`, label: blockLabel(name), symbol: blockSymbol(name), ...(game.shift.index.has(name) ? { job: game.shift.entry(game.shift.index.get(name)!).title } : {}), template: { kind: 'const', name: game.shift.blockName(game.i, name), ...(game.shift.index.has(name) ? { apply: game.shift.arity(name) } : {}) },
  });
  const groups = Map.groupBy(allows.constants, family);
  const blocks = (groups.get(null) ?? []).map(constant);
  if (allows.numerals) blocks.push({ key: 'number', label: 'Number', template: { kind: 'const', name: '0' } });
  const structure: Item[] = [];
  if (allows.match) structure.push({ key: 'match', label: 'Match', template: { kind: 'match' } });
  if (allows.self) structure.push({ key: 'self', label: 'Self', template: { kind: 'self' } });
  const functions: Item[] = [];
  if (allows.build) functions.push({ key: 'build', label: 'Build', template: { kind: 'build' } });
  if (allows.lambda && needsZone(game)) functions.push({ key: 'lambda', label: lambdaTitle(allows.blueprint), template: { kind: 'lambda', blueprint: allows.blueprint } });
  if (allows.pi) functions.push({ key: 'pi', label: 'Zone for a function type', template: { kind: 'pi' } });
  // One zone per container family the job offers, named by its family when there are several.
  const labels = zoneLabels(zones);
  for (const kind of ['map', 'bind'] as const) {
    const impls = zones[kind] ?? [];
    for (const impl of impls) {
      functions.push({ key: impls.length > 1 ? `${kind}:${impl.family}` : kind, label: labels.get(impl.name)!, template: { kind, impl } });
    }
  }
  const sections: Section[] = [
    { title: 'Machines', items: blocks },
    ...[...groups].filter(([name]) => name).map(([name, names]): Section => ({ title: HEADINGS[name!] ?? name!, family: true, items: names.map(constant) })),
    { title: 'Structure', items: structure },
    { title: 'Functions', items: functions },
  ].filter((s) => s.items.length);
  return sections;
}

export const FEEDING_LINE = 'Click or Enter places it under the pointer, wired to the selected input';
const SIZED_FEEDING_LINE = 'A click places it, a drag sizes it, wired to the selected input';

export interface BoardDrop {
  over(e: { clientX: number; clientY: number }): boolean;
  carryTo(e: { clientX: number; clientY: number }): void;
  drop(e: { clientX: number; clientY: number; shiftKey: boolean }): void;
}

const same = (a: Ctx['view']['placing'], b: Ctx['view']['placing']) => JSON.stringify(a) === JSON.stringify(b);

export function setupPalette(ctx: Ctx, el: HTMLElement, line: HTMLElement, bar: HTMLElement) {
  const { view } = ctx;
  const carry = document.querySelector<HTMLElement>('#carry')!;
  const carryLayer = carry.querySelector<HTMLElement>('#carry-layer')!;
  const raise = carry.querySelector<HTMLButtonElement>('#carry-raise')!, lower = carry.querySelector<HTMLButtonElement>('#carry-lower')!;
  let sections: Section[] = [];
  let board: BoardDrop | undefined;
  let items = new Map<string, Item>();
  let saved = readBar(storage(() => localStorage.getItem(BAR_KEY)) ?? null);
  let slots: (string | undefined)[] = [];
  const slotOf = (key: string) => { const i = slots.indexOf(key); return i < 0 ? undefined : SLOT_KEYS[i]; };

  const template = (item: Item): Template => item.key === 'number'
    ? { kind: 'const', name: String(Math.max(0, Math.floor(Number(el.querySelector<HTMLInputElement>('#number')?.value) || 0))) }
    : item.template;
  const choose = (item: Item) => {
    const t = template(item);
    const start = pendingPlug(view.wiring);
    const socket = start?.kind === 'socket' ? parseSocket(start.key) : undefined;
    view.placing = same(view.placing, t) ? null : t;
    view.carry.raise = 0;
    view.feeding = view.placing && start && socket ? { node: start.node, port: socket } : null;
    view.wiring = null; view.preview = null;
    ctx.draw();
  };
  // Chosen by key, the block waits for Enter on the board.
  const chooseByKey = (item: Item) => {
    choose(item);
    if (view.placing && !ctx.svg.contains(document.activeElement)) ctx.svg.focus({ preventScroll: true });
  };

  const itemAt = (e: Event) => items.get((e.target as Element).closest<HTMLElement>('[data-palette], [data-item]')?.getAttribute((e.currentTarget === bar ? 'data-item' : 'data-palette')) ?? '');
  let suppressClick = false;
  const click = (e: MouseEvent) => {
    const item = itemAt(e);
    if (suppressClick) { suppressClick = false; return; }
    // A click without a press comes from the keyboard.
    if (item) (e.detail === 0 ? chooseByKey : choose)(item);
  };
  el.onclick = bar.onclick = click;

  function editSlots(edit: BarEdit) {
    saved = editBar(saved, slots, edit);
    storage(() => localStorage.setItem(BAR_KEY, JSON.stringify(saved)));
    renderBar();
    renderList();
  }
  // Dragging a list entry or a slot: onto the board places its block, onto a
  // slot puts it there (a slot swaps), and a slot let go elsewhere is cleared.
  let press: { id: number; x: number; y: number; item: Item; from?: number; dragging: boolean } | null = null;
  const slotAt = (e: { clientX: number; clientY: number }) => {
    const hit = Number.isFinite(e.clientX + e.clientY) ? document.elementFromPoint(e.clientX, e.clientY) : null;
    const slot = hit?.closest<HTMLElement>('#hotbar [data-slot]');
    return slot ? Number(slot.dataset.slot) : undefined;
  };
  const target = (i: number | undefined) => bar.querySelectorAll<HTMLElement>('[data-slot]').forEach((b, j) => b.classList.toggle('drop', j === i));
  // Right click cancels the drag, or else what is armed. A right press during a
  // drag arrives as a chord change on the same pointer.
  function cancel(e: PointerEvent) {
    if (e.button !== 2 || !(press?.dragging || view.placing)) return;
    suppressClick = !!press?.dragging;
    press = null;
    target(undefined);
    cancelAction(ctx);
  }
  function pressed(e: PointerEvent) {
    if (e.button === 2) { cancel(e); return; }
    suppressClick = false;
    const item = itemAt(e);
    if (!item || e.button !== 0) return;
    const from = (e.target as Element).closest<HTMLElement>('[data-slot]')?.dataset.slot;
    press = { id: e.pointerId, x: e.clientX, y: e.clientY, item, from: from === undefined ? undefined : Number(from), dragging: false };
    // Captured at once: the first move can already be outside the list.
    (e.target as Element).setPointerCapture(e.pointerId);
  }
  function moved(e: PointerEvent) {
    if (e.button === 2) { cancel(e); return; }
    if (press?.id !== e.pointerId) return;
    if (!press.dragging) {
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < 5) return;
      press.dragging = true;
      if (!same(view.placing, template(press.item))) choose(press.item);
    }
    target(slotAt(e));
    board?.carryTo(e);
  }
  function release(e: PointerEvent) {
    if (press?.id !== e.pointerId) return;
    const { dragging, item, from } = press;
    press = null;
    target(undefined);
    if (!dragging) return;
    suppressClick = e.type === 'pointerup';
    const at = e.type === 'pointerup' ? e : { clientX: NaN, clientY: NaN, shiftKey: false };
    const slot = slotAt(at);
    if (slot !== undefined || (from !== undefined && !board?.over(at))) {
      view.placing = null; view.feeding = null; view.carry = { raise: 0, at: null };
      if (slot === undefined) editSlots({ clear: from! });
      else if (from === undefined) editSlots({ put: item.key, at: slot });
      else if (from !== slot) editSlots({ swap: [from, slot] });
      ctx.draw();
    } else board?.drop(at);
  }
  for (const host of [el, bar]) {
    host.addEventListener('contextmenu', (e) => { if (!(e.target as Element).closest('input')) e.preventDefault(); });
    host.addEventListener('pointerdown', pressed);
    host.addEventListener('pointermove', moved);
    host.addEventListener('pointerup', release);
    host.addEventListener('pointercancel', release);
  }

  // No menu over the rest of the screen while a drag is held.
  addEventListener('contextmenu', (e) => { if (e.buttons & 1) e.preventDefault(); });

  // An equation that must wrap breaks before its `=`.
  const unbroken = (label: string) => label.includes(' = ') ? label.replace(/ (?!=)/g, '\u00a0') : label;
  const shown = (i: Item) => esc(i.symbol ? `${i.symbol} ${i.label}` : unbroken(i.label));
  // The shape and colour the board gives the block an entry places.
  const drawnAs = ({ template: t }: Item) => {
    if (t.kind !== 'const') return t.kind === 'map' || t.kind === 'bind' ? 'lambda' : t.kind;
    try { return boardDeclaration(ctx.game.result.core, t.name).kind === 'constructor' ? 'ctor' : 'const'; } catch { return 'const'; }
  };
  function renderList() {
    const button = (i: Item) => {
      const key = slotOf(i.key);
      return `<button data-palette="${esc(i.key)}" data-block="${drawnAs(i)}" title="${esc(key ? `${i.label} (${key})` : i.label)}"`
        + `${key ? ` aria-keyshortcuts="${key}"` : ''}><span>${shown(i)}</span></button>`
        + (i.job ? `<small class="from-job">from “${esc(i.job)}”</small>` : '')
        + (i.key === 'number' ? `<label class="num"><span>Value</span><input id="number" type="number" min="0" value="${esc(el.querySelector<HTMLInputElement>('#number')?.value ?? '0')}" aria-label="Number value"></label>` : '');
    };
    // The panel's own heading names the blocks that belong to no family.
    el.innerHTML = (sections.length ? '<h2>Machines</h2>' : '') + sections.map((s) => s.family
      ? `<details open><summary>${esc(s.title)}</summary>${s.items.map(button).join('')}</details>`
      : `${s.title === 'Machines' ? '' : `<h3>${esc(s.title)}</h3>`}${s.items.map(button).join('')}`).join('');
  }
  function renderBar() {
    const rank = (key: string) => { const i = TOOLS_FIRST.indexOf(key); return i < 0 ? TOOLS_FIRST.length : i; };
    slots = shownSlots(saved, [...items.keys()].sort((a, b) => rank(a) - rank(b)));
    bar.innerHTML = '<span class="hotbar-label">Hotkeys</span>' + slots.map((key, i) => {
      const item = key ? items.get(key) : undefined;
      return item
        ? `<button type="button" data-slot="${i}"${/\S{9}/.test(shown(item)) ? ' class="long"' : ''} data-item="${esc(item.key)}" aria-keyshortcuts="${SLOT_KEYS[i]}" title="${esc(item.label)} (${SLOT_KEYS[i]})"><kbd>${SLOT_KEYS[i]}</kbd><span>${shown(item)}</span></button>`
        : `<span data-slot="${i}" class="empty"><kbd>${SLOT_KEYS[i]}</kbd></span>`;
    }).join('');
    // A job with no blocks to place has no bar.
    bar.hidden = items.size === 0;
  }
  // A new value re-arms Number when it is chosen.
  el.oninput = () => { const n = items.get('number'); if (n && view.placing?.kind === 'const' && /^\d+$/.test(view.placing.name)) { view.placing = template(n); ctx.draw(); } };
  addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]')) return;
    if ((e.target as Element).closest?.('input, textarea, select, [contenteditable]')) return;
    const slot = e.shiftKey ? -1 : SLOT_KEYS.indexOf(e.key);
    const item = slot >= 0 && e.key.length === 1 ? items.get(slots[slot] ?? '') : undefined;
    if (!item && e.key.toLowerCase() !== 'p') return;
    e.preventDefault();
    if (e.repeat) return;
    if (item) chooseByKey(item);
    else el.querySelector<HTMLElement>('button')?.focus();
  });

  return {
    connect(target: BoardDrop) { board = target; },
    // A new job: its blocks.
    reset() {
      // A job that starts with its only block placed hides the palette and hotkeys.
      sections = ctx.game.job.hideBlocks ? [] : paletteItems(ctx.game);
      items = new Map(sections.flatMap((s) => s.items).map((i) => [i.key, i]));
      renderBar();
      el.innerHTML = '';
      renderList();
    },
    draw() {
      const P = PALETTES[view.scheme];
      for (const [name, colour] of Object.entries({ plate: P.plate, edge: P.edge, ink: P.text, ctor: P.ctor, 'ctor-edge': P.ctorEdge,
        build: P.build, blue: P.blue, self: P.self, 'self-edge': P.selfEdge, floor: P.floor[1], band: P.band, lambda: P.lambda,
        'lambda-edge': P.lambdaEdge, pi: P.pi, match: P.match })) el.style.setProperty(`--block-${name}`, colour);
      for (const b of [...el.querySelectorAll<HTMLButtonElement>('button[data-palette]'), ...bar.querySelectorAll<HTMLButtonElement>('button[data-item]')]) {
        const item = items.get(b.dataset.palette ?? b.dataset.item!);
        b.classList.toggle('active', !!view.placing && !!item && (item.key === 'number'
          ? view.placing.kind === 'const' && /^\d+$/.test(view.placing.name) && !items.has(`const:${view.placing.name}`)
          : same(item.template, view.placing)));
      }
      const sized = !!view.placing && sizesOnPlacement(view.placing);
      ctx.svg.classList.toggle('placing', !!view.placing);
      ctx.svg.classList.toggle('sizing', sized);
      // The layer under the pointer is the one a placed block stands on.
      const { at } = view.carry;
      const layer = view.placing && at ? placementAt(ctx.game, view, at).layer : 0;
      carry.hidden = !view.placing || !at || (layer === 0 && !ctx.game.hasLayerWork);
      carryLayer.textContent = `Layer ${Math.max(0, layer)}`;
      raise.hidden = lower.hidden = true;
      line.textContent = view.placing?.kind === 'build-from' ? 'A click places the Build machine' : view.placing && view.feeding ? sized ? SIZED_FEEDING_LINE : FEEDING_LINE : view.placing ? sized ? SIZING_LINE : PLACING_LINE : '';
    },
  };
}
