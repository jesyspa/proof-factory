// What the interface shares between its parts: the game, the view's own
// state, and the two ways to redraw.
import type { Camera } from './camera.ts';
import type { Pt } from './board.ts';
import type { Template } from '../edit.ts';
import type { End, Outlet, Socket } from '../graph.ts';
import type { Game } from './state.ts';
import type { Scheme } from './canvas/theme.ts';
import type { ZoneDraft } from './interact/placement.ts';

export type ThemeChoice = Scheme | 'system';

export type Selection =
  | { kind: 'node'; id: string; outlet?: Outlet }
  | { kind: 'socket'; id: string; socket: Socket }
  | { kind: 'wire'; id: string };

export interface View {
  camera: Camera;
  scheme: Scheme;
  selected: Selection | null;
  wiring: string | null; // `node|outlet key` or `socket:node|socket key`
  feeding: End<Socket> | null; // the socket the block being placed will feed
  placing: Template | { kind: 'build-from'; from: End<Outlet> } | null;
  carry: { raise: number; at: { x: number; y: number } | null }; // how far what is placed or dragged is raised, and the pointer
  preview: { from: Pt; to: Pt; path?: Pt[]; reverse: boolean; dragging: boolean } | null;
  zoneDraft?: ZoneDraft;
  moving: { chain: string[]; delta: Pt; pointer: Pt } | null;
  resizing: { id: string; w: number; h: number } | null;
  dividing: { id: string; dx: number } | null;
}

export interface Ctx {
  game: Game;
  view: View;
  svg: SVGSVGElement;
  draw(countZoom?: boolean): void; // the board only: the camera or the selection moved
  refresh(): void; // the game changed: board and panels
}
