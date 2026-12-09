import { behaviorCopy as copy } from '../../../campaign/behavior.mjs';
import type { WorkspaceResult } from '../../workspace.ts';
import { esc } from '../canvas/render.ts';
import { inlinePictures, PAGE_INK, parsePicture, pictureWords, sameDrawing } from '../canvas/picture.ts';
import type { Game } from '../state.ts';

export function setupBehavior(game: Game, target: HTMLElement, feedback: HTMLElement) {
  let previous: WorkspaceResult | undefined;
  return {
    open() {
      const spec = game.shift.target(game.i);
      target.hidden = !spec || (!spec.goal && !spec.examples.length);
      target.innerHTML = target.hidden || !spec ? '' : `<h2>${copy.goal}</h2><p>${esc(spec.goal)}${'claim' in spec ? ` <code>${esc(spec.claim!)}</code>` : ''}</p>`
        + (spec.examples.length ? `<details><summary>${copy.examples}</summary><ul>${spec.examples.map((e) =>
          `<li><code>${inlinePictures(`${e.input} ${'arrow' in e ? '→' : '='} ${e.expected}`)}</code></li>`).join('')}</ul></details>` : '');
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
          // Two values that draw alike are told apart by their words.
          const [a, b] = [expected, actual].map(parsePicture);
          const alike = a && b && expected !== actual && sameDrawing(a, b, PAGE_INK);
          const shown = (text: string, picture = parsePicture(text)) => inlinePictures(text) + (alike && picture ? `<br>${esc(pictureWords(picture))}` : '');
          html = `<section class="behavior-failure" aria-label="${copy.wrong}"><h2>${copy.wrong}</h2><dl>${[
            [copy.input, inlinePictures(scope ? `${input}\n(${scope})` : input)],
            [copy.expected, shown(expected)], [copy.actual, shown(actual)],
          ].map(([label, value]) => `<dt>${label}</dt><dd><code>${value}</code></dd>`).join('')}</dl></section>`;
        } else html = `<p class="behavior-failure">${copy.untested}</p>`;
      }
      if (feedback.innerHTML !== html) feedback.innerHTML = html;
    },
  };
}
