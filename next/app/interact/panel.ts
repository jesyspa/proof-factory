// The side panel: the job's text, the check, and the menu.
import type { Game } from '../state.ts';
import { esc } from '../render/text.ts';
import { campaignHTML } from '../../../campaign/text.mjs';
import type { BoardWords } from '../../../campaign/text.mjs';

// The campaign names a level of the board with {canvasLevel}; this editor calls it a deck.
const decks: BoardWords = { level: 'deck', levels: 'decks', name: (n) => `deck ${n}` };
const prose = (s: string) => `<div class="prose">${campaignHTML(s, decks)}</div>`;

export function renderJob(game: Game, el: HTMLElement) {
  const job = game.job;
  const j = game.shifts[game.c].chapter;
  el.innerHTML = `<h2>Job ${game.i + 1}: ${esc(job.title)}</h2><p class="shift">${esc(j.title)}</p>`
    + `<pre class="statement" aria-label="Statement">${esc(job.statement)}</pre>${prose(job.intro)}`;
}

export function renderCheck(game: Game, el: HTMLElement) {
  const { analysis, problems: errors } = game.result.machines.at(-1)!;
  const missing = [...analysis.sockets.values()].flat().filter((s) => s.missing).length;
  let html = '';
  if (game.solved) {
    const outro = game.job.outro;
    const last = game.c === game.shifts.length - 1 && game.i === game.shift.length - 1;
    html += `<div class="solved" role="status">Solved!</div>${outro ? prose(outro) : ''}${last ? '' : '<button id="next-job">Next job</button>'}`;
  } else if (errors.length) {
    html += `<div class="bad" role="status">${errors.length} problem${errors.length === 1 ? '' : 's'}</div><ul class="errors">${errors.map((e, i) => `<li data-error="${i}">${esc(e.message)}</li>`).join('')}</ul>`;
  } else if (missing) {
    html += `<div class="open" role="status">Not finished: ${missing} input${missing === 1 ? '' : 's'} still to wire</div>`;
  } else {
    html += '<div class="open" role="status">Not solved yet</div>';
  }
  if (game.message) html += `<p class="refused">${esc(game.message)}</p>`;
  el.innerHTML = html;
}

export function renderMenu(game: Game, el: HTMLElement) {
  el.innerHTML = game.shifts.map((s, c) => `<h3>Shift ${c + 1}: ${esc(s.chapter.title)}</h3><ol>${s.chapter.levels.map((l, i) => `<li><button data-job="${c}:${i}" class="${game.isSolved(c, i) ? 'done' : ''}${c === game.c && i === game.i ? ' current' : ''}">${esc(l.title)}${game.isSolved(c, i) ? ' ✓' : ''}</button></li>`).join('')}</ol>`).join('');
}
