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

const shown = new Map<Shift, Shift>();
// For tests of layers on a shift that hides them.
export function layered(shifts: Shift[]): Shift[] {
  return shifts.map(shift => {
    if (shift.chapter.layers !== false) return shift;
    let all = shown.get(shift);
    if (!all) shown.set(shift, all = new Shift({ ...shift.chapter, layers: true }));
    return all;
  });
}

// The classic campaign, whose shift positions tests can rely on.
export function campaignFixture(): Shift[] {
  return campaign ??= shiftFixtures(...readManifest('classic.json').chapters);
}

// Model and layout checks don't need to search for wire paths. Tests that
// inspect paths can refine the scene explicitly or use Game's normal budgets.
export function deferredGame(shifts: Shift[], storage: Storage | null = null, id = 'main'): Game {
  return new Game(shifts, storage, id, 0);
}
