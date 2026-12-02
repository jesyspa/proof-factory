// The job's statement and instructions beside the board.
import type { Game } from '../state.ts';
import { esc } from '../render/text.ts';
import { prose } from './dialog.ts';

export function renderJob(game: Game, el: HTMLElement) {
  const job = game.job;
  el.innerHTML = `<h2>Job ${game.i + 1}: ${esc(job.title)}</h2><div class="prose">${prose(job.intro)}</div>`
    + `<pre class="statement" aria-label="Statement">${esc(job.statement)}</pre>`;
}
