import { MAX_SCALE, MIN_SCALE } from '../camera.ts';
import { assignDecks, deckOf, openingDeck, portDeck } from '../decks.ts';
import type { DeckMode } from '../decks.ts';
import { rootOf } from '../../graph.ts';
import type { Machine, PortId } from '../../graph.ts';
import type { Ctx } from '../view.ts';
import type { PlaytestCount } from './playtest.ts';
import { fitCamera, fitInputCamera, zoomPreset } from './drag.ts';

// The locked statement can use upper decks even in a ground-only job.
function highestEditableDeck(machine: Machine, decks: ReturnType<typeof assignDecks>) {
  return Math.max(0, ...machine.nodes.filter(n => !n.locked).map(n => deckOf(decks, n.id)),
    ...machine.wires.filter(w => !w.locked).map(w => portDeck(decks, w.from.node, w.from.port)));
}

function referenceOpening(ctx: Ctx) {
  const { game } = ctx;
  const machine = game.shift.machine(game.i, { solution: true, locked: true });
  const decks = assignDecks(machine, game.shift.check(game.i, machine).machines.at(-1)!.analysis);
  const root = rootOf(machine)!.id;
  const ports = new Set<PortId>();
  let inputDeck = 0;
  // Count body wires, not the locked statement's use of the same inputs.
  for (const { from, locked } of machine.wires) {
    if (locked || from.port.kind !== 'port') continue;
    inputDeck = Math.max(inputDeck, portDeck(decks, from.node, from.port));
    if (from.node === root) ports.add(from.port.port);
  }
  return { upper: highestEditableDeck(machine, decks), inputDeck, ports };
}

const MODE_KEY = 'proof-factory-next:deck-mode';
function preferredMode(): DeckMode | undefined {
  try {
    const mode = localStorage.getItem(MODE_KEY);
    if (mode === 'side' || mode === 'terraces') return mode;
  } catch { /* Storage is optional. */ }
}

export function setupToolbar(ctx: Ctx, el: HTMLElement, count: (key: PlaytestCount) => void) {
  const { game, view, svg } = ctx;
  const button = (id: string) => el.querySelector<HTMLButtonElement>(`#${id}`)!;
  const undo = button('undo'), redo = button('redo');
  const down = button('deck-down'), up = button('deck-up'), all = button('deck-all');
  const readout = el.querySelector<HTMLElement>('#zoom-percent')!;
  const deckNumber = el.querySelector<HTMLElement>('#deck-number')!;
  const less = button('zoom-out'), more = button('zoom-in');
  const decks = el.querySelector<HTMLElement>('#decks')!;
  const hall = el.querySelector<HTMLButtonElement>('[data-mode="side"]')!;
  const terraces = el.querySelector<HTMLButtonElement>('[data-mode="terraces"]')!;
  let job = '', opening: ReturnType<typeof referenceOpening>;
  let highest = 0, lastDeck = 0;
  let choice = preferredMode();
  let hallCamera: typeof view.camera | undefined;
  function openingForJob() {
    if (job !== game.jobKey()) { job = game.jobKey(); opening = referenceOpening(ctx); }
    return opening;
  }
  function frameOpening() {
    const { inputDeck, ports } = openingForJob();
    const { scene, machine } = game;
    const root = scene.byId.get(rootOf(machine)!.id)!;
    const inputs = root.rows.filter(r => r.outlet?.kind === 'port' && ports.has(r.outlet.port));
    view.focus = lastDeck = game.deckMode === 'side' ? 0 : inputDeck
      ? Math.max(inputDeck, ...inputs.map(r => r.deck)) : openingDeck(machine, scene.decks);
    if (game.deckMode === 'terraces' && inputDeck && fitInputCamera(ctx, inputs)) return;
    fitCamera(ctx);
  }

  function field(show: boolean) {
    if ((view.focus === null) === show) return;
    count('allLevelsToggles');
    if (show) {
      hallCamera = view.camera;
      view.focus = null;
      fitCamera(ctx, true);
    } else {
      view.wiring = view.preview = null;
      view.selected = null;
      view.focus = 0;
      if (hallCamera) view.camera = hallCamera;
    }
    ctx.refresh();
  }
  function mode(next: DeckMode) {
    choice = next;
    try { localStorage.setItem(MODE_KEY, next); } catch { /* Storage is optional. */ }
    if (game.deckMode === next) return;
    game.setDeckMode(next);
    view.wiring = view.preview = null;
    view.selected = null;
    hallCamera = undefined;
    frameOpening();
    ctx.refresh();
  }
  hall.onclick = () => mode('side');
  terraces.onclick = () => mode('terraces');

  function stepDeck(delta: number) {
    if (decks.hidden) return;
    view.focus = Math.max(0, Math.min(highest, (view.focus ?? lastDeck) + delta));
    ctx.refresh();
  }
  function historyChanged() {
    // Undo can remove either endpoint, even if its block remains.
    view.wiring = view.preview = null;
    if (view.placing?.kind === 'build-from') view.placing = null;
    const sel = view.selected;
    if (sel?.kind === 'node' ? sel.outlet || !game.scene.byId.has(sel.id) : sel && !game.machine.wires.some(w => w.id === sel.id)) view.selected = null;
    ctx.refresh();
  }
  const undoEdit = () => { count('undos'); if (game.undo()) historyChanged(); };
  const redoEdit = () => { if (game.redo()) historyChanged(); };
  undo.onclick = undoEdit;
  redo.onclick = redoEdit;
  down.onclick = () => stepDeck(-1);
  up.onclick = () => game.deckMode === 'side' ? field(view.focus !== null) : stepDeck(1);
  all.onclick = () => { count('allLevelsToggles'); view.focus = view.focus === null ? lastDeck : null; ctx.refresh(); };
  const zoom = (factor: number) => zoomPreset(ctx, view.camera.scale * factor);
  const fit = () => { count('fitFloorPresses'); fitCamera(ctx, true); ctx.draw(); };
  less.onclick = () => zoom(1 / 1.2);
  more.onclick = () => zoom(1.2);
  button('fit').onclick = fit;

  return {
    zoom, fit, undo: undoEdit, redo: redoEdit,
    shiftDeck(delta: number) {
      if (decks.hidden) return;
      if (game.deckMode === 'side') { field(delta > 0); return; }
      const wasAll = view.focus === null;
      if (delta < 0 && (view.focus === 0 || view.focus === null)) view.focus = null;
      else if (view.focus === null) view.focus = 0;
      else { stepDeck(delta); return; }
      if (wasAll !== (view.focus === null)) count('allLevelsToggles');
      ctx.refresh();
    },
    reset() {
      Object.assign(view, { selected: null, placing: null, wiring: null, preview: null, moving: null, resizing: null });
      svg.classList.remove('placing');
      hallCamera = undefined;
      game.setDeckMode(choice ?? (openingForJob().inputDeck ? 'terraces' : 'side'));
      frameOpening();
    },
    refresh() {
      const { upper } = openingForJob();
      const side = game.deckMode === 'side';
      highest = Math.max(upper, game.scene.decks.max);
      decks.hidden = highest === 0;
      if (decks.hidden) view.focus = 0;
      hall.setAttribute('aria-pressed', String(side));
      terraces.setAttribute('aria-pressed', String(!side));
      down.hidden = deckNumber.hidden = all.hidden = side;
      up.textContent = side ? 'Type field' : '↑';
      if (side) {
        if (view.focus !== 0) view.focus = null;
        up.setAttribute('aria-label', 'Type field');
        up.setAttribute('aria-pressed', String(view.focus === null));
        up.disabled = false;
      } else {
        up.setAttribute('aria-label', 'Up a deck');
        up.removeAttribute('aria-pressed');
        lastDeck = Math.min(view.focus ?? lastDeck, highest);
        if (view.focus !== null) view.focus = lastDeck;
        down.disabled = view.focus !== null && lastDeck === 0;
        up.disabled = view.focus !== null && lastDeck === highest;
        deckNumber.textContent = view.focus === null ? 'All decks' : `Deck ${view.focus}`;
        all.textContent = view.focus === null ? 'One' : 'All';
      }
      undo.disabled = !game.history.canUndo;
      redo.disabled = !game.history.canRedo;
    },
    draw() {
      readout.textContent = `${Math.round(view.camera.scale * 100)}%`;
      less.disabled = view.camera.scale <= MIN_SCALE;
      more.disabled = view.camera.scale >= MAX_SCALE;
    },
  };
}
