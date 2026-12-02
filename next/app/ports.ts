// Port geometry, shared by layout and drawing. The camera looks down at a
// slant: tops and south faces show, north faces never do.
//
// A front port carries a value out of its host toward the camera (a block's
// output, a zone's input). Its top is flush with the host's top and holds the
// type plate; its south face holds the hole the pipe comes out of.
// A back port takes a value in from the north (a block's input, a zone's
// result). It is a hood north of its host, lower than the host, and the
// host's roof covers its south edge, so the pipe disappears under the plate.
// The plate is centred on the pipe. The type socket is at the plate's left
// end, on the same top, so a type line drops into it from above.
import { textWidth } from './render/text.ts';
import type { Box } from './render/text.ts';

export const PORT = {
  PLATE: 26, // depth of a port's top
  FACE: 12, // a front port's south face, where the hole is
  SOCK: 14, // the type socket's side
  GAP: 2, // between socket and plate, and the rim round both
  MINW: 24, // the narrowest plate: the hole's width and 2
  REACH: 24, // how far a front port on a terrace step or wall passes the host's south edge
} as const;

// A type's width in a plate at game size: a character is a monospace advance.
export const TYPE_FS = 24;
export const TAG_CHAR = TYPE_FS * 0.61;
export const typeWidth = (s: string) => Math.ceil([...s].length * TAG_CHAR) + 12;
export const plateWidth = (text: string) => Math.max(PORT.MINW, typeWidth(text));

export interface PortGeom {
  kind: 'front' | 'back';
  text: string; // the type on the plate
  x: number; // the pipe
  top: Box; // the top, socket and plate included
  plate: Box;
  socket: Box;
  face?: Box; // a front port's south face
  hole?: Box;
}

// Horizontal extents of a port's top about the pipe.
export const reachLeft = (text: string) => plateWidth(text) / 2 + PORT.SOCK + 2 * PORT.GAP;
export const reachRight = (text: string) => plateWidth(text) / 2 + PORT.GAP;
export const extent = (text: string) => reachLeft(text) + reachRight(text);

function build(kind: 'front' | 'back', x: number, topY: number, text: string): PortGeom {
  const w = plateWidth(text);
  const x0 = x - reachLeft(text), x1 = x + reachRight(text);
  const top = { x: x0, y: topY, w: x1 - x0, h: PORT.PLATE };
  const plate = { x: x - w / 2, y: topY + 1, w, h: PORT.PLATE - 2 };
  const socket = { x: plate.x - PORT.GAP - PORT.SOCK, y: topY + (PORT.PLATE - PORT.SOCK) / 2, w: PORT.SOCK, h: PORT.SOCK };
  return { kind, text, x, top, plate, socket };
}

// A front port whose pipe starts at y (the bottom of its south face).
export function frontPort(x: number, y: number, text: string, face: number = PORT.FACE): PortGeom {
  const g = build('front', x, y - face - PORT.PLATE, text);
  g.face = { x: g.top.x, y: y - face, w: g.top.w, h: face };
  const hw = 22, hh = Math.max(6, face - 5);
  g.hole = { x: x - hw / 2, y: y - face + 3, w: hw, h: hh };
  return g;
}

// A back port on the host's north edge at y.
export const backPort = (x: number, y: number, text: string): PortGeom => build('back', x, y - PORT.PLATE, text);

// Painted approach to a back port, and its value drop target above the hood.
export const pipeLanding = (g: PortGeom): Box => ({ x: g.x - 13, y: g.top.y - 28, w: 26, h: g.top.h + 43 });

// On a terraced input the nameboard also carries the floor number. It starts
// over the plate, clear of the type cable, and ends before the next port.
export const nameWidth = (name: string) => Math.max(20, textWidth(name, 24, 'bold') + 8);
export const DECK_BADGE = 88;
export function nameBoard(g: PortGeom, name: string, deck?: number) {
  const y = g.kind === 'front' ? g.top.y - 25 : g.top.y + g.top.h + 1;
  const nameW = Math.min(g.top.w, nameWidth(name));
  const badge = deck === undefined ? 0 : Math.max(0, Math.min(DECK_BADGE, g.plate.w - nameW));
  const x = Math.max(g.top.x, g.x - (nameW + badge) / 2);
  return { x, y, w: nameW + badge, h: 24, nameW, badge };
}

// Where a type line enters a port's socket: its top edge, centred.
export const socketTop = (g: PortGeom) => ({ x: g.socket.x + g.socket.w / 2, y: g.socket.y + 2 });

const move = (b: Box | undefined, dx: number, dy: number) => b && { ...b, x: b.x + dx, y: b.y + dy };
export const shiftPort = (g: PortGeom, dx: number, dy: number): PortGeom => ({
  ...g, x: g.x + dx, top: move(g.top, dx, dy)!, plate: move(g.plate, dx, dy)!, socket: move(g.socket, dx, dy)!,
  ...(g.face ? { face: move(g.face, dx, dy)! } : {}), ...(g.hole ? { hole: move(g.hole, dx, dy)! } : {}),
});
