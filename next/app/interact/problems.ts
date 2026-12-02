import { esc } from '../render/text.ts';
import type { Ctx } from '../view.ts';

export function setupProblems(ctx: Ctx, el: HTMLElement) {
  const { game, view } = ctx;
  el.onclick = (event) => {
    const row = (event.target as Element).closest<HTMLElement>('[data-error]');
    if (!row) return;
    const at = game.result.machines.at(-1)!.problems[Number(row.dataset.error)]?.at;
    if (at?.kind === 'wire') view.selected = { kind: 'wire', id: at.wire };
    else if (at && 'node' in at) view.selected = { kind: 'node', id: at.node };
    ctx.draw();
  };
  return {
    refresh() {
      const { analysis, problems } = game.result.machines.at(-1)!;
      const missing = [...analysis.sockets.values()].flat().filter((s) => s.missing).length;
      let html = '';
      if (game.solved) {
        html = '<div class="solved" role="status">Solved!</div>';
      } else if (problems.length) {
        html = `<div class="bad" role="status">${problems.length} problem${problems.length === 1 ? '' : 's'}</div><ul class="errors">${problems.map((e, i) => `<li data-error="${i}">${esc(e.message)}</li>`).join('')}</ul>`;
      } else if (missing) {
        html = `<div class="open" role="status">Not finished: ${missing} input${missing === 1 ? '' : 's'} still to wire</div>`;
      } else {
        html = '<div class="open" role="status">Not solved yet</div>';
      }
      if (game.message) html += `<p class="refused">${esc(game.message)}</p>`;
      el.innerHTML = html;
    },
  };
}
