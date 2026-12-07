import { readChapter, readManifest } from '../../campaign/read.mjs';
import { Shift } from '../level.ts';
import { Game } from './state.ts';
import type { Storage } from './state.ts';

const byFile = new Map<string, Shift>();
let campaign: Shift[] | undefined;

// Authored data can share prerequisite caches. Tests that change a chapter or
// check cold loading should construct their own Shift.
export function shiftFixtures(...files: string[]): Shift[] {
  return files.map(file => {
    let shift = byFile.get(file);
    if (!shift) byFile.set(file, shift = new Shift(readChapter(file)));
    return shift;
  });
}

export function campaignFixture(): Shift[] {
  return campaign ??= shiftFixtures(...readManifest().chapters);
}

// Model and layout checks don't need to search for wire paths. Tests that
// inspect paths can refine the scene explicitly or use Game's normal budgets.
class DeferredGame extends Game {
  protected override readonly openingRouteBudget = 0;
}

export function deferredGame(shifts: Shift[], storage: Storage | null = null, id = 'main'): Game {
  return new DeferredGame(shifts, storage, id, 0);
}
