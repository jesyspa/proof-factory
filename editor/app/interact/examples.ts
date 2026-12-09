// The example whose values a def job's board writes on its wires: one the build
// gets wrong, else one picked from those the job gives. The board marks what
// comes out of it right or wrong.
import { behaviorCopy as copy } from '../../../campaign/behavior.mjs';
import type { Term } from '../../../core/terms.ts';
import { rootOf } from '../../graph.ts';
import { exampleInputs, exampleLabel, readableRows, toolInputs, wireValues } from '../../values.ts';
import type { Ctx } from '../view.ts';
import { esc } from '../canvas/render.ts';
import type { Outcome } from '../canvas/render.ts';
import { inlinePictures, PAGE_INK, parsePicture, pictureWords, sameDrawing } from '../canvas/picture.ts';

export function setupExamples({ game, draw }: Ctx, host: HTMLElement) {
  let job = '', chosen = 0, usable: number[] = [];
  let from: unknown[] = [], values: Map<string, string> | undefined, outcome: Outcome | undefined;
  // The counterexample of the board as checked; it is shown until another example is picked.
  let checked: unknown, failing: ReturnType<typeof game.shift.counterexample> = null;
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
  // The wrong result, in words where its picture looks like the expected one.
  const wrong = ({ expected, actual }: { expected: string; actual: string }, onWire: boolean): Outcome => {
    const [a, b] = [expected, actual].map(parsePicture);
    const alike = a && b && expected !== actual && sameDrawing(a, b, PAGE_INK);
    const shown = (text: string, picture = parsePicture(text)) => alike && picture ? `${text} (${pictureWords(picture)})` : text;
    return { ok: false, lines: [...onWire && !alike ? [] : [shown(actual)], `${copy.expected} ${shown(expected)}`] };
  };
  return {
    // What the shown example gives: right, wrong, or nothing to say yet.
    outcome: () => outcome,
    // The chosen example's values by wire, or undefined for a job without any.
    values() {
      if (job !== game.jobKey()) {
        job = game.jobKey();
        const { statement, values = [] } = game.shift.level(game.i);
        usable = readableRows(game.shift, game.i, statement, game.result.core);
        chosen = usable[0] ?? 0;
        const label = (k: number) => exampleLabel(game.shift, game.i, statement, values[k], game.result.core);
        host.innerHTML = '<span class="examples-label">Example input on pipes</span>' + usable.map((k) => `<button type="button" data-example="${k}" title="${esc(label(k))}">${inlinePictures(label(k))}</button>`).join('');
        mark();
        from = [];
      }
      const { i, result, machine, shift } = game;
      if (checked !== result) {
        checked = result;
        failing = game.solved ? null : shift.counterexample(i, result);
        if (failing) chosen = -1;
        else if (chosen < 0) chosen = usable[0] ?? 0;
        mark();
      }
      const next = [job, result, chosen, game.solved];
      if (next.some((v, k) => v !== from[k])) {
        from = next;
        const { statement, values: rows = [], toolValues = [] } = shift.level(i);
        const run = (inputs: Map<string, Term>, fed: Term[]) => wireValues(machine, result.machines.at(-1)!, result.core, inputs, fed);
        const on = (k: number) => run(exampleInputs(shift, i, statement, rows[k]), game.solved ? toolInputs(shift, i, statement, toolValues) : []);
        const delivered = machine.wires.find((w) => w.to.node === rootOf(machine)!.id && w.to.port.kind === 'result');
        const onWire = () => !!delivered && !!values?.has(delivered.id);
        if (chosen < 0 && failing) {
          const { args } = failing, docks = shift.boardTerms(i, statement, '_').docks;
          const placed = args && args.length >= docks.length;
          values = placed ? run(new Map(docks.map((d, k) => [d.name, args[k]])), args.slice(docks.length)) : undefined;
          outcome = wrong(failing, onWire());
          // Inputs that are not on the wires are said beside the result.
          if (!placed) outcome.lines.unshift(`${copy.for} ${failing.input}${failing.scope ? ` (${failing.scope})` : ''}`);
        } else {
          values = usable.length ? on(chosen) : undefined;
          const found = usable.length ? shift.outcome(i, result, rows[chosen]) : null;
          outcome = found ? found.ok ? { ok: true, lines: [] } : wrong(found as { expected: string; actual: string }, onWire())
            : !game.solved && result.machines.at(-1)!.verdict.definition && shift.level(i).kind === 'def'
              && !result.machines.at(-1)!.verdict.errors.length && !failing ? { ok: false, lines: [copy.untested] } : undefined;
        }
        // Choosing among examples is offered only when it changes what the board shows.
        const shown = new Set(usable.map((k) => JSON.stringify([...on(k)].sort())));
        host.hidden = shown.size < 2 && !(failing && usable.length);
      }
      return values;
    },
  };
}
