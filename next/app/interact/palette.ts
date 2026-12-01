// The palette: the blocks a job allows.
import { blockLabel } from '../../../core/notation.mjs';
import type { Template } from '../../edit.ts';
import type { Game } from '../state.ts';
import { esc } from '../render/text.ts';
import type { Ctx } from '../view.ts';

interface Item { key: string; label: string; template: Template }

export function paletteItems(game: Game): { title: string; items: Item[] }[] {
  const { allows } = game.job;
  const zones = game.shift.zones[game.i];
  const constants = allows.constants.map((name): Item => ({ key: `const:${name}`, label: blockLabel(name), template: { kind: 'const', name } }));
  const structure: Item[] = [];
  if (allows.match) structure.push({ key: 'match', label: 'Match', template: { kind: 'match' } });
  if (allows.self) structure.push({ key: 'self', label: 'Self', template: { kind: 'self' } });
  const functions: Item[] = [];
  if (allows.build) functions.push({ key: 'build', label: 'Build', template: { kind: 'build' } });
  if (allows.lambda) functions.push({ key: 'lambda', label: 'λ zone', template: { kind: 'lambda' } });
  if (allows.pi) functions.push({ key: 'pi', label: 'Π zone', template: { kind: 'pi' } });
  // One zone per container family the job offers, named by its family when there are several.
  for (const kind of ['map', 'bind'] as const) {
    const impls = zones[kind] ?? [];
    for (const impl of impls) {
      const label = `${kind === 'map' ? 'Map' : 'Bind'} zone${impls.length > 1 ? ` (${impl.family})` : ''}`;
      functions.push({ key: impls.length > 1 ? `${kind}:${impl.family}` : kind, label, template: { kind, impl } });
    }
  }
  return [
    { title: 'Blocks', items: constants },
    { title: 'Structure', items: structure },
    { title: 'Functions', items: functions },
  ].filter((s) => s.items.length);
}

export function renderPalette(ctx: Ctx, el: HTMLElement) {
  const sections = paletteItems(ctx.game);
  const numerals = ctx.game.job.allows.numerals;
  el.innerHTML = sections.map((s) => `<h3>${s.title}</h3>${s.items.map((i) => `<button data-palette="${esc(i.key)}" title="${esc(i.label)}">${esc(i.label)}</button>`).join('')}`).join('')
    + (numerals ? `<h3>Numbers</h3><label class="num"><span>Number</span><input id="number" type="number" min="0" value="0" aria-label="Number"></label><button data-palette="number">Place number</button>` : '');
  const items = new Map(sections.flatMap((s) => s.items).map((i) => [i.key, i]));
  const mark = () => {
    for (const b of el.querySelectorAll<HTMLButtonElement>('button[data-palette]')) {
      const item = items.get(b.dataset.palette!);
      b.classList.toggle('active', !!ctx.view.placing && !!item && JSON.stringify(item.template) === JSON.stringify(ctx.view.placing));
    }
  };
  el.onclick = (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>('button[data-palette]');
    if (!b) return;
    const key = b.dataset.palette!;
    const template: Template | undefined = key === 'number'
      ? { kind: 'const', name: String(Math.max(0, Math.floor(Number((el.querySelector('#number') as HTMLInputElement).value) || 0))) }
      : items.get(key)?.template;
    ctx.view.placing = JSON.stringify(ctx.view.placing) === JSON.stringify(template) ? null : template ?? null;
    mark();
    ctx.svg.classList.toggle('placing', !!ctx.view.placing);
  };
  mark();
}
