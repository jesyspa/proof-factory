// First-use highlights: the controls a job lists in `highlights` pulse until
// the player has used each one more often than the job's starting machine does.
import { numeral } from '../../../core/notation.ts';
import type { Machine } from '../../graph.ts';
import type { Ctx } from '../view.ts';

// How often the machine uses each control, by its name in `highlights`.
// A map or bind zone counts by its implementation block.
export function controlUses(machine: Machine, families: { map?: string[]; bind?: string[] } = {}) {
  const uses = new Map<string, number>();
  const add = (control: string, n = 1) => uses.set(control, (uses.get(control) ?? 0) + n);
  for (const n of machine.nodes) {
    if (n.locked) continue;
    if (n.kind === 'const') {
      const zone = families.map?.includes(n.name) ? 'map' : families.bind?.includes(n.name) ? 'bind' : null;
      add(zone ?? (numeral(n.name) ? 'number' : n.name));
    } else add(n.kind === 'build' ? 'built' : n.kind);
    if (n.kind === 'lambda') add('input', n.ports.length - 1);
    // Campaign λ zones are already blueprints when placed.
    if (n.kind !== 'lambda' && 'blueprint' in n && n.blueprint) add('blueprint');
  }
  return uses;
}

// The highlighted controls the player has yet to use.
export function pendingHighlights(highlights: readonly string[] | undefined, uses: Map<string, number>, before: Map<string, number>) {
  return (highlights ?? []).filter((c) => (uses.get(c) ?? 0) <= (before.get(c) ?? 0));
}

// The page controls that stand for a highlighted name. Controls added by
// other parts of the page can carry `data-control` to be lit.
export function controlSelector(name: string) {
  const palette = name === 'built' ? 'build' : name === 'number' ? 'number' : ['match', 'self', 'lambda', 'pi'].includes(name) ? name : null;
  const own = name === 'blueprint' ? '#blueprint' : name === 'input' ? '#board [data-addport]'
    : name === 'map' || name === 'bind' ? `#palette [data-palette="${name}"], #palette [data-palette^="${name}:"]`
    : `#palette [data-palette="${palette ?? `const:${name}`}"]`;
  return `${own}, [data-control="${name}"]`;
}

export function setupFirstUse(ctx: Ctx, _toolbar: HTMLElement) {
  const { game } = ctx;
  let job = '', before = new Map<string, number>(), pending: string[] = [];
  const families = () => {
    const zones = game.shift.zones[game.i];
    return { map: zones.map?.map((z) => z.name), bind: zones.bind?.map((z) => z.name) };
  };
  return {
    get inputPending() { return pending.includes('input'); },
    refresh() {
      if (job !== game.jobKey()) {
        job = game.jobKey();
        before = controlUses(game.start(), families());
      }
      const uses = controlUses(game.machine, families());
      if (Object.values(game.presentation.layers).some(layer => layer > 0)) uses.set('up', 1);
      pending = game.solved ? [] : pendingHighlights(game.job.highlights, uses, before);
    },
    draw() {
      const lit = new Set(pending.flatMap((c) => [...document.querySelectorAll(controlSelector(c))].filter(el => !el.closest('[hidden]'))));
      for (const el of document.querySelectorAll('.first-use')) if (!lit.has(el)) el.classList.remove('first-use');
      // The block being placed is already chosen.
      for (const el of lit) el.classList.toggle('first-use', !el.classList.contains('active'));
    },
  };
}
