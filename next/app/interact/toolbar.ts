import { MAX_SCALE, MIN_SCALE } from '../camera.ts';
import { assignDecks, deckOf, openingDeck, portDeck } from '../decks.ts';
import type { BoardAnalysis } from '../../elaborate.ts';
import type { Machine } from '../../graph.ts';
import type { Ctx } from '../view.ts';
import type { PlaytestCount } from './playtest.ts';
import { fitCamera, zoomPreset } from './drag.ts';

// The locked statement can use upper decks even in a ground-only job.
function highestEditableDeck(machine: Machine, decks: ReturnType<typeof assignDecks>) {
  return Math.max(0, ...machine.nodes.filter(n => !n.locked).map(n => deckOf(decks, n.id)),
    ...machine.wires.filter(w => !w.locked).map(w => portDeck(decks, w.from.node, w.from.port)));
}

function referenceDeck(ctx: Ctx) {
  const { game } = ctx;
  const machine = game.shift.machine(game.i, { solution: true, locked: true });
  const analysis: BoardAnalysis = game.shift.check(game.i, machine).machines.at(-1)!.analysis;
  return highestEditableDeck(machine, assignDecks(machine, analysis));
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
  let job = '', upper = 0, highest = 0, lastDeck = 0;

  function stepDeck(delta: number) {
    if (decks.hidden) return;
    view.focus = Math.max(0, Math.min(highest, (view.focus ?? lastDeck) + delta));
    ctx.refresh();
  }
  const undoEdit = () => { count('undos'); if (game.undo()) ctx.refresh(); };
  undo.onclick = undoEdit;
  redo.onclick = () => { if (game.redo()) ctx.refresh(); };
  down.onclick = () => stepDeck(-1);
  up.onclick = () => stepDeck(1);
  all.onclick = () => { count('allLevelsToggles'); view.focus = view.focus === null ? lastDeck : null; ctx.refresh(); };
  const zoom = (factor: number) => zoomPreset(ctx, view.camera.scale * factor);
  const fit = () => { count('fitFloorPresses'); fitCamera(ctx, true); ctx.draw(); };
  less.onclick = () => zoom(1 / 1.2);
  more.onclick = () => zoom(1.2);
  button('fit').onclick = fit;

  return {
    zoom, fit, undo: undoEdit, hasDecks: () => !decks.hidden,
    shiftDeck(delta: number) {
      if (decks.hidden) return;
      const wasAll = view.focus === null;
      if (delta < 0 && (view.focus === 0 || view.focus === null)) view.focus = null;
      else if (view.focus === null) view.focus = 0;
      else { stepDeck(delta); return; }
      if (wasAll !== (view.focus === null)) count('allLevelsToggles');
      ctx.refresh();
    },
    reset() {
      Object.assign(view, { selected: null, placing: null, wiring: null, preview: null, moving: null });
      svg.classList.remove('placing');
      view.focus = lastDeck = openingDeck(game.machine, game.scene.decks);
      fitCamera(ctx);
    },
    refresh() {
      if (job !== game.jobKey()) { job = game.jobKey(); upper = referenceDeck(ctx); }
      const live = highestEditableDeck(game.machine, game.scene.decks);
      decks.hidden = !upper && !live;
      highest = Math.max(upper, game.scene.decks.max);
      lastDeck = Math.min(view.focus ?? lastDeck, highest);
      if (view.focus !== null) view.focus = decks.hidden ? 0 : lastDeck;
      if (decks.hidden) { view.focus = 0; lastDeck = 0; }
      down.disabled = view.focus !== null && lastDeck === 0;
      up.disabled = view.focus !== null && lastDeck === highest;
      deckNumber.textContent = view.focus === null ? 'All decks' : `Deck ${view.focus}`;
      all.textContent = view.focus === null ? 'One' : 'All';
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
