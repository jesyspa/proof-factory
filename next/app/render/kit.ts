// Art kit A2 as SVG, in world units (one world unit is one screen pixel at
// scale 1). Square corners for structure and constants, chamfered ones for
// constructors, rounded ones only on wire bends. Ports are drawn from
// ports.ts: front ports and hoods with a type plate and socket.
import type { Palette } from './theme.ts';
import { esc, fitBox, fitLines, textWidth, worldSize } from './text.ts';
import type { Box } from './text.ts';
import { TYPE_FS } from '../ports.ts';
import type { PortGeom } from '../ports.ts';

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

// What a wire carries: a proof rides a pipe, data a belt, a type a cable.
export type Carry = 'proof' | 'data' | 'type';
export const WIDTH: Record<Carry, number> = { proof: 9, data: 11, type: 4 };

export const SOUTH = 20; // a machine's south face
export const TAG_H = 26;

// Light comes from the upper left on every deck.
export const shadowAttrs = (dx = 4, dy = 7) => ` transform="translate(${dx} ${dy})" style="filter:blur(2px)"`;
export const castShadow = (b: Box, P: Palette) => rect(b.x, b.y, b.w, b.h, P.shadow, NP + shadowAttrs());

// A machine's housing. A tall machine, which rises into the deck above over
// its own footprint, has a lighter roof and a taller south face with a seam.
export function housing(b: Box, P: Palette, o: { ch?: number; tall?: boolean; stroke?: string; sw?: number; extra?: string } = {}): string {
  const c = o.ch ?? 0, F = o.tall ? SOUTH + 7 : SOUTH, top = o.tall ? P.roof : P.mach;
  const { x, y, w, h } = b;
  let out = poly(chamferPts(x, y, w, h, c), P.shadow, NP + shadowAttrs())
    + outline(b, c, P.mach[0] === P.grey ? P.grey : `url(#${o.tall ? 'raised' : 'cast'}-lid)`, o.stroke ?? P.out, o.sw ?? 2.5, o.extra ?? '');
  out += rect(x + c + 2, y + 2, w - 2 * c - 4, 2, top[1], NP)
    + rect(x + 2, y + c + 2, 1.5, h - F - c - 2, top[1], NP);
  const f = y + h - F, k = Math.min(c, F);
  out += poly([[x + 1.2, f], [x + w - 1.2, f], [x + w - 1.2, y + h - k], [x + w - k, y + h - 1.2], [x + k, y + h - 1.2], [x + 1.2, y + h - k]], P.mach[2], NP);
  out += rect(x + 1.2, f - 1, w - 2.4, 2, P.out, NP);
  // Recessed louvers in the casting; leave the central output bay clear.
  for (const edge of [x + c + 7, x + w - c - 31]) {
    if (w < 100) break;
    for (let i = 0; i < 3; i++) {
      out += rect(edge, f + 4 + 4 * i, 24, 2, P.wall[2], NP)
        + rect(edge, f + 6 + 4 * i, 24, 1, P.mach[0], NP);
    }
  }
  if (o.tall) out += rect(x + c + 1, f + F / 2 - 0.5, w - 2 * c - 2, 1.5, P.out, NP);
  return out;
}

// A machine's name plate: dark, square (chamfered for a constructor), pale
// bold letters that fill it. Centred in `b`, as wide as its name needs.
export function plate(s: string, b: Box, P: Palette, scale: number, o: { ch?: number; maxSize?: number; ink?: string; bg?: string; align?: 'start' | 'middle'; wrap?: boolean } = {}): string {
  if (!s) return '';
  const len = [...s].length;
  const lo = worldSize(0, scale);
  const fs = Math.max(lo, Math.min(o.maxSize ?? Infinity, b.h * 0.6, b.w / (len * 0.62 + 1.2)));
  const pad = Math.max(4, fs * (o.wrap ? 0.28 : 0.55));
  const wrap = o.wrap && textWidth(s, lo, 'bold') > b.w - 2 * pad;
  const ph = Math.min(b.h, wrap ? lo * 2.7 : fs * 1.6), pw = Math.min(b.w, textWidth(s, fs, 'bold') * 1.04 + 2 * pad);
  const px = o.align === 'start' ? b.x : b.x + (b.w - pw) / 2, py = b.y + (b.h - ph) / 2;
  const c = o.ch ? Math.min(o.ch, ph / 3) : 0;
  return outline({ x: px, y: py, w: pw, h: ph }, c, o.bg ?? P.plate[0], P.out, 1.5, NP)
    + rect(px + c + 2, py + 1, pw - 2 * c - 4, 1, P.wall[1], ` opacity=".65"${NP}`)
    + (pad < 8 ? '' : [px + pad / 2, px + pw - pad / 2].map(cx => `<circle cx="${n(cx)}" cy="${n(py + ph / 2)}" r="1.6" fill="${P.wall[1]}"${NP}/>`).join(''))
    + (wrap ? fitLines : fitBox)(s, { x: px + pad, y: py, w: pw - 2 * pad, h: ph }, { scale, fill: o.ink ?? P.plate[1], face: 'bold', anchor: 'middle', maxSize: fs, fillH: 0.7, breakAfter: '.', lineHeight: 1.03 });
}

// The slot at a tag's left end says where the type comes from: a type line
// plugged in (wired), one expected (open), fixed by the signature (fixed).
export type Slot = 'given' | 'wired' | 'open' | 'fixed' | 'error' | null;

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
  const type = { scale, fill: bad ? P.err : ink, face: 'mono' as const, fillH: 0.72 };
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
    + fitBox(s, { x: b.x + 5, y: b.y + 1, w: b.w - 10, h: b.h - 2 }, { scale, fill: bad ? P.err : P.stud[1], face: 'mono', maxSize: 20 });
}

// The bright strip lies on the upper-left shoulder, leaving the opposite edge in shade.
export function pipeBarrel(d: string, w: number, P: Palette): string {
  const band = (paint: string, width: number, offset = 0) => `<path d="${d}" fill="none" stroke="${paint}" stroke-width="${n(width)}" stroke-linejoin="round" transform="translate(${offset} ${offset})"${NP}/>`;
  return band(P.pipe[2], w) + band(P.pipe[0], w * .68, -.8) + band(P.pipe[1], w * .23, -1.6);
}

// The end of a wire inside a mouth, from y0 to y1, in the wire's style.
export function stub(x: number, y0: number, y1: number, carry: Carry, P: Palette, bad = false): string {
  const w = WIDTH[carry];
  const fill = carry === 'type' ? P.type : carry === 'proof' ? P.pipe[0] : P.belt[0];
  return rect(x - w / 2 - 1.5, y0, w + 3, y1 - y0, bad ? P.err : P.out, NP) + (carry === 'proof' ? pipeBarrel(`M${n(x)},${n(y0)} V${n(y1)}`, w, P) : rect(x - w / 2, y0, w, y1 - y0, fill, NP));
}

// An outlet cut into a machine's south face at (x, yb): the wire leaves from under the lip.
export function outletCut(x: number, yb: number, carry: Carry | null, P: Palette, F = SOUTH): string {
  const m = carry === 'type' ? 5 : 9;
  return rect(x - m - 1, yb - F, 2 * m + 2, F, P.out, NP) + rect(x - m, yb - F + 2.5, 2 * m, F - 2.5, P.hole, NP)
    + (carry ? stub(x, yb - F + 4, yb + 1, carry, P) : '') + rect(x - m - 1, yb - F + 2.5, 2 * m + 2, 3, P.shadow, NP);
}

// Patterns for the deck tiles, blueprint walls and construction ground.
export const defs = (P: Palette) => `<defs><linearGradient id="gland"><stop stop-color="${P.mach[2]}"/><stop offset=".24" stop-color="${P.mach[1]}"/><stop offset=".46" stop-color="${P.mach[0]}"/><stop offset="1" stop-color="${P.wall[2]}"/></linearGradient>${[['cast-lid', P.mach], ['raised-lid', P.roof]].map(([id, shades]) => `<linearGradient id="${id}" x2=".25" y2="1"><stop stop-color="${shades[1]}"/><stop offset=".3" stop-color="${shades[0]}"/><stop offset="1" stop-color="${shades[0]}"/></linearGradient>`).join('')}${P.floor.map((f, i) => `<pattern id="tiles${i}" width="192" height="192" patternUnits="userSpaceOnUse"><rect width="192" height="192" fill="${f}"/><path d="M0,.5 H192 M0,96.5 H192 M.5,0 V96 M96.5,96 V192" stroke="${P.grid[i]}"/><path d="M3,5 v3 M93,101 v3" stroke="${P.grid[i]}" stroke-width="2"/></pattern>`).join('')}`

  + `<pattern id="build-ground" width="18" height="18" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="18" height="18" fill="${P.build}" fill-opacity=".12"/><rect width="5" height="18" fill="${P.build}" fill-opacity=".23"/></pattern></defs>`;

// ---- ports ----
// A port is a top over its host (see ports.ts). The plate holds the type, and
// the socket at its left end shows where the type comes from: a type line
// plugged in (wired), one expected (open), or fixed by the machine's signature.

// How a host looks to its ports: its top, the highlight on it, and its south face.
export interface Host { top: string; hi: string; face: string }
export const hostOf = (c: string[]): Host => ({ top: c[0], hi: c[1], face: c[2] });

export interface PortOpts { host: Host; slot?: Slot; carry: Carry | null; bad?: boolean; quiet?: boolean; plate?: number; scale: number; sealed?: boolean; actual?: string; inside?: number; fullLabel?: boolean }

// The plate and its socket. `plate` fades the content in with the zoom tier.
function plateAndSocket(g: PortGeom, P: Palette, o: PortOpts): string {
  const { socket: s, plate: p } = g;
  const bad = o.bad || o.slot === 'error';
  const [bg, ink, edge] = P.tag;
  let out = rect(s.x - 1, s.y - 1, s.w + 2, s.h + 2, bad ? P.err : P.out, NP);
  const slot = o.slot ?? 'fixed';
  const inner = { x: s.x + 1.5, y: s.y + 1.5, w: s.w - 3, h: s.h - 3 };
  if (slot === 'given') {
    const cx = s.x + s.w / 2, cy = s.y + s.h / 2;
    out += `<circle cx="${cx}" cy="${cy}" r="6" fill="${o.host.hi}"${NP}/><circle cx="${cx - .5}" cy="${cy - .8}" r="4.7" fill="${o.host.face}"${NP}/><circle cx="${cx}" cy="${cy}" r="2" fill="${P.type}"${NP}/>`;
  } else if (slot === 'fixed') {
    out += rect(s.x, s.y, s.w, s.h, o.host.hi, NP)
      + rect(s.x + 2, s.y + 2, s.w - 4, s.h - 4, o.host.top, NP)
      + rect(s.x, s.y + s.h - 3, s.w, 3, o.host.face, NP)
      + rect(s.x + 4, s.y + 5, s.w - 8, 2, o.host.face, NP);
  } else {
    out += rect(inner.x, inner.y, inner.w, inner.h, P.hole, NP);
    if (slot === 'wired' || slot === 'error') out += stub(s.x + s.w / 2, s.y - 1, s.y + inner.h / 2 + 3, 'type', P, slot === 'error')
      + rect(s.x + 3, s.y + 6, s.w - 6, 5, o.host.hi, NP) + rect(s.x + 3, s.y + 9, s.w - 6, 2, o.host.face, NP);
    if (slot === 'open') out += rect(inner.x + 2, inner.y + 2, inner.w - 4, 2, edge, NP) + rect(inner.x + 2, inner.y + inner.h - 4, inner.w - 4, 2, edge, NP);
  }
  const label = { x: p.x + 6, y: p.y + 2, w: p.w - 12, h: p.h - 4 };
  const type = { scale: o.scale, fill: bad ? P.err : ink, face: 'sans' as const, maxSize: TYPE_FS - 3, fillH: 1.05 };
  // Deep in, the plate shows the type actually wired into the input.
  const deep = o.inside && o.actual && o.actual !== g.text ? o.inside : 0;
  const hidden = o.fullLabel && textWidth(g.text, worldSize(0, o.scale), 'sans') > label.w;
  const text = hidden ? '' : deep ? fade(1 - deep, fitBox(g.text, label, type)) + fade(deep, fitBox(o.actual!, label, type)) : fitBox(g.text, label, type);
  return `<g class="type-tag"><title>${esc(deep ? o.actual! : g.text)}</title>${rect(p.x, p.y, p.w, p.h, bg, ` stroke="${bad ? P.err : P.out}" stroke-width="${bad ? 2.5 : 1.5}"${o.quiet ? ' opacity=".7"' : ''}${NP}`)}${out}${text}</g>`;
}

// A front port: a value leaves toward the camera. The top is flush with the
// host's; the hole is in the south face, with the pipe coming out of it.
export function frontPortSvg(g: PortGeom, y: number, P: Palette, o: PortOpts & { side?: { x: number; y: number } }): string {
  const { top, face, hole } = g, h = o.host;
  const bad = o.bad || o.slot === 'error';
  // Split the contact shadow at the mouth; a projecting barrel is not on the floor.
  const bottom = face!.y + face!.h;
  const channel = o.carry ? WIDTH[o.carry] / 2 + 4 : 0;
  let out = o.carry ? castShadow({ ...top, w: g.x - channel - top.x - 4, h: bottom - top.y }, P)
    + castShadow({ x: g.x + channel - 4, y: top.y, w: top.x + top.w - g.x - channel + 4, h: bottom - top.y }, P)
    : castShadow({ ...top, h: bottom - top.y }, P);
  if (o.side && o.carry) {
    const { x, y: lane } = o.side, d = Math.sign(x - g.x), r = Math.min(7, Math.abs(x - g.x));
    const path = `M${n(g.x)},${n(y - 2)} V${n(lane - r)} Q${n(g.x)},${n(lane)} ${n(g.x + d * r)},${n(lane)} H${n(x + d)}`;
    const fill = o.carry === 'type' ? P.type : o.carry === 'proof' ? P.pipe[0] : P.belt[0];
    const run = (stroke: string, w: number) => `<path d="${path}" fill="none" stroke="${stroke}" stroke-width="${w}"${NP}/>`;
    out += run(bad ? P.err : P.out, WIDTH[o.carry] + 3) + (o.carry === 'proof' ? pipeBarrel(path, WIDTH.proof, P) : run(fill, WIDTH[o.carry]));
  }
  out += rect(face!.x, face!.y, face!.w, face!.h, h.face, ` stroke="${bad ? P.err : P.out}" stroke-width="1.5"${NP}`);
  out += rect(hole!.x - 1, hole!.y - 1, hole!.w + 2, hole!.h + 2, P.out, NP) + rect(hole!.x, hole!.y, hole!.w, hole!.h, P.hole, NP);
  if (o.carry) out += stub(g.x, hole!.y + 2, y + 1, o.carry, P, bad);
  out += rect(top.x, top.y, top.w, top.h, h.top, ` stroke="${bad ? P.err : P.out}" stroke-width="${bad ? 2.5 : 1.5}"${NP}`) + rect(top.x + 1, top.y + 1, top.w - 2, 1.5, h.hi, NP);
  return out + fade(o.plate ?? 1, plateAndSocket(g, P, o));
}

// A back port: a value enters away from the camera, under a hood north of the
// host and lower than it. An empty hood gets a painted landing mark where the
// pipe will arrive.
export function backPortSvg(g: PortGeom, P: Palette, o: PortOpts & { empty?: boolean }): string {
  const { top } = g, h = o.host;
  const bad = o.bad || o.slot === 'error';
  let out = castShadow(top, P);
  if (o.empty && !o.sealed) {
    const y = top.y, x = g.x;
    out += `<path d="M${n(x - 9)},${n(y - 1)} v-21 h18 v21 M${n(x - 4)},${n(y - 11)} l4,4 4,-4" fill="none" stroke="${P.tag[0]}" stroke-width="2.5" opacity=".8"${NP}/>`;
  }
  const stroke = bad ? P.err : o.sealed ? P.blueHi : P.out;
  out += rect(top.x, top.y, top.w, top.h, h.top, ` stroke="${stroke}" stroke-width="${bad || o.sealed ? 2.5 : 1.5}"${NP}`) + rect(top.x, top.y, top.w, top.h, P.shadow, NP);
  out += rect(top.x + 1, top.y + 1, top.w - 2, 1.5, h.hi, NP);
  if (o.sealed) out += rect(g.x - 9, top.y + 1, 18, 4, P.blue, NP);
  return out + fade(o.plate ?? 1, plateAndSocket(g, P, o));
}
