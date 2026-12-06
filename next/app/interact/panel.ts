// The job's statement and instructions beside the board.
import { leanHTML } from '../../../campaign/text.mjs';
import type { Game } from '../state.ts';
import { esc } from '../canvas/render.ts';
import { prose } from './dialog.ts';

export function renderJob(game: Game, el: HTMLElement) {
  const job = game.job;
  el.innerHTML = `<h2>Job ${game.i + 1}: ${esc(job.title)}</h2><div class="prose">${prose(job.intro ?? '')}</div>`
    + `<h2>Statement</h2><pre class="statement" aria-label="Statement">${leanHTML(`${job.kind} ${job.id} ${job.statement}`)}</pre>`;
}
