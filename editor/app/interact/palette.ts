// The palette: the blocks a job allows, grouped as in the old editor, with
// digit shortcuts and a line that says how placing works.
import { blockLabel, blockSymbol } from '../../../core/notation.ts';
import type { Template } from '../../edit.ts';
import type { Game } from '../state.ts';
import { esc } from '../canvas/render.ts';
import type { Ctx } from '../view.ts';
import { placementAt } from './placement.ts';
import { parseSocket, pendingPlug } from './wire.ts';

export interface Item { key: string; label: string; symbol?: string; lean?: string; template: Template; shortcut?: string }
export interface Section { title: string; family?: boolean; items: Item[] }

const DIGITS = '1234567890';
const TOOL_KEYS: Record<string, string> = { build: '1', lambda: '2', match: '3', self: '4', number: '5', pi: '6', map: '7', bind: '8' };
export const PLACING_LINE = 'Click in the machine to place (Shift keeps placing)';

const family = (name: string) => name.includes('.') ? name.split('.')[0] : null;

// Blocks without a family and Number, each family of blocks, Structure, then
// Functions. A tool has the same digit in every job (TOOL_KEYS); the job's
// constants take Shift+1–0 in palette order. A second Map or Bind family has none.
export function paletteItems(game: Game): Section[] {
  const { allows } = game.job;
  const zones = game.shift.zones[game.i];
  const constant = (name: string): Item => ({
    key: `const:${name}`, label: blockLabel(name), symbol: blockSymbol(name), ...(blockLabel(name) !== name ? { lean: name } : {}), template: { kind: 'const', name: game.shift.blockName(game.i, name) },
  });
  const groups = Map.groupBy(allows.constants, family);
  const blocks = (groups.get(null) ?? []).map(constant);
  if (allows.numerals) blocks.push({ key: 'number', label: 'Number', template: { kind: 'const', name: '0' } });
  const structure: Item[] = [];
  if (allows.match) structure.push({ key: 'match', label: 'Match', template: { kind: 'match' } });
  if (allows.self) structure.push({ key: 'self', label: 'Self', template: { kind: 'self' } });
  const functions: Item[] = [];
  if (allows.build) functions.push({ key: 'build', label: 'Build', template: { kind: 'build' } });
  if (allows.lambda) functions.push({ key: 'lambda', label: 'λ zone', template: { kind: 'lambda', blueprint: allows.blueprint } });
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
  const all = sections.flatMap((s) => s.items);
  for (const item of all) item.shortcut = TOOL_KEYS[item.key];
  all.filter((i) => i.key.startsWith('const:')).slice(0, DIGITS.length)
    .forEach((item, i) => { item.shortcut = `Shift+${DIGITS[i]}`; });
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

export function setupPalette(ctx: Ctx, el: HTMLElement, line: HTMLElement) {
  const { view } = ctx;
  const carry = document.querySelector<HTMLElement>('#carry')!;
  const carryLayer = carry.querySelector<HTMLElement>('#carry-layer')!;
  const raise = carry.querySelector<HTMLButtonElement>('#carry-raise')!, lower = carry.querySelector<HTMLButtonElement>('#carry-lower')!;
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
      const button = (i: Item) => `<button data-palette="${esc(i.key)}" title="${esc(i.shortcut ? `${i.lean ?? i.label} (${i.shortcut})` : i.lean ?? i.label)}"`
        + `${i.shortcut ? ` aria-keyshortcuts="${i.shortcut}"` : ''}><span>${esc(i.symbol ? `${i.symbol} ${i.label}` : i.label)}</span>`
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
      // The layer under the pointer is the one a placed block stands on.
      const { at } = view.carry;
      const layer = view.placing && at ? placementAt(ctx.game, view, at).layer : 0;
      carry.hidden = !view.placing || !at || (layer === 0 && !ctx.game.hasLayerWork);
      carryLayer.textContent = `Layer ${Math.max(0, layer)}`;
      raise.hidden = lower.hidden = true;
      line.textContent = view.placing?.kind === 'build-from' ? 'Click where the Build goes' : view.placing && view.feeding ? FEEDING_LINE : view.placing ? PLACING_LINE : '';
    },
  };
}
