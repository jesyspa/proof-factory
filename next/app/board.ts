import type { Machine, NodeId, PortId, WireId } from '../graph.ts';

export interface Pt { x: number; y: number }

export type Docks = Partial<Record<WireId, true>>;

export interface Box { x: number; y: number; w: number; h: number; field?: boolean; plateChars?: Record<string, number> }
// A zone input's place on its top wall (where its pipe starts), and how many
// characters of its type its plate has room for.
export interface PortSlot { x: number; y: number; chars: number; field?: boolean; hallRaised?: boolean }
export interface ZoneSlots { ports: Record<PortId, PortSlot>; result?: { x: number; chars: number } }

// The 16-unit grid blocks snap to when dragged and resized.
export const GRID = 16;

export interface Presentation {
  // Position (relative to the node's zone, or a Match for its arms) and size
  // of every node. Rooms may grow to keep side ports clear; contained blocks
  // stay put. A box of size 0 asks layout for the node's natural size.
  boxes: Record<NodeId, Box>;
  // Where each zone's inputs and result sit on its walls.
  slots: Record<NodeId, ZoneSlots>;
  // Positions from saves made before boxes; the first layout consumes them.
  pins: Record<NodeId, Pt>;
  docks: Docks;
}

// One undo and save unit. Only the machine reaches the proof checker.
export interface Board {
  machine: Machine;
  presentation: Presentation; // terraced geometry and the shared docks
  side?: Omit<Presentation, 'docks'>;
}

export const blankPresentation = (): Presentation => ({ boxes: {}, slots: {}, pins: {}, docks: {} });
export const makeBoard = (machine: Machine): Board => ({ machine, presentation: blankPresentation() });
