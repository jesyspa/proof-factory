// The side panel: the job's text, the check, and the menu.
import type { Game } from '../state.ts';
import { esc } from '../render/text.ts';

// The campaign names a level of the board with {canvasLevel}; this editor calls it a deck.
const words = (s: string) => s.replace(/\{canvasLevel(?::(\d+)|(s))?\}/g, (_, n, plural) => (n ? `deck ${n}` : plural ? 'decks' : 'deck'));
// `code` spans and paragraphs, nothing else.
export const inline = (s: string) => esc(words(s)).replace(/`([^`]+)`/g, '<code>$1</code>');
export const paragraphs = (s: string) => s.split(/\n\n+/).filter((p) => !p.startsWith('```')).map((p) => `<p>${inline(p)}</p>`).join('');

export function renderJob(game: Game, el: HTMLElement) {
  const job = game.job as typeof game.job & { intro?: string; outro?: string };
  const j = game.shifts[game.c].chapter;
  el.innerHTML = `<h2>Job ${game.i + 1}: ${esc(job.title)}</h2><p class="shift">${esc(j.title)}</p>`
    + `<pre class="statement" aria-label="Statement">${esc(job.statement)}</pre>${paragraphs(job.intro ?? '')}`;
}

export function renderCheck(game: Game, el: HTMLElement) {
  const elab = game.result.machines.at(-1)!.elaboration;
  const errors = elab.errors;
  const missing = [...elab.sockets.values()].flat().filter((s) => s.missing).length;
  let html = '';
  if (game.solved) {
    const outro = (game.job as { outro?: string }).outro;
    const last = game.c === game.shifts.length - 1 && game.i === game.shift.length - 1;
    html += `<div class="solved" role="status">Solved!</div>${outro ? paragraphs(outro) : ''}${last ? '' : '<button id="next-job">Next job</button>'}`;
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
