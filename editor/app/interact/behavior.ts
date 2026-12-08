import { behaviorCopy as copy } from '../../../campaign/behavior.mjs';
import type { WorkspaceResult } from '../../workspace.ts';
import { esc } from '../canvas/render.ts';
import type { Game } from '../state.ts';

export function setupBehavior(game: Game, target: HTMLElement, feedback: HTMLElement) {
  let previous: WorkspaceResult | undefined;
  return {
    open() {
      const spec = game.shift.target(game.i);
      target.hidden = !spec || (!spec.goal && !spec.examples.length);
      target.innerHTML = target.hidden || !spec ? '' : `<h2>${copy.goal}</h2><p>${esc(spec.goal)}${'claim' in spec ? ` <code>${esc(spec.claim!)}</code>` : ''}</p>`
        + (spec.examples.length ? `<details><summary>${copy.examples}</summary><ul>${spec.examples.map((e) =>
          `<li><code>${esc(`${e.input} ${'arrow' in e ? '→' : '='} ${e.expected}`)}</code></li>`).join('')}</ul></details>` : '');
    },
    refresh() {
      if (previous === game.result) return;
      previous = game.result;
      const verdict = game.result.machines.at(-1)?.verdict;
      let html = '';
      if (game.job.kind === 'def' && !game.solved && verdict?.definition && verdict.lean && !verdict.errors.length) {
        const example = game.shift.counterexample(game.i, game.result);
        if (example) {
          const { input, scope, expected, actual } = example;
          html = `<section class="behavior-failure" aria-label="${copy.wrong}"><h2>${copy.wrong}</h2><dl>${[
            [copy.input, scope ? `${input}\n(${scope})` : input],
            [copy.expected, expected], [copy.actual, actual],
          ].map(([label, value]) => `<dt>${label}</dt><dd><code>${esc(value)}</code></dd>`).join('')}</dl></section>`;
        } else html = `<p class="behavior-failure">${copy.untested}</p>`;
      }
      if (feedback.innerHTML !== html) feedback.innerHTML = html;
    },
  };
}
