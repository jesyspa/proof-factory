// Art kit A2 as SVG, in world units (one world unit is one screen pixel at
// scale 1). Square corners for structure and constants, chamfered ones for
// constructors, rounded ones only on wire bends. A port is part of its wall:
// a mouth cut into the edge, a lip of wall over the wire that enters it, and
// a pale type tag fused to the mouth's left jamb.
import type { Palette } from './theme.ts';
import { esc, fitBox, fitLines, textWidth } from './text.ts';
import type { Box } from './text.ts';
import { RISE, rise } from '../project.ts';

export const n = (v: number) => v.toFixed(1);
const NP = ' pointer-events="none"';
export const fade = (amount: number, svg: string) => amount <= 0 ? '' : amount >= 1 ? svg : `<g opacity="${amount.toFixed(3)}">${svg}</g>`;

export const rect = (x: number, y: number, w: number, h: number, fill: string, extra = '') =>
  w > 0 && h > 0 ? `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" fill="${fill}"${extra}/>` : '';

const poly = (pts: number[][], fill: string, extra = '') => `<polygon points="${pts.map(([a, b]) => `${n(a)},${n(b)}`).join(' ')}" fill="${fill}"${extra}/>`;

// A box with its corners cut at 45 degrees by c.
export const chamferPts = (x: number, y: number, w: number, h: number, c: number) =>
  c ? [[x + c, y], [x + w - c, y], [x + w, y + c], [x + w, y + h - c], [x + w - c, y + h], [x + c, y + h], [x, y + h - c], [x, y + c]] : [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
export const outline = (b: Box, c: number, fill: string, stroke: string, sw = 2.5, extra = '') =>
  poly(chamferPts(b.x, b.y, b.w, b.h, c), fill, ` stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="miter"${extra}`);

// What a wire carries: a proof rides a pipe, data a belt, a type a thin dashed line.
export type Carry = 'proof' | 'data' | 'type';
export const WIDTH: Record<Carry, number> = { proof: 9, data: 11, type: 3 };

export const CUT = 26; // how tall an outlet is
export const TAG_H = 26;

// A part of a machine: its top, `depth` deep, and its front below it, with a
// seam at every deck it rises through. A constructor's corners are cut.
export function part(b: Box, depth: number, P: Palette, o: { ch?: number; tall?: boolean; stroke?: string; sw?: number } = {}): string {
  const c = o.ch ?? 0, top = o.tall ? P.roof : P.mach;
  const { x, y, w, h } = b, f = y + depth;
  const pts = [[x + c, y], [x + w - c, y], [x + w, y + c], [x + w, y + h], [x, y + h], [x, y + c]];
  let out = poly(pts, top[0], ` stroke="${o.stroke ?? P.out}" stroke-width="${o.sw ?? 2.5}" stroke-linejoin="miter"`);
  out += rect(x + c + 2, y + 2, w - 2 * c - 4, 2, top[1], NP);
  out += rect(x + 1.2, f, w - 2.4, y + h - f - 1.2, P.mach[2], NP) + rect(x + 1.2, f - 1, w - 2.4, 2, P.out, NP) + rect(x + 1.2, f + 1, w - 2.4, 1.5, P.mach[0], ' opacity=".5"' + NP);
  for (let seam = y + h - RISE; seam > f + 6; seam -= RISE) out += rect(x + 2, seam, w - 4, 1.5, P.out, ' opacity=".55"' + NP);
  if (c) out += rect(x + c, f, 1.5, y + h - f - 1, P.out, ' opacity=".5"' + NP) + rect(x + w - c - 1.5, f, 1.5, y + h - f - 1, P.out, ' opacity=".5"' + NP);
  return out;
}

// One post, from under a raised thing to its foot on the floor.
export const post = (x: number, y0: number, y1: number, P: Palette, w = 7): string => y1 - y0 < 2 ? ''
  : rect(x - w / 2 - 1.2, y0, w + 2.4, y1 - y0, P.out, NP) + rect(x - w / 2, y0, w, y1 - y0, P.post[0], NP) + rect(x - w / 2, y0, w * 0.35, y1 - y0, P.post[1], NP)
    + rect(x - w / 2 - 3, y1 - 3, w + 6, 4, P.out, NP);

// The outline of a thing being placed or dragged, raised `by` decks from a
// place `lift` decks above its floor, with the posts it will stand on.
export function carried(b: Box, lift: number, by: number, P: Palette, snap: boolean): string {
  const y = b.y - rise(by), up = rise(Math.max(0, lift + by));
  return posts({ ...b, y }, y + b.h, up, P)
    + `<rect x="${n(b.x)}" y="${n(y)}" width="${n(b.w)}" height="${n(b.h)}" fill="${P.select}" fill-opacity=".16" stroke="${P.select}" stroke-width="3" ${snap ? '' : 'stroke-dasharray="8 6"'}${NP}/>`;
}

// What holds a thing up: posts at its corners, `lift` long in the picture.
// Its footprint on the floor starts at `back`.
export function posts(b: Box, back: number, lift: number, P: Palette): string {
  const y = b.y + b.h, foot = y + lift;
  const xs = [b.x + 14, ...(b.w > 420 ? [b.x + b.w / 2] : []), b.x + b.w - 14];
  return xs.map((x) => post(x, y, Math.min(foot, Math.max(y, back + lift)), P, 5)).join('') + xs.map((x) => post(x, y, foot, P)).join('');
}

// A machine's name plate: dark, square (chamfered for a constructor), pale
// bold letters that fill it. Centred in `b`, as wide as its name needs.
export function plate(s: string, b: Box, P: Palette, scale: number, o: { ch?: number; maxPx?: number; ink?: string; bg?: string; align?: 'start' | 'middle' } = {}): string {
  if (!s) return '';
  const len = [...s].length;
  const fs = Math.max(14.3 / scale, Math.min((o.maxPx ?? 26) / scale, b.h * 0.6, b.w / (len * 0.62 + 1.2)));
  const pad = fs * 0.55;
  const ph = Math.min(b.h, fs * 1.6), pw = Math.min(b.w, textWidth(s, fs, 'bold') * 1.04 + 2 * pad);
  const px = o.align === 'start' ? b.x : b.x + (b.w - pw) / 2, py = b.y + (b.h - ph) / 2;
  const c = o.ch ? Math.min(o.ch, ph / 3) : 0;
  return outline({ x: px, y: py, w: pw, h: ph }, c, o.bg ?? P.plate[0], P.out, 1.5, NP)
    + fitBox(s, { x: px + pad, y: py, w: pw - 2 * pad, h: ph }, { scale, fill: o.ink ?? P.plate[1], face: 'bold', anchor: 'middle', maxPx: fs * scale, fillH: 0.7 });
}

// The slot at a tag's left end says where the type comes from: a type line
// plugged in (wired), one expected (open), fixed by the signature (fixed).
export type Slot = 'wired' | 'open' | 'fixed' | 'error' | null;

// A pale type tag. With a slot, the slot is its left end.
export function tag(s: string, b: Box, P: Palette, scale: number, o: { slot?: Slot; bad?: boolean; quiet?: boolean; inside?: number } = {}): string {
  const [bg, ink, edge] = P.tag;
  const bad = o.bad || o.slot === 'error';
  let out = rect(b.x, b.y, b.w, b.h, bg, ` stroke="${bad ? P.err : P.out}" stroke-width="${bad ? 2.5 : 1.5}"${NP}${o.quiet ? ' opacity=".7"' : ''}`);
  let tx = b.x + 6;
  if (o.slot) {
    const sw = 10;
    out += rect(b.x + 1, b.y + 1, sw, b.h - 2, o.slot === 'fixed' ? P.wall[0] : P.hole, NP) + rect(b.x + sw + 1, b.y + 1, 1.5, b.h - 2, edge, NP);
    if (o.slot === 'wired' || o.slot === 'error') out += rect(b.x + 3, b.y + b.h / 2 - 4, 6, 8, o.slot === 'error' ? P.err : bg, NP);
    if (o.slot === 'open') out += rect(b.x + 3, b.y + 5, 6, 2, edge, NP) + rect(b.x + 3, b.y + b.h - 7, 6, 2, edge, NP);
    if (o.slot === 'fixed') out += rect(b.x + 4, b.y + b.h / 2 - 2, 4, 4, P.wall[1], NP);
    tx += sw + 2;
  }
  const depth = o.inside ?? 0;
  const content = { x: tx, y: b.y + 1, w: b.x + b.w - 5 - tx, h: b.h - 2 };
  const type = { scale, fill: bad ? P.err : ink, face: 'mono' as const, maxPx: 24, fillH: 0.72 };
  // The cover recedes to expose the type contact at the left of the chamber.
  const lip = 3 * depth, contact = 4 * depth;
  if (depth) {
    out += fade(depth, rect(content.x - 2, b.y + 2, content.w + 3, b.h - 4, P.stud[0], NP)
      + rect(content.x - 1, b.y + 3.5, content.w + 1, b.h - 6, bg, NP)
      + rect(content.x - 5, b.y + b.h / 2 - 1, 7, 2, P.type, NP));
  }
  const inner = { x: content.x + contact, y: content.y + lip, w: content.w - contact, h: content.h - 2 * lip };
  const label = depth ? fitLines(s, inner, type) : fitBox(s, inner, type);
  return `<g class="type-tag"><title>${esc(s)}</title>${rect(b.x, b.y, b.w, b.h, 'transparent')}${out}${label}</g>`;
}

// A forced value, filled in by automation: an engraved stud.
export function stud(s: string, b: Box, P: Palette, scale: number, bad = false): string {
  return rect(b.x, b.y, b.w, b.h, P.stud[0], ` stroke="${bad ? P.err : P.out}" stroke-width="1.5"${NP}`) + rect(b.x + 1, b.y + 1, b.w - 2, 1.5, P.out, NP)
    + fitBox(s, { x: b.x + 5, y: b.y + 1, w: b.w - 10, h: b.h - 2 }, { scale, fill: bad ? P.err : P.stud[1], face: 'mono', maxPx: 20 });
}

// The end of a wire inside a mouth, from y0 to y1, in the wire's style.
export function stub(x: number, y0: number, y1: number, carry: Carry, P: Palette, bad = false): string {
  const w = WIDTH[carry];
  if (carry === 'type') return rect(x - 1.5, y0, 3, y1 - y0, bad ? P.err : P.type, NP);
  return rect(x - w / 2 - 1, y0, w + 2, y1 - y0, bad ? P.err : P.out, NP) + rect(x - w / 2, y0, w, y1 - y0, carry === 'proof' ? P.pipe[0] : P.belt[0], NP);
}

export type PlugState = 'open' | 'lit' | 'sealed' | 'error' | 'missing';

// An inlet on a machine's top edge at (x, y): a mouth cut into the edge, the
// incoming wire's end inside it, and a lip on the machine's side over it.
export function inlet(x: number, y: number, state: PlugState, carry: Carry | null, P: Palette, roof = false, inside = 0): string {
  const m = carry === 'type' ? 5 : 9, col = roof ? P.roof : P.mach;
  let out = rect(x - m - 1, y - 1, 2 * m + 2, 17, P.out, NP) + rect(x - m, y, 2 * m, 15, P.hole, NP);
  if (state === 'lit' && carry) out += stub(x, y, y + 12, carry, P);
  if (state === 'error') out += rect(x - m, y, 2 * m, 15, P.err, ` opacity=".55"${NP}`) + (carry ? stub(x, y, y + 12, carry, P, true) : '');
  if (state === 'missing') out += rect(x - 3, y + 3, 6, 6, 'none', ` stroke="${P.tag[0]}" stroke-width="2"${NP}`);
  if (state === 'sealed') out += rect(x - m + 1, y + 1, 2 * m - 2, 12, P.blue, ` stroke="${P.blueHi}" stroke-width="1.5"${NP}`);
  // Open the lip from its centre, keeping both jambs on the same anchors.
  const lip = (x0: number, w: number) => rect(x0, y + 10, w, 8, P.out, NP) + rect(x0 + 1, y + 11, w - 2, 6, col[0], NP) + rect(x0 + 1, y + 11, w - 2, 1.5, col[1], NP);
  if (inside) {
    out += rect(x - m, y + 9, 2 * m, 9, P.hole, NP);
    if (carry) out += stub(x, y + 8, y + 18, carry, P, state === 'error');
    const width = m + 3 - (m - 1) * inside;
    out += lip(x - m - 3, width) + lip(x + m + 3 - width, width);
  } else out += lip(x - m - 3, 2 * m + 6);
  return out;
}

// An outlet cut into a machine's south face at (x, yb): the wire leaves from under the lip.
export function outletCut(x: number, yb: number, carry: Carry | null, P: Palette, F = CUT): string {
  const m = carry === 'type' ? 5 : 9;
  return rect(x - m - 1, yb - F, 2 * m + 2, F, P.out, NP) + rect(x - m, yb - F + 2.5, 2 * m, F - 2.5, P.hole, NP)
    + (carry ? stub(x, yb - F + 4, yb + 1, carry, P) : '') + rect(x - m - 1, yb - F + 2.5, 2 * m + 2, 3, P.shadow, NP);
}

// An input's opening at the foot (x, y) of a wall or of the front of a step.
export function wallMouth(x: number, y: number, P: Palette, carry: Carry | null, lit: boolean): string {
  return rect(x - 13, y - 36, 26, 37, P.out, NP) + rect(x - 11, y - 34, 22, 35, P.wall[1], NP) + rect(x - 10, y - 30, 20, 31, P.hole, NP)
    + (lit && carry ? stub(x, y - 16, y + 4, carry, P) : '')
    + rect(x - 10, y - 30, 20, 6, P.shadow, NP);
}

// A gap in a side wall at (x, y), for an intake or a blueprint's outlet.
export function sideMouth(x: number, y: number, P: Palette, collar: string): string {
  return rect(x - 8, y - 12, 16, 24, P.out, NP) + rect(x - 6, y - 10, 12, 20, collar, NP) + rect(x - 3, y - 7, 6, 14, P.hole, NP);
}

// Patterns: the floor's tile grid per deck, and the blueprint wall's hatching.
export const defs = (P: Palette) => `<defs>${P.floor.map((f, i) => `<pattern id="tiles${i}" width="32" height="32" patternUnits="userSpaceOnUse"><rect width="32" height="32" fill="${f}"/><path d="M32,0 V32 M0,32 H32" stroke="${P.grid[i]}" stroke-width="1.5"/></pattern>`).join('')}`
  + `<pattern id="hatch" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="10" height="10" fill="${P.blue}"/><rect width="3.5" height="10" fill="${P.blueHi}"/></pattern></defs>`;
