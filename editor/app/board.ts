import type { ChosenLayers } from './layers.ts';
import type { Machine, NodeId } from '../graph.ts';

export interface Pt { x: number; y: number }
export interface Size { w: number; h: number }
export interface Rect extends Pt, Size {}

// Where everything stands. Parts keep their place and size until the player
// moves or resizes them; only a part placed into a full zone grows it.
export interface Presentation {
  boxes: Record<NodeId, Rect>; // relative to the holder's corner; the machine's at the origin
  floors: Record<NodeId, Rect>; // a zone's layer 0, relative to the zone; the rest of the zone under its title is layer 1
  islands: Record<NodeId, Rect[]>; // a zone's layers 2 and up, relative to the zone
  moved: Record<NodeId, true>; // parts the player has placed or moved
  layers: ChosenLayers; // the layer each block the player owns stands on
  floorInputs?: { order: string[]; width: number; approaches?: Record<string, number> }; // opening rail and its socket approach limits
  legacyStatement?: true; // a saved layout with player work above the floor
}

// One undo and save unit. Only the machine reaches the proof checker.
export interface Board { machine: Machine; presentation: Presentation; compactStatement?: true; compactMatches?: true; compactBlocks?: true }

export const blankPresentation = (): Presentation => ({ boxes: {}, floors: {}, islands: {}, moved: {}, layers: {} });
export const makeBoard = (machine: Machine): Board => ({ machine, presentation: blankPresentation() });
