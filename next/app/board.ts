import type { ChosenDecks } from './decks.ts';
import type { Machine, NodeId, WireId } from '../graph.ts';

export interface Pt { x: number; y: number }

export type Docks = Partial<Record<WireId, true>>;

export interface Anchor extends Pt {
  parent: NodeId;
  // Height of the supporting deck relative to the parent.
  support: number;
  // Settled bounds keep the room from contracting during ordinary edits.
  minW?: number;
  minH?: number;
  resultX?: number;
}

export interface Size { w: number; h: number }

export interface Presentation {
  anchors: Record<NodeId, Anchor>;
  sizes: Record<NodeId, Size>; // requested room sizes, separate from settled geometry
  flowWidth?: number;
  // Explicit placements, also used to read boards saved before anchors.
  pins: Record<NodeId, Pt>;
  docks: Docks;
  decks: ChosenDecks;
}

// One undo and save unit. Only the machine reaches the proof checker.
export interface Board { machine: Machine; presentation: Presentation }

export const blankPresentation = (): Presentation => ({ anchors: {}, sizes: {}, pins: {}, docks: {}, decks: {} });
export const makeBoard = (machine: Machine): Board => ({ machine, presentation: blankPresentation() });
