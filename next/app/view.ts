// What the interface shares between its parts: the game, the view's own
// state, and the two ways to redraw.
import type { Camera } from './camera.ts';
import type { Template } from '../edit.ts';
import type { Game } from './state.ts';
import type { Scheme } from './render/theme.ts';
import type { Selection } from './render/machines.ts';
import type { WireStart } from './interact/wire.ts';

export interface View {
  camera: Camera;
  scheme: Scheme;
  focus: number | null;
  selected: Selection | null;
  wiring: WireStart | null;
  placing: Template | null;
  blueprintTool: boolean;
  preview: { from: { x: number; y: number }; to: { x: number; y: number } } | null;
  resizing: { id: string; w: number; h: number } | null;
  moving: { chain: string[]; delta: { x: number; y: number }; snap: boolean } | null;
}

export interface Ctx {
  game: Game;
  view: View;
  svg: SVGSVGElement;
  draw(): void; // the board only: the camera or the selection moved
  refresh(): void; // the game changed: board and panels
}
