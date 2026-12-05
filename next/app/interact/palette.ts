// The palette: the blocks a job allows, grouped as in the old editor, with
// digit shortcuts and a line that says how placing works.
import { blockLabel } from '../../../core/notation.mjs';
import type { Template } from '../../edit.ts';
import type { Game } from '../state.ts';
import { esc } from '../render/text.ts';
import type { Ctx } from '../view.ts';
import { MAX_DECK, portDeck } from '../decks.ts';
import { carriedDeck, floorAt, zoneAt } from './zones.ts';
import { parseSocket, pendingPlug } from './wire.ts';

export interface Item { key: string; label: string; template: Template; shortcut?: string }
export interface Section { title: string; family?: boolean; items: Item[] }

const DIGITS = '1234567890';
export const PLACING_LINE = 'Click in the machine to place (Shift keeps placing)';

const family = (name: string) => name.includes('.') ? name.split('.')[0] : null;

// Blocks without a family and Number, each family of blocks, Structure, then
// Functions. The first twenty buttons take 1–0, then Shift+1–0.
export function paletteItems(game: Game): Section[] {
  const { allows } = game.job;
  const zones = game.shift.zones[game.i];
  const constant = (name: string): Item => ({ key: `const:${name}`, label: blockLabel(name), template: { kind: 'const', name } });
  const groups = Map.groupBy(allows.constants, family);
  const blocks = (groups.get(null) ?? []).map(constant);
  if (allows.numerals) blocks.push({ key: 'number', label: 'Number', template: { kind: 'const', name: '0' } });
  const structure: Item[] = [];
  if (allows.match) structure.push({ key: 'match', label: 'Match', template: { kind: 'match' } });
  if (allows.self) structure.push({ key: 'self', label: 'Self', template: { kind: 'self' } });
  const functions: Item[] = [];
  if (allows.build) functions.push({ key: 'build', label: 'Build', template: { kind: 'build' } });
  if (allows.lambda) functions.push({ key: 'lambda', label: 'λ zone', template: { kind: 'lambda', blueprint: true } });
  if (allows.pi) functions.push({ key: 'pi', label: 'Π zone', template: { kind: 'pi' } });
  // One zone per container family the job offers, named by its family when there are several.
  for (const kind of ['map', 'bind'] as const) {
    const impls = zones[kind] ?? [];
    for (const impl of impls) {
      const label = `${kind === 'map' ? 'Map' : 'Bind'} zone${impls.length > 1 ? ` (${impl.family})` : ''}`;
      functions.push({ key: impls.length > 1 ? `${kind}:${impl.family}` : kind, label, template: { kind, impl } });
    }
  }
  const sections: Section[] = [
    { title: 'Blocks', items: blocks },
    ...[...groups].filter(([name]) => name).map(([name, names]): Section => ({ title: name!, family: true, items: names.map(constant) })),
    { title: 'Structure', items: structure },
    { title: 'Functions', items: functions },
  ].filter((s) => s.items.length);
  sections.flatMap((s) => s.items).slice(0, 2 * DIGITS.length)
    .forEach((item, i) => { item.shortcut = `${i >= DIGITS.length ? 'Shift+' : ''}${DIGITS[i % DIGITS.length]}`; });
  return sections;
}

// The palette item a key press chooses, if any.
export function shortcutItem(sections: Section[], e: { key: string; code: string; shiftKey: boolean }) {
  const digit = e.shiftKey ? e.code.match(/^Digit([0-9])$/)?.[1] : e.key;
  if (!digit || digit.length !== 1 || !DIGITS.includes(digit)) return undefined;
  const shortcut = `${e.shiftKey ? 'Shift+' : ''}${digit}`;
  return sections.flatMap((s) => s.items).find((i) => i.shortcut === shortcut);
}

export const FEEDING_LINE = 'Click in the machine to place the block that feeds the socket';

const same = (a: Ctx['view']['placing'], b: Ctx['view']['placing']) => JSON.stringify(a) === JSON.stringify(b);

// Raises or lowers what is being placed or dragged.
export function raiseCarried(ctx: Ctx, delta: number) {
  const { view } = ctx;
  if (view.feeding || (!view.placing && !view.moving)) return;
  view.carry.raise = Math.max(view.placing ? 0 : -MAX_DECK, Math.min(MAX_DECK, view.carry.raise + delta));
  ctx.draw();
}

export function setupPalette(ctx: Ctx, el: HTMLElement, line: HTMLElement) {
  const { view } = ctx;
  const carry = document.querySelector<HTMLElement>('#carry')!;
  const carryDeck = carry.querySelector<HTMLElement>('#carry-deck')!;
  const raise = carry.querySelector<HTMLButtonElement>('#carry-raise')!, lower = carry.querySelector<HTMLButtonElement>('#carry-lower')!;
  raise.onclick = () => raiseCarried(ctx, 1);
  lower.onclick = () => raiseCarried(ctx, -1);
  let sections: Section[] = [];
  let items = new Map<string, Item>();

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

  el.onclick = (e) => {
    const item = items.get((e.target as Element).closest<HTMLElement>('button[data-palette]')?.dataset.palette ?? '');
    if (item) choose(item);
  };
  // A new value re-arms Number when it is chosen.
  el.oninput = () => { const n = items.get('number'); if (n && view.placing?.kind === 'const' && /^\d+$/.test(view.placing.name)) { view.placing = template(n); ctx.draw(); } };
  addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]')) return;
    if ((e.target as Element).closest?.('input, textarea, select, [contenteditable]')) return;
    const item = shortcutItem(sections, e);
    if (!item && e.key.toLowerCase() !== 'p') return;
    e.preventDefault();
    if (e.repeat) return;
    if (item) choose(item);
    else el.querySelector<HTMLElement>('button')?.focus();
  });

  return {
    // A new job: its blocks.
    reset() {
      sections = paletteItems(ctx.game);
      items = new Map(sections.flatMap((s) => s.items).map((i) => [i.key, i]));
      const button = (i: Item) => `<button data-palette="${esc(i.key)}" title="${esc(i.shortcut ? `${i.label} (${i.shortcut})` : i.label)}"`
        + `${i.shortcut ? ` aria-keyshortcuts="${i.shortcut}"` : ''}><span>${esc(i.label)}</span>`
        + `${i.shortcut ? `<kbd aria-hidden="true">${i.shortcut.replace('Shift+', '⇧')}</kbd>` : ''}</button>`
        + (i.key === 'number' ? '<label class="num"><span>Value</span><input id="number" type="number" min="0" value="0" aria-label="Number value"></label>' : '');
      el.innerHTML = sections.map((s) => s.family
        ? `<details open><summary>${esc(s.title)}</summary>${s.items.map(button).join('')}</details>`
        : `<h3>${esc(s.title)}</h3>${s.items.map(button).join('')}`).join('');
    },
    draw() {
      for (const b of el.querySelectorAll<HTMLButtonElement>('button[data-palette]')) {
        const item = items.get(b.dataset.palette!);
        b.classList.toggle('active', !!view.placing && !!item && (item.key === 'number'
          ? view.placing.kind === 'const' && /^\d+$/.test(view.placing.name) && !items.has(`const:${view.placing.name}`)
          : same(item.template, view.placing)));
      }
      ctx.svg.classList.toggle('placing', !!view.placing);
      const { scene } = ctx.game, { at, raise: up } = view.carry;
      const zone = view.placing && at && zoneAt(scene, at.x, at.y);
      const deck = view.feeding ? portDeck(ctx.game.decks, view.feeding.node, view.feeding.port) : view.placing ? carriedDeck(view, zone ? floorAt(scene, zone, at) : 0)
        : view.moving ? (scene.byId.get(view.moving.chain[0])?.deck ?? 0) + up : 0;
      carry.hidden = (!view.placing && !view.moving) || (!up && deck === 0 && !ctx.game.hasDeckWork);
      carryDeck.textContent = `Deck ${Math.max(0, deck)}`;
      raise.hidden = lower.hidden = !!view.feeding;
      raise.disabled = deck >= MAX_DECK;
      lower.disabled = !!view.placing && up <= 0;
      line.textContent = view.placing?.kind === 'build-from' ? 'Click where the Build goes' : view.placing && view.feeding ? FEEDING_LINE : view.placing ? PLACING_LINE : '';
    },
  };
}
