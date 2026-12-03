// The fitting and its carrier endpoint use the same projected coordinates.
import type { Pt } from './board.ts';
import type { Box } from './render/text.ts';

export const PLATE = 26;
export const FACE = 12;
export const LANDING = 16;
export const TYPE_FS = 24;
const SOCKET = 14;
const RIM = 2;

export interface Fitting {
  at: Pt;
  top: Box;
  plate: Box;
  socket: Box;
  face?: Box;
}

export const plateWidth = (text: string) => Math.min(148, Math.max(48, Math.ceil([...text].length * TYPE_FS * .61) + 12));
export const reachLeft = (w: number) => w / 2 + SOCKET + 2 * RIM;
export const reachRight = (w: number) => w / 2 + RIM;

function fitting(x: number, y: number, w: number, face = 0): Fitting {
  const top = { x: x - reachLeft(w), y, w: reachLeft(w) + reachRight(w), h: PLATE };
  const plate = { x: x - w / 2, y: y + 1, w, h: PLATE - 2 };
  const socket = { x: top.x + RIM, y: y + (PLATE - SOCKET) / 2, w: SOCKET, h: SOCKET };
  return { at: { x, y: face ? y + PLATE + face : y }, top, plate, socket,
    ...(face ? { face: { ...top, y: y + PLATE, h: face } } : {}) };
}

export const frontPort = (x: number, foot: number, w: number, face = FACE) => fitting(x, foot - face - PLATE, w, face);
export const hood = (x: number, edge: number, w: number) => fitting(x, edge - PLATE, w);
export const socketTop = ({ socket: s }: Fitting): Pt => ({ x: s.x + s.w / 2, y: s.y });
export const fittingBox = (f: Fitting): Box => ({ ...f.top, h: PLATE + (f.face?.h ?? 0) });
export const landingBox = (f: Fitting): Box => ({ x: f.at.x - 12, y: f.at.y - LANDING, w: 24, h: LANDING + 1 });

export function shiftFitting(f: Fitting, dx: number, dy: number): Fitting {
  const move = <T extends Pt>(p: T): T => ({ ...p, x: p.x + dx, y: p.y + dy });
  return { at: move(f.at), top: move(f.top), plate: move(f.plate), socket: move(f.socket), ...(f.face ? { face: move(f.face) } : {}) };
}
