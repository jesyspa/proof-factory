import { leanHTML } from '../../campaign/text.mjs';
import { printLocalSignature } from '../../core/lean.ts';
import { samePort } from '../graph.ts';
import type { NodeId } from '../graph.ts';
import { constantLean } from '../workspace.ts';
import { prose } from './interact/dialog.ts';
import type { Game } from './state.ts';

export function selectionLean(game: Game, id: NodeId): string | undefined {
  const node = game.machine.nodes.find(n => n.id === id);
  const { core } = game.result;
  try {
    if (node?.kind === 'const') return constantLean(game.result, node.name);
    if (node?.kind !== 'build') return;
    const wire = game.machine.wires.find(w => w.to.node === id && w.to.port.kind === 'fn');
    if (!wire) return;
    const { outlets, metas } = game.analysis;
    const fn = outlets.get(wire.from.node)?.find(o => samePort(o.outlet, wire.from.port));
    if (!fn?.type || metas.hasMeta(fn.type)) return;
    const type = metas.instantiate(fn.type);
    if (core.whnf(type).tag !== 'pi') return;
    const source = fn.value?.tag === 'var' ? fn.value : undefined;
    return printLocalSignature(core, type, source ? metas.scope(source, type) : metas.scope(type), source);
  } catch {
    // Incomplete or invalid blocks need not have printable Lean.
    return;
  }
}

export const leanNoteHTML = (game: Game): string => prose(game.job.leanNote ?? '');

function renderLeanNote(game: Game, el: HTMLElement) {
  el.hidden = !game.job.leanNote;
  el.querySelector('.prose')!.innerHTML = leanNoteHTML(game);
}

function renderSelectionLean(game: Game, id: NodeId | null, el: HTMLElement) {
  const text = id === null ? undefined : selectionLean(game, id);
  el.hidden = !text;
  el.querySelector('pre')!.innerHTML = text ? leanHTML(text) : '';
}

function renderLean(game: Game, el: HTMLElement) {
  const { text, ok } = game.lean();
  el.innerHTML = `<pre id="lean-text" class="lean-block">${leanHTML(text)}</pre><button id="copy-lean"${ok ? '' : ' disabled'}>Copy</button>`;
}

export function setupLeanPanel(game: Game, button: HTMLButtonElement, panel: HTMLElement, program: HTMLElement,
  block: HTMLElement, note: HTMLElement, selectedId: () => NodeId | null) {
  let stale = true;
  let shownId: NodeId | null = null;
  function draw() {
    if (panel.hidden || !game.opened) return;
    const id = selectedId();
    if (stale) { renderLean(game, program); renderLeanNote(game, note); }
    if (stale || id !== shownId) renderSelectionLean(game, id, block);
    stale = false;
    shownId = id;
  }
  function setOpen(open: boolean) {
    panel.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    if (open) draw();
  }
  button.onclick = () => setOpen(Boolean(panel.hidden));
  program.onclick = async (e) => {
    if ((e.target as Element).id !== 'copy-lean') return;
    const { text, ok } = game.lean();
    if (ok) {
      try { await navigator.clipboard.writeText(text); } catch { /* Clipboard unavailable. */ }
    }
  };
  return { draw, invalidate: () => { stale = true; }, close: () => setOpen(false) };
}
