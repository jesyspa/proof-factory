// Zone walls, terraces, the blueprint enclosure, Build's plot and the Match's bands.
import { n, rect } from './kit.ts';
import { RISE, rise } from '../project.ts';
import type { Palette } from './theme.ts';
import type { DeckPaint } from './height.ts';

export interface Frame { x: number; y: number; w: number; h: number }
const NP = ' pointer-events="none"';

// A room: tiled floor, a top wall whose face goes down to the floor at
// `foot`, side walls, and a bottom wall the result leaves through.
const STRIP = 14; // the top of a wall
export function zoneWalls(f: Frame, foot: number, deck: number, crown: number, P: Palette, paint: DeckPaint, bottomH: number, side: number, attrs: string, selected: boolean, error: boolean): string {
  const stroke = error ? P.err : selected ? P.select : P.out;
  const { x, y, w, h } = f;
  const face = y + STRIP, south = y + h - bottomH;
  const floor = rect(x, y, w, h, `url(#tiles${Math.min(2, deck)})`);
  // The top wall, with a course line at every deck.
  let wall = rect(x, face, w, foot - face, P.wall[2], NP);
  for (let c = foot - RISE; c > face + 8; c -= RISE) wall += rect(x, c, w, 1.5, P.out, ' opacity=".4"' + NP);
  wall += rect(x, foot - 5, w, 5, P.out, ' opacity=".35"' + NP) + rect(x, foot, w, 5, P.shadow, NP);
  wall += rect(x, y, w, STRIP, P.wall[0], NP) + rect(x, y + 1.5, w, 2, P.wall[1], NP) + rect(x, face - 1, w, 2, P.out, NP);
  let sides = '';
  for (const [sx, edge] of [[x, x + side - 2], [x + w - side, x + w - side]]) sides += rect(sx, face, side, south - face, P.wall[0], NP) + rect(edge, face, 2, south - face, P.out, NP);
  sides += rect(x, south, w, bottomH, P.wall[0], NP) + rect(x, south + 2, w, 2, P.wall[1], NP) + rect(x + side, south - 1, w - 2 * side, 2, P.out, NP);
  const border = `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" fill="none" stroke="${stroke}" stroke-width="${selected || error ? 4 : 2.5}"${NP}/>`;
  return `<g ${attrs}>${paint.at(deck, floor)}${paint.bands(crown, crown - deck, foot - rise(crown - deck), { x, y, w, h: foot - y + 5 }, wall)}${paint.at(deck, sides)}${selected || error ? border : paint.at(deck, border)}</g>`;
}

// A step of floor along the top wall: its top, and its front.
export function terrace(f: Frame & { deck: number; down: number }, P: Palette, paint: DeckPaint): string {
  const { x, y, w, h, deck } = f, e = y + h, drop = rise(f.down);
  const art = rect(x, y, w, h, `url(#tiles${Math.min(2, deck)})`, NP)
    + rect(x, e, w, drop, P.cliff[0], NP) + rect(x, e, w, 4, P.cliff[1], NP) + rect(x, e - 1, w, 2, P.out, NP)
    + rect(x, e + drop - 4, w, 4, P.cliff[1], NP) + rect(x, e + drop, w, 6, P.shadow, NP)
    + rect(x + w - 1, y, 2, h + drop, P.out, NP);
  return paint.at(deck - f.down, rect(x + w, y + drop, 10, h, P.shadow, NP))
    + paint.bands(deck, f.down, e, { ...f, h: h + drop + 6 }, art);
}

// A blueprint is an enclosure: an extra blue hatched wall around the zone or
// block, with posts at its corners, that cuts the inside off from the floor.
export const ENCLOSURE = 14;
export function enclosure(f: Frame, P: Palette): string {
  const t = ENCLOSURE, x = f.x - t, y = f.y - t, w = f.w + 2 * t, h = f.h + 2 * t;
  const post = (px: number, py: number) => rect(px - 3, py - 3, t + 6, t + 6, P.out, NP) + rect(px - 1, py - 1, t + 2, t + 2, P.blue, NP) + rect(px + 2, py + 2, t - 4, t - 4, P.blueHi, NP);
  return `<path d="M${n(x)},${n(y)} h${n(w)} v${n(h)} h${n(-w)} Z M${n(f.x)},${n(f.y)} v${n(f.h)} h${n(f.w)} v${n(-f.h)} Z" fill="url(#hatch)" fill-rule="evenodd" stroke="${P.out}" stroke-width="2.5"${NP}/>`
    + `<rect x="${n(x - 4)}" y="${n(y - 4)}" width="${n(w + 8)}" height="${n(h + 8)}" fill="none" stroke="${P.blue}" stroke-width="2" stroke-dasharray="10 6"${NP}/>`
    + post(x, y) + post(x + w - t, y) + post(x, y + h - t) + post(x + w - t, y + h - t);
}

// The end of a blueprint zone's result: a blue stopper in the enclosure, so
// the result is seen to stop at the wall and not to leave.
export const stopper = (x: number, y: number, P: Palette) => rect(x - 12, y, 24, ENCLOSURE - 2, P.out, NP) + rect(x - 10, y + 2, 20, ENCLOSURE - 6, P.blue, NP);

// Build's plot: an amber painted outline with corner marks, no height.
export function buildPlot(f: Frame, P: Palette, selected: boolean, error: boolean): string {
  const { x, y, w, h } = f, c = error ? P.err : P.build, m = 18;
  const corner = (cx: number, cy: number, sx: number, sy: number) => `<path d="M${n(cx + sx * m)},${n(cy)} H${n(cx)} V${n(cy + sy * m)}" fill="none" stroke="${c}" stroke-width="6"${NP}/>`;
  return `<rect x="${n(x + 2)}" y="${n(y + 2)}" width="${n(w - 4)}" height="${n(h - 4)}" fill="${c}" fill-opacity=".05" stroke="${selected ? P.select : c}" stroke-width="${selected ? 4 : 3.5}" stroke-dasharray="9 7"/>`
    + corner(x + 1, y + 1, 1, 1) + corner(x + w - 1, y + 1, -1, 1) + corner(x + 1, y + h - 1, 1, -1) + corner(x + w - 1, y + h - 1, -1, -1);
}

// A Match: a dispatch band on top and a collect band below, recessed slabs
// with ribs. The scrutinee enters a covered sorter; channels run from it to
// the top of every arm, and from every arm's bottom to the outlet.
export function matchBands(f: Frame, band: number, collect: number, P: Palette, sorter: { x: number; y: number }, arms: Frame[], out: { x: number; y: number } | undefined): string {
  const { x, y, w, h } = f;
  const slab = (sy: number, sh: number) => {
    let s = rect(x + 2, sy, w - 4, sh, P.wall[2], NP) + rect(x + 2, sy, w - 4, 2, P.out, NP);
    for (let rx = x + 14; rx < x + w - 8; rx += 16) s += rect(rx, sy + 4, 1.5, sh - 8, P.shadow, NP);
    return s;
  };
  let out_ = slab(y + 2, band - 4) + slab(y + h - collect, collect - 2);
  const chan = (d: string) => `<path d="${d}" fill="none" stroke="${P.out}" stroke-width="9" stroke-linejoin="round"${NP}/><path d="${d}" fill="none" stroke="${P.belt[0]}" stroke-width="5.5" stroke-linejoin="round"${NP}/>`;
  const cy = y + band - 14, oy = y + h - collect / 2;
  for (const a of arms) {
    const ax = a.x + a.w / 2;
    out_ += chan(`M${n(sorter.x)},${n(cy)} H${n(ax)} V${n(a.y + 4)}`);
    if (out) out_ += chan(`M${n(ax)},${n(a.y + a.h - 4)} V${n(oy)} H${n(out.x)} V${n(out.y)}`);
  }
  out_ += rect(sorter.x - 20, sorter.y, 40, 26, P.out, NP) + rect(sorter.x - 18, sorter.y + 2, 36, 22, P.mach[0], NP) + rect(sorter.x - 18, sorter.y + 2, 36, 2, P.mach[1], NP) + rect(sorter.x - 18, sorter.y + 18, 36, 6, P.mach[2], NP);
  return out_;
}
