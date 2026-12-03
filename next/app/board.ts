import type { ChosenDecks } from './decks.ts';
import type { Machine, NodeId, WireId } from '../graph.ts';

export interface Pt { x: number; y: number }

export type Docks = Partial<Record<WireId, true>>;

export interface Presentation {
  pins: Record<NodeId, Pt>;
  docks: Docks;
  decks: ChosenDecks;
}

// One undo and save unit. Only the machine reaches the proof checker.
export interface Board { machine: Machine; presentation: Presentation }

export const blankPresentation = (): Presentation => ({ pins: {}, docks: {}, decks: {} });
export const makeBoard = (machine: Machine): Board => ({ machine, presentation: blankPresentation() });
