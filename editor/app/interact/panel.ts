// The job's instructions beside the board.
import type { Game } from '../state.ts';
import { prose } from './dialog.ts';

export function renderJob(game: Game, el: HTMLElement) {
  const job = game.job;
  el.hidden = !job.intro;
  el.innerHTML = `<div class="prose">${prose(job.intro ?? '')}</div>`;
}
