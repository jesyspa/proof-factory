import { leanHTML } from '../../campaign/text.mjs';
import { printLocalSignature } from '../../core/lean.ts';
import { samePort } from '../graph.ts';
import type { NodeId } from '../graph.ts';
import { constantLean } from '../workspace.ts';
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

export function renderSelectionLean(game: Game, id: NodeId | null, el: HTMLElement) {
  const text = id === null ? undefined : selectionLean(game, id);
  el.hidden = !text;
  el.querySelector('pre')!.innerHTML = text ? leanHTML(text) : '';
}

export function renderLean(game: Game, el: HTMLElement) {
  const { text, ok } = game.lean();
  el.innerHTML = `<pre id="lean-text" class="lean-block">${leanHTML(text)}</pre><button id="copy-lean"${ok ? '' : ' disabled'}>Copy</button>`;
}

export async function copyLean(game: Game): Promise<boolean> {
  const { text, ok } = game.lean();
  if (!ok) return false;
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}
