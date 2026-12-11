import { behaviorCopy as copy } from '../../../campaign/behavior.mjs';
import { esc } from '../canvas/render.ts';
import { inlinePictures } from '../canvas/picture.ts';
import type { Game } from '../state.ts';

export function setupBehavior(game: Game, target: HTMLElement) {
  return {
    open() {
      const spec = game.shift.target(game.i);
      target.hidden = !spec || (!spec.goal && !spec.examples.length);
      const claim = spec?.claim ? ` <code>${esc(spec.claim)}</code>` : '';
      const reading = spec?.reading ? ` — “${esc(spec.reading)}”` : '';
      target.innerHTML = target.hidden || !spec ? '' : `<p><b>${copy.goal}</b> ${esc(spec.goal.charAt(0).toLowerCase() + spec.goal.slice(1))}${claim}${reading}</p>`
        + (spec.examples.length ? `<details><summary>${copy.examples}</summary><ul>${spec.examples.map((e) =>
          `<li><code>${inlinePictures(`${e.input} ${'arrow' in e ? '→' : '='} ${e.expected}`)}</code></li>`).join('')}</ul></details>` : '');
    },
  };
}
