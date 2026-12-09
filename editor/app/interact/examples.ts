// The example whose values a def job's board writes on its wires, picked from
// the ones the job gives.
import { exampleInputs, exampleLabel, readableRows, toolInputs, wireValues } from '../../values.ts';
import type { Ctx } from '../view.ts';
import { esc } from '../canvas/render.ts';
import { inlinePictures } from '../canvas/picture.ts';

export function setupExamples({ game, draw }: Ctx, host: HTMLElement) {
  let job = '', chosen = 0, usable: number[] = [];
  let from: unknown[] = [], values: Map<string, string> | undefined;
  host.addEventListener('click', (event) => {
    const pressed = (event.target as Element).closest<HTMLElement>('[data-example]');
    if (!pressed) return;
    chosen = Number(pressed.dataset.example);
    mark();
    draw();
  });
  const mark = () => {
    for (const button of host.querySelectorAll<HTMLElement>('[data-example]'))
      button.setAttribute('aria-pressed', String(Number(button.dataset.example) === chosen));
  };
  return {
    // The chosen example's values by wire, or undefined for a job without any.
    values() {
      if (job !== game.jobKey()) {
        job = game.jobKey();
        const { statement, values = [] } = game.shift.level(game.i);
        usable = readableRows(game.shift, game.i, statement, game.result.core);
        chosen = usable[0] ?? 0;
        const label = (k: number) => exampleLabel(game.shift, game.i, statement, values[k], game.result.core);
        host.innerHTML = '<span class="examples-label">Example input on wires</span>' + usable.map((k) => `<button type="button" data-example="${k}" title="${esc(label(k))}">${inlinePictures(label(k))}</button>`).join('');
        mark();
        from = [];
      }
      const { i, result, machine, shift } = game;
      const next = [job, result, chosen, game.solved];
      if (next.some((v, k) => v !== from[k])) {
        from = next;
        const { statement, values: rows = [], toolValues = [] } = shift.level(i);
        const on = (k: number) => wireValues(machine, result.machines.at(-1)!, result.core, exampleInputs(shift, i, statement, rows[k]),
          game.solved ? toolInputs(shift, i, statement, toolValues) : []);
        values = usable.length ? on(chosen) : undefined;
        // Choosing among examples is offered only when it changes what the board shows.
        const shown = new Set(usable.map((k) => JSON.stringify([...on(k)].sort())));
        host.hidden = shown.size < 2;
      }
      return values;
    },
  };
}
