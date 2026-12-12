// The example whose values a def job's board writes on its wires: one the build
// gets wrong, else one picked from those the job gives. The board marks what
// comes out of it right or wrong.
import { behaviorCopy as copy } from '../../../campaign/behavior.mjs';
import type { Term } from '../../../core/terms.ts';
import { rootOf } from '../../graph.ts';
import { exampleInputs, exampleLabel, inputsLabel, pickedExampleLabel, readableRows, toolInputs, wireValues } from '../../values.ts';
import type { Ctx } from '../view.ts';
import { esc } from '../canvas/render.ts';
import type { Outcome } from '../canvas/render.ts';
import { toScreen } from '../camera.ts';
import type { Camera } from '../camera.ts';
import { clearArea, PICKER_GAP } from './toolbar.ts';
import { inlinePictures, PAGE_INK, parsePicture, pictureWords, sameDrawing } from '../canvas/picture.ts';

// `clear` is the part of the board no panel covers.
export function setupExamples({ game, draw, svg }: Ctx, host: HTMLElement, clear = () => clearArea(svg)) {
  let job = '', chosen = 0, usable: number[] = [];
  // The button standing for the counterexample: the given example with its
  // inputs, else -1, a button of its own where it has a label.
  let standing = -1, own = '';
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
      button.setAttribute('aria-pressed', String(Number(button.dataset.example) === (chosen < 0 ? standing : chosen)));
  };
  const button = (k: number, label: string) => `<button type="button" data-example="${k}" title="${esc(label)}">${inlinePictures(label)}</button>`;
  const labelOf = (k: number, authored: boolean) => {
    const { statement, values = [] } = game.shift.level(game.i);
    return authored ? pickedExampleLabel(game.shift, game.i, statement, values[k], k, game.result.core)
      : exampleLabel(game.shift, game.i, statement, values[k], game.result.core);
  };
  const list = () => {
    standing = -1; own = '';
    if (failing) {
      const { statement } = game.shift.level(game.i), docks = game.shift.boardTerms(game.i, statement, '_').docks;
      const { args, input } = failing;
      const label = args && args.length >= docks.length
        ? inputsLabel(game.shift, game.i, statement, new Map(docks.map((d, k) => [d.name, args[k]])), game.result.core) : input;
      standing = usable.find((k) => labelOf(k, false) === label) ?? -1;
      if (standing < 0 && docks.length) own = label;
    }
    host.innerHTML = '<span class="examples-label">Example input on pipes</span>'
      + usable.map((k) => button(k, labelOf(k, true))).join('') + (own && button(-1, own));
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
    // Stands the picker just above the board's inputs, and in the open part of
    // the view when they are out of it.
    place(camera: Camera) {
      if (host.hidden) return;
      const root = game.scene.nodes[0];
      const pills = root.plugs.flatMap((q) => q.outlet?.kind === 'port' && q.pill ? [q.pill] : []);
      const across = pills.length ? pills : [root];
      const middle = (Math.min(...across.map((r) => r.x)) + Math.max(...across.map((r) => r.x + r.w))) / 2;
      const at = toScreen(camera, middle, root.y), board = svg.getBoundingClientRect(), open = clear();
      const within = (v: number, from: number, to: number) => Math.max(from, Math.min(v, to));
      host.style.maxWidth = `${board.width - open.left - open.right}px`;
      const { offsetWidth: w, offsetHeight: h } = host;
      host.style.left = `${board.left + within(at.x - w / 2, open.left, board.width - open.right - w)}px`;
      host.style.top = `${board.top + within(at.y - h - PICKER_GAP, open.top, board.height - open.bottom - h)}px`;
    },
    // The chosen example's values by wire, or undefined for a job without any.
    values() {
      if (job !== game.jobKey()) {
        job = game.jobKey();
        usable = readableRows(game.shift, game.i, game.shift.level(game.i).statement, game.result.core);
        chosen = usable[0] ?? 0;
        checked = undefined;
        from = [];
      }
      const { i, result, machine, shift } = game;
      if (checked !== result) {
        checked = result;
        failing = game.solved ? null : shift.counterexample(i, result);
        if (failing) chosen = -1;
        else if (chosen < 0) chosen = usable[0] ?? 0;
        list();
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
        host.hidden = shown.size < 2 && !(failing && (usable.length || own));
      }
      return values;
    },
  };
}
