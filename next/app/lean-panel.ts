// The Lean export: the checked program, or why there is none yet.
import type { Game } from './state.ts';
import { esc } from './render/text.ts';

export function renderLean(game: Game, el: HTMLElement) {
  const { text, ok } = game.lean();
  el.innerHTML = `<h3>Lean</h3><pre id="lean-text" class="${ok ? '' : 'draft'}">${esc(text)}</pre><button id="copy-lean"${ok ? '' : ' disabled'}>Copy</button>`;
}

export async function copyLean(game: Game): Promise<boolean> {
  const { text, ok } = game.lean();
  if (!ok) return false;
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}
