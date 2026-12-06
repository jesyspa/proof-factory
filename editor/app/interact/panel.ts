// The job's instructions beside the board.
import type { Game } from '../state.ts';
import { esc } from '../canvas/render.ts';
import { prose } from './dialog.ts';

export function renderJob(game: Game, el: HTMLElement) {
  const job = game.job;
  el.hidden = !job.intro;
  el.innerHTML = `<h2>Job ${game.i + 1}: ${esc(job.title)}</h2><div class="prose">${prose(job.intro ?? '')}</div>`;
}
