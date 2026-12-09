// The example whose values a def job's board writes on its wires, picked from
// the ones the job gives.
import { exampleInputs, exampleLabel, hasTypeInput, toolInputs, wireValues } from '../../values.ts';
import type { Ctx } from '../view.ts';
import { esc } from '../canvas/render.ts';
import { inlinePictures } from '../canvas/picture.ts';

export function setupExamples({ game, draw }: Ctx, host: HTMLElement) {
  let job = '', chosen = 0;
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
        chosen = 0;
        const { statement, values } = game.shift.level(game.i);
        const examples = hasTypeInput(game.shift, game.i, statement) ? [] : values ?? [];
        const rows = examples.map((row) => exampleLabel(game.shift, game.i, statement, row, game.result.core));
        host.hidden = !rows.some((row) => row);
        host.innerHTML = '<span class="examples-label">Example input on wires</span>' + rows.map((row, k) => `<button type="button" data-example="${k}" title="${esc(row)}">${inlinePictures(row)}</button>`).join('');
        mark();
      }
      const { i, result, machine, shift } = game;
      const next = [job, result, chosen, game.solved];
      if (next.some((v, k) => v !== from[k])) {
        from = next;
        const { statement, values: rows, toolValues = [] } = shift.level(i);
        values = rows && !hasTypeInput(shift, i, statement) ? wireValues(machine, result.machines.at(-1)!, result.core, exampleInputs(shift, i, statement, rows[chosen]),
          game.solved ? toolInputs(shift, i, statement, toolValues) : []) : undefined;
      }
      return values;
    },
  };
}
