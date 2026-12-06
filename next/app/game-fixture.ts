import type { Shift } from '../level.ts';
import { Game } from './state.ts';
import type { Storage } from './state.ts';

// Model and layout checks don't need to search for wire paths. Tests that
// inspect paths can refine the scene explicitly or use Game's normal budgets.
class DeferredGame extends Game {
  protected override readonly openingRouteBudget = 0;
}

export function deferredGame(shifts: Shift[], storage: Storage | null = null): Game {
  return new DeferredGame(shifts, storage, 'main', 0);
}
