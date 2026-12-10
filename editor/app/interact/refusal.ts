// Why an action was refused, said briefly on the board where the player is
// looking: by the pointer, or by the focused part when a key did it.
import type { Game } from '../state.ts';
import { rich } from './problems.ts';

const SHOWN_MS = 4000, GAP = 14;

export function setupRefusal(game: Game, svg: SVGSVGElement, note: HTMLElement) {
  let pointer: { x: number; y: number } | undefined, byKey = false, timer = 0;
  const hide = () => { note.hidden = true; clearTimeout(timer); };
  const follow = (e: PointerEvent) => { pointer = { x: e.clientX, y: e.clientY }; };
  addEventListener('pointerup', follow, true);
  addEventListener('pointerdown', (e) => { follow(e); byKey = false; hide(); }, true);
  addEventListener('keydown', () => { byKey = true; hide(); }, true);
  const spot = () => {
    if (!byKey && pointer) return pointer;
    const focused = document.activeElement;
    const r = (focused && focused !== svg && svg.contains(focused) ? focused : svg).getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  };
  return {
    // Takes the game's message, so that a repeated refusal shows again.
    refresh() {
      if (!game.message) return;
      note.innerHTML = rich(game.message);
      game.message = '';
      note.hidden = false;
      const { x, y } = spot(), w = note.offsetWidth, h = note.offsetHeight;
      note.style.left = `${Math.max(8, Math.min(x - w / 2, innerWidth - w - 8))}px`;
      note.style.top = `${y - h - GAP < 8 ? y + GAP : y - h - GAP}px`;
      clearTimeout(timer);
      timer = window.setTimeout(hide, SHOWN_MS);
    },
  };
}
